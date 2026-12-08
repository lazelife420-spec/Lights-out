
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const companion = require('../companion');
const remoteControl = require('../remoteControl');
const { connectPhone, closePhone } = require('../test-support/companionPhone');

// These integration cases exercise one process-wide companion singleton.
// Node may schedule top-level tests concurrently, so explicitly serialize
// ownership of that listener instead of allowing tests to stop each other.
let integrationQueue = Promise.resolve();
let phase = '';
function serialTest(name, run) {
  test(name, async (t) => {
    const previous = integrationQueue;
    let release;
    integrationQueue = new Promise(resolve => { release = resolve; });
    await previous;
    // A ref'd guard: if a step ever waits on something that holds no event
    // loop handle, fail with the step name instead of a silent cancellation.
    phase = 'start';
    let guard;
    const timeout = new Promise((_, reject) => {
      guard = setTimeout(() => reject(new Error(`timed out during: ${phase}`)), 20000);
    });
    try {
      return await Promise.race([run(t), timeout]);
    } finally {
      clearTimeout(guard);
      release();
    }
  });
}

// Pick a free ephemeral port so the suite is portable across hosts where the
// app's production port (58732) may be reserved by the OS (e.g. Windows
// Hyper-V/WinNAT exclusions).
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });
}

function getResponse(url) {
  return new Promise((resolve, reject) => {
    http.get(url, { agent: false }, (res) => {
      const result = { statusCode: res.statusCode, headers: res.headers };
      res.resume();
      res.on('end', () => resolve(result));
    }).on('error', reject);
  });
}

serialTest('Companion integration: Off mode (no listener)', async (t) => {
  await companion.stop();
  await companion.start({ token: '', host: '127.0.0.1' });

  const status = companion.getStatus();
  assert.equal(status.running, false, 'Should not be running without a token');
  await companion.stop();
});

function rawUpgrade(port, path, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({
      port,
      host: '127.0.0.1',
      path,
      agent: false,
      timeout: 5000,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
        ...headers
      }
    });
    req.on('response', (res) => { res.resume(); resolve({ statusCode: res.statusCode }); });
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve({ statusCode: res.statusCode }); });
    req.on('timeout', () => { req.destroy(); resolve({ statusCode: -1 }); });
    req.on('error', () => resolve({ statusCode: 0 }));
    req.end();
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

serialTest('Companion integration: a phone proves the derived key by answering a challenge', async () => {
  const token = remoteControl.generateToken();
  const phoneKey = remoteControl.derivePhoneKey(token);
  await companion.stop();
  const port = await freePort();
  try {
    await companion.start({ token, host: '127.0.0.1', port });
    const status = companion.getStatus();
    assert.equal(status.running, true, 'Should be running with a token');
    assert.equal(status.ready, true, 'HTTP and WebSocket readiness probes should pass before start resolves');

    // The page itself is served without any secret.
    const page = await getResponse(`http://127.0.0.1:${port}/`);
    assert.equal(page.statusCode, 200);

    const phone = await connectPhone(port, phoneKey);
    assert.equal(phone.ok, true, 'the right key gets a hello');
    assert.match(phone.challenge.nonce, /^[0-9a-f]{64}$/);
    assert.equal(phone.challenge.auth, 'hmac-sha256-v1');
    assert.equal(phone.messages[0].type, 'challenge', 'the challenge comes before anything else');
    assert.ok(phone.hello.capabilities.includes('challenge-auth'));
    await wait(50);
    assert.equal(companion.getStatus().clients, 1, 'an authenticated phone counts as connected');
    closePhone(phone);
  } finally {
    await companion.stop();
  }
});

serialTest('Companion integration: wrong key, master token, replayed answer and early commands are refused with 1008', async () => {
  const token = remoteControl.generateToken();
  const phoneKey = remoteControl.derivePhoneKey(token);
  await companion.stop();
  const port = await freePort();
  try {
    await companion.start({ token, host: '127.0.0.1', port });
    const before = companion.getStatus().failedAttempts;

    const wrong = await connectPhone(port, remoteControl.derivePhoneKey(remoteControl.generateToken()));
    assert.equal(wrong.ok, false);
    assert.equal(wrong.closeCode, 1008);
    assert.equal(wrong.messages.some(m => m.type === 'hello' || m.type === 'state'), false, 'nothing is shared before proof');

    // The master token is not the phone key.
    const master = await connectPhone(port, token);
    assert.equal(master.closeCode, 1008);

    // A captured answer to one challenge is useless for the next.
    const first = await connectPhone(port, phoneKey);
    assert.equal(first.ok, true);
    const capturedProof = remoteControl.phoneAuthProof(phoneKey, first.challenge.nonce);
    closePhone(first);
    const replay = await connectPhone(port, phoneKey, { proofFor: () => capturedProof });
    assert.equal(replay.ok, false);
    assert.equal(replay.closeCode, 1008, 'a replayed answer is refused');

    // A command sent before the answer is read as a wrong answer.
    const early = await connectPhone(port, phoneKey, {
      proofFor: () => null,
      beforeAuth: (ws) => ws.send(JSON.stringify({ action: 'cancel' }))
    });
    assert.equal(early.closeCode, 1008);

    assert.ok(companion.getStatus().failedAttempts >= before + 4, 'failures are visible on the desktop');
    await wait(50);
    assert.equal(companion.getStatus().clients, 0);
  } finally {
    await companion.stop();
  }
});

serialTest('Companion integration: a secret in the upgrade URL is refused and flags an old link', async () => {
  const token = remoteControl.generateToken();
  phase = 'stop before';
  await companion.stop();
  phase = 'free port';
  const port = await freePort();
  try {
    phase = 'start companion';
    await companion.start({ token, host: '127.0.0.1', port });
    assert.equal(companion.getStatus().legacyLinkSeen, false);
    phase = 'legacy upgrade';
    const legacy = await rawUpgrade(port, `/?t=${token}`);
    assert.equal(legacy.statusCode, 403, 'the old ?t= upgrade is refused even with the right token');
    assert.equal(companion.getStatus().legacyLinkSeen, true, 'the desktop can tell the owner a phone uses the old link');

    phase = 'bare upgrade';
    const bare = await rawUpgrade(port, '/');
    assert.equal(bare.statusCode, 101, 'a bare upgrade proceeds to the challenge');
  } finally {
    await companion.stop();
  }
});

serialTest('Companion integration: a silent socket is closed after the auth timeout', async () => {
  const token = remoteControl.generateToken();
  await companion.stop();
  const port = await freePort();
  try {
    await companion.start({ token, host: '127.0.0.1', port });
    assert.equal(companion.AUTH_TIMEOUT_MS, 10000);
    // Do not wait 10 s here: just prove an unanswered socket is never counted.
    const silent = await connectPhone(port, '', { proofFor: () => null, timeoutMs: 300 });
    assert.equal(silent.timedOut, true);
    assert.equal(companion.getStatus().clients, 0, 'an unanswered socket is not a connected phone');
    closePhone(silent);
  } finally {
    await companion.stop();
  }
});

serialTest('Companion integration: occupied port reports a truthful bind failure', async () => {
  await companion.stop();
  const blocker = http.createServer((req, res) => res.end('occupied'));
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(0, '127.0.0.1', resolve);
  });
  const port = blocker.address().port;

  try {
    const status = await companion.start({ token: 'bind-failure-token', host: '127.0.0.1', port });
    assert.equal(status.failed, true);
    assert.equal(status.ready, false);
    assert.equal(status.running, false);
    assert.equal(status.errorCode, 'EADDRINUSE');
    assert.match(status.errorMessage, /EADDRINUSE|address already in use/i);
  } finally {
    await companion.stop();
    await new Promise(resolve => blocker.close(resolve));
  }
});

serialTest('Companion integration: regenerating the token revokes the old phone key', async () => {
  const originalToken = remoteControl.generateToken();
  const rotatedToken = remoteControl.generateToken();
  const port = await freePort();

  await companion.stop();
  try {
    await companion.start({ token: originalToken, host: '127.0.0.1', port });
    const preflight = await getResponse(`http://127.0.0.1:${port}/pair-check`);
    assert.equal(preflight.statusCode, 204, 'pair-check is a plain reachability preflight');
    assert.equal(preflight.headers['cache-control'], 'no-store', 'Pairing decisions must never be cached');
    const legacy = await getResponse(`http://127.0.0.1:${port}/pair-check?t=${originalToken}`);
    assert.equal(legacy.statusCode, 403, 'an old page that still sends ?t= goes to its re-pair screen');

    const before = await connectPhone(port, remoteControl.derivePhoneKey(originalToken));
    assert.equal(before.ok, true);
    closePhone(before);

    await companion.stop();
    await companion.start({ token: rotatedToken, host: '127.0.0.1', port });

    const revoked = await connectPhone(port, remoteControl.derivePhoneKey(originalToken));
    assert.equal(revoked.closeCode, 1008, 'Rotating the token should revoke the previous phone key');
    const replacement = await connectPhone(port, remoteControl.derivePhoneKey(rotatedToken));
    assert.equal(replacement.ok, true, 'the new phone key works');
    closePhone(replacement);
  } finally {
    await companion.stop();
  }
});

serialTest('Companion integration: Host binding (Local vs LAN)', async (t) => {
  // This test only verifies the configuration in companion.js
  const token = 'test-token';
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const port = await freePort();

  // Local mode
  await companion.stop();
  await companion.start({ token, host: '127.0.0.1', port });
  await wait(100);
  assert.equal(companion.getStatus().host, '127.0.0.1');

  // LAN mode
  await companion.stop();
  await companion.start({ token, host: '0.0.0.0', port, probeHost: '127.0.0.1' });
  await wait(100);
  assert.equal(companion.getStatus().host, '0.0.0.0');

  await companion.stop();
});

for (const errorCode of ['HTTP_HEALTH_FAILED', 'PAIR_CHECK_FAILED', 'WEBSOCKET_UPGRADE_FAILED']) {
  serialTest(`Companion integration: ${errorCode} blocks readiness`, async () => {
    const port = await freePort();
    const status = await companion.start({
      token: 'readiness-failure-token',
      host: '127.0.0.1',
      port,
      readinessProbe: async () => {
        const error = new Error(`controlled ${errorCode}`);
        error.code = errorCode;
        throw error;
      }
    });
    assert.equal(status.running, false);
    assert.equal(status.ready, false);
    assert.equal(status.failed, true);
    assert.equal(status.errorCode, errorCode);
    await companion.stop();
  });
}

serialTest('Companion integration: repeated token-rotation restarts release the same port', async () => {
  const port = await freePort();
  for (let i = 0; i < 5; i++) {
    await companion.stop();
    const status = await companion.start({ token: `rotation-${i}`, host: '127.0.0.1', port });
    assert.equal(status.ready, true);
    assert.notEqual(status.errorCode, 'EADDRINUSE');
  }
  await companion.stop();
});

test('Companion integration: sendToClient encodes a text frame for a client', () => {
  const writes = [];
  const mockClient = { alive: true, socket: { write: (buf) => { writes.push(buf); return true; } } };

  const result = companion.sendToClient(mockClient, { type: 'nightModes', modes: [{ id: 'quick-sleep' }] });
  assert.equal(result, true, 'sendToClient should return true on success');
  assert.equal(writes.length, 1, 'sendToClient should write one WebSocket frame');

  const frame = writes[0];
  assert.ok(Buffer.isBuffer(frame), 'frame should be a Buffer');
  // FIN=1, opcode=1 (text)
  assert.equal((frame[0] & 0x80) !== 0, true, 'FIN must be set');
  assert.equal((frame[0] & 0x0f), 0x01, 'opcode must be text');
  // Mask bit must be 0 for server->client frames.
  assert.equal((frame[1] & 0x80), 0, 'server frames must be unmasked');
  const len = frame[1] & 0x7f;
  let offset = 2;
  let payloadLen = len;
  if (len === 126) {
    payloadLen = frame.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    payloadLen = Number(frame.readBigUInt64BE(2));
    offset = 10;
  }
  const payload = frame.slice(offset, offset + payloadLen).toString('utf8');
  const parsed = JSON.parse(payload);
  assert.equal(parsed.type, 'nightModes');
  assert.deepEqual(parsed.modes, [{ id: 'quick-sleep' }]);
});

function postJson(url, body, headers = {}, localAddress = undefined) {
  return new Promise((resolve, reject) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(url, {
      method: 'POST',
      agent: false,
      ...(localAddress ? { localAddress } : {}),
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(raw),
        ...headers
      }
    }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ statusCode: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.write(raw);
    req.end();
  });
}

serialTest('Companion integration: POST /pair-short hands out the phone key once, for a code that is not part of any secret', async () => {
  const tokenA = remoteControl.generateToken();
  const tokenB = remoteControl.generateToken();
  const port = await freePort();

  await companion.stop();
  try {
    await companion.start({ token: tokenA, host: '127.0.0.1', port });
    const code = companion.getPairingCode().code;
    assert.match(code, /^[0-9A-F]{6}$/);
    assert.ok(companion.getPairingCode().expiresAt > Date.now());

    const getRejected = await getResponse(`http://127.0.0.1:${port}/pair-short?code=${code}`);
    assert.equal(getRejected.statusCode, 405, 'GET /pair-short must be rejected');

    const crossOrigin = await postJson(`http://127.0.0.1:${port}/pair-short`, { code }, { Origin: 'http://evil.example:9999' });
    assert.equal(crossOrigin.statusCode, 403, 'Cross-origin short-code exchange must be rejected');

    const valid = await postJson(
      `http://127.0.0.1:${port}/pair-short`,
      { code: ` ${code.toLowerCase()} ` },
      { Origin: `http://127.0.0.1:${port}` }
    );
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.headers['cache-control'], 'no-store');
    assert.equal(valid.headers['x-content-type-options'], 'nosniff');
    assert.equal(valid.json?.ok, true);
    assert.equal(valid.json?.key, remoteControl.derivePhoneKey(tokenA), 'the phone gets the derived key');
    assert.equal(valid.text.includes(tokenA), false, 'the master token is never sent');

    const phone = await connectPhone(port, valid.json.key);
    assert.equal(phone.ok, true, 'the exchanged key logs in');
    closePhone(phone);

    const reused = await postJson(`http://127.0.0.1:${port}/pair-short`, { code });
    assert.equal(reused.statusCode, 403, 'a code works for one pairing only');
    assert.notEqual(companion.getPairingCode().code, code, 'a used code is replaced');

    const oversized = await postJson(`http://127.0.0.1:${port}/pair-short`, 'x'.repeat(600));
    assert.equal(oversized.statusCode, 413);

    // Token regeneration restarts the listener with a new key and a new code.
    await companion.stop();
    await companion.start({ token: tokenB, host: '127.0.0.1', port });
    const afterRegen = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: companion.getPairingCode().code });
    assert.equal(afterRegen.statusCode, 200);
    assert.equal(afterRegen.json?.key, remoteControl.derivePhoneKey(tokenB));
  } finally {
    await companion.stop();
  }
});

serialTest('Companion integration: wrong short codes slow down that address, clear themselves, and burn the code after 10 misses', async () => {
  const token = remoteControl.generateToken();
  const port = await freePort();
  let clock = Date.now();
  await companion.stop();
  try {
    await companion.start({ token, host: '127.0.0.1', port, now: () => clock });
    const code = companion.getPairingCode().code;
    const wrong = code === '000000' ? '111111' : '000000';
    const beforeAttempts = companion.getStatus().failedAttempts;

    for (let i = 1; i < companion.SHORT_CODE_BACKOFF_AFTER; i++) {
      const miss = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: wrong });
      assert.equal(miss.statusCode, 403);
      assert.equal(miss.json?.retryAfterSeconds, undefined, 'the first misses carry no wait');
    }
    const third = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: wrong });
    assert.equal(third.statusCode, 403);
    assert.equal(third.json?.retryAfterSeconds, 30);

    const waiting = await postJson(`http://127.0.0.1:${port}/pair-short`, { code });
    assert.equal(waiting.statusCode, 429, 'during the wait even the right code is refused for this address');
    assert.equal(waiting.json?.error, 'SHORT_CODE_BACKOFF');
    assert.equal(waiting.json?.retryAfterSeconds, 30);

    clock += 30_000;
    const afterWait = await postJson(`http://127.0.0.1:${port}/pair-short`, { code });
    assert.equal(afterWait.statusCode, 200, 'the wait clears itself; no restart or regenerate needed');
    assert.ok(companion.getStatus().failedAttempts >= beforeAttempts + 4, 'failed guesses still show on the desktop');

    // Ten misses against one code replace that code, even when they come
    // from different addresses that each stay under their own wait.
    const target = companion.getPairingCode().code;
    const miss = target === '000000' ? '111111' : '000000';
    let sent = 0;
    for (let i = 0; i < companion.SHORT_CODE_MAX_FAILURES; i++) {
      const res = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: miss }, {}, `127.0.0.${10 + (i % 5)}`).catch(() => null);
      if (res) sent++;
    }
    if (sent === companion.SHORT_CODE_MAX_FAILURES) {
      assert.notEqual(companion.getPairingCode().code, target, 'a code that collected 10 wrong guesses is replaced');
    }

    // An expired code is replaced too.
    const beforeExpiry = companion.getPairingCode().code;
    clock += companion.SHORT_CODE_TTL_MS;
    assert.notEqual(companion.getPairingCode().code, beforeExpiry, 'codes expire after 10 minutes');
  } finally {
    await companion.stop();
  }
});

serialTest('Companion integration: POST /pair-short rejects malformed/non-string inputs with 400 and still accepts valid code after', async () => {
  const token = remoteControl.generateToken();
  const port = await freePort();

  await companion.stop();
  try {
    await companion.start({ token, host: '127.0.0.1', port });
    const beforeAttempts = companion.getStatus().failedAttempts;

    const malformedBodies = [
      '{"code":{"toString":null}}',
      '{"code":["a1b2c3"]}',
      '{"code":null}',
      '{"code":123456}',
      '{}',
      '{not-json'
    ];
    for (const raw of malformedBodies) {
      const res = await postJson(`http://127.0.0.1:${port}/pair-short`, raw);
      assert.equal(res.statusCode, 400, `Expected controlled 400 for body ${raw}`);
      assert.equal(res.json?.ok, false);
      assert.equal(res.json?.error, 'INVALID_REQUEST');
    }

    assert.equal(
      companion.getStatus().failedAttempts,
      beforeAttempts,
      'Malformed 400 requests must not consume attempts or poison subsequent valid pairing'
    );

    const validAfter = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: companion.getPairingCode().code.toLowerCase() });
    assert.equal(validAfter.statusCode, 200);
    assert.equal(validAfter.json?.ok, true);
    assert.equal(validAfter.json?.key, remoteControl.derivePhoneKey(token));
  } finally {
    await companion.stop();
  }
});

test('Companion integration: sendToClient marks client dead on socket write error', () => {
  const mockClient = { alive: true, socket: { write: () => { throw new Error('boom'); } } };
  const result = companion.sendToClient(mockClient, { type: 'nightModes', modes: [] });
  assert.equal(result, false, 'sendToClient should return false on error');
  assert.equal(mockClient.alive, false, 'client should be marked dead after write error');
});

serialTest('Companion integration: stop() does not wait on a refused socket whose peer stays open', async () => {
  const token = remoteControl.generateToken();
  await companion.stop();
  const port = await freePort();
  await companion.start({ token, host: '127.0.0.1', port });
  // A raw client that is refused (bad answer) but never closes its own side.
  const peer = await new Promise((resolve, reject) => {
    const req = http.request({
      port, host: '127.0.0.1', path: '/', agent: false,
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' }
    });
    req.on('upgrade', (_res, socket) => resolve(socket));
    req.on('error', reject);
    req.end();
  });
  peer.on('error', () => {});
  const payload = Buffer.from(JSON.stringify({ type: 'auth', proof: '0'.repeat(64) }));
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
  peer.write(Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]));
  await wait(100);
  const started = Date.now();
  await companion.stop();
  assert.ok(Date.now() - started < 500, `stop took ${Date.now() - started} ms`);
  peer.destroy();
});
