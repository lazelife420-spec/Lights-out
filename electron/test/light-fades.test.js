'use strict';
// Slow fades in light rules (lightRules.js: validateFade, planFade, fadeStep,
// the runner's tickFades). Fake clock and fake light control: no light, no
// network, no PC. Stored beside the rules in calendar.lightRuleFade.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const lightRules = require('../lightRules');
const { createLedger } = require('../routineLedger');

const at = (y, mo, d, h, mi, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();
const rule = (overrides = {}) => ({
  id: 'light-dusk', label: 'Dusk', repeat: 'weekly', time: '21:00',
  days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], enabled: true,
  change: { mode: 'adjust', level: 20, white: 2200, lights: { scope: 'all' } }, ...overrides
});

function harness({ rules, fade, lights, runHolds = false }) {
  let data = null;
  const ledger = createLedger({ read: () => data, write: next => { data = structuredClone(next); return true; } });
  const state = new Map(lights.map(l => [l.id, { ...l }]));
  const writes = [];
  const clock = { now: at(2026, 12, 8, 20, 59, 30) };
  const holds = { value: runHolds };
  const apply = (id, change) => {
    const s = state.get(id);
    if (change.on === false) s.on = false;
    else { if (change.on) s.on = true; if (change.level !== undefined) s.level = change.level; if (change.white !== undefined) s.white = change.white; }
  };
  const lightControl = {
    listLights: async () => ({ success: true, ready: true, lights: [...state.values()].map(s => ({ ...s })) }),
    setLights: async (request, options) => { writes.push({ requests: [request], options }); request.ids.forEach(id => apply(id, request.change)); return { success: true, code: 'OK' }; },
    setLightsBatch: async (requests, options) => {
      if (holds.value) return { success: false, code: 'RUN_HOLDS_LIGHTS' };
      writes.push({ requests, options }); requests.forEach(r => r.ids.forEach(id => apply(id, r.change))); return { success: true, code: 'OK' };
    },
    applyScene: async () => ({ success: true, code: 'OK' })
  };
  const calendar = { runLightRules: true, lightRules: rules, lightRuleFade: fade };
  const runner = lightRules.createRunner({
    now: () => clock.now, getCalendar: () => calendar, ledger, lightControl, getScenes: () => [],
    realLightsAllowed: () => true, runHoldsLights: () => holds.value, launchedAt: at(2026, 12, 8, 20, 0)
  });
  return { runner, clock, state, writes, holds, entries: () => (data ? data.entries : []) };
}

const two = () => [
  { id: '127.0.0.21', name: 'A', room: 'Bed', reachable: true, stateKnown: true, on: true, level: 80, white: 4000 },
  { id: '127.0.0.22', name: 'B', room: 'Bed', reachable: true, stateKnown: true, on: true, level: 100, white: 6500 }
];

test('a fade is 5 to 60 minutes, only for level or Turn off rules, kept beside the rules', () => {
  assert.equal(lightRules.validateFade(30), 30);
  for (const odd of [0, 1, 7, 90, '30', null, undefined]) assert.equal(lightRules.validateFade(odd), null, String(odd));
  const scene = rule({ id: 'light-scene', change: { mode: 'on', scene: 'night' } });
  assert.deepEqual(lightRules.validateFadeMap({ 'light-dusk': 30, 'light-scene': 30, 'light-gone': 30 }, [rule(), scene]), { 'light-dusk': 30 });
  const saved = lightRules.splitSunForSave([{ ...rule(), fade: 15 }]);
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.fade, { 'light-dusk': 15 });
  assert.equal(saved.rules[0].fade, undefined, 'the rule itself carries no fade (older builds refuse unknown keys)');
  assert.match(lightRules.splitSunForSave([{ ...rule(), fade: 7 }]).error, /5 to 60 minutes/);
  assert.match(lightRules.splitSunForSave([{ ...scene, fade: 30 }]).error, /cannot fade/);
  assert.deepEqual(lightRules.splitSunForSave([{ ...rule(), fade: 0 }]).fade, {});
});

test('planFade: each light from its own level; off lights only for Turn on', () => {
  const rows = [...two(), { id: '127.0.0.23', reachable: true, stateKnown: true, on: false, level: 50 }];
  const adjust = lightRules.planFade(rule(), rows, rows.map(r => r.id));
  assert.deepEqual(adjust.lights.map(l => [l.id, l.from, l.to, l.fromWhite, l.toWhite]),
    [['127.0.0.21', 80, 20, 4000, 2200], ['127.0.0.22', 100, 20, 6500, 2200]]);
  const on = lightRules.planFade(rule({ change: { mode: 'on', level: 70, lights: { scope: 'all' } } }), rows, rows.map(r => r.id));
  assert.deepEqual(on.switchOn, ['127.0.0.23']);
  assert.deepEqual(on.lights.find(l => l.id === '127.0.0.23').from, 10);
  const off = lightRules.planFade(rule({ change: { mode: 'off', lights: { scope: 'all' } } }), rows, rows.map(r => r.id));
  assert.deepEqual([off.off, off.lights.length, off.lights[0].to], [true, 2, 10]);
  assert.deepEqual(lightRules.fadeStep({ from: 80, to: 20, fromWhite: 4000, toWhite: 2200 }, 0.5), { level: 50, white: 3100 });
  assert.deepEqual(lightRules.fadeStep({ from: 80, to: 20, fromWhite: null, toWhite: null }, 2), { level: 20 });
});

test('a 10-minute fade steps the lights down and lands exactly on the rule', async () => {
  const h = harness({ rules: [rule()], fade: { 'light-dusk': 10 }, lights: two() });
  h.clock.now = at(2026, 12, 8, 21, 0, 10);
  await h.runner.check();
  assert.equal(h.entries()[0].status, 'done');
  assert.match(h.entries()[0].reason, /fading 2 lights over 10 min/);
  assert.equal(h.writes.length, 0, 'nothing jumps at the start');
  assert.equal(h.runner.activeFades(), 1);
  h.clock.now = at(2026, 12, 8, 21, 5, 10);
  await h.runner.tickFades();
  assert.deepEqual([h.state.get('127.0.0.21').level, h.state.get('127.0.0.22').level], [50, 60]);
  h.clock.now = at(2026, 12, 8, 21, 10, 15);
  await h.runner.tickFades();
  assert.deepEqual([h.state.get('127.0.0.21').level, h.state.get('127.0.0.21').white, h.state.get('127.0.0.22').level], [20, 2200, 20]);
  assert.equal(h.runner.activeFades(), 0);
  assert.ok(h.writes.every(w => w.options.refuseWhileRunHolds === true), 'every step is refused while a run holds the lights');
});

test('a light changed by hand is left alone; a run taking the lights ends the fade', async () => {
  const h = harness({ rules: [rule()], fade: { 'light-dusk': 10 }, lights: two() });
  h.clock.now = at(2026, 12, 8, 21, 0, 10);
  await h.runner.check();
  h.state.get('127.0.0.22').level = 40; // someone dims B by hand
  h.clock.now = at(2026, 12, 8, 21, 5, 10);
  await h.runner.tickFades();
  assert.equal(h.state.get('127.0.0.22').level, 40);
  assert.equal(h.state.get('127.0.0.21').level, 50);
  h.holds.value = true;
  h.clock.now = at(2026, 12, 8, 21, 6, 0);
  assert.deepEqual(await h.runner.tickFades(), { active: 0, ended: 'run' });
});

test('Turn off over 5 min dims to 10% and then switches off', async () => {
  const h = harness({ rules: [rule({ change: { mode: 'off', lights: { scope: 'all' } } })], fade: { 'light-dusk': 5 }, lights: two() });
  h.clock.now = at(2026, 12, 8, 21, 0, 10);
  await h.runner.check();
  h.clock.now = at(2026, 12, 8, 21, 2, 40);
  await h.runner.tickFades();
  assert.equal(h.state.get('127.0.0.21').on, true);
  assert.ok(h.state.get('127.0.0.21').level < 80 && h.state.get('127.0.0.21').level > 10);
  h.clock.now = at(2026, 12, 8, 21, 5, 20);
  await h.runner.tickFades();
  assert.deepEqual([h.state.get('127.0.0.21').on, h.state.get('127.0.0.22').on], [false, false]);
});

test('without a fade the rule still changes the lights at once', async () => {
  const h = harness({ rules: [rule()], fade: {}, lights: two() });
  h.clock.now = at(2026, 12, 8, 21, 0, 10);
  await h.runner.check();
  assert.equal(h.writes.length, 1);
  assert.equal(h.state.get('127.0.0.21').level, 20);
  assert.equal(h.runner.activeFades(), 0);
});

test('wired: stored beside the rules, replaced whole, stepped by main, offered by the editor', () => {
  const root = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(main, /lightRuleFade: checked\.fade/);
  assert.match(main, /delete patch\.lightRuleFade;/);
  assert.match(main, /setInterval\(tickLightFades, 15 \* 1000\)/);
  assert.equal(lightRules.FADE_STEP_MS, 15 * 1000);
  const settings = fs.readFileSync(path.join(root, 'settings.js'), 'utf8');
  assert.match(settings, /cache\.calendar\.lightRuleFade = clone\(effectivePatch\.lightRuleFade\)/);
  assert.match(settings, /calendar\.lightRuleFade = lightRules\.validateFadeMap/);
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /<select id="lr-fade"/);
});

test('editor: a fade round-trips, reads in words, and never rides on a scene', () => {
  const M = require('../renderer-light-rules.js');
  const form = { ...M.blankForm('2026-12-08'), label: 'Dusk', mode: 'adjust', level: 20, white: 2200, fade: 30 };
  const built = M.ruleFromForm(form, { id: 'light-dusk', today: '2026-12-08' });
  assert.equal(built.ok, true);
  assert.equal(built.rule.fade, 30);
  assert.equal(M.formFromRule(built.rule, '2026-12-08').fade, 30);
  assert.match(M.whatText(built.rule), /, fading over 30 min$/);
  const scene = M.ruleFromForm({ ...form, look: 'scene', scene: 'night' }, { id: 'light-dusk', today: '2026-12-08' });
  assert.equal(scene.rule.fade, undefined);
  assert.equal(M.ruleFromForm({ ...form, fade: 7 }, { id: 'light-dusk', today: '2026-12-08' }).field, 'fade');
  assert.equal(M.ruleFromForm({ ...form, fade: 0 }, { id: 'light-dusk', today: '2026-12-08' }).rule.fade, undefined);
});
