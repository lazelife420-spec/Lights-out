'use strict';
// The Lights panel in main (lightControl.js, LIGHT_CONTROL_V1 step 1).
//
// Every refusal happens before a single light is touched: a request that is
// not a plain object, unknown or prototype keys, too many IDs, an ID that is
// not a configured light (a raw address included), values out of range, a
// colour that is not #rrggbb, a scene outside 1-28 or on Hue.
//
// A hand change while a run holds the lights takes the light out of the run:
// the dim, the final off (also Off at End, which has no snapshot, and the Hue
// room path) and the cancel restore all leave it alone. The webhook cannot be
// taken out of a run, so it is read-only while a run holds the lights.
//
// No real device is contacted: WiZ requests are stubbed and its lights use
// loopback addresses, Hue is a loopback fake bridge, the webhook a loopback
// HTTP server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const wiz = require('../wizLights');
const smart = require('../smartLights');
const lightControl = require('../lightControl');
const { makeCertificates, startFakeBridge, listen } = require('./helpers/fake-hue-bridge.cjs');

const A = '127.0.0.21';
const B = '127.0.0.22';

function wizSetup(t, overrides = {}) {
  const cfg = { provider: 'wiz', mode: 'gradual_dim', dimMinutes: 10, wizAddresses: [A, B],
    wizDevices: [{ ip: A, name: 'Bed lamp', room: 'Bedroom' }, { ip: B, name: 'Desk', room: 'Office' }],
    enabled: true, ...overrides };
  smart.loadConfig({ ...cfg, verifiedConfigKey: smart.configurationKey(cfg) });
  assert.equal(smart.isVerifiedForSetup(), true, 'fixture setup is verified');
  lightControl.resetCapabilities();
  t.after(async () => {
    await smart.whenIdle();
    smart.resetSmartLightState();
    smart.loadConfig({ provider: 'none', enabled: false, verifiedConfigKey: '', wizAddresses: [], wizDevices: [], httpUrl: '' });
    lightControl.resetCapabilities();
  });
}

// bulbs: { ip: { pilot, module?, silent? } }. Records every request.
function fakeWiz(t, bulbs) {
  const sent = [];
  const original = wiz.request;
  wiz.request = async (ip, method, params) => {
    sent.push({ ip, method, params: { ...params } });
    const bulb = bulbs[ip];
    if (!bulb || bulb.silent) return { success: false, code: 'TIMEOUT', message: 'WiZ did not answer.' };
    if (method === 'getPilot') return { success: true, result: { ...bulb.pilot } };
    if (method === 'getSystemConfig') return bulb.module ? { success: true, result: { moduleName: bulb.module } } : { success: false, code: 'TIMEOUT' };
    if (method === 'setPilot') { Object.assign(bulb.pilot, params); return { success: true, result: { success: true } }; }
    return { success: false, code: 'INVALID_METHOD' };
  };
  t.after(() => { wiz.request = original; });
  return { sent, writes: () => sent.filter(s => s.method === 'setPilot') };
}

// The run's own WiZ operations, stubbed at the module surface smartLights uses.
function stubRunWiz(t, snapshotFor) {
  const calls = { dim: [], off: [], restore: [] };
  const saved = { readStates: wiz.readStates, dimStates: wiz.dimStates, setLights: wiz.setLights, restoreStates: wiz.restoreStates };
  wiz.readStates = async addresses => snapshotFor(addresses);
  wiz.dimStates = async snapshot => { calls.dim.push(snapshot.filter(i => i.pilot.state && !i.released).map(i => i.ip)); return { success: true }; };
  wiz.setLights = async (addresses, options) => { calls.off.push({ addresses: [...addresses], options }); return { success: true, code: 'OK' }; };
  wiz.restoreStates = async snapshot => { calls.restore.push((snapshot || []).filter(i => !i.released).map(i => i.ip)); return { success: true }; };
  t.after(() => Object.assign(wiz, saved));
  return calls;
}

const onBulbs = () => ({ [A]: { pilot: { state: true, dimming: 80, temp: 2700 } }, [B]: { pilot: { state: true, dimming: 60, temp: 3000 } } });
const snapshotOf = addresses => addresses.map(ip => ({ ip, pilot: { state: true, dimming: 80 } }));

// ── Refusals: nothing is sent ───────────────────────────────────────────────

test('a request that is not a plain object with ids and change is refused', async t => {
  wizSetup(t);
  const { sent } = fakeWiz(t, onBulbs());
  for (const request of [null, undefined, 'on', 42, [A], new Date(), { ids: [A] }, { change: { on: true } }]) {
    const res = await lightControl.setLights(request);
    assert.equal(res.success, false, `refused: ${JSON.stringify(request)}`);
    assert.equal(res.code, 'INVALID_REQUEST');
  }
  assert.equal((await lightControl.setLights({ ids: [A], change: { on: true }, extra: 1 })).code, 'INVALID_REQUEST', 'unknown request key');
  assert.equal((await lightControl.setLights({ ids: [A], change: { on: true, power: 'max' } })).code, 'INVALID_REQUEST', 'unknown change key');
  assert.equal((await lightControl.setLights({ ids: [A], change: {} })).code, 'INVALID_REQUEST', 'empty change');
  assert.deepEqual(sent, []);
});

test('prototype keys are refused, in the request and in the change', async t => {
  wizSetup(t);
  const { sent } = fakeWiz(t, onBulbs());
  // JSON.parse (and IPC structured clone) make __proto__ an own key.
  const requests = [
    JSON.parse(`{"ids":["${A}"],"change":{"on":true},"__proto__":{"polluted":true}}`),
    JSON.parse(`{"ids":["${A}"],"change":{"on":true,"__proto__":{"level":100}}}`),
    { ids: [A], change: { on: true }, constructor: {} },
    { ids: [A], change: { on: true, prototype: 1 } },
    { ids: [A], change: Object.assign(Object.create({ inherited: true }), { on: true }) }
  ];
  for (const request of requests) assert.equal((await lightControl.setLights(request)).code, 'INVALID_REQUEST');
  assert.equal({}.polluted, undefined, 'nothing was polluted');
  assert.deepEqual(sent, []);
});

test('ids must be a non-empty array of at most 64 strings', async t => {
  wizSetup(t);
  const { sent } = fakeWiz(t, onBulbs());
  assert.equal((await lightControl.setLights({ ids: A, change: { on: true } })).code, 'INVALID_REQUEST', 'a bare string');
  assert.equal((await lightControl.setLights({ ids: [], change: { on: true } })).code, 'INVALID_REQUEST', 'empty');
  assert.equal((await lightControl.setLights({ ids: [A, 7], change: { on: true } })).code, 'INVALID_REQUEST', 'a number');
  assert.equal((await lightControl.setLights({ ids: [A, ''], change: { on: true } })).code, 'INVALID_REQUEST', 'an empty ID');
  assert.equal((await lightControl.setLights({ ids: [A, 'x'.repeat(65)], change: { on: true } })).code, 'INVALID_REQUEST', 'an overlong ID');
  const sparse = [A]; sparse[2] = B;
  assert.equal((await lightControl.setLights({ ids: sparse, change: { on: true } })).code, 'INVALID_REQUEST', 'a sparse array');
  const many = Array.from({ length: lightControl.MAX_IDS + 1 }, () => A);
  assert.equal((await lightControl.setLights({ ids: many, change: { on: true } })).code, 'TOO_MANY_LIGHTS');
  assert.deepEqual(sent, []);
});

test('an ID that is not a configured light is refused, a raw local address included', async t => {
  wizSetup(t);
  const { sent } = fakeWiz(t, onBulbs());
  for (const id of ['192.168.0.50', '127.0.0.23', ` ${A}`, `${A} `, '127.000.000.021', 'webhook', '1', '../lights']) {
    const res = await lightControl.setLights({ ids: [A, id], change: { on: true } });
    assert.equal(res.code, 'UNKNOWN_LIGHT', `refused: ${JSON.stringify(id)}`);
    assert.match(res.message, /Nothing was changed/);
  }
  assert.deepEqual(sent, [], 'not even the configured light in the same request was touched');
});

test('values are clamped to their ranges; non-numbers, bad colours and bad scenes are refused', async t => {
  const ok = change => lightControl.validateRequest({ ids: [A], change });
  assert.deepEqual(ok({ on: true, level: 0 }).change, { on: true, level: 10 });
  assert.deepEqual(ok({ on: true, level: 250 }).change, { on: true, level: 100 });
  assert.deepEqual(ok({ on: true, level: 40.6 }).change, { on: true, level: 41 });
  assert.deepEqual(ok({ white: 1000 }).change, { white: 2200 });
  assert.deepEqual(ok({ white: 9000 }).change, { white: 6500 });
  assert.deepEqual(ok({ color: '#FFAA00' }).change, { color: '#ffaa00' });
  assert.deepEqual(ok({ scene: 28 }).change, { scene: 28 });
  for (const change of [{ level: '50' }, { level: NaN }, { level: Infinity }, { level: null }, { white: '2700' }, { white: -Infinity }]) {
    assert.equal(ok(change).code, 'INVALID_VALUE', JSON.stringify(change));
  }
  for (const color of ['red', '#fff', '#gggggg', 'ffaa00', '#ffaa001', 0xffaa00]) {
    assert.equal(ok({ color }).code, 'INVALID_VALUE', String(color));
  }
  for (const scene of [0, 29, 1.5, '3', -1]) assert.equal(ok({ scene }).code, 'INVALID_VALUE', String(scene));
  assert.equal(ok({ on: 'yes' }).code, 'INVALID_VALUE');
  assert.equal(ok({ on: false, level: 20 }).code, 'CONFLICT', 'off takes nothing else');
  assert.equal(ok({ white: 2700, color: '#ff0000' }).code, 'CONFLICT', 'one look at a time');
  assert.equal(ok({ scene: 4, white: 2700 }).code, 'CONFLICT');
});

test('nothing is read or changed until the setup is chosen and verified', async t => {
  const cfg = { provider: 'wiz', mode: 'gradual_dim', wizAddresses: [A], enabled: true };
  smart.loadConfig({ ...cfg, verifiedConfigKey: '' });
  t.after(() => smart.loadConfig({ provider: 'none', enabled: false, verifiedConfigKey: '', wizAddresses: [] }));
  const { sent } = fakeWiz(t, onBulbs());
  assert.equal((await lightControl.setLights({ ids: [A], change: { on: true } })).code, 'NOT_VERIFIED');
  const list = await lightControl.listLights();
  assert.equal(list.code, 'NOT_VERIFIED');
  assert.equal(list.ready, false);
  smart.loadConfig({ provider: 'none' });
  assert.equal((await lightControl.setLights({ ids: [A], change: { on: true } })).code, 'NOT_SET_UP');
  assert.deepEqual(sent, []);
});

test('a QA, proof or installer-verification launch changes only loopback lights', async t => {
  const real = '10.0.0.77';
  wizSetup(t, { wizAddresses: [A, real] });
  const { sent, writes } = fakeWiz(t, { ...onBulbs(), [real]: { pilot: { state: true, dimming: 50 } } });
  const refused = await lightControl.setLights({ ids: [A, real], change: { on: false } }, { realLightsAllowed: false });
  assert.equal(refused.code, 'QA_LAUNCH');
  assert.deepEqual(sent, []);
  const loopback = await lightControl.setLights({ ids: [A], change: { on: false } }, { realLightsAllowed: false });
  assert.equal(loopback.success, true);
  assert.deepEqual(writes().map(w => w.ip), [A]);
});

test('the module never reaches the timer, power, Wi-Fi or settings', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lightControl.js'), 'utf8');
  const requires = [...src.matchAll(/require\(\s*'([^']+)'\s*\)/g)].map(m => m[1]).sort();
  assert.deepEqual(requires, ['./lightScenes', './smartLights', './wizLights']);
  assert.doesNotMatch(src, /dryRun|startTimer|cancelTimer|shutdown|wifiGuard|settingsStore|child_process/);
  // lightScenes.js (step 3) is pure: it requires nothing at all.
  const scenes = fs.readFileSync(path.join(__dirname, '..', 'lightScenes.js'), 'utf8');
  assert.equal([...scenes.matchAll(/require\(/g)].length, 0);
  assert.doesNotMatch(scenes, /dryRun|startTimer|cancelTimer|shutdown|wifiGuard|settingsStore|child_process/);
});

// ── WiZ reads and writes ────────────────────────────────────────────────────

test('WiZ: the list reads each configured light without changing one', async t => {
  wizSetup(t);
  const bulbs = onBulbs();
  bulbs[A].module = 'ESP01_SHRGB1C_31';
  bulbs[B].silent = true;
  const { sent, writes } = fakeWiz(t, bulbs);
  const list = await lightControl.listLights();
  assert.equal(list.success, true);
  assert.equal(list.provider, 'wiz');
  assert.deepEqual(list.rooms, ['Bedroom', 'Office']);
  const [lamp, desk] = list.lights;
  assert.deepEqual([lamp.id, lamp.name, lamp.room, lamp.on, lamp.level, lamp.white, lamp.canColor, lamp.canScene], [A, 'Bed lamp', 'Bedroom', true, 80, 2700, true, true]);
  assert.deepEqual([desk.id, desk.reachable, desk.stateKnown, desk.on], [B, false, false, null], 'a light that does not answer is shown as not answering');
  assert.match(list.message, /1 of 2 WiZ lights answered/);
  assert.deepEqual(writes(), []);
  assert.ok(sent.every(s => s.method === 'getPilot' || s.method === 'getSystemConfig'));
});

test('WiZ: on with a level and warmth switches lights on; off switches them off', async t => {
  wizSetup(t);
  const bulbs = { [A]: { pilot: { state: false, dimming: 30 } }, [B]: { pilot: { state: true, dimming: 60 } } };
  const { writes } = fakeWiz(t, bulbs);
  const on = await lightControl.setLights({ ids: [A, B], change: { on: true, level: 40, white: 2700 } });
  assert.equal(on.success, true);
  assert.equal(on.message, '2 of 2 lights confirmed.');
  assert.deepEqual(writes().map(w => [w.ip, w.params]), [[A, { state: true, dimming: 40, temp: 2700 }], [B, { state: true, dimming: 40, temp: 2700 }]]);
  assert.deepEqual(on.releasedFromRun, [], 'no run holds the lights');
  const off = await lightControl.setLights({ ids: [A], change: { on: false } });
  assert.equal(off.success, true);
  assert.deepEqual(writes().at(-1).params, { state: false });
  const scene = await lightControl.setLights({ ids: [B], change: { on: true, scene: 6 } });
  assert.deepEqual(writes().at(-1).params, { state: true, sceneId: 6 });
  assert.equal(scene.success, true);
});

test('WiZ: an adjustment changes only lights that are on and never switches one on', async t => {
  wizSetup(t);
  const bulbs = { [A]: { pilot: { state: false, dimming: 30 } }, [B]: { pilot: { state: true, dimming: 60 } } };
  const { writes } = fakeWiz(t, bulbs);
  const res = await lightControl.setLights({ ids: [A, B], change: { level: 25, color: '#ff8000' } });
  assert.equal(res.success, true);
  assert.equal(res.message, '1 of 2 lights confirmed. 1 was off and left off.');
  assert.deepEqual(writes().map(w => [w.ip, w.params]), [[B, { dimming: 25, r: 255, g: 128, b: 0 }]], 'no state key: power is never touched');
  assert.equal(bulbs[A].pilot.state, false);
});

test('WiZ: a light that does not confirm is reported, not shown as changed', async t => {
  wizSetup(t);
  const bulbs = onBulbs();
  bulbs[B].silent = true;
  fakeWiz(t, bulbs);
  const res = await lightControl.setLights({ ids: [A, B], change: { on: true, level: 50 } });
  assert.equal(res.success, false);
  assert.equal(res.code, 'PARTIAL');
  assert.deepEqual(res.unconfirmed, [B]);
  assert.equal(res.message, '1 of 2 lights confirmed. 1 did not confirm.');
});

test('WiZ: a bulb whose type takes no colour is not sent one', async t => {
  wizSetup(t);
  const bulbs = onBulbs();
  bulbs[A].module = 'ESP03_SHDW1_01'; // dimmable white only
  bulbs[B].module = 'ESP56_SHTW3_01'; // tunable white
  const { writes } = fakeWiz(t, bulbs);
  await lightControl.listLights(); // learns the module types
  const colour = await lightControl.setLights({ ids: [A, B], change: { color: '#00ff00' } });
  assert.deepEqual(colour.lights.map(l => [l.id, l.code]), [[A, 'UNSUPPORTED'], [B, 'UNSUPPORTED']]);
  const warmth = await lightControl.setLights({ ids: [A, B], change: { white: 3000 } });
  assert.deepEqual(warmth.lights.map(l => [l.id, l.code]), [[A, 'UNSUPPORTED'], [B, 'OK']]);
  assert.deepEqual(writes().map(w => w.ip), [B]);
  assert.deepEqual(lightControl.wizCapabilityFrom('ESP01_SHRGB_03'), { canColor: true, canWhite: true });
  assert.equal(lightControl.wizCapabilityFrom(''), null);
});

// ── Taken out of a run by hand (WiZ) ────────────────────────────────────────

test('WiZ: outside a run\'s light window nothing is released', async t => {
  wizSetup(t);
  fakeWiz(t, onBulbs());
  const run = stubRunWiz(t, snapshotOf);
  const res = await lightControl.setLights({ ids: [A], change: { level: 30 } });
  assert.deepEqual(res.releasedFromRun, []);
  assert.doesNotMatch(res.message, /now yours/);
  // A run that starts afterwards dims the light from its new level as usual.
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  smart.updateSmartLightTick(300);
  await smart.whenIdle();
  assert.deepEqual(run.dim.at(-1), [A, B]);
});

test('WiZ: a hand change during the dim takes the light out of the dim, the final off and the restore', async t => {
  wizSetup(t);
  fakeWiz(t, onBulbs());
  const run = stubRunWiz(t, snapshotOf);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  assert.equal(smart.isRunHoldingLights(), true);
  smart.updateSmartLightTick(500);
  await smart.whenIdle();
  assert.deepEqual(run.dim.at(-1), [A, B]);

  const res = await lightControl.setLights({ ids: [A], change: { on: true, level: 70 } });
  assert.equal(res.success, true);
  assert.deepEqual(res.releasedFromRun, [A]);
  assert.match(res.message, /This light is now yours; the current run will leave it alone\./);

  smart.updateSmartLightTick(300);
  await smart.whenIdle();
  assert.deepEqual(run.dim.at(-1), [B], 'the dim leaves it alone');

  // A cancel restores only the light the run still holds.
  await smart.restoreWizOriginalState();
  assert.deepEqual(run.restore.at(-1), [B]);
});

test('WiZ: the final off skips a light changed by hand', async t => {
  wizSetup(t);
  fakeWiz(t, onBulbs());
  const run = stubRunWiz(t, snapshotOf);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  await lightControl.setLights({ ids: [B], change: { level: 90 } });
  const off = await smart.invokeSmartLightOff();
  assert.equal(off.success, true);
  assert.deepEqual(run.off.map(c => c.addresses), [[A]]);
});

test('WiZ: a light that was sent nothing stays in the run', async t => {
  wizSetup(t);
  const bulbs = onBulbs();
  bulbs[A].module = 'ESP03_SHDW1_01'; // dimmable white only: takes no colour
  const { writes } = fakeWiz(t, bulbs);
  await lightControl.listLights(); // learns the module types
  const run = stubRunWiz(t, snapshotOf);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  const res = await lightControl.setLights({ ids: [A, B], change: { color: '#00ff00' } });
  assert.deepEqual(res.lights.map(l => [l.id, l.code]), [[A, 'UNSUPPORTED'], [B, 'OK']]);
  assert.equal(Object.hasOwn(res.lights[0], 'notSent'), false, 'the internal mark is not returned');
  assert.deepEqual(res.releasedFromRun, [B], 'only the light that was sent a change leaves the run');
  assert.deepEqual(writes().map(w => w.ip), [B]);
  await smart.restoreWizOriginalState();
  assert.deepEqual(run.restore.at(-1), [A], 'the cancel still restores the light that was not changed');
});

test('WiZ: an adjustment to a light that is off sends nothing and leaves it in the run', async t => {
  wizSetup(t);
  const bulbs = onBulbs();
  fakeWiz(t, bulbs);
  const run = stubRunWiz(t, snapshotOf);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  bulbs[B].pilot.state = false;
  const res = await lightControl.setLights({ ids: [B], change: { level: 40 } });
  assert.deepEqual(res.lights.map(l => [l.id, l.code]), [[B, 'OFF']]);
  assert.deepEqual(res.releasedFromRun, []);
  assert.doesNotMatch(res.message, /now yours/);
  const off = await smart.invokeSmartLightOff();
  assert.equal(off.success, true);
  assert.deepEqual(run.off.map(c => c.addresses), [[A, B]], 'the final off still includes it');
});

test('WiZ: a light already changed by hand stays released when a later change sends it nothing', async t => {
  wizSetup(t);
  const bulbs = onBulbs();
  fakeWiz(t, bulbs);
  const run = stubRunWiz(t, snapshotOf);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  await lightControl.setLights({ ids: [A], change: { on: false } });
  const res = await lightControl.setLights({ ids: [A, B], change: { level: 40 } });
  assert.deepEqual(res.lights.map(l => [l.id, l.code]), [[A, 'OFF'], [B, 'OK']]);
  assert.deepEqual([...res.releasedFromRun].sort(), [A, B]);
  await smart.restoreWizOriginalState();
  assert.deepEqual(run.restore.at(-1), [], 'neither light goes back to the run');
});

test('WiZ: a light rule write is refused, and nothing released, while a run holds the lights', async t => {
  wizSetup(t);
  const { writes } = fakeWiz(t, onBulbs());
  const run = stubRunWiz(t, snapshotOf);
  const before = await lightControl.setLights({ ids: [A], change: { level: 50 } }, { refuseWhileRunHolds: true });
  assert.equal(before.success, true, 'outside a run the rule writes as usual');
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  const res = await lightControl.setLights({ ids: [A, B], change: { on: true, level: 90 } }, { refuseWhileRunHolds: true });
  assert.equal(res.code, 'RUN_HOLDS_LIGHTS');
  assert.equal(writes().length, 1, 'nothing more was sent');
  const scene = await lightControl.applyScene({ kind: 'builtin', id: 'bright' }, [], { refuseWhileRunHolds: true });
  assert.equal(scene.code, 'RUN_HOLDS_LIGHTS');
  assert.equal(writes().length, 1);
  await smart.restoreWizOriginalState();
  assert.deepEqual(run.restore.at(-1), [A, B], 'both lights still belong to the run');
});

test('WiZ Off at End (no snapshot): the final off skips a light changed by hand', async t => {
  wizSetup(t, { mode: 'off_at_end', timerBeacon: false });
  fakeWiz(t, onBulbs());
  const run = stubRunWiz(t, snapshotOf);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  assert.equal(smart.isRunHoldingLights(), true, 'Off at End holds the lights for its last minutes');
  const res = await lightControl.setLights({ ids: [A], change: { on: true } });
  assert.deepEqual(res.releasedFromRun, [A]);
  await smart.invokeSmartLightOff();
  assert.deepEqual(run.off.map(c => c.addresses), [[B]]);

  // Both changed by hand: nothing is switched off.
  smart.resetSmartLightState();
  run.off.length = 0;
  smart.startSmartLightDim(600);
  await lightControl.setLights({ ids: [A, B], change: { on: true } });
  const skipped = await smart.invokeSmartLightOff();
  assert.equal(skipped.code, 'SKIPPED');
  assert.deepEqual(run.off, []);
});

test('WiZ: a light taken out of one run is back in the next run', async t => {
  wizSetup(t);
  fakeWiz(t, onBulbs());
  const run = stubRunWiz(t, snapshotOf);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  await lightControl.setLights({ ids: [A], change: { level: 70 } });
  assert.equal(smart.isReleasedFromRun('wiz', A), true);
  // The run ends (main resets the run's light state); a new run starts.
  smart.resetSmartLightState();
  assert.equal(smart.isReleasedFromRun('wiz', A), false);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  smart.updateSmartLightTick(300);
  await smart.whenIdle();
  assert.deepEqual(run.dim.at(-1), [A, B], 'the new run dims both lights');
});

test('WiZ: a hand change before the snapshot lands is out too, also for a cancel right after', async t => {
  wizSetup(t);
  fakeWiz(t, onBulbs());
  let land;
  const run = stubRunWiz(t, () => new Promise(resolve => { land = resolve; }));
  smart.startSmartLightDim(600);
  await new Promise(resolve => setImmediate(resolve));
  const change = lightControl.setLights({ ids: [A], change: { level: 50 } });
  // main's cancel: restore, then reset the run's light state at once.
  const restored = smart.restoreWizOriginalState();
  smart.resetSmartLightState();
  land(snapshotOf([A, B]));
  await change;
  await restored;
  assert.deepEqual(run.restore.at(-1), [B], 'the restore read the hand change before the reset');
});

test('a run in Test Mode never holds the lights, so the panel releases nothing', async t => {
  // main starts the dim only for a real run (!timerState.dryRun); a Test Mode
  // run leaves smartLights idle, which is what this checks.
  wizSetup(t);
  fakeWiz(t, onBulbs());
  assert.equal(smart.isRunHoldingLights(), false);
  const res = await lightControl.setLights({ ids: [A, B], change: { on: true } });
  assert.equal(res.success, true, 'the panel works in Test Mode');
  assert.deepEqual(res.releasedFromRun, []);
});

// ── Hue ─────────────────────────────────────────────────────────────────────

const certs = makeCertificates({ bridge: '001788FFFE00AB12' });
const HUE_LIGHTS = {
  1: { name: 'Bed lamp', type: 'Extended color light', state: { on: true, bri: 200, ct: 300, colormode: 'ct', reachable: true } },
  2: { name: 'Desk', type: 'Color temperature light', state: { on: true, bri: 100, ct: 400, colormode: 'ct', reachable: true } },
  3: { name: 'Shelf', type: 'Dimmable light', state: { on: false, bri: 150, reachable: true } },
  5: { name: 'Reading', type: 'Dimmable light', state: { on: true, bri: 80, reachable: true } },
  9: { name: 'Kitchen', type: 'Extended color light', state: { on: true, bri: 254, xy: [0.6, 0.3], colormode: 'xy', reachable: true } }
};
const HUE_GROUPS = {
  1: { name: 'Bedroom', type: 'Room', lights: ['1', '2', '3', '5'] },
  2: { name: 'Kitchen', type: 'Room', lights: ['9'] }
};

async function hueSetup(t, overrides = {}) {
  const bridge = await startFakeBridge({ certificate: certs.bridge, users: ['user-1'], lights: HUE_LIGHTS, groups: HUE_GROUPS });
  const cfg = { provider: 'hue', mode: 'gradual_dim', dimMinutes: 10, hueBridgeIp: bridge.host, hueUsername: 'user-1',
    hueGroupId: '1', hueLightIds: [], hueAllowLegacyHttp: false, enabled: true, ...overrides };
  smart.loadConfig({ ...cfg, verifiedConfigKey: smart.configurationKey(cfg) });
  assert.equal(smart.isVerifiedForSetup(), true);
  t.after(async () => {
    await smart.whenIdle();
    smart.resetSmartLightState();
    smart.loadConfig({ provider: 'none', enabled: false, verifiedConfigKey: '', hueBridgeIp: '', hueGroupId: '', hueLightIds: [] });
    await bridge.close();
  });
  const puts = () => bridge.requests.filter(r => r.method === 'PUT');
  const putIds = from => puts().slice(from).map(r => r.url.split('/')[4]);
  return { bridge, puts, putIds };
}

test('Hue: the list shows the configured room with names and rooms, and changes nothing', async t => {
  const { puts } = await hueSetup(t);
  const list = await lightControl.listLights();
  assert.equal(list.success, true);
  assert.deepEqual(list.lights.map(l => l.id), ['1', '2', '3', '5'], 'only the configured room');
  const lamp = list.lights[0];
  assert.deepEqual([lamp.name, lamp.room, lamp.on, lamp.level, lamp.white, lamp.canColor, lamp.canWhite, lamp.canScene],
    ['Bed lamp', 'Bedroom', true, 79, 3333, true, true, false]);
  assert.deepEqual([list.lights[2].on, list.lights[2].canWhite], [false, false]);
  assert.deepEqual(puts(), []);
});

test('Hue: IDs outside the configured scope, and scenes, are refused', async t => {
  const { puts } = await hueSetup(t);
  for (const id of ['9', '4', '../groups/1', '1 ']) {
    assert.equal((await lightControl.setLights({ ids: ['1', id], change: { on: false } })).code, 'UNKNOWN_LIGHT', id);
  }
  assert.equal((await lightControl.setLights({ ids: ['1'], change: { on: true, scene: 3 } })).code, 'UNSUPPORTED');
  assert.deepEqual(puts(), []);
});

test('Hue: on, adjust and capability limits', async t => {
  const { bridge, puts, putIds } = await hueSetup(t);
  const on = await lightControl.setLights({ ids: ['3'], change: { on: true, level: 50 } });
  assert.equal(on.success, true);
  assert.deepEqual(puts().at(-1).body, { on: true, bri: 127, transitiontime: 4 });
  assert.equal(bridge.lights[3].state.on, true);

  bridge.lights[3].state.on = false;
  let mark = puts().length;
  const adjust = await lightControl.setLights({ ids: ['1', '3'], change: { white: 2700 } });
  assert.equal(adjust.message, '1 of 2 lights confirmed. 1 was off and left off.');
  assert.deepEqual(putIds(mark), ['1']);
  assert.deepEqual(puts().at(-1).body, { ct: 370, transitiontime: 4 });
  assert.equal(bridge.lights[3].state.on, false);

  mark = puts().length;
  const colour = await lightControl.setLights({ ids: ['1', '5'], change: { color: '#ff0000' } });
  assert.deepEqual(colour.lights.map(l => [l.id, l.code]), [['1', 'OK'], ['5', 'UNSUPPORTED']]);
  assert.deepEqual(putIds(mark), ['1']);
  assert.deepEqual(puts().at(-1).body.xy, lightControl.hexToXy('#ff0000'));
});

test('Hue: a hand change during the dim leaves the dim and the cancel restore', async t => {
  const { bridge, puts, putIds } = await hueSetup(t);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  await lightControl.setLights({ ids: ['1'], change: { level: 90 } });
  const mark = puts().length;
  smart.updateSmartLightTick(300);
  await smart.whenIdle();
  assert.deepEqual(putIds(mark), ['2', '5'], 'the dim leaves light 1 alone');
  const restoreMark = puts().length;
  const restored = await smart.restoreHueOriginalState();
  assert.equal(restored.success, true);
  assert.ok(!putIds(restoreMark).includes('1'), 'the restore leaves light 1 alone');
  assert.equal(bridge.lights[1].state.bri, 229, 'light 1 keeps the hand-set level');
});

test('Hue: during a run, a light that cannot show the change is sent nothing and stays in the run', async t => {
  const { puts, putIds } = await hueSetup(t);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  smart.updateSmartLightTick(300);
  await smart.whenIdle();
  const mark = puts().length;
  const res = await lightControl.setLights({ ids: ['1', '5'], change: { color: '#00ff00' } });
  assert.deepEqual(res.lights.map(l => [l.id, l.code]), [['1', 'OK'], ['5', 'UNSUPPORTED']]);
  assert.deepEqual(res.releasedFromRun, ['1']);
  assert.deepEqual(putIds(mark), ['1']);
  const restoreMark = puts().length;
  await smart.restoreHueOriginalState();
  const restored = putIds(restoreMark);
  assert.ok(restored.includes('5'), 'the cancel still restores light 5');
  assert.ok(!restored.includes('1'), 'light 1 is the user’s now');
});

test('Hue: a light rule write is refused inside the queue while a run holds the lights', async t => {
  const { puts } = await hueSetup(t);
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  const mark = puts().length;
  const res = await lightControl.setLights({ ids: ['1', '2'], change: { on: true, level: 90 } }, { refuseWhileRunHolds: true });
  assert.equal(res.code, 'RUN_HOLDS_LIGHTS');
  assert.equal(puts().length, mark, 'nothing was sent');
  smart.updateSmartLightTick(300);
  await smart.whenIdle();
  assert.ok(puts().slice(mark).some(r => r.url.split('/')[4] === '1'), 'the run still dims light 1');
});

test('Hue Off at End in a room: a hand change turns the group off into per-light offs that skip it', async t => {
  const { bridge } = await hueSetup(t, { mode: 'off_at_end' });
  smart.startSmartLightDim(600);
  await smart.whenIdle();
  await lightControl.setLights({ ids: ['2'], change: { on: true, level: 60 } });
  const mark = bridge.requests.length;
  const off = await smart.invokeSmartLightOff();
  assert.equal(off.success, true);
  const sentOff = bridge.requests.slice(mark).filter(r => r.method === 'PUT');
  assert.ok(sentOff.every(r => !r.url.includes('/groups/')), 'no group command');
  assert.deepEqual(sentOff.map(r => r.url.split('/')[4]), ['1', '3', '5']);
  assert.equal(bridge.lights[2].state.on, true, 'the hand-set light stays on');
  assert.equal(bridge.lights[1].state.on, false);
});

test('Hue Off at End in a room with no hand change still uses one group command', async t => {
  const { bridge } = await hueSetup(t, { mode: 'off_at_end' });
  smart.startSmartLightDim(600);
  const mark = bridge.requests.length;
  await smart.invokeSmartLightOff();
  const sentOff = bridge.requests.slice(mark).filter(r => r.method === 'PUT');
  assert.deepEqual(sentOff.map(r => r.url.split('/').slice(3, 5).join('/')), ['groups/1']);
});

// ── Webhook ─────────────────────────────────────────────────────────────────

async function webhookSetup(t) {
  const bodies = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', chunk => { text += chunk; });
    req.on('end', () => { bodies.push(JSON.parse(text)); res.writeHead(204); res.end(); });
  });
  const port = await listen(server);
  const cfg = { provider: 'http', mode: 'gradual_dim', dimMinutes: 10, httpUrl: `http://127.0.0.1:${port}/hook`, httpMethod: 'POST', httpHeaders: {},
    httpBodyTemplate: '{"brightness": {{BRIGHTNESS}}, "color_temp": {{COLOR_TEMP}}, "on": {{ON}}}', enabled: true };
  smart.loadConfig({ ...cfg, verifiedConfigKey: smart.configurationKey(cfg) });
  assert.equal(smart.isVerifiedForSetup(), true);
  t.after(async () => {
    await smart.whenIdle();
    smart.resetSmartLightState();
    smart.loadConfig({ provider: 'none', enabled: false, verifiedConfigKey: '', httpUrl: '' });
    await new Promise(resolve => server.close(resolve));
  });
  return bodies;
}

test('webhook: one light with state unknown; on, off and level; no colour, no adjustment', async t => {
  const bodies = await webhookSetup(t);
  const list = await lightControl.listLights();
  assert.deepEqual(list.lights.map(l => [l.id, l.stateKnown, l.on, l.readOnly]), [['webhook', false, null, false]]);
  assert.match(list.message, /cannot report/);

  assert.equal((await lightControl.setLights({ ids: ['webhook'], change: { on: true, level: 50, white: 2700 } })).success, true);
  assert.deepEqual(bodies.at(-1), { brightness: 127, color_temp: 370, on: true });
  assert.equal((await lightControl.setLights({ ids: ['webhook'], change: { on: false } })).success, true);
  assert.equal(bodies.at(-1).on, false);

  const count = bodies.length;
  assert.equal((await lightControl.setLights({ ids: ['webhook'], change: { on: true, color: '#ff0000' } })).code, 'UNSUPPORTED');
  const adjust = await lightControl.setLights({ ids: ['webhook'], change: { level: 30 } });
  assert.equal(adjust.success, false);
  assert.equal(adjust.code, 'SKIPPED');
  assert.equal((await lightControl.setLights({ ids: ['light-1'], change: { on: true } })).code, 'UNKNOWN_LIGHT');
  assert.equal(bodies.length, count, 'nothing more was sent');
});

test('webhook: read-only while a run holds the lights', async t => {
  const bodies = await webhookSetup(t);
  smart.startSmartLightDim(600);
  assert.equal(smart.isRunHoldingLights(), true);
  const list = await lightControl.listLights();
  assert.equal(list.lights[0].readOnly, true);
  assert.equal(list.runHoldsLights, true);
  const res = await lightControl.setLights({ ids: ['webhook'], change: { on: true, level: 100 } });
  assert.equal(res.code, 'RUN_HOLDS_WEBHOOK');
  assert.match(res.message, /Nothing was changed/);
  await smart.whenIdle();
  assert.deepEqual(bodies, []);
});

// ── Colour conversion ───────────────────────────────────────────────────────

test('hex and CIE xy convert both ways', () => {
  assert.deepEqual(lightControl.hexToXy('#ff0000'), [0.6401, 0.33]);
  assert.deepEqual(lightControl.hexToXy('#000000'), [0.3127, 0.329], 'black falls back to the white point');
  assert.equal(lightControl.xyToHex([0.64, 0.33]), '#ff0000');
  assert.equal(lightControl.xyToHex(lightControl.hexToXy('#ffffff')), '#ffffff');
  assert.equal(lightControl.xyToHex(null), null);
  assert.equal(lightControl.xyToHex([0.3, 0]), null);
});
