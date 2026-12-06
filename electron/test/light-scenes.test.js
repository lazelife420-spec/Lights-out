'use strict';
// Light scenes (docs/LIGHT_CONTROL_V1.md, step 3).
//
// - lightScenes.js is the one gate a scene passes: listed keys and values
//   only, prototype keys dropped, more than 16 KB refused, at most 16 scenes
//   of at most 32 lights, names plain text of at most 60 characters. A fuzz
//   run checks it never throws and that what it accepts is stable.
// - Built-ins: Night and Dim adjust only lights that are on; Bright and Off
//   act on every light. "Only lights already on" never switches a light on
//   or off.
// - Applying and saving go through lightControl.js (stubbed WiZ on loopback
//   addresses, a loopback webhook): a light the scene names but the setup
//   does not have is skipped and counted.
// - Settings: scenes live in their own section, an import adds them to this
//   PC's, and export carries them.
//
// No real device is contacted.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const scenes = require('../lightScenes');
const wiz = require('../wizLights');
const smart = require('../smartLights');
const lightControl = require('../lightControl');

const A = '127.0.0.31';
const B = '127.0.0.32';
const C = '127.0.0.33';

const scene = (overrides = {}) => ({
  lightsOutScene: 1, id: 'evening-reading', name: 'Evening reading', provider: 'wiz', onlyLightsAlreadyOn: false,
  lights: [{ light: '192.168.1.40', on: true, level: 40, white: 2700 }, { light: '192.168.1.41', on: false }],
  ...overrides
});

// ── The validator ───────────────────────────────────────────────────────────

test('the plan\'s example scene is accepted as it is', () => {
  const result = scenes.validateScene(scene());
  assert.equal(result.ok, true);
  assert.deepEqual(result.scene, scene());
  assert.deepEqual(result.ignored, []);
});

test('a scene that is not one is refused with a reason', () => {
  for (const input of [null, undefined, 'scene', 7, [], new Date(), Object.create({ lightsOutScene: 1 })]) {
    assert.equal(scenes.validateScene(input).ok, false, `refused: ${String(input)}`);
  }
  assert.equal(scenes.validateScene(scene({ lightsOutScene: 2 })).error, 'NOT_A_SCENE', 'unknown format version');
  assert.equal(scenes.validateScene(scene({ id: 'Has Spaces' })).error, 'BAD_ID');
  assert.equal(scenes.validateScene(scene({ id: '-leading' })).error, 'BAD_ID');
  assert.equal(scenes.validateScene(scene({ id: 'x'.repeat(41) })).error, 'BAD_ID');
  assert.equal(scenes.validateScene(scene({ name: '   ' })).error, 'BAD_NAME');
  assert.equal(scenes.validateScene(scene({ name: 42 })).error, 'BAD_NAME');
  assert.equal(scenes.validateScene(scene({ provider: 'http' })).error, 'BAD_PROVIDER', 'the webhook cannot report a state to save');
  assert.equal(scenes.validateScene(scene({ lights: [] })).error, 'NO_LIGHTS');
  assert.equal(scenes.validateScene(scene({ lights: 'all' })).error, 'NO_LIGHTS');
  assert.equal(scenes.validateScene(scene({ lights: [{ light: '8.8.8.8', on: true }] })).error, 'NO_LIGHTS', 'a public address is never a light');
});

test('more than 16 KB of JSON is refused', () => {
  const big = scene({ padding: 'x'.repeat(17 * 1024) });
  assert.equal(scenes.validateScene(big).error, 'TOO_LARGE');
});

test('prototype and unknown keys are dropped and listed, never copied', () => {
  const input = JSON.parse('{"lightsOutScene":1,"id":"a","name":"A","provider":"wiz","__proto__":{"polluted":true},"extra":1,'
    + '"lights":[{"light":"10.0.0.2","on":true,"level":50,"__proto__":{"x":1},"constructor":{"y":2},"power":"max"}]}');
  const result = scenes.validateScene(input);
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.scene).sort(), ['id', 'lights', 'lightsOutScene', 'name', 'onlyLightsAlreadyOn', 'provider']);
  assert.deepEqual(result.scene.lights, [{ light: '10.0.0.2', on: true, level: 50 }]);
  assert.equal({}.polluted, undefined);
  assert.equal({}.x, undefined);
  const paths = result.ignored.map(item => item.path);
  assert.ok(paths.includes('extra'));
  assert.ok(paths.includes('lights.0.power'));
});

test('bad light entries are dropped, not the whole scene', () => {
  const result = scenes.validateScene(scene({ lights: [
    { light: '10.0.0.2', on: true, level: 5 },               // level below 10
    { light: '10.0.0.3', on: true, white: 9000 },            // warmth out of range
    { light: '10.0.0.4', on: true, color: 'red' },           // not #rrggbb
    { light: '10.0.0.5', on: true, scene: 29 },              // WiZ scenes are 1-28
    { light: '10.0.0.6', on: 'yes' },                        // on must be a boolean
    { light: '10.0.0.7', on: true, white: 2700, color: '#ff0000' }, // two looks
    { light: '10.0.0.8', on: true, level: 30, white: 3000 },
    { light: '10.0.0.8', on: false },                        // listed twice
    { light: '10.0.0.9', on: false, level: 80, white: 2700 }, // off keeps only on:false
    null, 'x'
  ] }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.scene.lights, [
    { light: '10.0.0.8', on: true, level: 30, white: 3000 },
    { light: '10.0.0.9', on: false }
  ]);
  assert.ok(result.ignored.length >= 8);
});

test('a WiZ scene number is WiZ only; Hue IDs are bridge light numbers', () => {
  const hue = scenes.validateScene(scene({ provider: 'hue', lights: [{ light: '3', on: true, level: 50, scene: 6 }, { light: '4', on: true, color: '#00FF00' }] }));
  assert.equal(hue.ok, true);
  assert.deepEqual(hue.scene.lights, [{ light: '4', on: true, color: '#00ff00' }], 'no scene on Hue; colour lowercased');
  assert.equal(scenes.validateScene(scene({ provider: 'hue', lights: [{ light: '../3', on: true }] })).ok, false);
});

test('names are plain text: control and separator characters become spaces, at most 60 characters', () => {
  const result = scenes.validateScene(scene({ name: '  Late\u0000night\u2028<b>reading</b>\t' + 'x'.repeat(80) }));
  assert.equal(result.ok, true);
  assert.equal(result.scene.name.startsWith('Late night <b>reading</b> x'), true, 'markup stays text; the page uses textContent');
  assert.equal(result.scene.name.length, 60);
  assert.doesNotMatch(result.scene.name, /[\u0000-\u001f\u2028\u2029]/);
});

test('fuzz: random input never throws, and an accepted scene is stable and within limits', () => {
  let seed = 0x5eed;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = list => list[Math.floor(rand() * list.length)];
  const values = [undefined, null, true, false, 0, -1, 10, 50, 100, 101, 2200, 6500, 9000, 1, 28, 29, 1.5, NaN, Infinity,
    '', 'a', '#ffaa00', '#FFF', '10.0.0.1', '192.168.1.5', '127.0.0.1', '8.8.8.8', '3', 'x'.repeat(70), '\u2028', [], {}, [1], { a: 1 }];
  const keys = ['lightsOutScene', 'id', 'name', 'provider', 'onlyLightsAlreadyOn', 'lights', 'light', 'on', 'level', 'white',
    'color', 'scene', '__proto__', 'constructor', 'prototype', 'extra'];
  const randomObject = depth => {
    const out = {};
    const count = Math.floor(rand() * 8);
    for (let i = 0; i < count; i++) {
      const key = pick(keys);
      out[key] = depth > 0 && rand() < 0.3 ? (rand() < 0.5 ? randomObject(depth - 1) : Array.from({ length: Math.floor(rand() * 5) }, () => randomObject(depth - 1))) : pick(values);
    }
    return out;
  };
  let accepted = 0;
  for (let i = 0; i < 3000; i++) {
    let input = randomObject(2);
    if (rand() < 0.6) {
      input = { lightsOutScene: 1, id: pick(['a', 'b-2', 'Bad', '']), name: pick(['N', '', 'x'.repeat(70)]),
        provider: pick(['wiz', 'hue', 'http']), onlyLightsAlreadyOn: pick([true, false, 'yes']),
        lights: Array.from({ length: Math.floor(rand() * 40) }, () => randomObject(0)), ...(rand() < 0.3 ? randomObject(1) : {}) };
      for (const light of Array.isArray(input.lights) ? input.lights : []) {
        if (!light || typeof light !== 'object' || rand() < 0.3) continue;
        light.light = pick(['10.0.0.1', '10.0.0.2', '192.168.1.9', '3', '7', '8.8.8.8']);
        light.on = pick([true, false, true, 'on']);
      }
    }
    const json = JSON.parse(JSON.stringify(input) || 'null');
    const result = scenes.validateScene(json);
    assert.equal(typeof result.ok, 'boolean');
    if (!result.ok) { assert.equal(typeof result.error, 'string'); continue; }
    accepted++;
    const again = scenes.validateScene(result.scene);
    assert.deepEqual(again.scene, result.scene, 'validating an accepted scene again changes nothing');
    assert.deepEqual(again.ignored, []);
    assert.ok(result.scene.lights.length >= 1 && result.scene.lights.length <= scenes.MAX_SCENE_LIGHTS);
    assert.ok(result.scene.name.length >= 1 && result.scene.name.length <= scenes.MAX_NAME_LENGTH);
    for (const light of result.scene.lights) {
      assert.ok(Object.keys(light).every(key => ['light', 'on', 'level', 'white', 'color', 'scene'].includes(key)));
      assert.ok(['white', 'color', 'scene'].filter(key => key in light).length <= 1, 'one look at most');
      if (!light.on) assert.deepEqual(Object.keys(light), ['light', 'on']);
    }
  }
  assert.ok(accepted > 50, `the fuzz reached accepted scenes (${accepted})`);
});

// ── The library ─────────────────────────────────────────────────────────────

test('the library keeps at most 16 scenes with unique IDs', () => {
  const many = Array.from({ length: 20 }, (_, i) => scene({ id: `s${i}`, name: `S${i}` }));
  assert.equal(scenes.validateLibrary(many).length, 16);
  assert.deepEqual(scenes.validateLibrary([scene(), scene({ name: 'Copy' })]).map(s => s.name), ['Evening reading'], 'first of a duplicate ID wins');
  assert.deepEqual(scenes.validateLibrary('nope'), []);
  assert.deepEqual(scenes.validateLibrary([null, { lightsOutScene: 1 }]), []);
});

test('an import replaces a scene with the same ID and adds new ones while there is room', () => {
  const mine = [scene({ id: 'a', name: 'A' }), scene({ id: 'b', name: 'B' })];
  const theirs = [scene({ id: 'b', name: 'B from backup' }), scene({ id: 'c', name: 'C' }), { junk: true }];
  assert.deepEqual(scenes.mergeLibraries(mine, theirs).map(s => [s.id, s.name]), [['a', 'A'], ['b', 'B from backup'], ['c', 'C']]);
  const full = Array.from({ length: 16 }, (_, i) => scene({ id: `s${i}`, name: `S${i}` }));
  assert.equal(scenes.mergeLibraries(full, [scene({ id: 'new', name: 'New' })]).length, 16, 'never more than 16');
  assert.deepEqual(scenes.mergeLibraries(mine, 'garbage').map(s => s.id), ['a', 'b'], 'a bad import loses nothing');
});

test('a new scene ID comes from its name and is unique', () => {
  assert.equal(scenes.sceneIdFor('Evening reading', []), 'evening-reading');
  assert.equal(scenes.sceneIdFor('Evening reading', [{ id: 'evening-reading' }]), 'evening-reading-2');
  assert.equal(scenes.sceneIdFor('夜', []), 'scene');
  assert.match(scenes.sceneIdFor('x'.repeat(60), []), /^[a-z0-9][a-z0-9-]{0,39}$/);
});

test('built-in scene IDs are reserved: a new scene never takes one and a stored or imported one is refused', () => {
  for (const builtIn of scenes.BUILT_IN_SCENES) {
    assert.notEqual(scenes.sceneIdFor(`${builtIn.name}!`, []), builtIn.id, builtIn.name);
    const stored = { lightsOutScene: 1, id: builtIn.id, name: `My ${builtIn.name}`, provider: 'wiz', lights: [{ light: A, on: true, level: 50 }] };
    assert.deepEqual(scenes.validateScene(stored), { ok: false, error: 'BAD_ID' }, builtIn.id);
  }
  assert.equal(scenes.sceneIdFor('Night!', []), 'night-2');
  assert.equal(scenes.sceneIdFor('Proof Foundry?', []), 'proof-foundry-2');
});

const rows = [
  { id: A, reachable: true, stateKnown: true, on: true, level: 40, white: 2700 },
  { id: B, reachable: true, stateKnown: true, on: false },
  { id: C, reachable: false, stateKnown: false },
  { id: '10.0.0.9', reachable: true, stateKnown: true, on: true, level: 3, scene: 6 }
];

test('Save current as scene keeps each answering light as it is and counts the rest', () => {
  const made = scenes.sceneFromLights({ name: 'Evening', provider: 'wiz', lights: rows, library: [] });
  assert.equal(made.ok, true);
  assert.equal(made.skipped, 1);
  assert.deepEqual(made.scene.lights, [
    { light: A, on: true, level: 40, white: 2700 },
    { light: B, on: false },
    { light: '10.0.0.9', on: true, level: 10, scene: 6 }
  ], 'a level below 10% is saved as 10%');
  assert.equal(made.scene.id, 'evening');
  assert.equal(made.scene.onlyLightsAlreadyOn, false);
});

test('Save current as scene refuses a taken name, a full library, the webhook and no answering light', () => {
  const library = [scene({ id: 'evening', name: 'Evening' })];
  assert.equal(scenes.sceneFromLights({ name: ' evening ', provider: 'wiz', lights: rows, library }).error, 'NAME_TAKEN', 'case and spaces do not matter');
  for (const builtIn of ['Night', 'dim', 'BRIGHT', 'Off']) {
    assert.equal(scenes.sceneFromLights({ name: builtIn, provider: 'wiz', lights: rows, library: [] }).error, 'NAME_TAKEN', `${builtIn} is built in`);
  }
  const full = Array.from({ length: 16 }, (_, i) => scene({ id: `s${i}`, name: `S${i}` }));
  assert.equal(scenes.sceneFromLights({ name: 'More', provider: 'wiz', lights: rows, library: full }).error, 'LIBRARY_FULL');
  assert.equal(scenes.sceneFromLights({ name: 'Hook', provider: 'http', lights: rows, library: [] }).error, 'UNSUPPORTED');
  assert.equal(scenes.sceneFromLights({ name: '', provider: 'wiz', lights: rows, library: [] }).error, 'BAD_NAME');
  assert.equal(scenes.sceneFromLights({ name: 'Dark', provider: 'wiz', lights: [rows[2]], library: [] }).error, 'NO_LIGHTS');
});

test('rename and the only-lights-already-on choice are checked; delete removes one scene', () => {
  const library = [scene({ id: 'a', name: 'A' }), scene({ id: 'b', name: 'B' })];
  const renamed = scenes.updateScene(library, 'a', { name: 'Reading' });
  assert.equal(renamed.ok, true);
  assert.deepEqual(renamed.library.map(s => [s.id, s.name]), [['a', 'Reading'], ['b', 'B']], 'the ID stays');
  assert.equal(scenes.updateScene(library, 'a', { name: 'a' }).ok, true, 'a scene may keep its own name in another case');
  assert.equal(scenes.updateScene(library, 'a', { name: 'b' }).error, 'NAME_TAKEN');
  assert.equal(scenes.updateScene(library, 'a', { name: 'Night' }).error, 'NAME_TAKEN');
  assert.equal(scenes.updateScene(library, 'a', { name: '' }).error, 'BAD_NAME');
  assert.equal(scenes.updateScene(library, 'a', { onlyLightsAlreadyOn: 'yes' }).error, 'INVALID_REQUEST');
  assert.equal(scenes.updateScene(library, 'a', { lights: [] }).error, 'INVALID_REQUEST', 'the lights are never edited here');
  assert.equal(scenes.updateScene(library, 'a', {}).error, 'INVALID_REQUEST');
  assert.equal(scenes.updateScene(library, 'zz', { name: 'Z' }).error, 'UNKNOWN_SCENE');
  assert.equal(scenes.updateScene(library, 'b', { onlyLightsAlreadyOn: true }).library[1].onlyLightsAlreadyOn, true);
  const removed = scenes.removeScene(library, 'a');
  assert.deepEqual(removed.library.map(s => s.id), ['b']);
  assert.equal(scenes.removeScene(library, 'zz').error, 'UNKNOWN_SCENE');
});

// ── Plans ───────────────────────────────────────────────────────────────────

test('built-ins: Night and Dim adjust only lights that are on; Bright and Off act on every light', () => {
  const night = scenes.planScene(scenes.builtInScene('night'), [A, B], 'wiz');
  assert.deepEqual(night.groups, [{ ids: [A, B], change: { level: 19, white: 2200 } }], 'no on key: lightControl adjusts only lights that are on');
  assert.deepEqual(scenes.planScene(scenes.builtInScene('dim'), [A], 'wiz').groups[0].change, { level: 38, white: 2439 });
  assert.deepEqual(scenes.planScene(scenes.builtInScene('bright'), [A], 'wiz').groups[0].change, { on: true, level: 100, white: 4000 });
  assert.deepEqual(scenes.planScene(scenes.builtInScene('off'), [A], 'wiz').groups[0].change, { on: false });
  assert.equal(scenes.builtInScene('sunrise'), null);
});

test('a built-in applied as only lights already on keeps its look but never switches a light', () => {
  const onlyOn = id => ({ ...scenes.builtInScene(id), onlyLightsAlreadyOn: true });
  assert.deepEqual(scenes.planScene(onlyOn('bright'), [A, B], 'wiz').groups, [{ ids: [A, B], change: { level: 100, white: 4000 } }]);
  assert.deepEqual(scenes.planScene(onlyOn('proof-foundry'), [A], 'wiz').groups[0].change, { level: 80, color: '#00d1b2' });
  assert.deepEqual(scenes.planScene(onlyOn('night'), [A], 'wiz').groups[0].change, { level: 19, white: 2200 });
  assert.deepEqual(scenes.planScene(onlyOn('off'), [A], 'wiz').groups, [], 'Off with only lights already on changes nothing');
});

test('a saved scene switches lights on and off as saved; with only lights already on it never does', () => {
  const saved = scene({ lights: [{ light: A, on: true, level: 40, white: 2700 }, { light: B, on: false }, { light: C, on: true, level: 60, white: 2700 }] });
  const plan = scenes.planScene(saved, [A, B], 'wiz');
  assert.deepEqual(plan.groups, [{ ids: [A], change: { on: true, level: 40, white: 2700 } }, { ids: [B], change: { on: false } }]);
  assert.deepEqual(plan.notSetUp, [C]);
  const gentle = scenes.planScene({ ...saved, onlyLightsAlreadyOn: true }, [A, B, C], 'wiz');
  assert.deepEqual(gentle.groups, [{ ids: [A], change: { level: 40, white: 2700 } }, { ids: [C], change: { level: 60, white: 2700 } }]);
  assert.equal(gentle.unchanged, 1, 'the light saved as off is left as it is');
  const other = scenes.planScene(saved, [A, B], 'hue');
  assert.deepEqual(other.groups, [], 'a WiZ scene is never sent to Hue lights');
  assert.deepEqual(other.notSetUp, [A, B, C]);
});

test('the page list carries no light IDs', () => {
  const described = scenes.describeScenes([scene({ id: 'a', name: 'A', lights: [{ light: A, on: true }] })], 'hue');
  assert.deepEqual(described.builtIn.map(s => s.id), ['night', 'dim', 'bright', 'proof-foundry', 'off']);
  assert.deepEqual(described.saved, [{ id: 'a', name: 'A', provider: 'wiz', onlyLightsAlreadyOn: false, lightCount: 1, matchesProvider: false }]);
  assert.equal(described.max, 16);
  assert.doesNotMatch(JSON.stringify(described), /127\.0\.0/);
});

test('a scene reference from the renderer is a kind and an ID, nothing else', () => {
  assert.deepEqual(scenes.validateSceneRef({ kind: 'builtin', id: 'night' }), { kind: 'builtin', id: 'night' });
  for (const ref of [null, 'night', { kind: 'builtin' }, { kind: 'mine', id: 'a' }, { kind: 'saved', id: 'A B' }, { kind: 'saved', id: 'a', ids: [A] }]) {
    assert.equal(scenes.validateSceneRef(ref), null, JSON.stringify(ref));
  }
});

test('lightScenes.js is pure: no require, no timer, power, Wi-Fi or settings', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'lightScenes.js'), 'utf8');
  assert.doesNotMatch(source, /require\(/);
  assert.doesNotMatch(source, /setTimeout|setInterval|shutdown|wifi|settingsStore|ipcMain/i);
});

// ── Applying and saving (lightControl.js, stubbed WiZ and webhook) ──────────

function wizSetup(t, addresses = [A, B]) {
  const cfg = { provider: 'wiz', mode: 'gradual_dim', dimMinutes: 10, wizAddresses: addresses,
    wizDevices: addresses.map((ip, i) => ({ ip, name: `Lamp ${i + 1}`, room: 'Bedroom' })), enabled: true };
  smart.loadConfig({ ...cfg, verifiedConfigKey: smart.configurationKey(cfg) });
  lightControl.resetCapabilities();
  t.after(async () => {
    await smart.whenIdle();
    smart.resetSmartLightState();
    smart.loadConfig({ provider: 'none', enabled: false, verifiedConfigKey: '', wizAddresses: [], wizDevices: [], httpUrl: '' });
    lightControl.resetCapabilities();
  });
}

function fakeWiz(t, bulbs) {
  const sent = [];
  const original = wiz.request;
  wiz.request = async (ip, method, params) => {
    sent.push({ ip, method, params: { ...params } });
    const bulb = bulbs[ip];
    if (!bulb || bulb.silent) return { success: false, code: 'TIMEOUT', message: 'WiZ did not answer.' };
    if (method === 'getPilot') return { success: true, result: { ...bulb.pilot } };
    if (method === 'getSystemConfig') return bulb.module ? { success: true, result: { moduleName: bulb.module } } : { success: false, code: 'TIMEOUT' };
    if (method === 'setPilot') {
      if ('state' in params) bulb.pilot.state = params.state;
      Object.assign(bulb.pilot, params);
      return { success: true, result: { success: true } };
    }
    return { success: false, code: 'INVALID_METHOD' };
  };
  t.after(() => { wiz.request = original; });
  return { writes: () => sent.filter(s => s.method === 'setPilot').map(s => [s.ip, s.params]) };
}

test('Night adjusts the lights that are on and leaves an off light off', async t => {
  wizSetup(t);
  const bulbs = { [A]: { pilot: { state: true, dimming: 80, temp: 4000 } }, [B]: { pilot: { state: false, dimming: 50 } } };
  const { writes } = fakeWiz(t, bulbs);
  const res = await lightControl.applyScene({ kind: 'builtin', id: 'night' }, []);
  assert.equal(res.success, true);
  assert.equal(res.scene, 'Night');
  assert.equal(res.message, 'Night: 1 of 2 lights confirmed. 1 was off and left off.');
  assert.deepEqual(writes(), [[A, { dimming: 19, temp: 2200 }]], 'no state key is ever sent');
  assert.equal(bulbs[B].pilot.state, false);
});

test('Bright switches every light on; Off switches every light off', async t => {
  wizSetup(t);
  const bulbs = { [A]: { pilot: { state: false } }, [B]: { pilot: { state: true, dimming: 20 } } };
  const { writes } = fakeWiz(t, bulbs);
  assert.equal((await lightControl.applyScene({ kind: 'builtin', id: 'bright' }, [])).success, true);
  assert.deepEqual(writes(), [[A, { state: true, dimming: 100, temp: 4000 }], [B, { state: true, dimming: 100, temp: 4000 }]]);
  assert.equal((await lightControl.applyScene({ kind: 'builtin', id: 'off' }, [])).success, true);
  assert.deepEqual(writes().slice(2), [[A, { state: false }], [B, { state: false }]]);
});

test('a saved scene sets each light as saved and names the lights that are not set up', async t => {
  wizSetup(t);
  const bulbs = { [A]: { pilot: { state: false } }, [B]: { pilot: { state: true, dimming: 70 } } };
  const { writes } = fakeWiz(t, bulbs);
  const library = [scene({ id: 'reading', name: 'Reading', lights: [
    { light: A, on: true, level: 40, white: 2700 }, { light: B, on: false }, { light: C, on: true, level: 50, white: 3000 }
  ] })];
  const res = await lightControl.applyScene({ kind: 'saved', id: 'reading' }, library);
  assert.equal(res.success, true);
  assert.equal(res.message, 'Reading: 2 of 2 lights confirmed. 1 light in this scene is not set up, so it was skipped.');
  assert.deepEqual(res.notSetUp, [C]);
  assert.deepEqual(writes(), [[A, { state: true, dimming: 40, temp: 2700 }], [B, { state: false }]]);
});

test('a saved scene with only lights already on never switches a light on or off', async t => {
  wizSetup(t);
  const bulbs = { [A]: { pilot: { state: false } }, [B]: { pilot: { state: true, dimming: 70 } } };
  const { writes } = fakeWiz(t, bulbs);
  const library = [scene({ id: 'soft', name: 'Soft', onlyLightsAlreadyOn: true, lights: [
    { light: A, on: true, level: 30, white: 2400 }, { light: B, on: true, level: 30, white: 2400 }
  ] })];
  const res = await lightControl.applyScene({ kind: 'saved', id: 'soft' }, library);
  assert.equal(res.message, 'Soft: 1 of 2 lights confirmed. 1 was off and left off.');
  assert.deepEqual(writes(), [[B, { dimming: 30, temp: 2400 }]]);
  assert.equal(bulbs[A].pilot.state, false);
});

test('a scene that changes nothing, or no longer exists, says so and sends nothing', async t => {
  wizSetup(t);
  const { writes } = fakeWiz(t, { [A]: { pilot: { state: true } }, [B]: { pilot: { state: true } } });
  const offOnly = [scene({ id: 'quiet', name: 'Quiet', onlyLightsAlreadyOn: true, lights: [{ light: A, on: false }] })];
  const res = await lightControl.applyScene({ kind: 'saved', id: 'quiet' }, offOnly);
  assert.equal(res.code, 'NOTHING_TO_CHANGE');
  assert.equal(res.message, 'Quiet: nothing to change. 1 light was off in this scene and was left as it is.');
  assert.equal((await lightControl.applyScene({ kind: 'saved', id: 'gone' }, offOnly)).code, 'UNKNOWN_SCENE');
  assert.equal((await lightControl.applyScene({ kind: 'saved', id: 'quiet', ids: [A] }, offOnly)).code, 'INVALID_REQUEST');
  assert.deepEqual(writes(), []);
});

test('a dim-only bulb gets the level of a warm scene instead of nothing', async t => {
  wizSetup(t, [A]);
  const { writes } = fakeWiz(t, { [A]: { pilot: { state: true, dimming: 80 }, module: 'ESP01_SHDW_01' } });
  await lightControl.listLights();
  const res = await lightControl.applyScene({ kind: 'builtin', id: 'dim' }, []);
  assert.equal(res.success, true);
  assert.deepEqual(writes(), [[A, { dimming: 38 }]]);
});

test('Proof Foundry: colour bulbs go teal, a white bulb and a dim-only bulb come on at the level', async t => {
  const D = '127.0.0.24';
  wizSetup(t, [A, B, D]);
  const bulbs = {
    [A]: { pilot: { state: false }, module: 'ESP01_SHRGB1C_31' },
    [B]: { pilot: { state: true, dimming: 30, temp: 2700 }, module: 'ESP03_SHTW1C_01' },
    [D]: { pilot: { state: false }, module: 'ESP01_SHDW_01' }
  };
  const { writes } = fakeWiz(t, bulbs);
  await lightControl.listLights();
  const res = await lightControl.applyScene({ kind: 'builtin', id: 'proof-foundry' }, []);
  assert.equal(res.success, true, res.message);
  assert.equal(res.scene, 'Proof Foundry');
  assert.deepEqual(Object.fromEntries(writes()), {
    [A]: { state: true, dimming: 80, r: 0, g: 209, b: 178 },
    [B]: { state: true, dimming: 80 },
    [D]: { state: true, dimming: 80 }
  });
  assert.equal(writes().length, 3, 'one write per light');
  const plan = scenes.planScene(scenes.builtInScene('proof-foundry'), [A], 'wiz');
  assert.deepEqual(plan.groups[0].change, { on: true, level: 80, color: '#00d1b2' });
});

test('Proof Foundry for lights that are on (a light rule that adjusts) leaves an off light off', async t => {
  wizSetup(t, [A, B]);
  const bulbs = {
    [A]: { pilot: { state: true, dimming: 30, temp: 2700 }, module: 'ESP01_SHRGB1C_31' },
    [B]: { pilot: { state: false }, module: 'ESP03_SHTW1C_01' }
  };
  const { writes } = fakeWiz(t, bulbs);
  await lightControl.listLights();
  const res = await lightControl.applyScene({ kind: 'builtin', id: 'proof-foundry' }, [], { onlyLightsAlreadyOn: true });
  assert.equal(res.success, true, res.message);
  assert.deepEqual(Object.fromEntries(writes()), { [A]: { dimming: 80, r: 0, g: 209, b: 178 } });
});

test('a QA launch applies scenes only to loopback lights', async t => {
  wizSetup(t, ['192.168.50.10']);
  const { writes } = fakeWiz(t, { '192.168.50.10': { pilot: { state: true } } });
  const res = await lightControl.applyScene({ kind: 'builtin', id: 'off' }, [], { realLightsAllowed: false });
  assert.equal(res.code, 'QA_LAUNCH');
  assert.deepEqual(writes(), []);
});

test('Save current as scene reads the lights and returns the new library', async t => {
  wizSetup(t);
  fakeWiz(t, { [A]: { pilot: { state: true, dimming: 45, temp: 2900 } }, [B]: { silent: true } });
  const saved = await lightControl.captureScene({ name: 'Movie', onlyLightsAlreadyOn: true }, []);
  assert.equal(saved.success, true);
  assert.equal(saved.message, 'Saved Movie with 1 light. 1 light was not answering and is not in the scene.');
  assert.deepEqual(saved.library.map(s => s.id), ['movie']);
  assert.deepEqual(saved.scene.lights, [{ light: A, on: true, level: 45, white: 2900 }]);
  assert.equal(saved.scene.onlyLightsAlreadyOn, true);
  const again = await lightControl.captureScene({ name: 'movie' }, saved.library);
  assert.equal(again.code, 'NAME_TAKEN');
  for (const bad of [null, 'Movie', { name: 'X', lights: [] }, { name: 'X', onlyLightsAlreadyOn: 'yes' }]) {
    assert.equal((await lightControl.captureScene(bad, [])).code, 'INVALID_REQUEST', JSON.stringify(bad));
  }
});

test('the webhook: Bright and Off work, Night is not sent (its state is unknown), and it cannot be saved', async t => {
  const http = require('node:http');
  const bodies = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', chunk => { text += chunk; });
    req.on('end', () => { bodies.push(JSON.parse(text)); res.writeHead(204); res.end(); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cfg = { provider: 'http', mode: 'gradual_dim', dimMinutes: 10, httpUrl: `http://127.0.0.1:${server.address().port}/hook`, httpMethod: 'POST', httpHeaders: {},
    httpBodyTemplate: '{"brightness": {{BRIGHTNESS}}, "color_temp": {{COLOR_TEMP}}, "on": {{ON}}}', enabled: true };
  smart.loadConfig({ ...cfg, verifiedConfigKey: smart.configurationKey(cfg) });
  assert.equal(smart.isVerifiedForSetup(), true);
  t.after(async () => {
    await smart.whenIdle();
    smart.resetSmartLightState();
    smart.loadConfig({ provider: 'none', enabled: false, verifiedConfigKey: '', httpUrl: '' });
    await new Promise(resolve => server.close(resolve));
  });
  const night = await lightControl.applyScene({ kind: 'builtin', id: 'night' }, []);
  assert.equal(night.code, 'SKIPPED');
  assert.match(night.message, /^Night: .*cannot report whether its light is on/);
  assert.equal(bodies.length, 0, 'nothing was sent');
  const bright = await lightControl.applyScene({ kind: 'builtin', id: 'bright' }, []);
  assert.equal(bright.success, true, bright.message);
  assert.deepEqual(bodies.at(-1), { brightness: 254, color_temp: 250, on: true });
  assert.equal((await lightControl.applyScene({ kind: 'builtin', id: 'off' }, [])).success, true);
  assert.equal(bodies.at(-1).on, false);
  assert.equal((await lightControl.captureScene({ name: 'Hook' }, [])).code, 'UNSUPPORTED');
  assert.equal(bodies.length, 2);
});

// ── Settings: storage, import and export ────────────────────────────────────

function loadSettings(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-light-scenes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(__dirname, '..', 'settings.js');
  const m = new Module(file, module);
  m.filename = file;
  m.paths = module.paths;
  m.require = request => request === 'electron' ? { app: { getPath: () => dir }, safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from('fixture:' + text),
    decryptString: bytes => bytes.toString().slice(8)
  } } : require(request);
  m._compile(fs.readFileSync(file, 'utf8'), file);
  return { settings: m.exports, file: path.join(dir, 'settings.json') };
}

test('scenes have their own settings section that a Lighting save never touches', t => {
  const { settings, file } = loadSettings(t);
  assert.deepEqual(settings.getSection('lightScenes'), { scenes: [] });
  settings.updateSection('lightScenes', { scenes: [scene({ id: 'a', name: 'A' })] }, { requireSave: true });
  settings.updateSection('smartLights', { provider: 'wiz', wizAddresses: ['192.168.1.40'] }, { requireSave: true });
  assert.deepEqual(settings.getSection('lightScenes').scenes.map(s => s.id), ['a']);
  settings.updateSection('lightScenes', { scenes: [] }, { requireSave: true });
  assert.deepEqual(settings.getSection('lightScenes').scenes, [], 'saving a shorter list replaces the old one');
  assert.ok(fs.existsSync(file));
});

test('an import adds valid scenes to this PC\'s and drops the rest; export carries them', t => {
  const { settings } = loadSettings(t);
  settings.updateSection('lightScenes', { scenes: [scene({ id: 'a', name: 'A' })] }, { requireSave: true });
  const value = settings.importableSection('lightScenes', { scenes: [scene({ id: 'b', name: 'B' }), { lightsOutScene: 1, id: 'evil', __proto__: { x: 1 } }, 'junk'] });
  assert.deepEqual(value.scenes.map(s => s.id), ['a', 'b']);
  assert.deepEqual(settings.importableSection('lightScenes', 'not an object').scenes?.map(s => s.id) ?? ['a'], ['a']);
  settings.updateSection('lightScenes', value, { requireSave: true });
  const exported = settings.exportSnapshot().settings;
  assert.deepEqual(exported.lightScenes.scenes.map(s => s.id), ['a', 'b']);
});

test('main imports the lightScenes section and gates every scene call to the main window', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /'remoteControl', 'ritual', 'lightScenes'/);
  for (const channel of ['list-light-scenes', 'apply-light-scene', 'save-light-scene', 'update-light-scene', 'delete-light-scene']) {
    const at = main.indexOf(`ipcMain.handle('${channel}'`);
    assert.ok(at > 0, `${channel} is handled`);
    assert.match(main.slice(at, at + 260), /fromPrimaryWindow\(event\)/, `${channel} checks the window`);
  }
  assert.match(main, /applyScene\(ref, savedLightScenes\(\), \{ realLightsAllowed: !\(QA_POWER_LOCK \|\| INSTALLER_QA_MODE\) \}\)/);
});
