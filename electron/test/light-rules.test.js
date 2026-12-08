'use strict';
// Light rules (lightRules.js, docs/LIGHT_CONTROL_V1.md step 5).
//
// The engine runs here with a fake clock, a real in-memory routine ledger and
// a fake light control, so every promise is checked without a PC or a light:
// off by default, each occurrence claimed before anything is sent and never
// sent twice, missed when more than 5 minutes late, skipped while a run holds
// the lights, blocked in QA launches for real lights, nothing sent when the
// claim cannot be written, and an import never turns light rules on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const lightRules = require('../lightRules');
const { createLedger } = require('../routineLedger');

const at = (y, mo, d, h, mi, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();

function rule(overrides = {}) {
  return {
    id: 'light-wake', label: 'Wake light', repeat: 'weekly', time: '07:00',
    days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], enabled: true,
    change: { mode: 'on', level: 60, white: 3000, lights: { scope: 'all' } },
    ...overrides
  };
}

const LIGHTS = [
  { id: '127.0.0.21', name: 'Bedside', room: 'Bedroom', readOnly: false },
  { id: '127.0.0.22', name: 'Desk', room: 'Office', readOnly: false },
  { id: '127.0.0.23', name: 'Lamp', room: 'Bedroom', readOnly: true }
];

function memoryLedger({ failWrites = false } = {}) {
  let data = null;
  const ledger = createLedger({
    read: () => data,
    write: next => { if (failWrites) return false; data = structuredClone(next); return true; }
  });
  return { ledger, entries: () => (data ? data.entries : []) };
}

function harness({ calendar, now, failWrites, runHolds = false, realLightsAllowed = true, setResult, sceneResult, listResult, saved, launchedAt } = {}) {
  const clock = { now };
  const saves = [];
  const calls = { list: 0, set: [], scene: [] };
  const { ledger, entries } = memoryLedger({ failWrites });
  const outcomes = [];
  const lightControl = {
    listLights: async () => { calls.list++; return listResult || { success: true, ready: true, lights: LIGHTS }; },
    setLights: async (request, options) => {
      calls.set.push({ request, options });
      return setResult ? setResult(request, options) : { success: true, code: 'OK', message: 'Changed.' };
    },
    applyScene: async (ref, library, options) => {
      calls.scene.push({ ref, library, options });
      return sceneResult || { success: true, code: 'OK', message: 'Scene applied.' };
    }
  };
  const runner = lightRules.createRunner({
    now: () => clock.now,
    getCalendar: () => calendar,
    ledger,
    lightControl,
    getScenes: () => [{ id: 'evening' }],
    realLightsAllowed: () => realLightsAllowed,
    runHoldsLights: () => (typeof runHolds === 'function' ? runHolds() : runHolds),
    onOutcome: entry => outcomes.push(entry),
    savedCheckedThrough: () => (saved === undefined ? null : saved),
    saveCheckedThrough: value => saves.push(value),
    ...(launchedAt === undefined ? {} : { launchedAt })
  });
  return { clock, calls, runner, entries, outcomes, ledger, saves };
}

// ── Validation ─────────────────────────────────────────────────────────────

test('a valid rule comes back with only its own keys', () => {
  const checked = lightRules.validateRule(rule({ label: '  Wake   light ' }));
  assert.equal(checked.ok, true);
  assert.equal(checked.rule.label, 'Wake light');
  assert.deepEqual(Object.keys(checked.rule).sort(), ['change', 'days', 'enabled', 'id', 'label', 'repeat', 'time']);
});

test('invalid rules are refused with a reason', () => {
  const bad = [
    [rule({ extra: 1 }), /does not accept/],
    [rule({ id: 'rule-1' }), /identity/],
    [rule({ label: '   ' }), /Name/],
    [rule({ time: '7:00' }), /time/],
    [rule({ time: '24:00' }), /time/],
    [rule({ days: [] }), /days/],
    [rule({ days: ['mon', 'funday'] }), /days/],
    [rule({ enabled: 'yes' }), /not valid/],
    [rule({ change: { mode: 'on', level: 5, lights: { scope: 'all' } } }), /brightness/i],
    [rule({ change: { mode: 'on', white: 9000, lights: { scope: 'all' } } }), /warmth/i],
    [rule({ change: { mode: 'off', level: 50, lights: { scope: 'all' } } }), /off takes no/],
    [rule({ change: { mode: 'on', scene: 'evening', lights: { scope: 'all' } } }), /scene sets its own/],
    [rule({ change: { mode: 'on', level: 50, lights: { scope: 'room', room: 'Bed\nroom' } } }), /room/i],
    [rule({ change: { mode: 'on', level: 50, lights: { scope: 'lights', ids: [] } } }), /lights/i],
    [rule({ change: { mode: 'on', level: 50, lights: { scope: 'lights', ids: ['a', 'a'] } } }), /lights/i],
    [rule({ change: { mode: 'dim', level: 50, lights: { scope: 'all' } } }), /what happens/i],
    [rule({ change: { mode: 'on', level: 50, lights: { scope: 'all' }, power: 'shutdown' } }), /Unsupported/],
    [rule({ repeat: 'once', date: '2026-02-30', days: undefined }), /./],
    [null, /not valid/],
    [[], /not valid/]
  ];
  for (const [input, reason] of bad) {
    const checked = lightRules.validateRule(input);
    assert.equal(checked.ok, false, JSON.stringify(input));
    assert.match(checked.error, reason, JSON.stringify(input));
  }
});

test('the saved list drops invalid and duplicate rules and keeps at most 32', () => {
  const many = Array.from({ length: 40 }, (_, i) => rule({ id: `light-r${i}` }));
  const { rules, dropped } = lightRules.validateRules([rule(), rule(), { id: 'nope' }, ...many]);
  assert.equal(rules.length, 32);
  assert.equal(dropped, 2 + 40 - 31);
  assert.deepEqual(lightRules.validateRules('not a list'), { rules: [], dropped: 0 });
});

test('a save is all or nothing', () => {
  assert.equal(lightRules.checkRulesForSave([rule(), rule({ id: 'light-b' })]).ok, true);
  assert.match(lightRules.checkRulesForSave([rule(), rule({ id: 'light-b', time: 'soon' })]).error, /Nothing was saved/);
  assert.match(lightRules.checkRulesForSave([rule(), rule()]).error, /share an identity/);
  assert.match(lightRules.checkRulesForSave(Array.from({ length: 33 }, (_, i) => rule({ id: `light-${i}` }))).error, /at most 32/);
  assert.equal(lightRules.checkRulesForSave({}).ok, false);
});

// ── Occurrences and plans ──────────────────────────────────────────────────

test('occurrences follow weekly, monthly, last-day, one-date and month choices', () => {
  const from = at(2026, 12, 1, 0, 0);
  const to = at(2026, 12, 31, 23, 59);
  const rules = [
    rule({ id: 'light-mon', days: ['mon'] }),
    rule({ id: 'light-last', repeat: 'monthly', monthDays: [-1], days: undefined }),
    rule({ id: 'light-once', repeat: 'once', date: '2026-12-24', days: undefined }),
    rule({ id: 'light-jan', months: [1] }),
    rule({ id: 'light-off', enabled: false })
  ].map(r => lightRules.validateRule(r).rule);
  const found = lightRules.occurrencesBetween(rules, from, to);
  const byRule = id => found.filter(o => o.rule.id === id).map(o => o.day);
  assert.deepEqual(byRule('light-mon'), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  assert.deepEqual(byRule('light-last'), ['2026-12-31']);
  assert.deepEqual(byRule('light-once'), ['2026-12-24']);
  assert.deepEqual(byRule('light-jan'), []);
  assert.deepEqual(byRule('light-off'), []);
  for (let i = 1; i < found.length; i++) assert.ok(found[i - 1].at <= found[i].at, 'oldest first');
  assert.ok(found.every(o => o.at.getHours() === 7 && o.at.getMinutes() === 0));
});

test('a plan sends only what the rule says, to lights that can be changed', () => {
  const all = lightRules.planRule(rule(), LIGHTS);
  assert.deepEqual(all, { kind: 'set', ids: ['127.0.0.21', '127.0.0.22'], change: { on: true, level: 60, white: 3000 }, notFound: 0 });
  const room = lightRules.planRule(rule({ change: { mode: 'adjust', level: 20, lights: { scope: 'room', room: 'Bedroom' } } }), LIGHTS);
  assert.deepEqual(room, { kind: 'set', ids: ['127.0.0.21'], change: { level: 20 }, notFound: 0 }, 'adjust never switches a light on');
  const chosen = lightRules.planRule(rule({ change: { mode: 'off', lights: { scope: 'lights', ids: ['127.0.0.22', '127.0.0.99'] } } }), LIGHTS);
  assert.deepEqual(chosen, { kind: 'set', ids: ['127.0.0.22'], change: { on: false }, notFound: 1 });
  assert.equal(lightRules.planRule(rule({ change: { mode: 'on', level: 50, lights: { scope: 'room', room: 'Attic' } } }), LIGHTS).kind, 'none');
  assert.deepEqual(lightRules.planRule(rule({ change: { mode: 'adjust', scene: 'evening' } }), LIGHTS),
    { kind: 'scene', ref: { kind: 'saved', id: 'evening' }, onlyLightsAlreadyOn: true });
});

test('light-control results map to honest outcomes', () => {
  assert.equal(lightRules.outcomeFor({ success: true }).status, 'done');
  assert.equal(lightRules.outcomeFor({ success: false, code: 'NOTHING_TO_CHANGE' }).status, 'done');
  assert.equal(lightRules.outcomeFor({ success: false, code: 'PARTIAL', message: '1 of 2' }).status, 'partial');
  assert.equal(lightRules.outcomeFor({ success: false, code: 'QA_LAUNCH' }).status, 'blocked');
  assert.equal(lightRules.outcomeFor({ success: false, code: 'RUN_HOLDS_WEBHOOK' }).status, 'skipped');
  assert.equal(lightRules.outcomeFor({ success: false, code: 'SKIPPED' }).status, 'skipped');
  assert.equal(lightRules.outcomeFor({ success: false, code: 'TIMEOUT', message: 'No answer.' }).status, 'failed');
  assert.equal(lightRules.outcomeFor(null).status, 'failed');
});

// ── The runner ─────────────────────────────────────────────────────────────

test('while Run light rules is off, nothing is claimed or sent, and turning it on later does not catch up', async () => {
  const calendar = { runLightRules: false, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30) });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 30);
  await h.runner.check();
  assert.equal(h.calls.set.length + h.calls.list, 0);
  assert.equal(h.entries().length, 0);
  calendar.runLightRules = true;
  h.clock.now = at(2026, 12, 7, 7, 1, 30);
  await h.runner.check();
  assert.equal(h.calls.set.length, 0, 'the 07:00 occurrence passed while off: it is not sent late');
});

test('an occurrence is claimed, sent once and recorded as done', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30) });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 20);
  assert.deepEqual(await h.runner.check(), { ran: 1, missed: 0 });
  assert.equal(h.calls.set.length, 1);
  assert.deepEqual(h.calls.set[0].request, { ids: ['127.0.0.21', '127.0.0.22'], change: { on: true, level: 60, white: 3000 } });
  assert.deepEqual(h.calls.set[0].options, { realLightsAllowed: true, refuseWhileRunHolds: true });
  const [entry] = h.entries();
  assert.equal(entry.status, 'done');
  assert.match(entry.occurrenceKey, /^v1:windows:local:lights:light-wake:2026-12-07$/);
  assert.equal(entry.actions[0].type, 'lights.set');
  assert.equal(entry.actions[0].status, 'done');
  assert.equal(h.outcomes.length, 1);
  // Later checks, and a check that looks back over the same minute, send nothing.
  h.clock.now = at(2026, 12, 7, 7, 1, 20);
  await h.runner.check();
  const again = harness({ calendar, now: at(2026, 12, 7, 7, 0, 40) });
  again.ledger.claim = h.ledger.claim; // the same ledger as the first runner
  await again.runner.check();
  assert.equal(h.calls.set.length, 1);
  assert.equal(again.calls.set.length, 0, 'a claimed occurrence is never sent twice');
});

test('more than 5 minutes late (the PC slept) is recorded as missed and changes nothing', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 0) });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 6, 0);
  assert.deepEqual(await h.runner.check(), { ran: 0, missed: 1 });
  assert.equal(h.calls.set.length + h.calls.list, 0);
  assert.equal(h.entries()[0].status, 'missed');
  assert.match(h.entries()[0].reason, /asleep/);
});

test('after a long sleep, missed occurrences are recorded for at most a day', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 1, 8, 0) });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 8, 0);
  assert.deepEqual(await h.runner.check(), { ran: 0, missed: 1 });
  assert.equal(h.calls.set.length, 0);
});

test('while a run holds the lights, the rule is skipped and nothing is sent', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30), runHolds: true });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  await h.runner.check();
  assert.equal(h.calls.set.length + h.calls.list, 0);
  assert.equal(h.entries()[0].status, 'skipped');
  assert.match(h.entries()[0].reason, /run was using the lights/);
});

test('a QA launch passes realLightsAllowed false; a refusal is recorded as blocked', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30), realLightsAllowed: false,
    setResult: () => ({ success: false, code: 'QA_LAUNCH', message: 'QA' }) });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  await h.runner.check();
  assert.deepEqual(h.calls.set[0].options, { realLightsAllowed: false, refuseWhileRunHolds: true });
  assert.equal(h.entries()[0].status, 'blocked');
});

test('a claim that cannot be written sends nothing', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30), failWrites: true });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  await assert.rejects(h.runner.check(), /persist/);
  assert.equal(h.calls.set.length + h.calls.list, 0);
  assert.equal(h.runner._state().busy, false, 'the runner is free again');
});

test('a ledger write that fails holds its occurrence for the next check; nothing is sent twice', async () => {
  const calendar = { runLightRules: true, lightRules: [rule({ id: 'light-a' }), rule({ id: 'light-b' })] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30) });
  await h.runner.check();
  const realClaim = h.ledger.claim;
  let claims = 0;
  h.ledger.claim = (...args) => {
    claims++;
    if (claims === 2) throw new Error('Could not persist routine occurrence');
    return realClaim(...args);
  };
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  await assert.rejects(h.runner.check(), /persist/);
  assert.equal(h.calls.set.length, 1, 'the first rule ran; the second was not sent');
  assert.equal(h.runner._state().busy, false);
  h.clock.now = at(2026, 12, 7, 7, 1, 10);
  assert.deepEqual(await h.runner.check(), { ran: 1, missed: 0 }, 'the second rule runs at the next check');
  assert.equal(h.calls.set.length, 2, 'the first rule is not sent again');
  assert.deepEqual(h.entries().map(e => [e.routineId, e.status]), [['light-a', 'done'], ['light-b', 'done']]);
});

test('a ledger that stays unwritable past five minutes records the occurrence as missed', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30) });
  await h.runner.check();
  const realClaim = h.ledger.claim;
  h.ledger.claim = () => { throw new Error('Could not persist routine occurrence'); };
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  await assert.rejects(h.runner.check(), /persist/);
  h.clock.now = at(2026, 12, 7, 7, 3, 10);
  await assert.rejects(h.runner.check(), /persist/);
  h.ledger.claim = realClaim;
  h.clock.now = at(2026, 12, 7, 7, 6, 10);
  assert.deepEqual(await h.runner.check(), { ran: 0, missed: 1 });
  assert.equal(h.calls.set.length + h.calls.list, 0);
  assert.equal(h.entries()[0].status, 'missed');
});

test('a run that takes the lights during a rule read is honoured at the write', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({
    calendar, now: at(2026, 12, 7, 6, 59, 30),
    setResult: (request, options) => (options.refuseWhileRunHolds
      ? { success: false, code: 'RUN_HOLDS_LIGHTS', message: 'A run is using the lights.' }
      : { success: true, code: 'OK' })
  });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  await h.runner.check();
  assert.equal(h.calls.set.length, 1);
  assert.equal(h.entries()[0].status, 'skipped');
  assert.equal(h.entries()[0].reason, 'a run was using the lights');
});

test('a scene rule applies the saved scene; adjust keeps to lights that are on', async () => {
  const calendar = { runLightRules: true, lightRules: [rule({ change: { mode: 'adjust', scene: 'evening' } })] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30) });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  await h.runner.check();
  assert.equal(h.calls.scene.length, 1);
  assert.deepEqual(h.calls.scene[0].ref, { kind: 'saved', id: 'evening' });
  assert.deepEqual(h.calls.scene[0].options, { realLightsAllowed: true, onlyLightsAlreadyOn: true, refuseWhileRunHolds: true });
  assert.equal(h.entries()[0].status, 'done');
});

test('a rule may use a built-in scene other than Off; it is applied as the built-in', async () => {
  assert.deepEqual(lightRules.RULE_BUILT_IN_SCENES, ['night', 'dim', 'bright', 'proof-foundry']);
  assert.deepEqual(lightRules.planRule(rule({ change: { mode: 'on', scene: 'proof-foundry' } }), LIGHTS),
    { kind: 'scene', ref: { kind: 'builtin', id: 'proof-foundry' }, onlyLightsAlreadyOn: false });
  const off = lightRules.validateRule(rule({ change: { mode: 'on', scene: 'off' } }));
  assert.equal(off.ok, false);
  assert.match(off.error, /Turn off/);

  const calendar = { runLightRules: true, lightRules: [rule({ change: { mode: 'adjust', scene: 'bright' } })] };
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30) });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  await h.runner.check();
  assert.equal(h.calls.scene.length, 1);
  assert.deepEqual(h.calls.scene[0].ref, { kind: 'builtin', id: 'bright' });
  assert.deepEqual(h.calls.scene[0].options, { realLightsAllowed: true, onlyLightsAlreadyOn: true, refuseWhileRunHolds: true });
  assert.equal(h.entries()[0].status, 'done');
});

test('lights that cannot be read, a missing room and a partial change are recorded as they are', async () => {
  const unread = harness({ calendar: { runLightRules: true, lightRules: [rule()] }, now: at(2026, 12, 7, 6, 59, 30),
    listResult: { success: false, ready: true, message: 'No light answered.' } });
  await unread.runner.check();
  unread.clock.now = at(2026, 12, 7, 7, 0, 10);
  await unread.runner.check();
  assert.equal(unread.entries()[0].status, 'failed');
  assert.equal(unread.calls.set.length, 0);

  const attic = harness({ calendar: { runLightRules: true, lightRules: [rule({ change: { mode: 'on', level: 40, lights: { scope: 'room', room: 'Attic' } } })] },
    now: at(2026, 12, 7, 6, 59, 30) });
  await attic.runner.check();
  attic.clock.now = at(2026, 12, 7, 7, 0, 10);
  await attic.runner.check();
  assert.equal(attic.entries()[0].status, 'skipped');
  assert.match(attic.entries()[0].reason, /Attic/);

  const partial = harness({ calendar: { runLightRules: true, lightRules: [rule({ change: { mode: 'off', lights: { scope: 'lights', ids: ['127.0.0.21', '127.0.0.99'] } } })] },
    now: at(2026, 12, 7, 6, 59, 30), setResult: () => ({ success: false, code: 'PARTIAL', message: '0 of 1 confirmed.' }) });
  await partial.runner.check();
  partial.clock.now = at(2026, 12, 7, 7, 0, 10);
  await partial.runner.check();
  assert.equal(partial.entries()[0].status, 'partial');
  assert.match(partial.entries()[0].reason, /1 chosen light is not set up now/);
});

test('a check already running is not run twice at once', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  let release;
  const h = harness({ calendar, now: at(2026, 12, 7, 6, 59, 30),
    setResult: () => new Promise(resolve => { release = () => resolve({ success: true }); }) });
  await h.runner.check();
  h.clock.now = at(2026, 12, 7, 7, 0, 10);
  const first = h.runner.check();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await h.runner.check(), { ran: 0, missed: 0, busy: true });
  release();
  await first;
  assert.equal(h.calls.set.length, 1);
});

test('after a restart, a claimed light occurrence is marked interrupted and never sent again', () => {
  const { ledger, entries } = memoryLedger();
  const model = require('../routineModel');
  const plan = model.fromWindowsLightRule(lightRules.validateRule(rule()).rule);
  assert.ok(ledger.claim(plan, '2026-12-07', new Date(at(2026, 12, 7, 7, 0)).toISOString()));
  ledger.interruptPending();
  assert.equal(entries()[0].status, 'interrupted');
  assert.equal(entries()[0].reason, 'app-restarted-before-lights');
  assert.equal(ledger.claim(plan, '2026-12-07', 'again'), null);
});

test('new rule identities are valid and unique', () => {
  const ids = new Set();
  for (let i = 0; i < 50; i++) {
    const id = lightRules.newRuleId([...ids].map(x => ({ id: x })));
    assert.match(id, lightRules.RULE_ID_PATTERN);
    assert.ok(!ids.has(id));
    ids.add(id);
  }
});

// ── Import ─────────────────────────────────────────────────────────────────

function loadSettings(dir) {
  const file = path.join(__dirname, '..', 'settings.js');
  const m = new Module(file, module);
  m.filename = file;
  m.paths = module.paths;
  m.require = request => request === 'electron' ? { app: { getPath: () => dir }, safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from('fixture:' + text),
    decryptString: bytes => bytes.toString().slice(8)
  } } : require(request.startsWith('.') ? path.resolve(path.dirname(file), request) : request);
  m._compile(fs.readFileSync(file, 'utf8'), file);
  return m.exports;
}

test('defaults are off with no rules; an import never turns light rules on and keeps only valid rules', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-light-rules-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settings = loadSettings(dir);
  const calendar = settings.getSection('calendar');
  assert.equal(calendar.runLightRules, false);
  assert.deepEqual(calendar.lightRules, []);
  const imported = settings.importableSection('calendar', { runLightRules: true, lightRules: [rule(), { id: 'light-bad', label: 'Bad' }] });
  assert.equal(imported.runLightRules, false);
  assert.deepEqual(imported.lightRules.map(r => r.id), ['light-wake']);
});

test('neither calendar save path in main can write light rules or their switch', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const handler = name => {
    const start = src.indexOf(`ipcMain.handle('${name}'`);
    assert.ok(start > 0, name);
    return src.slice(start, src.indexOf('\n});', start));
  };
  const calendar = handler('save-calendar-settings');
  assert.match(calendar, /delete patch\.lightRules;/);
  assert.match(calendar, /delete patch\.runLightRules;/);
  const app = handler('save-app-settings');
  assert.match(app, /const \{ lightRules: _rules, runLightRules: _run, hueBridgeRules: _bridge, \.\.\.calendarPatch \} = settings\.calendar;/);
  assert.match(calendar, /delete patch\.hueBridgeRules;/);
  assert.match(app, /updateSection\('calendar', calendarPatch\)/);
  assert.doesNotMatch(app, /updateSection\('calendar', settings\.calendar\)/);
});

// ── Rules due while Lights Out was closed (scheduleWatermark.js) ───────────

test('a light rule due while Lights Out was closed is recorded missed at the next launch; nothing is sent', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  // The last run's checks reached 06:00; this launch is at 09:00.
  const h = harness({ calendar, now: at(2026, 12, 7, 9, 0), saved: at(2026, 12, 7, 6, 0) });
  assert.deepEqual(await h.runner.check(), { ran: 0, missed: 1 });
  assert.equal(h.calls.set.length + h.calls.list + h.calls.scene.length, 0);
  assert.deepEqual([h.entries()[0].status, h.entries()[0].reason], ['missed', 'Lights Out was not running at that time']);
  assert.equal(h.saves.at(-1), at(2026, 12, 7, 9, 0), 'the time reached is saved');
  h.clock.now = at(2026, 12, 7, 9, 1);
  assert.deepEqual(await h.runner.check(), { ran: 0, missed: 0 }, 'recorded once');
});

test('after a launch, a rule due in the launch minute still runs; one due earlier is missed', async () => {
  const calendar = { runLightRules: true, lightRules: [rule({ id: 'light-early', time: '06:58' }), rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 7, 0, 40), saved: at(2026, 12, 7, 6, 0) });
  assert.deepEqual(await h.runner.check(), { ran: 1, missed: 1 });
  const byId = Object.fromEntries(h.entries().map(e => [e.routineId, e.status]));
  assert.equal(h.calls.set.length, 1);
  assert.ok(Object.values(byId).includes('missed') && Object.values(byId).includes('done'));
});

test('while light rules are off, null is saved and a saved time is never used afterwards', async () => {
  const calendar = { runLightRules: false, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 9, 0), saved: at(2026, 12, 6, 6, 0) });
  await h.runner.check();
  assert.deepEqual(h.saves, [null]);
  calendar.runLightRules = true;
  h.clock.now = at(2026, 12, 7, 9, 0, 30);
  assert.deepEqual(await h.runner.check(), { ran: 0, missed: 0 }, 'nothing from before it was turned on');
  assert.equal(h.entries().length, 0);
});

test('a saved time from the future (clock set back) or days ago records at most a day and never sends', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const future = harness({ calendar, now: at(2026, 12, 7, 9, 0), saved: at(2026, 12, 9, 6, 0) });
  assert.deepEqual(await future.runner.check(), { ran: 0, missed: 0 });
  const old = harness({ calendar, now: at(2026, 12, 7, 9, 0), saved: at(2026, 12, 1, 6, 0) });
  assert.deepEqual(await old.runner.check(), { ran: 0, missed: 1 });
  assert.equal(old.calls.set.length, 0);
});

test('a ledger write that fails at launch saves the time of that rule, so the next launch tries it again', async () => {
  const calendar = { runLightRules: true, lightRules: [rule()] };
  const h = harness({ calendar, now: at(2026, 12, 7, 9, 0), saved: at(2026, 12, 7, 6, 0), failWrites: true });
  await assert.rejects(h.runner.check());
  assert.equal(h.saves.at(-1), at(2026, 12, 7, 7, 0) - 1);
  assert.equal(h.calls.set.length, 0);
});

