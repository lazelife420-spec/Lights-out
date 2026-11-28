'use strict';

// Proof that the No PC action ending ('none') completes a REAL run (Test Mode
// off) in the real Electron app without asking Windows for anything.
//
// Safety: isolated throwaway profile (--user-data-dir), the QA power lock as a
// backstop (it would block a real request; 'none' must never reach it), tray
// suppressed, input ignored, lights / Wi-Fi Guard / content blocker / LAN off.
//
// Usage: node scripts/no-pc-action-electron-proof.js [--source]

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const source = process.argv.includes('--source');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function executable() {
  if (source) return require('electron');
  return require('./packaged-artifact-resolver').requirePackagedArtifact().executable;
}

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function until(check, message, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await check()) return; await wait(100); }
  throw new Error(message);
}

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-no-pc-action-'));
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
    app: { dryRun: false, onboarded: true, sound: 'Off', action: 'none', graceMinutes: 0 },
    companion: { enabled: false }, family: { enabled: false }, remoteControl: { enabled: false, mode: 'off' },
    smartLights: { enabled: false }, wifiGuard: { enabled: false }, contentBlocker: { enabled: false },
    lastLight: { enabled: false }
  }, null, 2));
  const port = await freePort();
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--no-auto-start', '--disable-features=CalculateNativeWinOcclusion'];
  if (source) args.unshift(path.resolve(__dirname, '..'));
  const env = { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1', LIGHTS_OUT_QA_POWER_LOCK: '1' };
  const child = spawn(executable(), args, { windowsHide: true, stdio: 'ignore', env });
  let ws;
  let send;
  const checks = [];
  const pass = name => { checks.push(name); console.log(`  PASS  ${name}`); };
  try {
    let page;
    await until(async () => {
      try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item => item.type === 'page'); return Boolean(page); }
      catch { return false; }
    }, 'Lights Out page did not become ready');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    let id = 0;
    const pending = new Map();
    ws.on('message', data => {
      const message = JSON.parse(data);
      const item = pending.get(message.id);
      if (!item) return;
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result);
    });
    send = (method, params = {}) => new Promise((resolve, reject) => {
      const requestId = ++id;
      pending.set(requestId, { resolve, reject });
      ws.send(JSON.stringify({ id: requestId, method, params }));
    });
    const evaluate = async expression => {
      const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result?.value;
    };
    await send('Runtime.enable');
    await send('Input.setIgnoreInputEvents', { ignore: true });
    await until(() => evaluate(`typeof api !== 'undefined' && state.settingsLoaded === true`), 'Settings did not load');
    assert.equal(await evaluate('state.dryRun'), false, 'this proof needs a real (non-Test Mode) run');
    assert.equal(await evaluate('state.action'), 'none');
    pass('a saved No PC action ending loads into Tonight with Test Mode off');

    await evaluate(`window.electronAPI.startTimer({ durationSeconds: 3, action: 'none', dryRun: false, forceShutdown: true })`);
    await until(() => evaluate('state.running === true'), 'the run did not start');
    pass('a real 3-second run starts (force set, which must have no effect)');

    await until(async () => {
      const r = await evaluate('api.getLatestReceipt()');
      return r && r.result === 'completed';
    }, 'the run did not finish as completed', 30000);
    const receipt = await evaluate('api.getLatestReceipt()');
    assert.equal(receipt.result, 'completed');
    assert.equal(receipt.action, 'none');
    assert.equal(receipt.dryRun, false);
    assert.match(receipt.notes || '', /No PC action/);
    assert.ok(!receipt.powerEvidence || !(receipt.powerEvidence.events || []).some(e => /requested|spawned|returned/.test(e.state || '')), 'no power request evidence');
    pass('the receipt is completed, real, with no power request evidence');

    const finishing = await evaluate('state.finishing === true');
    assert.equal(finishing, false, 'the window left its finishing state');
    pass('the window is idle again (no lingering Finishing / Cancel)');
    console.log(`No PC action Electron proof: ${checks.length} checks passed (${source ? 'source' : 'packaged'})`);
  } finally {
    try { if (send) await Promise.race([send('Browser.close'), wait(2000)]); } catch {}
    try { ws?.close(); } catch {}
    await wait(1500);
    if (child.exitCode === null) { try { child.kill(); } catch {} }
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
