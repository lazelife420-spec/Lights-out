// Companion Easy Connect integration smoke test.
// Starts the real HTTP + WebSocket companion bridge, validates the connection
// contract, and proves token gating works end-to-end. Uses raw Node HTTP so
// the test can inspect the exact WebSocket close frame sent on bad tokens.

const http = require('http');
const net = require('net');
const companion = require('../companion');
const remoteControl = require('../remoteControl');
const { connectPhone, closePhone } = require('../test-support/companionPhone');

// The product default (companion.PWA_PORT, 58732) is not guaranteed bindable
// on every Windows machine -- Hyper-V/WinNAT dynamically reserve ranges that
// can include it. Binding port 0 asks the OS for an ephemeral port, which by
// definition falls outside any excluded range, so this is immune to that
// class of failure without needing to know the current exclusion ranges.
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${name} -> ${err.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

// Perform a raw HTTP upgrade to the companion WebSocket and return the
// handshake response plus the first close frame (if any). The server may accept
// the handshake and then immediately send a close frame for bad tokens.
function wsUpgrade({ port, host, path }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      port,
      host,
      path,
      headers: {
        'Connection': 'Upgrade',
        'Upgrade': 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13'
      }
    });

    const timer = setTimeout(() => {
      req.destroy();
      reject(new Error('upgrade timeout'));
    }, 2000);

    req.on('response', (res) => {
      clearTimeout(timer);
      resolve({ status: res.statusCode, closed: null, socket: null });
    });

    req.on('upgrade', (res, socket, head) => {
      let buf = head ? Buffer.from(head) : Buffer.alloc(0);
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const onData = (chunk) => {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        if (buf.length >= 4) {
          socket.off('data', onData);
          const opcode = buf[0] & 0x0f;
          const closeCode = buf.readUInt16BE(2);
          settle({ status: res.statusCode, opcode, closeCode, socket });
        }
      };
      // Valid connections may not send data immediately; treat a clean handshake
      // with no immediate close as a successful connection.
      const idleTimer = setTimeout(() => {
        socket.off('data', onData);
        settle({ status: res.statusCode, opcode: null, closeCode: null, socket });
      }, 300);
      socket.on('data', onData);
      socket.on('close', () => {
        clearTimeout(idleTimer);
        settle({ status: res.statusCode, opcode: null, closeCode: null, socket });
      });
      socket.on('error', (err) => {
        clearTimeout(idleTimer);
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      if (buf.length >= 4) onData(Buffer.alloc(0));
    });

    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    req.end();
  });
}

(async () => {
  try {
    // Ensure a clean state even if a previous run crashed.
    await companion.stop();
    await wait(100);

    const token = remoteControl.generateToken();
    const badToken = remoteControl.generateToken();
    const testPort = await freePort();

    await check('companion: off by default', () => {
      const status = companion.getStatus();
      assert(!status.running, 'server should not be running by default');
      assert(!status.connected, 'should not be connected by default');
      assert(status.clients === 0, 'no clients by default');
    });

    await companion.start({ token, host: '127.0.0.1', port: testPort });

    await check('companion: same-wifi starts and reports running', () => {
      const status = companion.getStatus();
      assert(status.running, 'server should be running');
      assert(status.host === '127.0.0.1', 'host should match');
      assert(!status.connected, 'no clients yet');
    });

    await check('companion: HTTP page served as inert pairing shell without token', async () => {
      const res = await httpGet(`http://127.0.0.1:${testPort}/`);
      assert(res.status === 200, `expected 200 pairing shell, got ${res.status}`);
      assert(res.body.includes('<title>Lights Out</title>'), 'page title missing (must match the manifest short_name)');
      assert(res.body.includes('pair-input'), 'pairing input missing');
    });

    await check('companion: HTTP page with invalid token still served as inert shell', async () => {
      const res = await httpGet(`http://127.0.0.1:${testPort}/?t=${badToken}`);
      assert(res.status === 200, `expected 200 pairing shell, got ${res.status}`);
      assert(res.body.includes('pair-input'), 'pairing input missing');
    });

    await check('companion: HTTP page with valid token served as inert shell', async () => {
      const res = await httpGet(`http://127.0.0.1:${testPort}/?t=${token}`);
      assert(res.status === 200, `expected 200, got ${res.status}`);
      assert(res.body.includes('pair-input'), 'pairing input missing');
    });

    const phoneKey = remoteControl.derivePhoneKey(token);
    const badKey = remoteControl.derivePhoneKey(badToken);

    await check('companion: WebSocket upgrade carries no secret and starts with a challenge', async () => {
      const result = await connectPhone(testPort, phoneKey, { proofFor: () => null, timeoutMs: 400 });
      assert(result.challenge && /^[0-9a-f]{64}$/.test(result.challenge.nonce), 'the PC must send a fresh challenge');
      assert(!result.messages.some(m => m.type === 'hello' || m.type === 'state'), 'nothing is shared before the answer');
      assert(companion.getStatus().clients === 0, 'an unanswered socket is not a connected phone');
      closePhone(result);
      await wait(100);
    });

    await check('companion: old ?t= token upgrade rejected with 403', async () => {
      const result = await wsUpgrade({ port: testPort, host: '127.0.0.1', path: `/?t=${token}` });
      assert(result.status === 403, `expected 403, got ${result.status}`);
      if (result.socket) result.socket.destroy();
    });

    await check('companion: wrong phone key is closed with 1008', async () => {
      const result = await connectPhone(testPort, badKey);
      assert(!result.ok && result.closeCode === 1008, `expected 1008, got ${JSON.stringify({ ok: result.ok, closeCode: result.closeCode })}`);
    });

    await check('companion: right phone key connects', async () => {
      const result = await connectPhone(testPort, phoneKey);
      assert(result.ok, 'the right key should get a hello');
      await wait(100);
      assert(companion.getStatus().clients === 1, 'server should record one connected client');
      closePhone(result);
      await wait(150);
    });

    await check('companion: protected action before the answer is refused', async () => {
      let received = null;
      const handler = (msg) => { received = msg; };
      companion.onMessage(handler);
      const result = await connectPhone(testPort, phoneKey, {
        proofFor: () => null,
        beforeAuth: (ws) => ws.send(JSON.stringify({ action: 'togglePause' }))
      });
      companion.offMessage(handler);
      assert(result.closeCode === 1008, `expected 1008, got ${result.closeCode}`);
      assert(received === null, 'no action may reach the control plane before the answer');
    });

    await check('companion: protected action after the answer is accepted', async () => {
      const result = await connectPhone(testPort, phoneKey);
      assert(result.ok, 'the right key should get a hello');
      let received = null;
      const handler = (msg) => { received = msg; };
      companion.onMessage(handler);
      result.ws.send(JSON.stringify({ action: 'togglePause' }));
      await wait(400);
      companion.offMessage(handler);
      assert(received && received.action === 'togglePause', 'valid action should be emitted');
      closePhone(result);
      await wait(150);
    });

    await check('companion: invalid action over valid socket is ignored', async () => {
      const result = await connectPhone(testPort, phoneKey);
      assert(result.ok, 'the right key should get a hello');
      let received = null;
      const handler = (msg) => { received = msg; };
      companion.onMessage(handler);
      result.ws.send(JSON.stringify({ action: 'forceShutdown' }));
      await wait(400);
      companion.offMessage(handler);
      assert(received === null, 'dangerous action must be ignored');
      closePhone(result);
      await wait(150);
    });

    await check('companion: Protocol V3 hello, commandAck lifecycle, duplicate replay, and conflict rejection work over live WS', async () => {
      const NodeWebSocket = globalThis.WebSocket;
      assert(typeof NodeWebSocket === 'function', 'Node WebSocket unavailable');
      companion.resetIdempotencyRegistry();

      let dispatchCount = 0;
      const handler = (msg, _client, v3Context) => {
        if (!v3Context) return;
        dispatchCount++;
        v3Context.resolve({
          status: remoteControl.ACK_STATUSES.COMPLETED,
          stateRevision: companion.getStateRevision() + 1
        });
      };
      companion.onMessage(handler);
      const phone = await connectPhone(testPort, phoneKey);
      if (!phone.ok) throw new Error('V3 WS connect failed');
      const ws = phone.ws;
      const frames = phone.messages;
      try {
        await wait(150);
        const hello = frames.find(f => f.type === 'hello');
        assert(hello && hello.protocol === 3, `expected protocol 3 hello, got ${JSON.stringify(hello)}`);
        assert(Array.isArray(hello.capabilities) && hello.capabilities.includes('command-ack') && hello.capabilities.includes('pause-resume'), `missing V3 capabilities: ${JSON.stringify(hello)}`);

        const reqId = remoteControl.createRequestId();
        ws.send(JSON.stringify({ protocolVersion: 3, requestId: reqId, action: 'pause' }));
        await wait(200);
        assert(dispatchCount === 1, `expected 1 dispatch, got ${dispatchCount}`);
        const acksForReq = frames.filter(f => f.type === 'commandAck' && f.requestId === reqId);
        assert(acksForReq.some(a => a.status === 'accepted' && a.duplicate === false), `missing accepted ACK: ${JSON.stringify(acksForReq)}`);
        assert(acksForReq.some(a => a.status === 'completed' && a.duplicate === false && Number.isInteger(a.stateRevision)), `missing completed ACK: ${JSON.stringify(acksForReq)}`);

        // Identical duplicate replays terminal ACK without re-dispatching
        ws.send(JSON.stringify({ protocolVersion: 3, requestId: reqId, action: 'pause' }));
        await wait(200);
        assert(dispatchCount === 1, `duplicate request re-dispatched (${dispatchCount})`);
        const dupAcks = frames.filter(f => f.type === 'commandAck' && f.requestId === reqId && aStatusIs(f, 'completed') && f.duplicate === true);
        assert(dupAcks.length === 1, `missing duplicate replay ACK: ${JSON.stringify(frames)}`);

        // Conflicting payload on same requestId returns request_id_conflict
        ws.send(JSON.stringify({ protocolVersion: 3, requestId: reqId, action: 'resume' }));
        await wait(200);
        assert(dispatchCount === 1, 'conflict should not dispatch');
        assert(frames.some(f => f.type === 'commandAck' && f.requestId === reqId && f.status === 'rejected' && f.reason === 'request_id_conflict'), `missing conflict ACK: ${JSON.stringify(frames)}`);

        // Forbidden power action under V3 is rejected and never dispatched
        const badReqId = remoteControl.createRequestId();
        ws.send(JSON.stringify({ protocolVersion: 3, requestId: badReqId, action: 'start', timerAction: 'hibernate', durationSeconds: 600 }));
        await wait(200);
        assert(dispatchCount === 1, 'forbidden V3 start should not dispatch');
        assert(frames.some(f => f.type === 'commandAck' && f.requestId === badReqId && f.status === 'rejected' && f.reason === 'invalid_payload'), `missing forbidden-action rejection: ${JSON.stringify(frames)}`);
      } finally {
        companion.offMessage(handler);
        try { ws.close(); } catch {}
        await wait(100);
      }

      function aStatusIs(f, s) { return f && f.status === s; }
    });

    await check('companion: concurrent multi-socket V3 in-flight coalescing and abrupt waiter disconnect over real WS', async () => {
      const NodeWebSocket = globalThis.WebSocket;
      assert(typeof NodeWebSocket === 'function', 'Node WebSocket unavailable');
      companion.resetIdempotencyRegistry();

      let dispatchCount = 0;
      let deferredResolve = null;
      const handler = (_msg, _client, v3Context) => {
        if (!v3Context) return;
        dispatchCount++;
        deferredResolve = () => v3Context.resolve({
          status: remoteControl.ACK_STATUSES.COMPLETED,
          stateRevision: companion.getStateRevision() + 1
        });
      };
      companion.onMessage(handler);

      const openClient = async () => {
        const phone = await connectPhone(testPort, phoneKey);
        if (!phone.ok) throw new Error('V3 multi-socket connect failed');
        return { ws: phone.ws, frames: phone.messages };
      };

      const c1 = await openClient();
      const c2 = await openClient();
      const c3 = await openClient();
      try {
        const reqId = remoteControl.createRequestId();
        c1.ws.send(JSON.stringify({ protocolVersion: 3, requestId: reqId, action: 'snooze', seconds: 300 }));
        await wait(80);
        // Second and third real sockets send identical requestId while first is still in_progress
        c2.ws.send(JSON.stringify({ protocolVersion: 3, requestId: reqId, action: 'snooze', seconds: 300 }));
        c3.ws.send(JSON.stringify({ protocolVersion: 3, requestId: reqId, action: 'snooze', seconds: 300 }));
        await wait(120);

        assert(dispatchCount === 1, `expected single coalesced dispatch, got ${dispatchCount}`);
        assert(c1.frames.some(f => f.type === 'commandAck' && f.requestId === reqId && f.status === 'accepted' && f.duplicate === false), JSON.stringify(c1.frames));
        assert(c2.frames.some(f => f.type === 'commandAck' && f.requestId === reqId && f.status === 'accepted' && f.duplicate === true), JSON.stringify(c2.frames));
        assert(c3.frames.some(f => f.type === 'commandAck' && f.requestId === reqId && f.status === 'accepted' && f.duplicate === true), JSON.stringify(c3.frames));

        // Abruptly disconnect third waiter mid-flight before primary resolves
        c3.ws.close();
        await wait(120);

        assert(typeof deferredResolve === 'function', 'deferred resolver missing');
        assert(deferredResolve() === true, 'deferred resolve returned false');
        await wait(150);

        assert(c1.frames.some(f => f.type === 'commandAck' && f.requestId === reqId && f.status === 'completed' && f.duplicate === false), JSON.stringify(c1.frames));
        assert(c2.frames.some(f => f.type === 'commandAck' && f.requestId === reqId && f.status === 'completed' && f.duplicate === true), JSON.stringify(c2.frames));
        assert(companion.getIdempotencyRegistry().getStats().inProgress === 0, 'in-progress record leaked');
      } finally {
        companion.offMessage(handler);
        try { c1.ws.close(); } catch {}
        try { c2.ws.close(); } catch {}
        try { c3.ws.close(); } catch {}
        await wait(100);
      }
    });

    const newToken = remoteControl.generateToken();
    await companion.stop();
    await wait(400);
    await companion.start({ token: newToken, host: '127.0.0.1', port: testPort });

    await check('companion: old phone key invalidated after rotation', async () => {
      const result = await connectPhone(testPort, phoneKey);
      assert(!result.ok && result.closeCode === 1008, `old key should be refused with 1008, got ${result.closeCode}`);
    });

    await check('companion: new phone key accepted after rotation', async () => {
      const result = await connectPhone(testPort, remoteControl.derivePhoneKey(newToken));
      assert(result.ok, 'new key should get a hello');
      closePhone(result);
      await wait(150);
    });

    await companion.stop();
    await wait(200);

    await check('companion: stop closes listener and rejects connections', async () => {
      const status = companion.getStatus();
      assert(!status.running, 'server should be stopped');
      let err;
      try { await httpGet(`http://127.0.0.1:${testPort}/`); }
      catch (e) { err = e; }
      assert(err && err.code === 'ECONNREFUSED', `expected ECONNREFUSED, got ${err && err.code}`);
    });

    console.log(`\nCompanion Smoke Results: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
  } catch (e) {
    console.error('Companion smoke runner error:', e.message);
    await companion.stop().catch(() => {});
    process.exitCode = 1;
  }
})();
