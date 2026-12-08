// Test-only phone client for the companion WebSocket. Connects with no secret
// in the URL, answers the PC's challenge with HMAC(phoneKey, nonce) exactly as
// companion.html does, and resolves once the PC says hello (or closes).
const remoteControl = require('../remoteControl');

function connectPhone(port, phoneKey, { host = '127.0.0.1', proofFor = null, timeoutMs = 5000, beforeAuth = null } = {}) {
  const WebSocketImpl = globalThis.WebSocket;
  if (typeof WebSocketImpl !== 'function') throw new Error('Node WebSocket unavailable');
  return new Promise((resolve) => {
    const ws = new WebSocketImpl(`ws://${host}:${port}/`);
    const messages = [];
    let challenge = null;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ws, messages, challenge, ...result });
    };
    const timer = setTimeout(() => finish({ ok: false, timedOut: true }), timeoutMs);
    ws.addEventListener('message', (event) => {
      let data = null;
      try { data = JSON.parse(String(event.data)); } catch { return; }
      messages.push(data);
      if (data.type === 'challenge') {
        challenge = data;
        if (typeof beforeAuth === 'function') beforeAuth(ws, data);
        const proof = typeof proofFor === 'function' ? proofFor(data.nonce) : remoteControl.phoneAuthProof(phoneKey, data.nonce);
        if (proof !== null) ws.send(JSON.stringify({ type: 'auth', proof }));
        return;
      }
      if (data.type === 'hello') finish({ ok: true, hello: data });
    });
    ws.addEventListener('close', (event) => finish({ ok: false, closeCode: event.code }));
    ws.addEventListener('error', () => { /* close follows */ });
  });
}

function closePhone(result) {
  try { result.ws.close(); } catch {}
}

module.exports = { connectPhone, closePhone };
