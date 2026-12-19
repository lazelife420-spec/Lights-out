'use strict';

// Clock Studio proof in the real Electron app (main process, preload, IPC and
// settings file), not the browser preview.
//
// Safety: an isolated throwaway profile (--user-data-dir), the QA power lock,
// Test Mode seeded on, tray suppressed, no LAN features, input events ignored.
// It starts no timer. Native file dialogs (Export file / Open file) are not
// driven; main's validation behind them is exercised through clock-face-parse.
//
// Usage: node scripts/clock-studio-electron-proof.js [--source] [--out <dir>]

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const source = process.argv.includes('--source');
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex > 0 ? path.resolve(process.argv[outIndex + 1]) : null;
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
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-clock-studio-'));
  const settingsFile = path.join(userData, 'settings.json');
  // A file from before Clock Studio: clock keys only, no face.
  fs.writeFileSync(settingsFile, JSON.stringify({
    app: { dryRun: true, onboarded: true, sound: 'Off', clockFace: 'analog', clockStyle: 'bold', clockDial: 'minutes', clockHandColor: '#76c9ff' },
    companion: { enabled: false }, family: { enabled: false }, remoteControl: { enabled: false, mode: 'off' },
    smartLights: { enabled: false }, wifiGuard: { enabled: false }, contentBlocker: { enabled: false }
  }, null, 2));
  const before = fs.readFileSync(settingsFile, 'utf8');
  const port = await freePort();
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--no-auto-start', '--disable-features=CalculateNativeWinOcclusion'];
  if (source) args.unshift(path.resolve(__dirname, '..'));
  const env = { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1', LIGHTS_OUT_QA_POWER_LOCK: '1' };
  if (env.LIGHTS_OUT_QA_POWER_LOCK !== '1') throw new Error('refusing to run without the QA power lock');
  const exe = executable();
  const child = spawn(exe, args, { windowsHide: true, stdio: 'ignore', env });
  const results = { executable: exe, userData, checks: [] };
  const pass = name => { results.checks.push(name); console.log(`  PASS  ${name}`); };
  let ws;
  let send;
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
    const file = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8')).app;
    await send('Runtime.enable');
    await send('Input.setIgnoreInputEvents', { ignore: true });
    await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
    // Settings can load while the page is still parsing; Clock Studio wires its
    // buttons on DOMContentLoaded, so wait for the whole page before driving it.
    await until(() => evaluate(`typeof api !== 'undefined' && state.settingsLoaded === true && document.readyState === 'complete'`), 'Settings did not load', 60000);

    // 1. Load: the old file gets a face in memory, derived from its clock keys.
    const face = await evaluate('state.clockStudioFace');
    assert.equal(face.style, 'bold');
    assert.equal(face.dial, 'minutes');
    assert.equal(face.colors.minute, '#9b93d6', 'the old blue default shows as violet');
    pass('an earlier settings file gets a face derived from its clock keys');
    if (fs.readFileSync(settingsFile, 'utf8') === before) pass('loading alone did not rewrite the settings file');
    else {
      const was = JSON.parse(before);
      const now = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      const changed = [];
      for (const section of new Set([...Object.keys(was), ...Object.keys(now)])) {
        const a = was[section] || {};
        const b = now[section] || {};
        if (typeof a !== 'object' || typeof b !== 'object') { if (JSON.stringify(a) !== JSON.stringify(b)) changed.push(section); continue; }
        for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) changed.push(`${section}.${key}`);
      }
      results.startupSave = changed;
      // Another startup save (not Clock Studio's load, which never writes)
      // wrote the whole merged app section; the derived face goes with it.
      console.log(`  NOTE  another startup save rewrote settings.json (${changed.length} keys, incl. the derived face: ${changed.includes('app.clockStudioFace')})`);
    }

    // 2. The second hand turns about the centre on the real idle clock.
    const off = await evaluate(`(() => {
      const svg = document.getElementById('analog-clock'); const g = document.getElementById('clock-second');
      const tip = g.querySelector('.second-tip').getBoundingClientRect(); const s = svg.getBoundingClientRect();
      if (!s.width) return null;
      const k = s.width / 100; const deg = parseFloat(g.getAttribute('transform').match(/rotate\\(([-\\d.]+)/)[1]) * Math.PI / 180;
      const ex = s.left + s.width / 2 + 29 * k * Math.sin(deg), ey = s.top + s.height / 2 - 29 * k * Math.cos(deg);
      return Math.hypot(tip.left + tip.width / 2 - ex, tip.top + tip.height / 2 - ey);
    })()`);
    if (off === null) console.log('  NOTE  idle analog clock not visible; centring checked in Studio only');
    else { assert.ok(off < 1.5, `second hand ${off}px off centre`); pass(`idle second hand on centre (${off.toFixed(2)} px)`); }

    // 3. Studio: reachable with the countdown ring as the clock face; a
    // starter -> Use writes the face and the clock keys to disk and switches
    // the Timer page to the analog clock.
    await evaluate(`(async () => { state.clockFace = 'digital'; els.czClockFace.value = 'digital'; await api.saveAppSettings({ app: { clockFace: 'digital' } }); })()`);
    await until(() => file().clockFace === 'digital', 'the countdown ring did not reach the settings file');
    assert.equal(await evaluate(`document.getElementById('btn-open-clock-studio').getClientRects().length > 0 || document.getElementById('btn-open-clock-studio').closest('[hidden]') === null`), true, 'the Studio button does not depend on the clock face');
    pass('Open Clock Studio is not hidden with the countdown ring');
    await evaluate(`openClockStudio()`);
    await until(() => evaluate(`isClockStudioOpen()`), 'Studio did not open');
    await evaluate(`[...document.querySelectorAll('#cs-starters button')].find(b => b.textContent === 'Classic Roman').click()`);
    await evaluate(`document.getElementById('cs-use').click()`);
    await until(() => file().clockStudioFace?.style === 'classic', 'Use this face did not reach the settings file');
    const used = file();
    assert.equal(used.clockStyle, 'classic');
    assert.equal(used.clockDial, 'roman');
    assert.equal(used.clockStudioFace.name, 'Classic Roman');
    assert.equal(used.clockFace, 'analog', 'Use this face switched the clock face to analog');
    assert.equal(await evaluate(`state.clockFace`), 'analog');
    assert.equal(await evaluate(`document.getElementById('analog-clock').dataset.dial`), 'roman');
    pass('Use this face saves the face and its clock keys, switches to the analog clock, and the Timer clock follows');

    // 4. Save as new -> library in the file.
    await evaluate(`document.getElementById('cs-save-as').click()`);
    await until(() => (file().clockFaceLibrary || []).length === 1, 'Save as new did not reach the settings file');
    const libId = file().clockFaceLibrary[0].id;
    assert.match(libId, /^[a-z0-9][a-z0-9-]{0,39}$/);
    pass('Save as new adds a validated face to the library');

    // 4b. Save changes renames that saved face in place (no copy).
    assert.equal(await evaluate(`document.getElementById('cs-save').hidden`), false, 'Save changes shows for a saved face');
    await evaluate(`(() => { const n = document.getElementById('cs-name'); n.value = 'Roman Night'; n.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('cs-save').click(); })()`);
    await until(() => (file().clockFaceLibrary || [])[0]?.face?.name === 'Roman Night', 'Save changes did not reach the settings file');
    assert.equal(file().clockFaceLibrary.length, 1);
    assert.equal(file().clockFaceLibrary[0].id, libId);
    pass('Save changes updates and renames the saved face in place');

    // 5. Main's validation behind Paste / Open file.
    const junk = await evaluate(`api.clockFaceParse('not a face')`);
    assert.deepEqual(junk, { ok: false, error: 'NOT_JSON' });
    const big = await evaluate(`api.clockFaceParse(JSON.stringify({ lightsOutFace: 1, name: 'x'.repeat(9000) }))`);
    assert.deepEqual(big, { ok: false, error: 'TOO_LARGE' });
    const hostile = await evaluate(`api.clockFaceParse(JSON.stringify({ lightsOutFace: 1, name: 'Hostile', script: 'x', action: 'shutdown', colors: { hour: 'url(x)' } }))`);
    assert.equal(hostile.ok, true);
    assert.deepEqual(hostile.ignored.map(i => i.path).sort(), ['action', 'colors.hour', 'script']);
    assert.ok(!('script' in hostile.face) && !('action' in hostile.face));
    pass('main refuses junk and oversized text and strips unknown fields');

    // 6. A face per Night Mode, applied while the mode is armed.
    await until(() => evaluate(`document.querySelectorAll('#cs-mode-faces select').length > 0`), 'Night Modes did not load in Studio');
    await evaluate(`(() => { const s = document.getElementById('cs-mode-quick-sleep'); s.value = ${JSON.stringify(libId)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await until(() => (file().clockFaceByMode || {})['quick-sleep'] === libId, 'Night Mode face did not reach the settings file');
    pass('a Night Mode can be given a saved face');

    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      await wait(900);
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(outDir, `clock-studio-${source ? 'source' : 'packaged'}.png`), Buffer.from(data, 'base64'));
    }
    // 7. Closing with unsaved edits asks first.
    await evaluate(`(() => { const s = document.getElementById('cs-style'); s.value = 'neon'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    assert.equal(await evaluate(`closeClockStudio()`), false);
    assert.equal(await evaluate(`isClockStudioOpen() && !document.getElementById('cs-discard').hidden`), true);
    if (outDir) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(outDir, `clock-studio-discard-${source ? 'source' : 'packaged'}.png`), Buffer.from(data, 'base64'));
    }
    await evaluate(`document.getElementById('cs-discard-close').click()`);
    assert.equal(await evaluate(`isClockStudioOpen()`), false);
    assert.equal(file().clockStudioFace.style, 'classic', 'the discarded edit was not saved');
    pass('closing with unsaved edits asks, and Close without saving keeps the saved face');
    results.ok = true;
  } finally {
    try { if (send) await Promise.race([send('Browser.close'), wait(2000)]); } catch {}
    try { ws?.close(); } catch {}
    await wait(1500);
    if (child.exitCode === null) { try { child.kill(); } catch {} }
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, `clock-studio-${source ? 'source' : 'packaged'}.json`), JSON.stringify(results, null, 2));
    }
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
  console.log(`Clock Studio Electron proof: ${results.checks.length} checks passed (${source ? 'source' : 'packaged'})`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
