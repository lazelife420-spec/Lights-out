// Companion PWA server.
// Serves a mobile-friendly web app and communicates via WebSocket
// so users can start/pause/snooze/cancel the timer from their phone.

const http = require('http');
const { EventEmitter } = require('events');
const path = require('path');
const fs = require('fs');

const remoteControl = require('./remoteControl');
const IdempotencyRegistry = require('./idempotencyRegistry');

const PWA_PORT = 58732;
const MAX_CLIENTS = 8;              // companion is a personal LAN tool; cap connections
const MAX_MESSAGE = 64 * 1024;      // reject any single frame larger than this
const MAX_BUFFER = 256 * 1024;      // reject a client that buffers without completing a frame
const HEARTBEAT_MS = 5000;           // remove network-disconnected phones from truthful client state
const APP_VERSION = require('./package.json').version;
let server = null;
let clients = new Set();
let heartbeatTimer = null;
const emitter = new EventEmitter();
let startGeneration = 0;
let idempotencyRegistry = new IdempotencyRegistry();
let currentStateRevision = 0;

// Pairing token required from every client. Empty = no listener may bind.
let expectedToken = '';
let bindHost = '127.0.0.1';

// Connection status exposed to the desktop UI. Updated on each connect/disconnect.
let status = {
  running: false,
  port: PWA_PORT,
  host: '127.0.0.1',
  clients: 0,
  connected: false,
  ready: false,
  failed: false,
  errorCode: '',
  errorMessage: '',
  failedAttempts: 0,
  lastFailedIp: ''
};

// Failed-pairing-attempt counter, purely informational -- not a lockout. Resets
// whenever the server (re)starts, e.g. after the user regenerates the pairing
// code, so a burst of failures from the user's own device reconnecting with a
// now-stale cached token doesn't linger as a false "someone's trying to get
// in" signal after they've already moved on. Deliberately no rate limiting or
// IP banning here: the 192-bit token already makes guessing infeasible, and a
// hard lockout would risk locking out the user's own device on a fat-fingered
// pairing code. This exists purely so the desktop UI can surface the fact
// that *something* has been failing, for the user to react to (e.g. by
// regenerating) if it's unexpected.
let failedAttempts = 0;
let lastFailedIp = '';
let failedEmitTimer = null;
let lastFailedEmitAt = 0;
const FAILED_ATTEMPT_EMIT_THROTTLE_MS = 500;
const SHORT_CODE_LENGTH = 6;
const SHORT_CODE_PATTERN = /^[0-9A-F]{6}$/;
const SHORT_CODE_MAX_FAILURES = 5;
const SHORT_CODE_BODY_MAX_BYTES = 512;
let shortCodeFailedAttempts = 0;

// Computes the RFC 6455 Sec-WebSocket-Accept value for a client key. The magic
// GUID must be exactly this string — a wrong GUID produces an accept that every
// strict client (real browsers, the `ws` library) rejects, so the socket opens
// at the TCP level but the browser aborts the handshake (close 1006).
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function computeAccept(key) {
  return require('crypto').createHash('sha1').update(key + WS_GUID).digest('base64');
}

function tokenFromUrl(url) {
  const i = String(url || '').indexOf('?');
  if (i === -1) return '';
  try { return new URLSearchParams(url.slice(i + 1)).get('t') || ''; }
  catch { return ''; }
}

function pairCheckStatus(provided, expected) {
  if (!expected) return 401;
  if (!provided || !remoteControl.tokensMatch(provided, expected)) return 403;
  return 204;
}

function isSameOriginRequest(req) {
  const origin = req && req.headers ? req.headers.origin : '';
  if (!origin) return true;
  let originHost = '';
  try { originHost = new URL(origin).host.toLowerCase(); } catch { originHost = ''; }
  const reqHost = String((req && req.headers && req.headers.host) || '').toLowerCase();
  return Boolean(originHost && reqHost && originHost === reqHost);
}

function normalizeShortCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function expectedShortCode(expected) {
  const prefix = typeof expected === 'string' ? expected.trim().slice(0, SHORT_CODE_LENGTH).toUpperCase() : '';
  return SHORT_CODE_PATTERN.test(prefix) ? prefix : '';
}

function shortPairExchange(code, expected, failedCount = shortCodeFailedAttempts) {
  if (typeof code !== 'string') return { statusCode: 400, error: 'INVALID_REQUEST' };
  if (!expected) return { statusCode: 401, error: 'COMPANION_NOT_READY' };
  const shortCode = expectedShortCode(expected);
  if (!shortCode) return { statusCode: 403, error: 'SHORT_CODE_UNAVAILABLE' };
  if (failedCount >= SHORT_CODE_MAX_FAILURES) return { statusCode: 429, error: 'SHORT_CODE_LOCKED' };
  const normalized = normalizeShortCode(code);
  if (!SHORT_CODE_PATTERN.test(normalized) || !remoteControl.tokensMatch(normalized, shortCode)) {
    return { statusCode: 403, error: 'INVALID_SHORT_CODE' };
  }
  return { statusCode: 200, token: expected };
}

function computeStatus(patch = {}) {
  return {
    ...status,
    clients: clients.size,
    connected: clients.size > 0,
    ...patch
  };
}

function updateStatus(patch = {}) {
  status = computeStatus(patch);
  emitter.emit('status', status);
  return status;
}

// ─────────────────────────────────────────────────────────────────────────────
// Minimal WebSocket server (no external deps)
// ─────────────────────────────────────────────────────────────────────────────

function writeHttpResponse(socket, status, headers = {}, body = '') {
  const head = Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n');
  const prefix = head ? `${head}\r\n` : '';
  try {
    socket.write(`HTTP/1.1 ${status}\r\n${prefix}Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  } catch { /* socket may already be gone */ }
  try { socket.end(); } catch {}
  setTimeout(() => { try { socket.destroy?.(); } catch {} }, 1000).unref?.();
}

function recordFailedAttempt(socket) {
  failedAttempts++;
  lastFailedIp = (socket.remoteAddress || '').replace(/^::ffff:/, '');
  status = computeStatus({ failedAttempts, lastFailedIp });
  const now = Date.now();
  if (now - lastFailedEmitAt >= FAILED_ATTEMPT_EMIT_THROTTLE_MS) {
    lastFailedEmitAt = now;
    if (failedEmitTimer) { clearTimeout(failedEmitTimer); failedEmitTimer = null; }
    emitter.emit('status', status);
  } else if (!failedEmitTimer) {
    failedEmitTimer = setTimeout(() => {
      failedEmitTimer = null;
      lastFailedEmitAt = Date.now();
      emitter.emit('status', status);
    }, FAILED_ATTEMPT_EMIT_THROTTLE_MS - (now - lastFailedEmitAt));
    failedEmitTimer.unref?.();
  }
}

function upgradeHandler(req, socket, head) {
  // Node hands upgrade sockets over without an 'error' listener. A LAN peer
  // that resets after a refused handshake would otherwise raise an uncaught
  // exception (and a crash-log line) per attempt. Paired clients add their own
  // handler below; this one only keeps refused/probe sockets from escaping.
  socket.on('error', () => { try { socket.destroy(); } catch {} });
  if (req.headers.upgrade?.toLowerCase() !== 'websocket') { socket.destroy(); return; }

  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }

  // Origin is not authentication (the token is), but a browser page from a
  // different host should never be allowed to drive the control plane. Non-
  // browser clients (health probes, the Android WebView without an Origin)
  // send none and are unaffected.
  if (!isSameOriginRequest(req)) {
    recordFailedAttempt(socket);
    writeHttpResponse(socket, '403 Forbidden', {}, 'Forbidden');
    return;
  }

  const token = tokenFromUrl(req.url);

  // Reject any client that does not present the correct pairing token before
  // the WebSocket handshake, so the browser sees a proper HTTP 401/403 instead
  // of an ambiguous WebSocket close code.
  if (!expectedToken) {
    writeHttpResponse(socket, '401 Unauthorized', { 'WWW-Authenticate': 'Bearer' }, 'Unauthorized');
    return;
  }
  if (!token) {
    recordFailedAttempt(socket);
    writeHttpResponse(socket, '401 Unauthorized', { 'WWW-Authenticate': 'Bearer' }, 'Unauthorized');
    return;
  }
  if (!remoteControl.tokensMatch(token, expectedToken)) {
    recordFailedAttempt(socket);
    writeHttpResponse(socket, '403 Forbidden', {}, 'Forbidden');
    return;
  }

  const accept = computeAccept(key);

  // Startup readiness probes exercise the real HTTP upgrade path without
  // briefly appearing as a connected phone in the desktop UI.
  if (req.headers['x-lights-out-health-probe'] === '1') {
    socket.end(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    return;
  }

  // Cap concurrent clients so a misbehaving LAN device can't exhaust sockets.
  if (clients.size >= MAX_CLIENTS) {
    writeHttpResponse(socket, '503 Service Unavailable', {}, 'Service Unavailable');
    return;
  }

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const initialBuf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  const client = { socket, alive: true, awaitingPong: false, buf: initialBuf, token, waiterCleanups: new Set() };
  clients.add(client);

  // Protocol hello: lets the phone detect a too-old desktop instead of
  // silently assuming every advertised behavior exists. Unknown messages are
  // ignored by older companions, so this is backward compatible.
  try {
    sendToClient(client, {
      type: 'hello',
      protocol: 3,
      desktopVersion: APP_VERSION,
      capabilities: [
        'command-result',
        'run-active-rejection',
        'night-modes',
        'test-mode-authority',
        'origin-check',
        'protocol-v3',
        'command-ack',
        'idempotency',
        'pause-resume'
      ]
    });
  } catch { /* hello is best-effort */ }

  socket.on('data', (chunk) => {
    if (!client.alive) return;
    client.awaitingPong = false;
    client.buf = client.buf.length ? Buffer.concat([client.buf, chunk]) : chunk;
    if (client.buf.length > MAX_BUFFER) { closeClient(client, 1009); return; }
    consumeFrames(client);
  });

  socket.on('close', () => { cleanupClientWaiters(client); client.alive = false; clients.delete(client); updateStatus(); });
  socket.on('error', () => { cleanupClientWaiters(client); client.alive = false; clients.delete(client); updateStatus(); });

  updateStatus();
  emitter.emit('connect', client);
  if (client.buf.length > MAX_BUFFER) {
    closeClient(client, 1009);
  } else if (client.buf.length > 0) {
    consumeFrames(client);
  }
}

// Minimal RFC 6455 frame reader. Consumes every complete frame currently held in
// client.buf, leaving any partial frame for the next chunk. Enforces masking
// (required for client→server frames), handles control frames (close/ping/pong),
// and bounds payload size.
function consumeFrames(client) {
  let buf = client.buf;
  while (client.alive) {
    if (buf.length < 2) break;
    const b0 = buf[0];
    const b1 = buf[1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (buf.length < 4) break;
      len = buf.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (buf.length < 10) break;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(MAX_MESSAGE)) { closeClient(client, 1009); return; }
      len = Number(big);
      offset = 10;
    }
    if (len > MAX_MESSAGE) { closeClient(client, 1009); return; }
    if (!masked) { closeClient(client, 1002); return; } // unmasked client frame is a protocol error
    if ((opcode & 0x08) !== 0 && (!fin || len > 125)) { closeClient(client, 1002); return; } // RFC 6455 §5.5 control frame limit
    if (buf.length < offset + 4 + len) break;            // wait for the rest of the frame

    const mask = buf.slice(offset, offset + 4);
    offset += 4;
    const payload = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) payload[i] = buf[offset + i] ^ mask[i & 3];
    buf = buf.slice(offset + len);
    client.buf = buf;
    dispatchFrame(client, opcode, fin, payload);
  }
  client.buf = buf;
}

function cleanupClientWaiters(client) {
  if (!client || !client.waiterCleanups) return;
  for (const unregister of client.waiterCleanups) {
    try { unregister(); } catch {}
  }
  client.waiterCleanups.clear();
}

function setStateRevision(rev) {
  if (Number.isInteger(rev) && rev > currentStateRevision) {
    currentStateRevision = rev;
  }
  return currentStateRevision;
}

function getStateRevision() {
  return currentStateRevision;
}

function getIdempotencyRegistry() {
  return idempotencyRegistry;
}

function resetIdempotencyRegistry(options) {
  idempotencyRegistry = new IdempotencyRegistry(options);
  return idempotencyRegistry;
}

function isProtocolV3Message(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  return Object.prototype.hasOwnProperty.call(raw, 'protocolVersion')
    || Object.prototype.hasOwnProperty.call(raw, 'requestId')
    || raw.action === 'pause'
    || raw.action === 'resume';
}

function emitClientFrame(client, data) {
  return module.exports.sendToClient(client, data);
}

function sendV3ValidationRejection(client, raw, reason) {
  const reqId = raw && typeof raw.requestId === 'string' ? raw.requestId : null;
  const action = raw && typeof raw.action === 'string' ? raw.action : null;
  if (reqId && remoteControl.REQUEST_ID_REGEX.test(reqId) && action && remoteControl.COMPANION_ACTIONS.includes(action)) {
    emitClientFrame(client, remoteControl.createCommandAck({
      requestId: reqId,
      action,
      status: remoteControl.ACK_STATUSES.REJECTED,
      duplicate: false,
      reason,
      stateRevision: currentStateRevision
    }));
    return;
  }
  emitClientFrame(client, {
    type: 'commandAck',
    protocolVersion: 3,
    requestId: reqId,
    action,
    status: remoteControl.ACK_STATUSES.REJECTED,
    duplicate: false,
    reason,
    stateRevision: currentStateRevision
  });
}

function handleV3Message(client, raw) {
  const v3 = remoteControl.validateCompanionV3Message(raw, { enabledActions: remoteControl.COMPANION_ACTIONS });
  if (!v3.ok) {
    sendV3ValidationRejection(client, raw, v3.reason);
    return;
  }

  // Read-only query: never stored in the mutating IdempotencyRegistry.
  if (v3.command.action === 'getNightModes') {
    emitter.emit('message', v3.command, client);
    return;
  }

  const clientToken = (client && typeof client.token === 'string' && client.token) ? client.token : expectedToken;
  const reg = idempotencyRegistry.register(clientToken, v3.command.requestId, v3.command.action, v3.canonicalPayload);

  if (reg.state === 'invalid') {
    sendV3ValidationRejection(client, raw, remoteControl.REJECTION_REASONS.INVALID_REQUEST_ID);
    return;
  }

  if (reg.state === 'conflict') {
    emitClientFrame(client, {
      ...reg.ack,
      stateRevision: reg.ack.stateRevision !== null ? reg.ack.stateRevision : currentStateRevision
    });
    return;
  }

  if (reg.state === 'capacity_exceeded') {
    emitClientFrame(client, {
      ...reg.ack,
      stateRevision: currentStateRevision
    });
    return;
  }

  if (reg.state === 'completed_duplicate') {
    emitClientFrame(client, reg.ack);
    return;
  }

  if (reg.state === 'in_progress_duplicate') {
    emitClientFrame(client, {
      ...reg.ack,
      stateRevision: currentStateRevision
    });
    if (!client.waiterCleanups) client.waiterCleanups = new Set();
    let unregister = () => {};
    const cleanup = () => {
      client.waiterCleanups?.delete(cleanup);
      unregister();
    };
    unregister = idempotencyRegistry.addWaiter(reg.record, (duplicateTerminalAck) => {
      client.waiterCleanups?.delete(cleanup);
      emitClientFrame(client, duplicateTerminalAck);
    });
    if (reg.record.status === 'in_progress') {
      client.waiterCleanups.add(cleanup);
    }
    return;
  }

  // New mutating command: emit immediate accepted ACK and dispatch with a single-use terminal resolver.
  emitClientFrame(client, {
    ...reg.ack,
    stateRevision: currentStateRevision
  });

  let settled = false;
  const v3Context = {
    protocolVersion: 3,
    requestId: v3.command.requestId,
    action: v3.command.action,
    isSettled: () => settled,
    resolve: ({ status: termStatus, reason = null, stateRevision = currentStateRevision } = {}) => {
      if (settled) return false;
      settled = true;
      const rev = Number.isInteger(stateRevision) && stateRevision >= 0 ? stateRevision : currentStateRevision;
      if (rev > currentStateRevision) currentStateRevision = rev;
      const primaryAck = remoteControl.createCommandAck({
        requestId: v3.command.requestId,
        action: v3.command.action,
        status: termStatus,
        duplicate: false,
        reason: termStatus === remoteControl.ACK_STATUSES.REJECTED ? reason : null,
        stateRevision: rev
      });
      idempotencyRegistry.resolve(clientToken, v3.command.requestId, primaryAck);
      emitClientFrame(client, primaryAck);
      return true;
    }
  };

  if (emitter.listenerCount('message') === 0) {
    v3Context.resolve({
      status: remoteControl.ACK_STATUSES.REJECTED,
      reason: remoteControl.REJECTION_REASONS.INTERNAL_ERROR,
      stateRevision: currentStateRevision
    });
    return;
  }

  try {
    emitter.emit('message', v3.command, client, v3Context);
  } catch (err) {
    if (!settled) {
      v3Context.resolve({
        status: remoteControl.ACK_STATUSES.REJECTED,
        reason: remoteControl.REJECTION_REASONS.INTERNAL_ERROR,
        stateRevision: currentStateRevision
      });
    }
    throw err;
  }
}

function dispatchFrame(client, opcode, fin, payload) {
  switch (opcode) {
    case 0x1: // text — the only message type the companion sends
      if (!fin) return; // fragmented messages are not used; ignore safely
      try {
        const raw = JSON.parse(payload.toString('utf8'));
        if (isProtocolV3Message(raw)) {
          handleV3Message(client, raw);
        } else {
          const result = remoteControl.validateCompanionMessage(raw);
          if (result.ok) emitter.emit('message', result.message, client);
        }
      } catch { /* ignore malformed */ }
      break;
    case 0x8: // close — echo and tear down
      closeClient(client, 1000);
      break;
    case 0x9: // ping — reply pong
      try { client.socket.write(encodeFrame(0xA, payload)); } catch {}
      break;
    // 0x0 continuation, 0x2 binary, 0xA pong: ignored.
  }
}

function closeClient(client, code) {
  cleanupClientWaiters(client);
  try {
    const body = Buffer.alloc(2);
    body.writeUInt16BE(code || 1000, 0);
    client.socket.write(encodeFrame(0x8, body));
  } catch { /* socket may already be gone */ }
  client.alive = false;
  clients.delete(client);
  try { client.socket.end(); } catch {}
  setTimeout(() => { try { client.socket.destroy?.(); } catch {} }, 1000).unref?.();
  updateStatus();
}

function startHeartbeat() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    for (const client of clients) {
      if (!client.alive || client.awaitingPong) {
        closeClient(client, 1001);
        continue;
      }
      client.awaitingPong = true;
      try { client.socket.write(encodeFrame(0x9, Buffer.alloc(0))); }
      catch { closeClient(client, 1001); }
    }
  }, HEARTBEAT_MS);
  heartbeatTimer.unref?.();
}

function stopHeartbeat() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
}

// Build a server→client frame (unmasked, single, FIN set).
function encodeFrame(opcode, payloadBuf) {
  const payload = payloadBuf || Buffer.alloc(0);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x80 | (opcode & 0x0f);
  return Buffer.concat([header, payload]);
}

function encodeWS(data) {
  return encodeFrame(0x1, Buffer.from(data));
}

function broadcast(data) {
  if (data && data.type === 'state' && Number.isInteger(data.stateRevision) && data.stateRevision > currentStateRevision) {
    currentStateRevision = data.stateRevision;
  }
  const msg = encodeWS(JSON.stringify(data));
  let dropped = false;
  for (const client of clients) {
    if (client.alive) {
      try { client.socket.write(msg); } catch { cleanupClientWaiters(client); client.alive = false; clients.delete(client); dropped = true; }
    }
  }
  if (dropped) updateStatus();
}

async function revokeClients() {
  idempotencyRegistry.clear();
  const targets = [...clients].filter(client => client.alive);
  const notice = encodeWS(JSON.stringify({ type: 'pairing-revoked' }));
  await Promise.all(targets.map(client => new Promise(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      closeClient(client, 1008);
      resolve();
    };
    try {
      client.socket.write(notice, done);
      setTimeout(done, 250).unref?.();
    } catch {
      done();
    }
  })));
}

function sendToClient(client, data) {
  if (!client || !client.alive || !client.socket) return false;
  try {
    client.socket.write(encodeWS(JSON.stringify(data)));
    return true;
  } catch {
    cleanupClientWaiters(client);
    client.alive = false;
    clients.delete(client);
    updateStatus();
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// HTTP server for the PWA page
// ─────────────────────────────────────────────────────────────────────────────

function sendJsonResponse(res, statusCode, payload, closeSocket = false) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body)
  };
  if (closeSocket) headers.Connection = 'close';
  res.writeHead(statusCode, headers);
  res.end(body, () => {
    if (closeSocket) {
      try { res.socket?.destroy(); } catch {}
    }
  });
}

function readShortPairBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > SHORT_CODE_BODY_MAX_BYTES) {
        chunks.length = 0;
        req.pause();
        finish({ statusCode: 413, error: 'PAYLOAD_TOO_LARGE', closeSocket: true });
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.code !== 'string') {
          finish({ statusCode: 400, error: 'INVALID_REQUEST' });
          return;
        }
        finish({ statusCode: 200, code: parsed.code });
      } catch {
        finish({ statusCode: 400, error: 'INVALID_REQUEST' });
      }
    });
    req.on('error', () => finish({ statusCode: 400, error: 'INVALID_REQUEST' }));
  });
}

async function handleShortPairRequest(req, res) {
  try {
    if (req.method !== 'POST') {
      sendJsonResponse(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    if (!isSameOriginRequest(req)) {
      recordFailedAttempt(req.socket || {});
      sendJsonResponse(res, 403, { ok: false, error: 'FORBIDDEN' });
      return;
    }
    const bodyResult = await readShortPairBody(req);
    if (bodyResult.statusCode !== 200) {
      if (!res.writableEnded && !res.destroyed) {
        sendJsonResponse(res, bodyResult.statusCode, { ok: false, error: bodyResult.error }, Boolean(bodyResult.closeSocket));
      }
      return;
    }
    const result = shortPairExchange(bodyResult.code, expectedToken, shortCodeFailedAttempts);
    if (result.statusCode === 200) {
      shortCodeFailedAttempts = 0;
      sendJsonResponse(res, 200, { ok: true, token: result.token });
      return;
    }
    if (result.statusCode === 403 || result.statusCode === 429) {
      if (result.statusCode === 403) shortCodeFailedAttempts += 1;
      recordFailedAttempt(req.socket || {});
      const locked = result.statusCode === 429 || shortCodeFailedAttempts >= SHORT_CODE_MAX_FAILURES;
      sendJsonResponse(res, result.statusCode, { ok: false, error: result.error, locked });
      return;
    }
    sendJsonResponse(res, result.statusCode, { ok: false, error: result.error });
  } catch {
    if (!res.writableEnded && !res.destroyed) {
      try {
        sendJsonResponse(res, 500, { ok: false, error: 'INTERNAL_ERROR' }, true);
      } catch {
        try { res.destroy(); } catch {}
      }
    }
  }
}

function requestHandler(req, res) {
  const pathOnly = String(req.url || '').split('?')[0];
  if (pathOnly === '/health') {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
  } else if (pathOnly === '/pair-check') {
    // Browsers intentionally hide the HTTP status of a failed WebSocket
    // upgrade and surface it only as close code 1006. This same-origin
    // preflight lets the phone distinguish an expired pairing code from an
    // offline PC without exposing state or accepting an unauthenticated
    // WebSocket connection.
    const statusCode = pairCheckStatus(tokenFromUrl(req.url), expectedToken);
    if (statusCode !== 204) recordFailedAttempt(req.socket || {});
    res.writeHead(statusCode, { 'Cache-Control': 'no-store' });
    res.end();
  } else if (pathOnly === '/pair-short') {
    handleShortPairRequest(req, res).catch(() => {
      if (!res.writableEnded && !res.destroyed) {
        try { res.destroy(); } catch {}
      }
    });
  } else if (pathOnly === '/' || pathOnly === '/index.html') {
    // Serve the static shell as an inert pairing-only view. It contains no
    // secrets and all controls are disabled until the WebSocket control plane
    // (upgradeHandler) validates the pairing token. This lets a phone load the
    // app to type a pairing code manually while keeping remote actions gated.
    const htmlPath = path.join(__dirname, 'companion.html');
    try {
      const html = fs.readFileSync(htmlPath, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        // The page is fully inline (script + style), so inline is allowed.
        // Server-provided data is rendered via textContent / createElement.
        // The value of this CSP is locking down where the page may connect/load from.
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; img-src 'self' data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'"
      });
      res.end(html);
    } catch {
      res.writeHead(404);
      res.end('Companion page not found');
    }
  } else if (pathOnly === '/manifest.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: '/',
      name: 'Lights Out — Phone controls',
      short_name: 'Lights Out',
      description: 'Start, pause, snooze or cancel tonight’s Lights Out run on your PC from your phone.',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#0b0f14',
      theme_color: '#0b0f14',
      // A real 512px PNG so the Add-to-Home-Screen shortcut is crisp. Declared
      // both 'any' and 'maskable' so Android adaptive icons render cleanly.
      // Note: over plain LAN HTTP this stays a shortcut (not a standalone
      // WebAPK) because installability requires a secure context.
      icons: [
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    }));
  } else if (pathOnly === '/icon-512.png') {
    const iconPath = path.join(__dirname, 'assets', 'icon-512.png');
    try {
      const icon = fs.readFileSync(iconPath);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(icon);
    } catch {
      res.writeHead(404);
      res.end();
    }
  } else if (pathOnly === '/icon') {
    // Legacy icon route kept for backward compatibility.
    const iconPath = path.join(__dirname, 'assets', 'icon.ico');
    try {
      const icon = fs.readFileSync(iconPath);
      res.writeHead(200, { 'Content-Type': 'image/x-icon' });
      res.end(icon);
    } catch {
      res.writeHead(404);
      res.end();
    }
  } else {
    res.writeHead(404);
    res.end();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

function readinessError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function probeHttpStatus(host, port, pathName, expectedStatus, errorCode, label) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host, port, path: pathName, timeout: 3000, agent: false }, res => {
      res.resume();
      res.on('end', () => {
        if (res.statusCode === expectedStatus) resolve();
        else reject(readinessError(errorCode, `${label} for ${host} returned HTTP ${res.statusCode}`));
      });
    });
    req.on('timeout', () => req.destroy(readinessError(errorCode, `${label} for ${host} timed out`)));
    req.on('error', err => reject(readinessError(errorCode, `${label} for ${host} failed: ${err.message}`)));
  });
}

function probeWebSocket(host, port, token) {
  return new Promise((resolve, reject) => {
    const key = Buffer.from(require('crypto').randomBytes(16)).toString('base64');
    const req = http.request({
      host,
      port,
      path: `/?t=${encodeURIComponent(token)}`,
      timeout: 3000,
      agent: false,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
        'X-Lights-Out-Health-Probe': '1'
      }
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      if (res.statusCode === 101) resolve();
      else reject(readinessError('WEBSOCKET_UPGRADE_FAILED', `WebSocket probe for ${host} returned HTTP ${res.statusCode}`));
    });
    req.on('response', res => {
      res.resume();
      reject(readinessError('WEBSOCKET_UPGRADE_FAILED', `WebSocket probe for ${host} returned HTTP ${res.statusCode}`));
    });
    req.on('timeout', () => req.destroy(readinessError('WEBSOCKET_UPGRADE_FAILED', `WebSocket probe for ${host} timed out`)));
    req.on('error', err => reject(readinessError('WEBSOCKET_UPGRADE_FAILED', `WebSocket probe for ${host} failed: ${err.message}`)));
    req.end();
  });
}

async function probeHostReadiness(host, port, token) {
  await probeHttpStatus(host, port, '/health', 204, 'HTTP_HEALTH_FAILED', 'Health probe');
  await probeHttpStatus(host, port, `/pair-check?t=${encodeURIComponent(token)}`, 204, 'PAIR_CHECK_FAILED', 'Pairing preflight');
  await probeWebSocket(host, port, token);
}

function probeReadiness(port, token, probeHost, bindHost = '127.0.0.1') {
  // Probe only what the listener actually claims to serve. A wildcard bind is
  // proven via loopback plus the advertised LAN address; a single-IP bind is
  // proven on that address (loopback correctly refuses there).
  const hosts = bindHost === '0.0.0.0'
    ? ['127.0.0.1', ...(probeHost && probeHost !== '127.0.0.1' ? [probeHost] : [])]
    : [bindHost];
  return Promise.all(hosts.map(host => probeHostReadiness(host, port, token)));
}

function start(opts = {}) {
  if (server) return Promise.resolve(getStatus());
  const generation = ++startGeneration;
  expectedToken = String(opts.token || '');
  bindHost = opts.host || '127.0.0.1';
  const port = opts.port || PWA_PORT;
  const probeHost = opts.probeHost || '';
  const readinessProbe = typeof opts.readinessProbe === 'function' ? opts.readinessProbe : probeReadiness;
  // Fresh start (including a regenerated token) clears the failed-attempt
  // count -- see recordFailedAttempt's comment for why this isn't a lockout.
  failedAttempts = 0;
  shortCodeFailedAttempts = 0;
  lastFailedIp = '';
  // Never expose a listener without a pairing token.
  if (!expectedToken) return Promise.resolve(getStatus());
  const instance = http.createServer(requestHandler);
  server = instance;
  instance.on('upgrade', upgradeHandler);
  updateStatus({
    running: false,
    ready: false,
    failed: false,
    host: bindHost,
    port,
    errorCode: '',
    errorMessage: '',
    failedAttempts,
    lastFailedIp
  });

  // Degrade gracefully if the port is already taken (most commonly another
  // Lights Out instance, or a leftover dev build). Without this handler the
  // server emits an unhandled 'error' that crashes the whole main process.
  return new Promise(resolve => {
    instance.once('error', (err) => {
      if (server === instance) server = null;
      stopHeartbeat();
      if (generation !== startGeneration) return resolve(getStatus());
      const errorCode = String(err && err.code || 'SERVER_ERROR');
      const errorMessage = String(err && (err.message || err.code) || 'Companion server failed to start');
      updateStatus({ failed: true, running: false, ready: false, errorCode, errorMessage, host: bindHost, port });
      if (err && err.code === 'EADDRINUSE') {
        console.warn(`Companion PWA port ${port} is already in use - companion features disabled for this instance.`);
      } else {
        console.warn(`Companion PWA server error: ${errorMessage}`);
      }
      resolve(getStatus());
    });

    instance.listen(port, bindHost, async () => {
      if (generation !== startGeneration || server !== instance) return resolve(getStatus());
      console.log(`Companion PWA bound on ${bindHost}:${port}; verifying HTTP and WebSocket readiness.`);
      updateStatus({ running: true, ready: false, host: bindHost, port, failed: false, errorCode: '', errorMessage: '' });
      startHeartbeat();
      try {
        await readinessProbe(port, expectedToken, probeHost, bindHost);
        if (generation !== startGeneration || server !== instance) return resolve(getStatus());
        console.log(`Companion PWA ready on ${bindHost}:${port}`);
        updateStatus({ running: true, ready: true, host: bindHost, port, failed: false, connected: clients.size > 0, failedAttempts, lastFailedIp });
      } catch (err) {
        if (server === instance) {
          server = null;
          stopHeartbeat();
          await new Promise(resolveClose => {
            try {
              instance.close(resolveClose);
              if (typeof instance.closeAllConnections === 'function') instance.closeAllConnections();
            } catch {
              resolveClose();
            }
          });
        }
        const errorMessage = `Readiness check failed: ${err.message}`;
        updateStatus({ running: false, ready: false, failed: true, errorCode: err.code || 'READINESS_FAILED', errorMessage, host: bindHost, port });
        console.warn(`Companion PWA ${errorMessage}`);
      }
      resolve(getStatus());
    });
  });
}

function stop() {
  startGeneration++;
  const instance = server;
  server = null;
  expectedToken = '';
  shortCodeFailedAttempts = 0;
  stopHeartbeat();
  for (const client of clients) {
    cleanupClientWaiters(client);
    try { client.socket.destroy(); } catch {}
  }
  clients.clear();
  updateStatus({ running: false, ready: false, clients: 0, connected: false, failed: false, errorCode: '', errorMessage: '' });
  if (!instance) return Promise.resolve();

  // A completed stop must mean the OS has released the listener. Token
  // rotation and Retry both restart immediately; resolving before the close
  // callback creates a race where the app can collide with its own old server.
  return new Promise(resolve => {
    try {
      instance.close(resolve);
      if (typeof instance.closeAllConnections === 'function') instance.closeAllConnections();
    } catch {
      resolve();
    }
  });
}

function getStatus() {
  return computeStatus();
}

function onMessage(callback) {
  emitter.on('message', callback);
}

function offMessage(callback) {
  emitter.off('message', callback);
}

function onConnect(callback) {
  emitter.on('connect', callback);
}

function onStatus(callback) {
  emitter.on('status', callback);
}

module.exports = {
  start,
  stop,
  broadcast,
  revokeClients,
  sendToClient,
  getStatus,
  setStateRevision,
  getStateRevision,
  getIdempotencyRegistry,
  resetIdempotencyRegistry,
  onMessage,
  offMessage,
  onConnect,
  onStatus,
  PWA_PORT,
  // Exposed for unit testing the WebSocket handshake.
  computeAccept,
  pairCheckStatus,
  shortPairExchange,
  SHORT_CODE_MAX_FAILURES,
  // Exposed for unit testing the hand-rolled RFC 6455 frame codec. These are
  // pure with respect to the (test-supplied) client object; consumeFrames /
  // dispatchFrame only read/write client.buf, client.alive, and client.socket.
  encodeFrame,
  consumeFrames,
  // Exposed for unit testing the failed-pairing-attempt counter (needs only
  // a socket-shaped object with .remoteAddress, no real server/port).
  recordFailedAttempt
};
