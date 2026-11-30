
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const companion = require('../companion');

// These integration cases exercise one process-wide companion singleton.
// Node may schedule top-level tests concurrently, so explicitly serialize
// ownership of that listener instead of allowing tests to stop each other.
let integrationQueue = Promise.resolve();
function serialTest(name, run) {
  test(name, async (t) => {
    const previous = integrationQueue;
    let release;
    integrationQueue = new Promise(resolve => { release = resolve; });
    await previous;
    try {
      return await run(t);
    } finally {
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

serialTest('Companion integration: Token authentication', async (t) => {
  const token = 'test-token-123';
  await companion.stop();
  const port = await freePort();
  await companion.start({ token, host: '127.0.0.1', port });

  const status = companion.getStatus();
  assert.equal(status.running, true, 'Should be running with a token');
  assert.equal(status.ready, true, 'HTTP and WebSocket readiness probes should pass before start resolves');

  // 1. Valid token request (HTTP part)
  await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/?t=${token}`, { agent: false }, (res) => {
      assert.equal(res.statusCode, 200, 'Valid token should allow page access');
      res.resume();
      res.on('close', resolve);
    }).on('error', reject);
  });

  // 2. Invalid token upgrade request (WebSocket part) must be rejected before
  // the handshake with HTTP 403 so the browser can distinguish a bad token from
  // a network failure.
  await new Promise((resolve) => {
    const req = http.request({
      port,
      host: '127.0.0.1',
      headers: {
        'Connection': 'Upgrade',
        'Upgrade': 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13'
      },
      path: '/?t=wrong-token'
    });

    req.on('response', (res) => {
      assert.equal(res.statusCode, 403, 'Invalid token should return 403');
      res.resume();
      res.on('close', resolve);
    });

    req.on('upgrade', () => {
      assert.fail('Should not complete WebSocket handshake for invalid token');
    });

    req.on('error', () => {
      // Some node versions might just close the connection which is also fine
      resolve();
    });

    req.end();
  });

  await companion.stop();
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

serialTest('Companion integration: Pair-check reports stale and rotated tokens', async () => {
  const originalToken = 'original-token';
  const rotatedToken = 'rotated-token';
  const port = await freePort();

  await companion.stop();
  await companion.start({ token: originalToken, host: '127.0.0.1', port });

  const valid = await getResponse(`http://127.0.0.1:${port}/pair-check?t=${originalToken}`);
  assert.equal(valid.statusCode, 204, 'Current pairing token should pass preflight');
  assert.equal(valid.headers['cache-control'], 'no-store', 'Pairing decisions must never be cached');

  const missing = await getResponse(`http://127.0.0.1:${port}/pair-check`);
  assert.equal(missing.statusCode, 403, 'Missing token should be rejected');

  const stale = await getResponse(`http://127.0.0.1:${port}/pair-check?t=stale-token`);
  assert.equal(stale.statusCode, 403, 'Stale token should be reported as expired');

  await companion.stop();
  await companion.start({ token: rotatedToken, host: '127.0.0.1', port });

  const revoked = await getResponse(`http://127.0.0.1:${port}/pair-check?t=${originalToken}`);
  assert.equal(revoked.statusCode, 403, 'Rotating the token should revoke the previous token');

  const replacement = await getResponse(`http://127.0.0.1:${port}/pair-check?t=${rotatedToken}`);
  assert.equal(replacement.statusCode, 204, 'Rotated token should pass preflight');

  await companion.stop();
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

function postJson(url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(url, {
      method: 'POST',
      agent: false,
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

serialTest('Companion integration: POST /pair-short exchanges valid code, locks after 5 misses, and preserves full-token pairing', async () => {
  const tokenA = 'a1b2c3d4e5f60718293a4b5c6d7e8f901122334455667788';
  const tokenB = '0f1e2d3c4b5a69788796a5b4c3d2e1f00123456789abcdef';
  const port = await freePort();

  await companion.stop();
  try {
    await companion.start({ token: tokenA, host: '127.0.0.1', port });

    const getRejected = await getResponse(`http://127.0.0.1:${port}/pair-short?code=A1B2C3`);
    assert.equal(getRejected.statusCode, 405, 'GET /pair-short must be rejected');

    const crossOrigin = await postJson(
      `http://127.0.0.1:${port}/pair-short`,
      { code: 'A1B2C3' },
      { Origin: 'http://evil.example:9999' }
    );
    assert.equal(crossOrigin.statusCode, 403, 'Cross-origin short-code exchange must be rejected');

    const valid = await postJson(
      `http://127.0.0.1:${port}/pair-short`,
      { code: ' a1b2c3 ' },
      { Origin: `http://127.0.0.1:${port}` }
    );
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.headers['cache-control'], 'no-store');
    assert.equal(valid.headers['x-content-type-options'], 'nosniff');
    assert.equal(valid.json?.ok, true);
    assert.equal(valid.json?.token, tokenA);

    const preflight = await getResponse(`http://127.0.0.1:${port}/pair-check?t=${valid.json.token}`);
    assert.equal(preflight.statusCode, 204, 'Exchanged token must pass /pair-check');

    const oversized = await postJson(`http://127.0.0.1:${port}/pair-short`, 'x'.repeat(600));
    assert.equal(oversized.statusCode, 413);

    const beforeAttempts = companion.getStatus().failedAttempts;
    for (let i = 0; i < companion.SHORT_CODE_MAX_FAILURES; i++) {
      const miss = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: '000000' });
      assert.equal(miss.statusCode, 403, `Attempt ${i + 1} should return 403`);
      assert.equal(miss.json?.locked, i === companion.SHORT_CODE_MAX_FAILURES - 1);
    }
    assert.equal(
      companion.getStatus().failedAttempts,
      beforeAttempts + companion.SHORT_CODE_MAX_FAILURES,
      'Failed short-code guesses must surface in desktop failedAttempts'
    );

    const locked = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: 'A1B2C3' });
    assert.equal(locked.statusCode, 429, 'Locked out short-code guesses must refuse even the valid code');
    assert.equal(locked.json?.error, 'SHORT_CODE_LOCKED');

    const fullStillWorks = await getResponse(`http://127.0.0.1:${port}/pair-check?t=${tokenA}`);
    assert.equal(fullStillWorks.statusCode, 204, 'Short-code lockout must never break full 48-char QR/link token pairing');

    // Token regeneration restarts the companion listener and clears short-code lockout.
    await companion.stop();
    await companion.start({ token: tokenB, host: '127.0.0.1', port });
    const afterRegen = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: '0F1E2D' });
    assert.equal(afterRegen.statusCode, 200);
    assert.equal(afterRegen.json?.token, tokenB);
  } finally {
    await companion.stop();
  }
});

serialTest('Companion integration: POST /pair-short rejects malformed/non-string inputs with 400 and still accepts valid code after', async () => {
  const token = 'a1b2c3d4e5f60718293a4b5c6d7e8f901122334455667788';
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

    const validAfter = await postJson(`http://127.0.0.1:${port}/pair-short`, { code: 'a1b2c3' });
    assert.equal(validAfter.statusCode, 200);
    assert.equal(validAfter.json?.ok, true);
    assert.equal(validAfter.json?.token, token);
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
