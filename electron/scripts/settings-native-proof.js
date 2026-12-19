#!/usr/bin/env node
// Native Settings runtime proof for the built Windows Electron app.
// Uses the shared packaged-artifact-resolver so it follows the same output
// path as the rest of the packaging tooling (dist-native by default).
// Uses Chrome DevTools Protocol over --remote-debugging-port.
// Runs dry-run only and keeps every test in an isolated userData directory.

'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');
const { requirePackagedArtifact } = require('./packaged-artifact-resolver');

const { executable: EXE_PATH } = requirePackagedArtifact();
const ROOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-settings-native-proof-'));
const SCREENSHOTS_DIR = path.join(ROOT_DIR, 'screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

let globalPort = 9351;

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

async function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

async function getCdpList(port) {
  const raw = await httpGet(`http://127.0.0.1:${port}/json/list`);
  return JSON.parse(raw);
}

class CdpSession {
  constructor(ws, targetId) {
    this.ws = ws;
    this.targetId = targetId;
    this.nextId = 1;
    this.pending = new Map();
    this.console = [];
    ws.on('message', data => this.onMessage(data));
  }

  onMessage(data) {
    const msg = JSON.parse(data);
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (p) {
        this.pending.delete(msg.id);
        if (msg.error) {
          const err = new Error(msg.error.message || JSON.stringify(msg.error));
          err.cdpError = msg.error;
          p.reject(err);
        } else {
          p.resolve(msg);
        }
      }
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      this.console.push(msg.params);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      this.console.push({ level: 'exception', text: msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text });
    }
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, awaitPromise = true, returnByValue = true) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue,
      includeCommandLineAPI: true
    });
    if (r.result && r.result.exceptionDetails) {
      const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text;
      throw new Error(`eval failed: ${desc}\nexpr: ${expression.slice(0, 200)}`);
    }
    return r.result.result.value;
  }

  async click(selector) {
    const pos = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('missing selector: ' + ${JSON.stringify(selector)});
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    await wait(120);
  }

  async key(key, code, windowsVirtualKeyCode, text = null) {
    const down = { type: 'keyDown', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode };
    const up = { type: 'keyUp', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode };
    if (text !== null) {
      down.text = text;
      down.unmodifiedText = text;
    }
    await this.send('Input.dispatchKeyEvent', down);
    await this.send('Input.dispatchKeyEvent', up);
    await wait(120);
  }

  async screenshot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    const data = (r.result && r.result.data) || r.data;
    if (!data) throw new Error('Page.captureScreenshot returned no data: ' + JSON.stringify(r).slice(0, 200));
    const buf = Buffer.from(data, 'base64');
    const p = path.join(SCREENSHOTS_DIR, name);
    fs.writeFileSync(p, buf);
    return { path: p, size: buf.length };
  }

  async resize(w, h) {
    // Browser.* may not be implemented in Electron; fallback to window.resizeTo
    try {
      const win = await this.send('Browser.getWindowForTarget', { targetId: this.targetId });
      await this.send('Browser.setWindowBounds', { windowId: win.windowId, bounds: { width: w, height: h } });
    } catch {
      await this.eval(`window.moveTo(0,0); window.resizeTo(${w}, ${h})`);
    }
    await wait(300);
  }

  async ensureSettingsOpen() {
    const open = await this.eval(`(document.getElementById('ns-panel-set')?.style.display !== 'none')`);
    if (!open) {
      await this.click('[data-ns-tab="set"]');
      await wait(250);
      const stillClosed = await this.eval(`(document.getElementById('ns-panel-set')?.style.display === 'none')`);
      if (stillClosed) throw new Error('Could not open Settings panel');
    }
    const current = await this.eval(`(document.querySelector('.settings-rail-btn.active')?.dataset?.settingsCategory || '')`);
    if (current !== 'overview') {
      await this.click('.settings-rail-btn[data-settings-category="overview"]');
      await wait(100);
    }
  }

  async metrics() {
    return this.eval(`({
      display: { width: window.screen.width, height: window.screen.height },
      workArea: { width: window.screen.availWidth, height: window.screen.availHeight },
      outer: { width: window.outerWidth, height: window.outerHeight },
      inner: { width: window.innerWidth, height: window.innerHeight },
      devicePixelRatio: window.devicePixelRatio
    })`);
  }
}

async function spawnApp(userDataDir, settingsSeed = {}) {
  const port = globalPort++;
  fs.mkdirSync(userDataDir, { recursive: true });

  const defaults = {
    app: {
      dryRun: true,
      nsActiveTab: 'lib',
      onboarded: true
    }
  };
  if (settingsSeed.app) Object.assign(defaults.app, settingsSeed.app);
  const settingsPath = path.join(userDataDir, 'settings.json');
  fs.writeFileSync(settingsPath, JSON.stringify(defaults, null, 2));
  fs.copyFileSync(settingsPath, path.join(userDataDir, 'seed-settings.json'));

  const child = spawn(EXE_PATH, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--no-sandbox',
    '--disable-gpu'
  ], {
    detached: true,
    env: { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1' }
  });

  // wait for CDP
  let list = [];
  for (let i = 0; i < 40; i++) {
    try {
      list = await getCdpList(port);
      if (list.length) break;
    } catch {}
    await wait(250);
  }
  if (!list.length) {
    try { child.kill('SIGTERM'); } catch {}
    throw new Error(`Electron did not expose CDP on port ${port}`);
  }

  const page = list.find(p => p.type === 'page' && p.title === 'Lights Out');
  if (!page) {
    try { child.kill('SIGTERM'); } catch {}
    throw new Error('Lights Out page not found in CDP list: ' + JSON.stringify(list));
  }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });

  const session = new CdpSession(ws, page.id);
  await session.send('Runtime.enable');
  await session.send('Page.enable');

  await wait(400);
  return { child, session, port, userDataDir };
}

function stopApp({ child, session }) {
  return new Promise(resolve => {
    if (session && session.ws) try { session.ws.close(); } catch {}
    if (!child) return resolve();
    const pid = child.pid;
    try { child.kill(); } catch {}
    // Windows: forcefully terminate the whole process tree.
    const killer = spawn('taskkill', ['/F', '/T', '/PID', String(pid)]);
    killer.on('error', () => {});
    killer.on('close', () => resolve());
    setTimeout(() => { try { process.kill(pid, 'SIGKILL'); } catch {} resolve(); }, 1200);
  });
}

const helpers = {
  isLibActive: `document.querySelector('.ns-nav-item[data-ns-tab="lib"]')?.classList.contains('active') === true`,
  isSetVisible: `document.getElementById('ns-panel-set')?.style.display !== 'none'`,
  isSetHidden: `document.getElementById('ns-panel-set')?.style.display === 'none'`,
  isAboutActive: `document.getElementById('about-modal')?.classList.contains('active') === true`,
  activeTab: `document.querySelector('.ns-nav-item.active')?.dataset?.nsTab || ''`,
  visibleCategory: `document.querySelector('.settings-categories .option-section.settings-category-active')?.dataset?.settingsCategory || ''`,
  activeRail: `document.querySelector('.settings-rail-btn.active')?.dataset?.settingsCategory || ''`,
  focusBlocklistValue: `document.getElementById('focus-blocklist')?.value || ''`,
  runLoginValue: `document.getElementById('chk-run-login')?.checked || false`,
  dryRunValue: `document.getElementById('chk-dryrun')?.checked || false`,
  graceValue: `document.getElementById('grace-minutes')?.value || ''`,
  panelLibVisible: `document.getElementById('ns-panel-lib')?.style.display !== 'none'`,
  panelSetVisible: `document.getElementById('ns-panel-set')?.style.display !== 'none'`,
};

async function readDiskApp(userDataDir) {
  const p = path.join(userDataDir, 'settings.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8')).app || {};
}

async function runStartupProof(seed, label) {
  const userData = path.join(ROOT_DIR, label);
  fs.mkdirSync(userData, { recursive: true });
  const app = await spawnApp(userData, { app: seed });

  let result = { label, passed: [], failed: [] };
  try {
    const libActive = await app.session.eval(helpers.isLibActive);
    const setHidden = await app.session.eval(helpers.isSetHidden);
    const aboutActive = await app.session.eval(helpers.isAboutActive);
    if (libActive) result.passed.push('sidebar Tonight active'); else result.failed.push('sidebar Tonight not active');
    if (setHidden) result.passed.push('Settings panel hidden'); else result.failed.push('Settings panel visible at startup');
    if (!aboutActive) result.passed.push('About/Help not active'); else result.failed.push('About/Help active at startup');

    // flash detection at 0/50/100/200ms after load
    const snapshots = [];
    for (const t of [0, 50, 100, 200]) {
      await wait(t);
      const v = await app.session.eval(`(document.getElementById('ns-panel-set')?.style.display === 'none' && !document.getElementById('about-modal')?.classList.contains('active'))`);
      snapshots.push({ t, ok: v });
    }
    if (snapshots.every(s => s.ok)) result.passed.push('no Settings/Help flash during startup');
    else result.failed.push('flash detected: ' + JSON.stringify(snapshots));

    const settingsOnDisk = await readDiskApp(userData);
    const apiApp = await app.session.eval(`(async () => { const s = await window.electronAPI.getAppSettings(); return s.app; })()`);
    result.apiApp = apiApp;
    result.diskApp = settingsOnDisk;
    result.ok = result.failed.length === 0;
  } finally {
    await stopApp(app);
  }
  return result;
}

async function main() {
  const report = {
    build: {
      exe: EXE_PATH,
      portable: path.resolve(__dirname, '..', '..', 'dist', 'LightsOut.exe'),
      installer: path.resolve(__dirname, '..', '..', 'dist', 'Lights Out Setup 11.1.2.exe'),
      unpackedExe: EXE_PATH,
    },
    screenshots: [],
    results: []
  };

  // Verify the built exe exists.
  if (!fs.existsSync(EXE_PATH)) {
    console.error('Built exe not found. Run npm run build first.');
    process.exit(1);
  }

  console.log('\nNative Settings Runtime Proof');
  console.log(`Root proof dir: ${ROOT_DIR}`);

  // 1. Clean startup
  console.log('\n--- Clean startup ---');
  const clean = await runStartupProof({}, 'clean-startup');
  report.results.push(clean);
  console.log(clean.ok ? 'PASS' : 'FAIL', clean.label, clean.failed);

  // 2. Legacy set migration
  console.log('\n--- Legacy set migration ---');
  const setMigration = await runStartupProof({ nsActiveTab: 'set', unrelatedProofKey: 'preserve-me' }, 'legacy-set');
  report.results.push(setMigration);
  console.log(setMigration.ok ? 'PASS' : 'FAIL', setMigration.label, setMigration.failed);

  // 3. Legacy help migration
  console.log('\n--- Legacy help migration ---');
  const helpMigration = await runStartupProof({ nsActiveTab: 'help', unrelatedProofKey: 'preserve-me' }, 'legacy-help');
  report.results.push(helpMigration);
  console.log(helpMigration.ok ? 'PASS' : 'FAIL', helpMigration.label, helpMigration.failed);

  // 4. Settings interactions
  console.log('\n--- Settings controls proof ---');
  const controlsDir = path.join(ROOT_DIR, 'controls');
  const app = await spawnApp(controlsDir, { app: { dryRun: true, nsActiveTab: 'lib' } });

  const controlsResult = { label: 'settings-controls', passed: [], failed: [], screenshots: [] };

  try {
    await app.session.resize(1280, 720);

    // open via sidebar
    await app.session.click('[data-ns-tab="set"]');
    await wait(300);
    if (await app.session.eval(helpers.isSetVisible)) controlsResult.passed.push('sidebar opens Settings');
    else controlsResult.failed.push('sidebar did not open Settings');
    if (await app.session.eval(helpers.activeRail) === 'overview') controlsResult.passed.push('Settings opens on At a glance');
    else controlsResult.failed.push('Settings did not open on At a glance: ' + await app.session.eval(helpers.activeRail));

    // return to Tonight via Back
    await app.session.click('#modal-close');
    await wait(300);
    if (await app.session.eval(helpers.isSetHidden) && await app.session.eval(helpers.panelLibVisible)) controlsResult.passed.push('Back returns to Tonight');
    else controlsResult.failed.push('Back did not return to Tonight');

    // open via sidebar nav (UI-R1: the top menus were removed; the sidebar
    // is the single navigation authority)
    await app.session.click('[data-ns-tab="set"]');
    await wait(300);
    if (await app.session.eval(helpers.isSetVisible)) controlsResult.passed.push('sidebar nav opens Settings');
    else controlsResult.failed.push('sidebar nav did not open Settings');

    await app.session.click('#modal-close');
    await wait(300);

    // open via keyboard (focus sidebar settings and press Enter)
    await app.session.eval(`window.focus(); document.querySelector('[data-ns-tab="set"]').focus();`);
    await app.session.key('Enter', 'Enter', 13, '\r');
    await wait(400);
    if (await app.session.eval(helpers.isSetVisible)) controlsResult.passed.push('keyboard Enter opens Settings');
    else {
      controlsResult.failed.push('keyboard Enter did not open Settings');
      // Ensure Settings is open for the remaining tests so we can keep collecting evidence.
      await app.session.ensureSettingsOpen();
    }

    // categories
    await app.session.ensureSettingsOpen();
    const categories = [
      ['overview', 'At a glance'],
      ['bedtime', 'When time’s up'],
      ['automatic', 'Automatic'],
      ['lighting', 'Lights'],
      ['phone', 'Phone & people'],
      ['blocking', 'Blocking'],
      ['look', 'Look & sound'],
      ['app', 'App & Pro']
    ];

    for (const [cat, label] of categories) {
      await app.session.click(`.settings-rail-btn[data-settings-category="${cat}"]`);
      await wait(100);
      const activeRail = await app.session.eval(helpers.activeRail);
      const visibleCat = await app.session.eval(helpers.visibleCategory);
      if (activeRail === cat && visibleCat === cat) {
        controlsResult.passed.push(`category ${label} active and visible`);
      } else {
        controlsResult.failed.push(`category ${label}: rail=${activeRail}, visible=${visibleCat}`);
      }
    }

    // Settings has no Save button. A change is written by itself, and leaving
    // by Back or Escape writes whatever is still waiting.
    const openBlocklist = async () => {
      await app.session.ensureSettingsOpen();
      await app.session.click('.settings-rail-btn[data-settings-category="bedtime"]');
      await wait(100);
    };
    const changeBlocklist = value => app.session.eval(`(() => { const el = document.getElementById('focus-blocklist'); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    const storedBlocklist = () => app.session.eval(`(async () => { const s = await window.electronAPI.getAppSettings(); return (s.app.focusBlocklist || []).join(','); })()`);

    await openBlocklist();
    const originalBlocklist = await app.session.eval(helpers.focusBlocklistValue);
    await changeBlocklist('chrome,discord');
    await wait(900);
    if (await storedBlocklist() === 'chrome,discord') controlsResult.passed.push('a change saves by itself');
    else controlsResult.failed.push('the change was not saved: ' + await storedBlocklist());

    await changeBlocklist('back');
    await app.session.click('#modal-close');
    await wait(900);
    if (await app.session.eval(helpers.isSetHidden) && await storedBlocklist() === 'back') controlsResult.passed.push('Back closes and keeps the change');
    else controlsResult.failed.push('Back lost the change: ' + await storedBlocklist());

    await openBlocklist();
    await changeBlocklist('escape');
    await app.session.key('Escape', 'Escape', 27);
    await wait(900);
    if (await app.session.eval(helpers.isSetHidden) && await app.session.eval(helpers.panelLibVisible) && await storedBlocklist() === 'escape') controlsResult.passed.push('Escape closes to the Timer and keeps the change');
    else controlsResult.failed.push('Escape lost the change or left Settings open: ' + await storedBlocklist());

    // Test Mode writes itself. The original value is restored the same way, so
    // the harness never leaves the app in a changed mode.
    await app.session.ensureSettingsOpen();
    await app.session.click('.settings-rail-btn[data-settings-category="bedtime"]');
    const origDryRun = await app.session.eval(helpers.dryRunValue);
    const setDryRunLive = value => app.session.eval(`(() => { const el = document.getElementById('chk-dryrun'); el.checked = ${value}; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await setDryRunLive(!origDryRun);
    await wait(500);
    const persistedDryRun = await app.session.eval(`(async () => { const s = await window.electronAPI.getAppSettings(); return Boolean(s.app && s.app.dryRun); })()`);
    if (persistedDryRun === !origDryRun) controlsResult.passed.push('Test Mode is saved at once');
    else controlsResult.failed.push(`Test Mode was not saved: ${persistedDryRun}`);
    await setDryRunLive(origDryRun);
    await wait(500);
    await app.session.click('#modal-close');
    await wait(400);

    // 10-cycle regression: behavior and state stability
    const baseline = await app.session.eval(`(async () => ({
      running: state.running,
      paused: state.paused,
      remainingSeconds: state.remainingSeconds,
      rc: await (window.electronAPI.getRemoteControl ? window.electronAPI.getRemoteControl() : Promise.resolve({ mode: 'off' }))
    }))()`);
    const cycleErrors = [];
    for (let i = 0; i < 10; i++) {
      await openBlocklist();
      await changeBlocklist(`cycle-${i}`);
      await app.session.click('#modal-close');
      await wait(700);
      if (!await app.session.eval(helpers.isSetHidden)) cycleErrors.push(`cycle ${i} did not return to the Timer`);
      if (await storedBlocklist() !== `cycle-${i}`) cycleErrors.push(`cycle ${i} was not saved`);
    }
    if (cycleErrors.length === 0) controlsResult.passed.push('ten open, change, leave cycles all saved');
    else controlsResult.failed.push(...cycleErrors);
    await openBlocklist();
    await changeBlocklist(originalBlocklist);
    await wait(900);

    // No companion restart and no timer mutation across the cycles.
    const afterCycles = await app.session.eval(`(async () => ({
      running: state.running,
      paused: state.paused,
      remainingSeconds: state.remainingSeconds,
      rc: await (window.electronAPI.getRemoteControl ? window.electronAPI.getRemoteControl() : Promise.resolve({ mode: baseline.rc.mode }))
    }))()`);
    if (afterCycles.rc.mode === baseline.rc.mode) controlsResult.passed.push('companion state stable across cycles');
    else controlsResult.failed.push(`companion mode changed: ${baseline.rc.mode} -> ${afterCycles.rc.mode}`);
    if (!afterCycles.running && !afterCycles.paused && afterCycles.remainingSeconds === baseline.remainingSeconds) {
      controlsResult.passed.push('timer state unchanged across cycles');
    } else {
      controlsResult.failed.push(`timer state mutated: running=${afterCycles.running}, paused=${afterCycles.paused}, remaining=${afterCycles.remainingSeconds}`);
    }

    // screenshots at sizes
    const initialMetrics = await app.session.metrics();
    report.displayBounds = initialMetrics.display;
    report.displayWorkArea = initialMetrics.workArea;

    const sizes = [
      { name: '1280x720', w: 1280, h: 720 },
      { name: '1920x1080', w: 1920, h: 1080 },
      { name: 'workarea', w: initialMetrics.workArea.width, h: initialMetrics.workArea.height }
    ];

    const views = [
      ['tonight', '[data-ns-tab="lib"]'],
      ['overview', `.settings-rail-btn[data-settings-category="overview"]`],
      ['bedtime', `.settings-rail-btn[data-settings-category="bedtime"]`],
      ['blocking', `.settings-rail-btn[data-settings-category="blocking"]`],
      ['look', `.settings-rail-btn[data-settings-category="look"]`],
      ['app', `.settings-rail-btn[data-settings-category="app"]`]
    ];

    async function focusCategoryControl(category) {
      const selectors = {
        bedtime: '#grace-minutes',
        look: '#cz-clockface'
      };
      const selector = selectors[category] || '#grace-minutes';
      await app.session.eval(`(function(){ const el = document.querySelector('${selector}'); if (el) { el.focus(); el.style.outline = '3px solid #76c9ff'; el.style.outlineOffset = '2px'; } })()`);
    }

    for (const size of sizes) {
      await app.session.resize(size.w, size.h);
      for (const [viewName, navSelector] of views) {
        if (navSelector !== '[data-ns-tab="lib"]') {
          await app.session.click(navSelector);
          await wait(120);
        }
        const shot = await app.session.screenshot(`${size.name}-${viewName}.png`);
        const metrics = await app.session.metrics();
        controlsResult.screenshots.push({ name: `${size.name}-${viewName}`, path: shot.path, size: shot.size, dimensions: metrics });
      }
      // focused control screenshot per size
      await app.session.click('.settings-rail-btn[data-settings-category="bedtime"]');
      await wait(120);
      await focusCategoryControl('bedtime');
      await wait(120);
      const focusedShot = await app.session.screenshot(`${size.name}-focused-bedtime.png`);
      const focusedMetrics = await app.session.metrics();
      controlsResult.screenshots.push({ name: `${size.name}-focused-bedtime`, path: focusedShot.path, size: focusedShot.size, dimensions: focusedMetrics });
      // restore Tonight before next size
      await app.session.click('[data-ns-tab="lib"]');
      await wait(120);
    }

    controlsResult.ok = controlsResult.failed.length === 0;
  } finally {
    await stopApp(app);
  }
  report.results.push(controlsResult);
  report.screenshots = controlsResult.screenshots;

  // Summary
  console.log('\n=== Native Settings Runtime Gate summary ===');
  let allPassed = true;
  for (const r of report.results) {
    console.log(r.ok ? 'PASS' : 'FAIL', r.label);
    if (r.passed) for (const p of r.passed) console.log('  +', p);
    if (r.failed) for (const f of r.failed) console.log('  -', f);
    if (!r.ok) allPassed = false;
  }
  console.log('\nScreenshots:', SCREENSHOTS_DIR);
  fs.writeFileSync(path.join(ROOT_DIR, 'report.json'), JSON.stringify(report, null, 2));
  console.log('Report JSON:', path.join(ROOT_DIR, 'report.json'));
  process.exit(allPassed ? 0 : 1);
}

main().catch(err => {
  console.error('Fatal proof error:', err);
  process.exit(1);
});
