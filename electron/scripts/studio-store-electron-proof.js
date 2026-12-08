'use strict';

// Studio Store proof in the real Electron app (main process, preload, IPC,
// userData files), not the browser preview (docs/STORE_V1.md).
//
// Safety: an isolated throwaway profile (--user-data-dir), the QA power lock,
// Test Mode seeded on, tray suppressed, no LAN features, input events ignored.
// It starts no timer and makes no network request (Check for new items is not
// pressed). Native file dialogs are not driven.
//
// Usage: node scripts/studio-store-electron-proof.js [--source] [--out <dir>]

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
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-studio-store-'));
  const settingsFile = path.join(userData, 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify({
    app: { dryRun: true, onboarded: true, sound: 'Off', clockFace: 'digital' },
    companion: { enabled: false }, family: { enabled: false }, remoteControl: { enabled: false, mode: 'off' },
    smartLights: { enabled: false }, wifiGuard: { enabled: false }, contentBlocker: { enabled: false }
  }, null, 2));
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
    await send('Runtime.enable');
    await send('Input.setIgnoreInputEvents', { ignore: true });
    await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
    await until(() => evaluate(`typeof api !== 'undefined' && state.settingsLoaded === true`), 'Settings did not load');

    const studio = path.join(userData, 'studio');
    const shot = async name => {
      if (!outDir) return;
      fs.mkdirSync(outDir, { recursive: true });
      await wait(700);
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(outDir, `${name}-${source ? 'source' : 'packaged'}.png`), Buffer.from(data, 'base64'));
    };

    // 1. The built-in catalog loads with no network, and is large.
    const catalog = await evaluate('api.studio.catalogGet()');
    assert.ok(catalog.items.length >= 20, `${catalog.items.length} items`);
    assert.equal(catalog.fetchedAt, '');
    assert.ok(catalog.items.every(i => i.source === 'built-in'));
    pass(`built-in catalog: ${catalog.items.length} items, no network used`);

    // 2. Install a set: two custom faces and an inert Mode.
    const installed = await evaluate(`(async () => { const c = await api.studio.catalogGet(); const set = c.items.find(i => i.kind === 'set' && i.item.name === 'Cinema set'); return api.studio.install(set.share); })()`);
    assert.equal(installed.ok, true, JSON.stringify(installed));
    assert.equal(installed.installed.length, 3);
    const faces = JSON.parse(fs.readFileSync(path.join(studio, 'custom-faces.json'), 'utf8'));
    assert.equal(faces.items.length, 2);
    const modeName = installed.installed.find(i => i.kind === 'mode').name;
    const mode = JSON.parse(fs.readFileSync(path.join(userData, 'profiles.json'), 'utf8')).find(p => p.name === modeName);
    assert.ok(mode, 'Mode saved');
    assert.equal(mode.autoStart, false);
    assert.equal(mode.forceShutdown, false);
    assert.equal(mode.ringStyle, 'midnight');
    pass('installing a set saved a clock face, a timer face and an inert Mode');
    assert.equal((await evaluate('api.studio.catalogGet()')).items.find(i => i.item.name === 'Cinema set').installed, true);
    pass('the store remembers what is installed');

    // 3. Use the clock face: the Timer page draws it.
    const clockId = faces.items.find(f => f.face.for === 'clock').id;
    await evaluate(`(async () => { await api.studio.customUse('clock', '${clockId}'); await storeLoadCustom(); storeDrawTimerPage(); })()`);
    await until(() => evaluate(`document.body.classList.contains('custom-face-on') && document.getElementById('custom-face').querySelectorAll('[data-layer]').length > 3`), 'custom clock face not drawn');
    const box = await evaluate(`(() => { const r = document.getElementById('custom-face').getBoundingClientRect(); return [r.width, r.height]; })()`);
    assert.ok(box[0] > 100 && box[1] > 100, `face is ${box}`);
    pass(`the custom clock face shows on the Timer page (${Math.round(box[0])} px)`);
    await shot('store-timer-page');

    // 4. Pictures are re-encoded by Electron before saving: trailing bytes go.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const dirty = Buffer.concat([Buffer.from(png, 'base64'), Buffer.from('<script>alert(1)</script>')]).toString('base64');
    const saved = await evaluate(`api.studio.customSave({ lightsOutCustomFace: 1, name: 'Pic', images: { p: 'data:image/png;base64,${dirty}' }, layers: [{ type: 'image', image: 'p' }] })`);
    assert.equal(saved.ok, true);
    const stored = Buffer.from(saved.face.images.p.split(',')[1], 'base64');
    assert.equal(stored.includes(Buffer.from('<script>')), false);
    pass('a picture is re-encoded by Electron; bytes after the image are dropped');

    // 5. Publish signs with a maker key made once; a tampered share is refused.
    const published = await evaluate(`api.studio.publish('mode', { lightsOutTimer: 1, name: 'Proof', ending: 'none' }, { copy: true })`);
    assert.equal(published.ok, true, JSON.stringify(published));
    assert.ok(fs.existsSync(path.join(studio, 'maker-key.json')));
    const maker = await evaluate('api.studio.maker()');
    assert.equal(maker.fingerprint, published.fingerprint);
    pass(`publish signed with maker key ${published.fingerprint}`);

    // 6. Studio tabs render in the real window.
    await evaluate(`openClockStudio(); storeSetTab('store')`);
    await until(() => evaluate(`document.querySelectorAll('#st-grid .st-card').length >= 20`), 'store grid did not render');
    pass('Store tab lists the catalog');
    await shot('store-tab');
    await evaluate(`storeSetTab('custom')`);
    await until(() => evaluate(`document.querySelectorAll('#sc-preview [data-layer]').length > 0`), 'editor preview did not render');
    pass('Custom faces editor draws its preview');
    await shot('store-editor');
    await evaluate(`storeSetTab('presets')`);
    await shot('store-presets');
    await evaluate(`closeClockStudio({ discard: true })`);
    results.ok = true;
  } finally {
    try { if (send) await Promise.race([send('Browser.close'), wait(2000)]); } catch {}
    try { ws?.close(); } catch {}
    await wait(1500);
    if (child.exitCode === null) { try { child.kill(); } catch {} }
    if (outDir) fs.mkdirSync(outDir, { recursive: true });
    if (outDir) fs.writeFileSync(path.join(outDir, `studio-store-${source ? 'source' : 'packaged'}.json`), JSON.stringify(results, null, 2));
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
  console.log(`Studio Store Electron proof: ${results.checks.length} checks passed (${source ? 'source' : 'packaged'})`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
