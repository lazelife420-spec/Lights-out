'use strict';
// Whole-house Modes (houseModes.js, renderer-house-modes.js, main.js wiring).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('../houseModes');
const M = require('../renderer-house-modes.js');

const good = { id: 'house-a', name: 'Quiet', lights: { kind: 'builtin', id: 'night' }, wifi: 'block', minutes: 30, action: 'sleep' };
const router = { enabled: true, provider: 'netgear' };

test('a valid mode round-trips; unknown keys, bad scenes, endings and lengths are refused', () => {
  assert.deepEqual(H.validateMode(good), { ok: true, mode: good });
  assert.equal(H.validateMode({ ...good, script: 'x' }).ok, false);
  assert.equal(H.validateMode({ ...good, lights: { kind: 'builtin', id: 'nope' } }).ok, false);
  assert.equal(H.validateMode({ ...good, lights: { kind: 'saved', id: 'Bad ID' } }).ok, false);
  assert.equal(H.validateMode({ ...good, action: 'restart' }).ok, false, 'restart is not a house ending');
  assert.equal(H.validateMode({ ...good, action: 'logout' }).ok, false);
  assert.equal(H.validateMode({ ...good, minutes: 0 }).ok, false);
  assert.equal(H.validateMode({ ...good, minutes: 1441 }).ok, false);
  assert.equal(H.validateMode({ ...good, minutes: 2.5 }).ok, false);
  assert.equal(H.validateMode({ ...good, wifi: 'adapter' }).ok, false);
  assert.equal(H.validateMode({ ...good, id: 'light-a' }).ok, false);
  assert.equal(H.validateMode({ ...good, name: '   ' }).ok, false);
  assert.equal(H.validateMode({ ...good, lights: null }).mode.lights, null);
  assert.equal(H.validateMode({ ...good, name: 'a\u2028b' }).mode.name, 'a b');
});

test('never-saved shows the defaults; a saved empty list stays empty; bad entries are dropped', () => {
  assert.equal(H.validateLibrary(undefined).length, H.DEFAULT_MODES.length);
  assert.equal(H.validateLibrary({}).length, H.DEFAULT_MODES.length);
  assert.deepEqual(H.validateLibrary({ modes: [] }), []);
  const lib = H.validateLibrary({ modes: [good, { ...good }, { ...good, id: 'house-b', action: 'restart' }] });
  assert.deepEqual(lib.map(m => m.id), ['house-a']);
  for (const mode of H.DEFAULT_MODES) assert.ok(H.validateMode(mode).ok, `${mode.id} default is valid`);
});

test('save is all or nothing: duplicates, too many or one bad mode save nothing', () => {
  assert.equal(H.checkForSave([good]).ok, true);
  assert.equal(H.checkForSave([good, { ...good }]).ok, false);
  assert.equal(H.checkForSave([good, { ...good, id: 'house-b', name: 'quiet' }]).ok, false, 'names are unique ignoring case');
  assert.equal(H.checkForSave([good, { ...good, id: 'house-b', name: 'B', minutes: -1 }]).ok, false);
  const many = Array.from({ length: H.MAX_MODES + 1 }, (_, i) => ({ ...good, id: `house-${i}`, name: `M${i}` }));
  assert.equal(H.checkForSave(many).ok, false);
  assert.equal(H.checkForSave('x').ok, false);
});

test('Wi-Fi blocks only with a router or webhook, never in Test Mode or a QA launch', () => {
  assert.equal(H.wifiReady(router), true);
  assert.equal(H.wifiReady({ enabled: true, provider: 'webhook' }), true);
  assert.equal(H.wifiReady({ enabled: true, provider: 'adapter' }), false, 'this PC\'s own Wi-Fi is left out');
  assert.equal(H.wifiReady({ enabled: false, provider: 'netgear' }), false);
  assert.equal(H.wifiReady({ enabled: true, provider: 'tplink' }), false, 'TP-Link cannot confirm a block');
  assert.equal(H.planStart(good, { wifiConfig: router, lightsReady: true }).wifi.run, true);
  assert.equal(H.planStart(good, { wifiConfig: router, lightsReady: true, dryRun: true }).wifi.run, false);
  assert.equal(H.planStart(good, { wifiConfig: router, lightsReady: true, qaLaunch: true }).wifi.run, false);
  assert.equal(H.planStart({ ...good, wifi: 'leave' }, { wifiConfig: router }).wifi.run, false);
  // Test Mode promises no light or Wi-Fi change, so a house mode keeps the lights too.
  const test = H.planStart({ ...good, lights: { kind: 'builtin', id: 'night' } }, { wifiConfig: router, lightsReady: true, dryRun: true });
  assert.equal(test.lights.run, false);
  assert.match(test.lights.reason, /Test Mode/);
  assert.equal(H.planStart({ ...good, lights: { kind: 'builtin', id: 'night' } }, { wifiConfig: router, lightsReady: true }).lights.run, true);
});

test('the plan carries the timer and skips lights that are not set up', () => {
  const plan = H.planStart(good, { wifiConfig: router, lightsReady: false });
  assert.deepEqual(plan.timer, { durationSeconds: 1800, action: 'sleep' });
  assert.equal(plan.lights.run, false);
  assert.match(plan.lights.reason, /not set up/);
  assert.deepEqual(H.planStart(good, { lightsReady: true }).lights, { run: true, ref: { kind: 'builtin', id: 'night' } });
});

test('describe says what the mode sets', () => {
  assert.equal(H.describe(good), 'Lights: Night · Wi-Fi blocked · 30 min, then sleep');
  assert.equal(H.describe({ ...good, lights: null, wifi: 'leave', minutes: 90, action: 'shutdown' }), 'Wi-Fi left on · 1 h 30 min, then shut down');
  assert.equal(H.describe({ ...good, lights: { kind: 'saved', id: 'mine' } }, { mine: 'Reading' }).split(' · ')[0], 'Lights: Reading');
});

test('editor fields become a mode main accepts', () => {
  const mode = M.fromFields({ id: 'house-x', name: '  Late  film ', scene: 'builtin:dim', wifi: 'block', minutes: '95', action: 'hibernate' });
  assert.deepEqual(mode, { id: 'house-x', name: 'Late film', lights: { kind: 'builtin', id: 'dim' }, wifi: 'block', minutes: 95, action: 'hibernate' });
  assert.ok(H.validateMode(mode).ok);
  assert.equal(M.fromFields({ id: 'house-x', name: 'a', scene: '', minutes: '5', action: 'restart' }).action, 'sleep');
  assert.equal(M.fromFields({ id: 'house-x', name: 'a', scene: '<img>', minutes: '5' }).lights, null);
  assert.match(M.newId([]), H.MODE_ID_PATTERN);
});

test('the start notice is honest about what happened', () => {
  assert.match(M.startMessage({ success: false, message: 'A Lights Out run is already active.' }), /already active/);
  const msg = M.startMessage({ success: true, name: 'Quiet', dryRun: true, steps: { lights: { status: 'done' }, wifi: { status: 'skipped', reason: 'Test Mode keeps Wi-Fi on' } } });
  assert.match(msg, /Test Mode, nothing will power off/);
  assert.match(msg, /Lights set/);
  assert.match(msg, /Wi-Fi not blocked: Test Mode keeps Wi-Fi on/);
  assert.match(M.startMessage({ success: true, name: 'Q', steps: { wifi: { status: 'pending' } } }), /until the timer ends/);
});

test('main starts the timer before lights or Wi-Fi, and Wi-Fi uses the run\'s own session', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const start = src.indexOf("ipcMain.handle('start-house-mode'");
  const handler = src.slice(start, src.indexOf('\n});', start));
  assert.ok(start > 0);
  assert.match(handler, /fromPrimaryWindow\(event\)[\s\S]*startHouseModeNow\(id, 'this-pc', tonight\)/);
  // The window and the tray's "Put the house to bed" share one body.
  const fnAt = src.indexOf('async function startHouseModeNow(id, origin, tonight)');
  assert.ok(fnAt > 0);
  const body = src.slice(fnAt, src.indexOf('\n}\n', fnAt));
  assert.match(body, /isRunActive\(\)/);
  const timerAt = body.indexOf('startTimer(');
  assert.ok(timerAt > 0 && timerAt < body.indexOf('wifiLifecycle.block(') && timerAt < body.indexOf('lightControl.applyScene('));
  assert.match(body, /windDownChanges\.wifiSession/);
  assert.match(body, /!session\.dryRun/);
  assert.match(body, /realLightsAllowed: !ctx\.qaLaunch/);
  assert.doesNotMatch(body, /wifiLifecycle\.begin\(/, 'a house mode never opens a Wi-Fi session of its own');
});

test('renderer writes user text with textContent only', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-house-modes.js'), 'utf8');
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('renderer-house-modes.js loads after renderer.js, which declares api', () => {
  // The section checks `typeof api` once at load and hides itself for good if
  // api is not declared yet, so it must come after renderer.js.
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const at = (src) => html.indexOf(`<script src="${src}"></script>`);
  assert.ok(at('renderer.js') >= 0 && at('renderer-house-modes.js') >= 0);
  assert.ok(at('renderer-house-modes.js') > at('renderer.js'), 'renderer-house-modes.js must load after renderer.js');
});

test('a Mode that turns the lights off is recorded in the nightly proof', () => {
  assert.equal(H.sceneTurnsLightsOff({ kind: 'builtin', id: 'off' }), true);
  for (const id of ['night', 'dim', 'bright']) assert.equal(H.sceneTurnsLightsOff({ kind: 'builtin', id }), false);
  const saved = [
    { id: 'all-dark', lights: [{ light: '192.168.0.2', on: false }, { light: '192.168.0.3', on: false }] },
    { id: 'one-lamp', lights: [{ light: '192.168.0.2', on: false }, { light: '192.168.0.3', on: true, level: 10 }] }
  ];
  assert.equal(H.sceneTurnsLightsOff({ kind: 'saved', id: 'all-dark' }, saved), true);
  assert.equal(H.sceneTurnsLightsOff({ kind: 'saved', id: 'one-lamp' }, saved), false);
  assert.equal(H.sceneTurnsLightsOff({ kind: 'saved', id: 'missing' }, saved), false);
  assert.equal(H.sceneTurnsLightsOff(null), false);
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const handler = main.slice(main.indexOf("ipcMain.handle('start-house-mode'"), main.indexOf('// Override Tax IPC.'));
  assert.match(handler, /houseModes\.sceneTurnsLightsOff\(plan\.lights\.ref, savedLightScenes\(\)\)/);
  assert.match(handler, /recordProofEvent\(\{ kind: 'lights\.off', source: 'house-mode', confirmed/);
  assert.match(handler, /!ctx\.qaLaunch && houseModes\.sceneTurnsLightsOff/);
});

test('tonight\'s length and ending win for one start; anything out of range starts nothing', () => {
  const saved = { id: 'house-quiet', name: 'Quiet Evening', lights: null, wifi: 'leave', minutes: 30, action: 'sleep' };
  assert.deepEqual(H.forTonight(saved), { ok: true, mode: saved }, 'the tray and Modes pass nothing');
  const asked = H.forTonight(saved, { seconds: 3600, action: 'none' });
  assert.equal(asked.ok, true);
  assert.deepEqual(H.planStart(asked.mode).timer, { durationSeconds: 3600, action: 'none' });
  assert.equal(saved.minutes, 30, 'the saved Mode is untouched');
  for (const bad of [{ seconds: 0, action: 'sleep' }, { seconds: 1.5, action: 'sleep' }, { seconds: 24 * 3600 + 1, action: 'sleep' }, { seconds: '60', action: 'sleep' }, { seconds: 60, action: 'format' }, { seconds: 60 }, 'x', []]) {
    const r = H.forTonight(saved, bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.error, /Nothing was changed/);
  }
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const body = main.slice(main.indexOf('async function startHouseModeNow('));
  assert.ok(body.indexOf('if (!asked.ok)') < body.indexOf('startTimer('), 'refused before anything starts');
});

test('a mode card names the lights and devices it touches', () => {
  const H = require('../houseModes');
  const lights = [{ id: 'a', name: 'Desk lamp' }, { id: 'b', name: 'Ceiling' }, { id: 'c', name: 'Bedside' }, { id: 'd', name: 'Shelf' }];
  const devices = H.wifiDevices({ provider: 'hitron', deviceMacs: ['aa:bb:cc:dd:ee:01', 'aa:bb:cc:dd:ee:02'], deviceNames: { 'aa:bb:cc:dd:ee:01': 'Xbox' } });
  assert.deepEqual(devices, { webhook: false, names: ['Xbox'], unnamed: 1 });
  const mode = { ...good, wifi: 'block', lights: { kind: 'builtin', id: 'night' }, lightIds: null, plan: {} };
  const who = (m, ctx) => M.steps(m, ctx).map(s => (s.who ? s.who.text : ''));
  assert.deepEqual(who(mode, { lights, wifiDevices: devices }), ['Desk lamp, Ceiling, Bedside and 1 more', 'Xbox and 1 unnamed device', '']);
  assert.equal(M.steps(mode, { lights })[0].who.all, 'Desk lamp, Ceiling, Bedside and Shelf');
  // A saved scene names only its own lights, and never claims one it cannot see.
  const scenes = [{ id: 'read', lights: [{ light: 'b' }, { light: 'gone' }] }];
  const saved = { ...mode, lights: { kind: 'saved', id: 'read' }, lightIds: H.sceneLightIds({ kind: 'saved', id: 'read' }, scenes) };
  assert.equal(who(saved, { lights })[0], 'Ceiling and 1 other light');
  assert.deepEqual(who(saved, {}).slice(0, 2), ['2 lights', '']);
  assert.equal(who(mode, {})[0], 'Every light you set up');
  assert.deepEqual(who({ ...mode, lights: null, wifi: 'leave' }, { lights, wifiDevices: devices }), ['', '', '']);
  assert.equal(who(mode, { wifiDevices: H.wifiDevices({ provider: 'webhook' }) })[1], 'The devices your webhook controls');
  assert.equal(who(mode, { wifiDevices: H.wifiDevices({}) })[1], 'No devices chosen yet');
});

test('a mode card says what it does to the lights, the Wi-Fi and the PC in three lines', () => {
  const summary = 'Lights: Night (very low, warm) · Wi-Fi blocked · Sleep after 90 min';
  const on = M.steps({ ...good, minutes: 90, summary, plan: { lights: { run: true }, wifi: { run: true } } });
  assert.deepEqual(on.map(s => [s.key, s.value, s.state]), [['lights', 'Night (very low, warm)', 'on'], ['wifi', 'Blocked for 1 h 30 min, then back on', 'on'], ['pc', on[2].value, 'on']]);
  assert.match(on[2].value, /after 1 h 30 min$/);
  // A step the app will skip tonight says so, with the reason; one that was never asked for is plainly off.
  const held = M.steps({ ...good, summary, plan: { lights: { run: true }, wifi: { run: false, reason: 'ROUTER_OFF' } } });
  assert.equal(held[1].state, 'held');
  assert.ok(held[1].why && held[1].reason === 'ROUTER_OFF');
  const off = M.steps({ ...good, lights: null, wifi: 'keep', summary: 'Wi-Fi left on · Sleep after 30 min', plan: {} });
  assert.deepEqual(off.slice(0, 2).map(s => [s.value, s.state]), [['Left as they are', 'off'], ['Left on', 'off']]);
});
