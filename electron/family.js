// Family mode: LAN-based remote control of multiple Lights Out instances.
// Uses UDP broadcast for discovery and WebSocket for commands.

const dgram = require('dgram');
const http = require('http');
const net = require('net');
const { EventEmitter } = require('events');
const remoteControl = require('./remoteControl');
const { isPrivateOrLocal } = require('./capabilityTruth');

const DISCOVERY_PORT = 58733;
const COMMAND_PORT = 58734;
const BROADCAST_INTERVAL = 10000; // 10s beacon
const FAMILY_MAGIC = 'LIGHTSOUT_FAMILY_V1';
// Commands must be signed with the family key (HMAC over timestamp, nonce
// and body; see remoteControl.signFamilyCommand). A raw secret in a header or
// body is never accepted: it would be replayable by anyone who saw it once.
const COMMAND_MAX_SKEW_MS = 60 * 1000;
const NONCE_CACHE_MAX = 2048;
const FAILURE_BACKOFF_AFTER = 5;
const FAILURE_WINDOW_MS = 10 * 60 * 1000;
const FAILURE_BACKOFF_MS = 60 * 1000;
const MAX_KNOWN_PEERS = 64;
const LOCAL_IP_CACHE_MS = 5000;

let discoverySocket = null;
let beaconTimer = null;
let familyKey = ''; // derived from the master pairing secret; signs every command
const seenNonces = new Map(); // nonce -> expiresAt
const commandFailures = new Map(); // address -> { failures, firstAt, blockedUntil }
let cachedLocalIps = [];
let cachedLocalIpsAt = 0;
const emitter = new EventEmitter();
const knownPeers = new Map(); // ip -> { ip, port, lastSeen }

// ─────────────────────────────────────────────────────────────────────────────
// Discovery: broadcast presence on LAN and listen for other instances.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_LABEL_LEN = 64; // cap untrusted peer names from the LAN

// Parse a discovery beacon received over UDP. Pure so it can be unit-tested
// without opening a socket. `data` is the raw datagram, `senderIp` the source
// address, `localIps` the set of our own addresses (to skip our own beacons).
// Returns a normalized { ip, name } peer or null if the datagram should be
// ignored. The name comes from an untrusted sender, so it is stripped of
// control characters and length-capped before we keep it.
function parseDiscoveryBeacon(data, senderIp, localIps = []) {
  const str = Buffer.isBuffer(data) ? data.toString() : String(data || '');
  if (!str.startsWith(FAMILY_MAGIC)) return null;
  const parts = str.split('|');
  if (parts.length < 2) return null;
  if (!senderIp || localIps.includes(senderIp)) return null;

  const rawLabel = parts[1] || '';
  const label = rawLabel.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, MAX_LABEL_LEN);
  return { ip: senderIp, name: label || senderIp };
}

function startDiscovery(peerName) {
  if (discoverySocket) return;
  const name = peerName || require('os').hostname();

  discoverySocket = dgram.createSocket('udp4');
  discoverySocket.bind(DISCOVERY_PORT, () => {
    discoverySocket.setBroadcast(true);

    // Periodically broadcast presence.
    const msg = Buffer.from(`${FAMILY_MAGIC}|${name}|${DISCOVERY_PORT}`);
    beaconTimer = setInterval(() => {
      try {
        discoverySocket.send(msg, 0, msg.length, DISCOVERY_PORT, '255.255.255.255');
      } catch { /* socket may be closed */ }
    }, BROADCAST_INTERVAL);
    beaconTimer.unref?.();

    // Also send immediately.
    try {
      discoverySocket.send(msg, 0, msg.length, DISCOVERY_PORT, '255.255.255.255');
    } catch {}
  });

  discoverySocket.on('message', (data, rinfo) => {
    const now = Date.now();
    if (now - cachedLocalIpsAt > LOCAL_IP_CACHE_MS) {
      cachedLocalIps = getLocalIPs();
      cachedLocalIpsAt = now;
    }
    const peer = parseDiscoveryBeacon(data, rinfo.address, cachedLocalIps);
    if (!peer || !isPrivateOrLocal(peer.ip)) return;
    if (!knownPeers.has(peer.ip) && knownPeers.size >= MAX_KNOWN_PEERS) {
      // Evict expired entries first; if still full, drop oldest peer.
      for (const [ip, entry] of knownPeers) {
        if (now - entry.lastSeen > 30000) knownPeers.delete(ip);
      }
      if (knownPeers.size >= MAX_KNOWN_PEERS) {
        const oldestKey = knownPeers.keys().next().value;
        if (oldestKey) knownPeers.delete(oldestKey);
      }
    }
    knownPeers.set(peer.ip, { ip: peer.ip, name: peer.name, lastSeen: now });
    emitter.emit('peer-found', { ip: peer.ip, name: peer.name });
  });

  discoverySocket.on('error', () => {
    stopDiscovery();
  });
}

function stopDiscovery() {
  if (beaconTimer) { clearInterval(beaconTimer); beaconTimer = null; }
  if (discoverySocket) {
    try { discoverySocket.close(); } catch {}
    discoverySocket = null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Remote commands: send timer actions to a peer via HTTP.
// ─────────────────────────────────────────────────────────────────────────────

// A peer's answer is untrusted LAN data. Only these fields are kept, as short
// strings, so a misbehaving peer can never inject anything else.
const MAX_ANSWER_FIELD = 160;
function answerField(value) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').slice(0, MAX_ANSWER_FIELD) : '';
}

// Turn the peer's HTTP answer into a truthful outcome. Success is reported
// ONLY for a 2xx answer whose JSON body says success:true. A non-2xx status,
// an empty body or non-JSON never becomes a success.
function interpretCommandAnswer(statusCode, body) {
  const status = Number(statusCode) || 0;
  const ok2xx = status >= 200 && status < 300;
  let parsed = null;
  try { parsed = JSON.parse(body); } catch { parsed = null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { success: false, statusCode: status, error: ok2xx ? 'bad response' : `HTTP ${status}` };
  }
  const code = answerField(parsed.code);
  const error = answerField(parsed.error);
  if (ok2xx && parsed.success === true) {
    return { success: true, statusCode: status, ...(code ? { code } : {}) };
  }
  return {
    success: false,
    statusCode: status,
    ...(code ? { code } : {}),
    error: error || (ok2xx ? 'bad response' : `HTTP ${status}`)
  };
}

// Only an address that announced itself on this network (and has not expired)
// may receive a command carrying the pairing token.
function isKnownPeer(ip) {
  if (typeof ip !== 'string' || !ip) return false;
  return getPeers().some(peer => peer.ip === ip);
}

function sendRemoteCommand(peerIp, command, payload = {}) {
  return new Promise((resolve, reject) => {
    const targetIp = String(peerIp || '').trim();
    if (!targetIp || net.isIP(targetIp) === 0 || !isPrivateOrLocal(targetIp)) {
      reject(new Error('Refused remote family command to non-local peer address'));
      return;
    }
    const data = JSON.stringify({ command, ...payload });
    const options = {
      hostname: targetIp,
      port: COMMAND_PORT, // Family command port (separate from PWA)
      path: '/command',
      method: 'POST',
      // Never send this PC's own key or a signature made with it: a
      // peer is only "known" because it broadcast an unauthenticated beacon.
      // Sending it would hand phone-level control of this PC to any LAN device
      // that announces itself. PC-to-PC pairing does not exist yet.
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      },
      // One fresh connection per command: a pooled keep-alive socket to a peer
      // that restarted would fail with a reset instead of reaching it.
      agent: false,
      timeout: 5000
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => {
        body += chunk;
        // A real answer is a few dozen bytes; never buffer an unbounded body.
        if (body.length > 8192) {
          res.destroy();
          resolve({ success: false, statusCode: res.statusCode || 0, error: 'bad response' });
        }
      });
      res.on('end', () => resolve(interpretCommandAnswer(res.statusCode, body)));
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.write(data);
    req.end();
  });
}

// Controlling another PC needs a secret both PCs share. Each PC only has its
// own random phone-pairing token (never exported, imported or shown in full),
// so no peer could ever accept a command, and the old path leaked that token
// to whichever LAN device claimed to be a peer. Until real PC-to-PC pairing
// exists, every outbound command is refused here, before any network traffic.
const PAIRING_REQUIRED = Object.freeze({ success: false, code: 'PAIRING_REQUIRED', error: 'pairing required' });

async function remoteStart() {
  return { ...PAIRING_REQUIRED };
}

async function remotePause() {
  return { ...PAIRING_REQUIRED };
}

async function remoteResume() {
  return { ...PAIRING_REQUIRED };
}

async function remoteCancel() {
  return { ...PAIRING_REQUIRED };
}

async function remoteSnooze() {
  return { ...PAIRING_REQUIRED };
}

// ─────────────────────────────────────────────────────────────────────────────
// Family command server: receives commands from other instances.
// Runs on port 58734, separate from the companion PWA server.
// ─────────────────────────────────────────────────────────────────────────────

let commandServer = null;

function reject(res, httpStatus, error, code) {
  res.writeHead(httpStatus, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, error, ...(code ? { code } : {}) }));
}

// onCommand receives ONLY sanitized, validated commands. The handler enforces
// the signature, freshness, replay and command checks before anything is
// dispatched.
// onCommand must return a truthful outcome object ({success, code, error,
// httpStatus}); a falsy return is reported as success for backward compat.
function startCommandServer(onCommand, bindHost = '0.0.0.0') {
  if (commandServer) return;
  commandServer = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/command') {
      res.writeHead(404);
      res.end();
      return;
    }

    // Cap body size to avoid abuse.
    let body = '';
    let tooBig = false;
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 4096) { tooBig = true; req.destroy(); }
    });
    req.on('end', () => {
      if (tooBig) return;

      // 1. Authenticate: signed with the family key, fresh, never seen before.
      const address = String(req.socket && req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      const at = Date.now();
      if (isAddressBlocked(address, at)) return reject(res, 429, 'too many failed attempts', 'BACKOFF');
      const verdict = remoteControl.verifyFamilyCommand(familyKey, req.headers, body, {
        now: at,
        maxSkewMs: COMMAND_MAX_SKEW_MS,
        seenNonce: (nonce) => nonceSeen(nonce, at)
      });
      if (!verdict.ok) {
        recordCommandFailure(address, at);
        return reject(res, 401, 'unauthorized', verdict.error.toUpperCase());
      }
      rememberNonce(verdict.nonce, at);
      commandFailures.delete(address);

      let parsed;
      try { parsed = JSON.parse(body); } catch { return reject(res, 400, 'invalid json'); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return reject(res, 400, 'invalid json');
      }

      // 2. Validate + sanitize the command.
      const result = remoteControl.validateCommand(parsed);
      if (!result.ok) return reject(res, 400, result.error);

      // 3. Dispatch and report the REAL outcome — never unconditional success.
      const outcome = onCommand(result.command);
      if (outcome && outcome.success === false) {
        return reject(res, outcome.httpStatus || 409, outcome.error || outcome.code || 'rejected', outcome.code);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, code: (outcome && outcome.code) || 'OK' }));
    });
  });

  // Degrade gracefully if the port is taken instead of crashing the main process.
  commandServer.on('error', (err) => {
    commandServer = null;
    if (err && err.code === 'EADDRINUSE') {
      console.warn(`Family command port ${COMMAND_PORT} already in use - family remote disabled for this instance.`);
    } else {
      console.warn(`Family command server error: ${err && (err.message || err.code)}`);
    }
  });

  // Bind the selected LAN interface only — the same address the companion
  // advertises — rather than every interface on the host.
  commandServer.listen(COMMAND_PORT, bindHost, () => {
    console.log(`Family command server listening on ${bindHost}:${COMMAND_PORT}`);
  });
}

function nonceSeen(nonce, at) {
  const expiresAt = seenNonces.get(nonce);
  return Boolean(expiresAt && expiresAt > at);
}

function rememberNonce(nonce, at) {
  for (const [key, expiresAt] of seenNonces) {
    if (expiresAt <= at) seenNonces.delete(key);
  }
  // Anything older than twice the skew is refused as stale anyway.
  seenNonces.set(nonce, at + 2 * COMMAND_MAX_SKEW_MS);
  while (seenNonces.size > NONCE_CACHE_MAX) seenNonces.delete(seenNonces.keys().next().value);
}

function isAddressBlocked(address, at) {
  const entry = commandFailures.get(address);
  return Boolean(entry && entry.blockedUntil > at);
}

// Failures are counted per address and clear themselves, so one device can't
// lock out another and nothing needs a restart.
function recordCommandFailure(address, at) {
  let entry = commandFailures.get(address);
  if (!entry || at - entry.firstAt > FAILURE_WINDOW_MS) entry = { failures: 0, firstAt: at, blockedUntil: 0 };
  entry.failures += 1;
  if (entry.failures >= FAILURE_BACKOFF_AFTER) entry.blockedUntil = at + FAILURE_BACKOFF_MS;
  commandFailures.set(address, entry);
  if (commandFailures.size > 256) commandFailures.delete(commandFailures.keys().next().value);
}

function stopCommandServer() {
  if (commandServer) {
    try {
      if (typeof commandServer.closeAllConnections === 'function') commandServer.closeAllConnections();
      commandServer.close();
    } catch {}
    commandServer = null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Lifecycle: nothing binds unless explicitly enabled with a family key.
// ─────────────────────────────────────────────────────────────────────────────

function start(opts, onCommand) {
  if (!opts || !opts.enabled || !opts.familyKey) return false;
  familyKey = String(opts.familyKey);
  seenNonces.clear();
  commandFailures.clear();
  startDiscovery(opts.peerName);
  startCommandServer(onCommand, opts.bindHost || '127.0.0.1');
  return true;
}

function stop() {
  stopDiscovery();
  stopCommandServer();
  knownPeers.clear();
  familyKey = '';
  seenNonces.clear();
  commandFailures.clear();
}

function isRunning() {
  return !!(commandServer || discoverySocket);
}

// ─────────────────────────────────────────────────────────────────────────────
// Peer management
// ─────────────────────────────────────────────────────────────────────────────

function getPeers() {
  // Expire peers not seen in 30s.
  const now = Date.now();
  for (const [ip, peer] of knownPeers) {
    if (now - peer.lastSeen > 30000) knownPeers.delete(ip);
  }
  return [...knownPeers.values()];
}

// Pure helper exposed for unit testing. Filters out loopback, link-local, and
// obvious virtual adapters, then ranks private LAN ranges.
function filterAndRankLocalIPs(interfaces) {
  const candidates = [];
  const virtualKeywords = /vEthernet|Virtual|VMware|VirtualBox|Hyper-V|WSL|Docker|Tailscale|ZeroTier|hamachi/i;

  function rank(ip) {
    if (ip.startsWith('192.168.')) return 300;
    if (ip.startsWith('10.')) return 200;
    const parts = ip.split('.').map(Number);
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return 100;
    return 0;
  }

  for (const name of Object.keys(interfaces)) {
    if (virtualKeywords.test(name)) continue;
    for (const iface of interfaces[name]) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      const ip = iface.address;
      if (ip.startsWith('127.')) continue;
      if (ip.startsWith('169.254.')) continue;
      candidates.push({ ip, name, score: rank(ip) });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

// Logged only when the choice changes: remote-control status polls call this
// every couple of seconds, even with Phone Companion off.
let lastLoggedLanChoice = null;

function getLocalIPs() {
  const os = require('os');
  const candidates = filterAndRankLocalIPs(os.networkInterfaces());
  const choice = candidates.length ? `${candidates[0].ip} (${candidates[0].name})` : null;
  if (choice && choice !== lastLoggedLanChoice) console.log(`Selected LAN IP: ${choice}`);
  lastLoggedLanChoice = choice;
  return candidates.map((c) => c.ip);
}

// ─────────────────────────────────────────────────────────────────────────────────
// Exports
// ─────────────────────────────────────────────────────────────────────────────

module.exports = {
  start,
  stop,
  isRunning,
  startDiscovery,
  stopDiscovery,
  startCommandServer,
  stopCommandServer,
  getPeers,
  isKnownPeer,
  getLocalIPs,
  sendRemoteCommand,
  interpretCommandAnswer,
  remoteStart,
  remotePause,
  remoteResume,
  remoteCancel,
  remoteSnooze,
  onPeerFound: (callback) => emitter.on('peer-found', callback),
  // Exposed for unit testing the untrusted-beacon parser.
  parseDiscoveryBeacon,
  FAMILY_MAGIC,
  MAX_LABEL_LEN,
  filterAndRankLocalIPs,
  COMMAND_MAX_SKEW_MS,
  FAILURE_BACKOFF_AFTER
};
