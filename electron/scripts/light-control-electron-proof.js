'use strict';

// Light control v1 proof (docs/LIGHT_CONTROL_V1.md, step 6) in the real
// Electron app: main process, preload, IPC, the settings file, the Lights
// page and the Schedule page. Not the browser preview.
//
// Safety: a throwaway profile (--user-data-dir), the QA power lock, Test Mode
// seeded on, tray suppressed, no LAN features (companion, family, Wi-Fi
// Guard, content blocker off). The only lights are three simulated WiZ bulbs
// on loopback (127.0.0.1-3, UDP 38899); a QA launch refuses any other light
// address anyway. No timer is started. No real bulb, router or network is
// touched.
//
// What it proves:
//   1. the lights are listed with live state and capabilities;
//   2. the Lights page and the IPC set exactly the requested lights;
//   3. built-in and saved scenes apply, colour only to the colour bulb;
//   4. a light rule made in the Schedule editor fires at its time, changes
//      only its room, records "done" and starts no timer;
//   5. rules, the switch and scenes survive a restart;
//   6. the settings file the app wrote loads and saves in v11.5.2 without a
//      timer, and reads back in this build with the rules intact.
//
// Usage: node scripts/light-control-electron-proof.js [--source] [--out <dir>]

const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const fs = require('node:fs');
const Module = require('node:module');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const source = process.argv.includes('--source');
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex > 0 ? path.resolve(process.argv[outIndex + 1]) : null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const ROOT = path.resolve(__dirname, '..');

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
  while (Date.now() < deadline) { if (await check()) return; await wait(150); }
  throw new Error(message);
}

// ── Simulated WiZ bulbs on loopback ────────────────────────────────────────
const sockets = [];
async function fakeBulb(ip, moduleName, pilot) {
  const socket = dgram.createSocket('udp4');
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind(38899, ip, resolve); });
  sockets.push(socket);
  const bulb = { ip, pilot: { ...pilot }, commands: [] };
  socket.on('message', (packet, remote) => {
    let command;
    try { command = JSON.parse(packet.toString()); } catch { return; }
    bulb.commands.push({ ...command, at: Date.now() });
    let result = { success: true };
    if (command.method === 'getPilot') result = { ...bulb.pilot };
    else if (command.method === 'getSystemConfig') result = { moduleName };
    else if (command.method === 'setPilot') {
      const params = command.params || {};
      // A white or a colour replaces the other, as on a real bulb.
      if ('temp' in params) { delete bulb.pilot.r; delete bulb.pilot.g; delete bulb.pilot.b; }
      if ('r' in params) delete bulb.pilot.temp;
      Object.assign(bulb.pilot, params);
    }
    socket.send(Buffer.from(JSON.stringify({ method: command.method, result })), remote.port, remote.address);
  });
  return bulb;
}
const writes = (bulb, since = 0) => bulb.commands.filter(c => c.method === 'setPilot' && c.at >= since).map(c => c.params);

// ── One app launch, driven over CDP ────────────────────────────────────────
async function launch(userData) {
  const port = await freePort();
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--no-auto-start', '--disable-features=CalculateNativeWinOcclusion'];
  if (source) args.unshift(ROOT);
  const env = { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1', LIGHTS_OUT_QA_POWER_LOCK: '1' };
  if (env.LIGHTS_OUT_QA_POWER_LOCK !== '1') throw new Error('refusing to run without the QA power lock');
  const child = spawn(executable(), args, { windowsHide: true, stdio: 'ignore', env });
  let page;
  await until(async () => {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item => item.type === 'page'); return Boolean(page); }
    catch { return false; }
  }, 'Lights Out page did not become ready', 30000);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let id = 0;
  const pending = new Map();
  ws.on('message', data => {
    const message = JSON.parse(data);
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    clearTimeout(item.timer);
    if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`CDP timeout: ${method}`)); }, 20000);
    pending.set(requestId, { resolve, reject, timer });
    ws.send(JSON.stringify({ id: requestId, method, params }));
  });
  const evaluate = async expression => {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result?.value;
  };
  await send('Runtime.enable');
  await send('Input.setIgnoreInputEvents', { ignore: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 860, deviceScaleFactor: 1, mobile: false });
  await until(() => evaluate(`typeof api !== 'undefined' && state.settingsLoaded === true && typeof window.refreshLightRules === 'function'`), 'Settings did not load');
  const close = async () => {
    try { await Promise.race([send('Browser.close'), wait(2000)]); } catch {}
    try { ws.close(); } catch {}
    await wait(1500);
    if (child.exitCode === null) {
      await new Promise(resolve => {
        const killer = spawn('taskkill.exe', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', resolve); killer.once('exit', resolve);
      });
    }
  };
  return { send, evaluate, close };
}

// v11.5.2 (or this build's) settings.js against a copy of a profile.
function loadSettingsModule(file, dir) {
  const m = new Module(file, module);
  m.filename = file;
  m.paths = module.paths;
  m.require = request => request === 'electron' ? { app: { getPath: () => dir }, safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: text => Buffer.from(text),
    decryptString: bytes => bytes.toString()
  } } : require(request.startsWith('.') ? path.resolve(path.dirname(file), request) : request);
  m._compile(fs.readFileSync(file, 'utf8'), file);
  return m.exports;
}

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-light-control-'));
  const settingsFile = path.join(userData, 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify({
    app: { dryRun: true, onboarded: true, sound: 'Off' },
    companion: { enabled: false }, family: { enabled: false }, remoteControl: { enabled: false, mode: 'off' },
    wifiGuard: { enabled: false }, contentBlocker: { enabled: false }
  }, null, 2));
  const results = { executable: executable(), source, userData, checks: [], scope: 'Real Electron app, isolated profile, QA power lock, simulated loopback WiZ bulbs. No physical bulb, router or LAN device was used.' };
  const pass = name => { results.checks.push(name); console.log(`  PASS  ${name}`); };
  const shot = async (app, name) => {
    if (!outDir) return;
    fs.mkdirSync(outDir, { recursive: true });
    await wait(500);
    const { data } = await app.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, `${name}-${source ? 'source' : 'packaged'}.png`), Buffer.from(data, 'base64'));
  };

  const bedside = await fakeBulb('127.0.0.1', 'ESP01_SHRGB1C_31', { state: true, dimming: 70, temp: 4000 });
  const desk = await fakeBulb('127.0.0.2', 'ESP03_SHTW1C_01', { state: false, dimming: 50, temp: 3000 });
  const hall = await fakeBulb('127.0.0.3', 'ESP01_SHDW_01', { state: true, dimming: 40 });
  const bulbs = [bedside, desk, hall];
  let app = null;
  try {
    app = await launch(userData);
    const { evaluate } = app;
    // WiZ requests resend every 300 ms until the bulb answers, so a write the
    // page already finished can still arrive once more. Before counting the
    // writes of a new step, wait until the page is no longer busy and any
    // resend has landed.
    const settle = async () => {
      await until(() => evaluate(`!document.getElementById('btn-lights-all-off').disabled`), 'The Lights page stayed busy');
      await wait(800);
    };

    // 0. Set up the three lights the way a user does: save, then Verify.
    await evaluate(`(async () => {
      state.smartLights = await api.saveSmartLightConfig({ provider: 'wiz', enabled: false, mode: 'gradual_dim',
        wizAddresses: ['127.0.0.1', '127.0.0.2', '127.0.0.3'], wizDevices: [
          { ip: '127.0.0.1', name: 'Bedside', room: 'Bedroom' }, { ip: '127.0.0.2', name: 'Desk', room: 'Office' },
          { ip: '127.0.0.3', name: 'Hall', room: '' }] });
      updateLightsUIFromState(); document.querySelector('[data-ns-tab="set"]').click(); switchSettingsCategory('lighting');
    })()`);
    await wait(300);
    await evaluate(`document.getElementById('btn-test-lights').click()`);
    await until(async () => Boolean((await evaluate('api.getSmartLightConfig()')).verifiedConfigKey), 'Verify did not complete');
    const setupWrites = bulbs.reduce((n, b) => n + writes(b).length, 0);
    assert.equal(setupWrites, 0, 'Verify changed a light');

    // 1. List with live state and capabilities.
    const listed = await evaluate('api.listLights()');
    assert.equal(listed.success, true, listed.message);
    const row = name => listed.lights.find(l => l.name === name);
    assert.deepEqual(listed.lights.map(l => l.name).sort(), ['Bedside', 'Desk', 'Hall']);
    assert.equal(row('Bedside').on, true); assert.equal(row('Bedside').level, 70); assert.equal(row('Bedside').white, 4000);
    assert.equal(row('Desk').on, false);
    assert.equal(row('Bedside').canColor, true); assert.equal(row('Desk').canColor, false); assert.equal(row('Hall').canWhite, false);
    pass('lists the three lights with live state, rooms and what each can show; reading changed nothing');

    // 2. The Lights page and the IPC set exactly the requested lights.
    await evaluate(`handleSidebarNavigation('lights')`);
    await until(() => evaluate(`document.querySelectorAll('#lights-list .light-row').length === 3`), 'Lights page did not list three rows');
    let since = Date.now();
    await evaluate(`[...document.querySelectorAll('#lights-list .light-row')].find(r => r.querySelector('.light-name').textContent === 'Desk').querySelector('.light-switch').click()`);
    await until(() => desk.pilot.state === true, 'The Desk switch did not switch the Desk bulb on');
    assert.deepEqual(writes(bedside, since), []); assert.deepEqual(writes(hall, since), []);
    // The bulb can answer before the page has finished the change; until then
    // All off is disabled and a click on it does nothing (seen on CI runners).
    await settle();
    await evaluate(`document.getElementById('btn-lights-all-off').click()`);
    await until(() => bulbs.every(b => b.pilot.state === false), 'All off did not switch every bulb off');
    await settle();
    since = Date.now();
    const set = await evaluate(`api.setLights({ ids: ['127.0.0.1'], change: { on: true, level: 35, white: 2700 } })`);
    assert.equal(set.success, true, set.message);
    assert.deepEqual(writes(bedside, since), [{ state: true, dimming: 35, temp: 2700 }]);
    assert.deepEqual(writes(desk, since), []); assert.deepEqual(writes(hall, since), []);
    const raw = await evaluate(`api.setLights({ ids: ['192.168.1.50'], change: { on: true } })`);
    assert.equal(raw.success, false, 'an address that is not a configured light was accepted');
    await until(() => evaluate(`/Bedside/.test(document.getElementById('lights-list').textContent) && /35%/.test(document.getElementById('lights-list').textContent)`), 'The page did not show the new state', 12000);
    pass('the Lights page switch, All off and the set call change exactly the lights asked for; an unknown address is refused');
    await shot(app, 'lights-page');

    // 3. Scenes: Proof Foundry teal goes only to the colour bulb; a saved scene comes back.
    await settle();
    since = Date.now();
    await evaluate(`document.querySelector('#lights-scene-chips [data-scene="proof-foundry"]').click()`);
    await until(() => bulbs.every(b => b.pilot.state === true), 'Proof Foundry did not switch every light on');
    assert.deepEqual(writes(bedside, since), [{ state: true, dimming: 80, r: 0, g: 209, b: 178 }]);
    assert.deepEqual(writes(desk, since), [{ state: true, dimming: 80 }]);
    assert.deepEqual(writes(hall, since), [{ state: true, dimming: 80 }]);
    // Scene buttons and chips stay disabled while a scene is being applied or saved.
    await settle();
    await evaluate(`document.getElementById('btn-lights-scene-new').click()`);
    await evaluate(`(() => { const i = document.getElementById('lights-scene-name'); i.value = 'Proof evening'; i.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('btn-lights-scene-save').click(); })()`);
    await until(async () => ((await evaluate('api.listLightScenes()')).saved || []).some(s => s.id === 'proof-evening'), 'Save current as scene did not save');
    await settle();
    await evaluate(`[...document.querySelectorAll('#lights-scene-chips .scene-chip')].find(c => c.querySelector('.scene-chip-name').textContent === 'Off').click()`);
    await until(() => bulbs.every(b => b.pilot.state === false), 'Off did not switch every light off');
    await settle();
    since = Date.now();
    await until(() => evaluate(`[...document.querySelectorAll('#lights-scene-chips .scene-chip')].some(c => c.querySelector('.scene-chip-name').textContent === 'Proof evening' && !c.disabled)`), 'The saved scene chip did not appear');
    await evaluate(`[...document.querySelectorAll('#lights-scene-chips .scene-chip')].find(c => c.querySelector('.scene-chip-name').textContent === 'Proof evening').click()`);
    await until(() => bulbs.every(b => b.pilot.state === true), 'The saved scene did not bring the lights back');
    assert.equal(bedside.pilot.r, 0); assert.equal(bedside.pilot.g, 209); assert.equal(bedside.pilot.b, 178);
    assert.equal(hall.pilot.dimming, 80);
    pass('Proof Foundry sends teal only to the colour bulb; Save current as scene, Off and the saved scene round-trip the lights');
    await shot(app, 'lights-scenes');

    // 4. A light rule made in the Schedule editor fires at its time.
    await evaluate(`api.setLights({ ids: ['127.0.0.1', '127.0.0.2', '127.0.0.3'], change: { on: false } })`);
    await until(() => bulbs.every(b => b.pilot.state === false), 'Lights did not switch off before the rule');
    await evaluate(`handleSidebarNavigation('sch')`);
    await until(() => evaluate(`!document.getElementById('btn-add-light-rule').disabled`), 'Add light rule did not become available');
    const due = new Date(Math.ceil((Date.now() + 25000) / 60000) * 60000);
    const hhmm = `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}`;
    await evaluate(`document.getElementById('btn-add-light-rule').click()`);
    await until(() => evaluate(`!document.getElementById('lr-form').hidden && document.querySelectorAll('#lr-room option').length > 1`), 'The editor did not open with rooms');
    await evaluate(`(() => {
      const set = (id, value, type = 'input') => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event(type, { bubbles: true })); };
      set('lr-name', 'Proof rule');
      set('lr-time', ${JSON.stringify(hhmm)});
      document.querySelector('input[name="lr-mode"][value="on"]').click();
      document.querySelector('input[name="lr-look"][value="level"]').click();
      set('lr-level', '45');
      set('lr-white', '2700', 'change');
      document.querySelector('input[name="lr-scope"][value="room"]').click();
      set('lr-room', 'Bedroom', 'change');
      document.getElementById('btn-lr-save').click();
    })()`);
    await until(() => evaluate(`document.getElementById('lr-form').hidden && document.querySelectorAll('#lr-list .lr-card').length === 1`), 'The rule was not saved');
    const preview = await evaluate(`document.querySelector('#lr-list .lr-card').textContent`);
    assert.match(preview, /Turn on the lights in Bedroom at 45%, warm white \(2700 K\)/);
    assert.equal(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).calendar.runLightRules, false, 'saving a rule turned Run light rules on');
    await evaluate(`document.querySelector('#lr-status .lr-status-action').click()`);
    await until(() => JSON.parse(fs.readFileSync(settingsFile, 'utf8')).calendar.runLightRules === true, 'Turn on Run light rules did not reach the settings file');
    const stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).calendar;
    assert.equal(stored.lightRules.length, 1);
    assert.deepEqual(stored.lightRules[0].change, { mode: 'on', level: 45, white: 2700, lights: { scope: 'room', room: 'Bedroom' } });
    assert.ok(!(stored.builtin?.rules || []).some(r => r.change !== undefined || /^light-/.test(r.id || '') || r.label === 'Proof rule'), 'a light rule appeared among timer rules');
    pass(`the Schedule editor saves "Proof rule" for ${hhmm} with Run light rules still off; only the offered click turns it on`);
    await shot(app, 'schedule-light-rules');
    const nextText = `document.querySelector('#lr-list .lr-card .lr-card-next').textContent`;
    const nextBefore = await evaluate(nextText);
    assert.match(nextBefore, /Next: /);

    since = Date.now();
    console.log(`  ...   waiting for ${hhmm} and the next one-minute check (up to 150 s)`);
    await until(() => bedside.pilot.state === true, 'The light rule did not fire', 150000);
    const firedAt = Date.now();
    assert.ok(firedAt >= due.getTime(), 'the rule fired before its time');
    assert.ok(firedAt - due.getTime() < 5 * 60000, 'the rule fired more than 5 minutes late');
    assert.deepEqual(writes(bedside, since), [{ state: true, dimming: 45, temp: 2700 }]);
    assert.deepEqual(writes(desk, since), []); assert.deepEqual(writes(hall, since), []);
    await until(async () => ((await evaluate('api.getCalendarSettings()')).routineOutcomes || []).some(e => e.name === 'Proof rule' && e.status === 'done'), 'The outcome was not recorded as done');
    const outcomes = (await evaluate('api.getCalendarSettings()')).routineOutcomes.filter(e => e.name === 'Proof rule');
    assert.equal(outcomes.length, 1, 'one occurrence, one ledger entry');
    assert.match(outcomes[0].occurrenceKey, /^v1:windows:local:lights:light-[a-z0-9-]+:\d{4}-\d{2}-\d{2}$/);
    await until(() => evaluate(`/Proof rule · Lights changed/.test(document.getElementById('routine-outcomes').textContent)`), 'Recent routine outcomes did not show the result', 10000);
    assert.equal(await evaluate('state.running === true || state.paused === true'), false, 'a timer started');
    // The card moves on to the next run by itself once the rule has fired.
    await until(async () => (await evaluate(nextText)) !== nextBefore, `The card still said "${nextBefore.trim()}" after the rule fired`, 10000);
    const nextAfter = (await evaluate(nextText)).trim();
    pass(`the rule fired ${Math.round((firedAt - due.getTime()) / 1000)} s after ${hhmm}, changed only the Bedroom light, recorded "Lights changed" once, started no timer, and its card moved on ("${nextBefore.trim()}" to "${nextAfter}")`);
    await evaluate(`document.getElementById('sch-light-rules').scrollIntoView({ block: 'start' }); document.querySelector('#sch-rules details.routine-history').open = true;`);
    await shot(app, 'schedule-outcome');

    // 5. A restart keeps the rule, the switch and the scene, and does not fire the rule again.
    await app.close(); app = null;
    since = Date.now();
    app = await launch(userData);
    const rules = await app.evaluate('api.getLightRules()');
    assert.equal(rules.runLightRules, true);
    assert.deepEqual(rules.rules.map(r => r.label), ['Proof rule']);
    assert.ok(((await app.evaluate('api.listLightScenes()')).saved || []).some(s => s.name === 'Proof evening'));
    await wait(3000);
    assert.deepEqual(writes(bedside, since).filter(p => p.dimming === 45), [], 'the claimed occurrence was sent again after a restart');
    pass('after a restart the rule, Run light rules and the saved scene are there, and the claimed occurrence is not sent again');
    await app.close(); app = null;

    // 6. The file this build wrote, in v11.5.2 and back.
    const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-light-control-downgrade-'));
    try {
      fs.copyFileSync(settingsFile, path.join(copyDir, 'settings.json'));
      const written = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).calendar.lightRules;
      const OLD = path.join(ROOT, 'test', 'fixtures', 'v11.5.2');
      const old = loadSettingsModule(path.join(OLD, 'settings.js'), copyDir);
      const providers = require(path.join(OLD, 'calendarProviders.js'));
      // The new profile's default Bedtime timer rule is still there; nothing
      // else may become an event.
      const timerRules = old.getSection('calendar').builtin;
      const events = providers.getDefaultCalendarEvents(timerRules, new Date(), 60);
      const fromTimers = providers.getDefaultCalendarEvents({ ...timerRules, rules: timerRules.rules.filter(r => r.label !== 'Proof rule') }, new Date(), 60);
      assert.equal(events.length, fromTimers.length, 'v11.5.2 scheduled something from a light rule');
      assert.ok(!JSON.stringify(events).includes('Proof rule'));
      old.updateSection('calendar', { builtin: { enabled: true, rules: [] } }, { requireSave: true });
      const afterOld = JSON.parse(fs.readFileSync(path.join(copyDir, 'settings.json'), 'utf8')).calendar;
      assert.deepEqual(afterOld.lightRules, written, 'v11.5.2 changed the light rules');
      assert.deepEqual(providers.getDefaultCalendarEvents(afterOld.builtin, new Date(), 60), []);
      const current = loadSettingsModule(path.join(ROOT, 'settings.js'), copyDir);
      assert.deepEqual(current.getSection('calendar').lightRules, written, 'this build did not read the rules back');
    } finally {
      fs.rmSync(copyDir, { recursive: true, force: true });
    }
    pass('the settings file this app wrote loads and saves in v11.5.2 with no timer from it, and this build reads the rules back unchanged');
    results.ok = true;
  } finally {
    if (app) await app.close();
    await Promise.all(sockets.map(socket => new Promise(resolve => socket.close(resolve))));
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, `light-control-${source ? 'source' : 'packaged'}.json`), JSON.stringify(results, null, 2));
    }
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
  console.log(`Light control Electron proof: ${results.checks.length} checks passed (${source ? 'source' : 'packaged'})`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
