'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const model = require('../routineModel');
const weekly = { id: 'week', label: 'Night', time: '22:00', days: ['mon'], durationMinutes: 10, action: 'sleep' };
test('legacy Windows rule migrates without changing its saved fields', () => {
  const before = JSON.stringify(weekly), plan = model.fromWindowsRule(weekly);
  assert.equal(JSON.stringify(weekly), before); assert.equal(plan.schemaVersion, 1);
  assert.deepEqual(plan.owner, { platform: 'windows', deviceId: 'local' });
  assert.deepEqual(plan.schedule.weekdays, [1]); assert.equal(plan.actions[0].parameters.seconds, 600);
});
test('Android and Windows share recurrence and stable occurrence keys', () => {
  const phone = model.fromPhoneRoutine({ id: 'routine', name: 'Phone', seconds: 600, targets: [], brightness: 0 },
    { id: 'week', kind: 'weekly', time: '22:00', weekdays: [1] });
  const pc = model.fromWindowsRule(weekly);
  assert.equal(model.matchesDate(phone.schedule, '2026-10-19'), true);
  assert.equal(model.matchesDate(pc.schedule, '2026-10-19'), true);
  const key = model.occurrenceKey(pc, '2026-10-19');
  pc.schedule.time = '23:00'; pc.actions[0].parameters.seconds = 900;
  assert.equal(model.occurrenceKey(pc, '2026-10-19'), key);
  assert.notEqual(model.occurrenceKey(phone, '2026-10-19'), key);
});
test('monthly last day, missing days, selected months and individual dates', () => {
  const schedule = { kind: 'monthly', monthDays: [-1], months: [2] };
  assert.equal(model.matchesDate(schedule, '2028-02-29'), true);
  assert.equal(model.matchesDate(schedule, '2028-03-31'), false);
  assert.equal(model.matchesDate({ ...schedule, monthDays: [31] }, '2028-02-29'), false);
  assert.equal(model.matchesDate({ kind: 'once', date: '2199-12-31' }, '2199-12-31'), true);
  assert.equal(model.matchesDate({ kind: 'weekly', weekdays: [1], months: [12] }, '2026-10-19'), false);
});
test('future versions, remote ownership, unsafe powers and fake adapters fail closed', () => {
  const plan = model.fromWindowsRule(weekly);
  for (const mutate of [p => { p.schemaVersion = 2; }, p => { p.owner.deviceId = 'phone'; },
    p => { p.actions[0].target = 'another-pc'; }, p => { p.actions[0].type = 'router.disable'; },
    p => { p.actions[0].parameters.endAction = 'force-shutdown'; }]) {
    const copy = structuredClone(plan); mutate(copy); assert.throws(() => model.validate(copy));
  }
  assert.equal(model.availability(plan, 'android').available, false);
  assert.equal(model.availability(plan, 'windows').available, true);
});
test('Android WiZ actions are explicit and require saved local targets', () => {
  const p = model.fromPhoneRoutine({ id: 'phone', name: 'Warm', seconds: 60, targets: ['192.168.0.2'], brightness: 30, offAtEnd: true });
  assert.deepEqual(p.actions.map(a => a.type), ['timer.start', 'wiz.warm', 'wiz.off']);
  assert.equal(p.actions[2].phase, 'timer-complete');
  assert.throws(() => model.fromPhoneRoutine({ id: 'phone', name: 'Bad', seconds: 60, targets: ['8.8.8.8'], brightness: 30 }));
});
test('bundled Android JS is the exact common model, with no network/runtime dependency', () => {
  assert.deepEqual(fs.readFileSync(path.join(__dirname, '../routineModel.js')),
    fs.readFileSync(path.join(__dirname, '../../companion-android/app/src/main/assets/phone/routine-model.js')));
});

test('action edits preserve identities and keep independent Android target sets', () => {
  const p = { id: 'phone', name: 'Edited', seconds: 600, targets: ['127.0.0.1', '127.0.0.2'],
    warmTargets: ['127.0.0.1'], offTargets: ['127.0.0.2'], brightness: 40, offAtEnd: true };
  const first = model.fromPhoneRoutine(p), edited = model.fromPhoneRoutine({ ...p, seconds: 900, brightness: 60 });
  assert.deepEqual(edited.actions.map(a => a.id), first.actions.map(a => a.id));
  assert.deepEqual(edited.actions[1].parameters.targets, ['127.0.0.1']);
  assert.deepEqual(edited.actions[2].parameters.targets, ['127.0.0.2']);
  assert.deepEqual(model.fromPhoneRoutine({ ...p, brightness: 0 }).actions.map(a => a.id), ['timer', 'off']);
  assert.throws(() => model.fromPhoneRoutine({ ...p, warmTargets: [] }));
});

test('a Windows rule can require Test Mode without changing ownership or its timer action identity', () => {
  const first = model.fromWindowsRule(weekly), edited = model.fromWindowsRule({ ...weekly, plan: first, testMode: true, action: 'hibernate' });
  assert.equal(edited.actions[0].id, first.actions[0].id);
  assert.equal(edited.actions[0].parameters.testMode, true);
  assert.equal(edited.actions[0].parameters.endAction, 'hibernate');
  assert.throws(() => model.fromWindowsRule({ ...weekly, testMode: 'false' }));
});

// ── Light rules (docs/LIGHT_CONTROL_V1.md, step 4) ──────────────────────────
const lightRule = (change, extra = {}) => ({ id: 'light-wake', label: 'Wake light', repeat: 'weekly', time: '07:00', days: ['mon', 'tue'], change, ...extra });

test('a light rule is a Windows plan with one lights.set action and no timer', () => {
  const rule = lightRule({ mode: 'on', level: 60, white: 3000, lights: { scope: 'all' } });
  const before = JSON.stringify(rule), plan = model.fromWindowsLightRule(rule);
  assert.equal(JSON.stringify(rule), before, 'the stored rule is not changed');
  assert.deepEqual(plan.owner, { platform: 'windows', deviceId: 'local' });
  assert.deepEqual(plan.actions, [{ id: 'lights', type: 'lights.set', target: 'local', phase: 'start',
    parameters: { mode: 'on', level: 60, white: 3000, lights: { scope: 'all' } } }]);
  assert.deepEqual(plan.schedule.weekdays, [1, 2]);
  assert.equal(model.isLightPlan(plan), true);
  assert.equal(model.isLightPlan(model.fromWindowsRule(weekly)), false);
  assert.equal(model.availability(plan, 'windows').available, true);
  assert.equal(model.availability(plan, 'android').available, false, 'Android keeps refusing Windows plans');
  for (const change of [
    { mode: 'adjust', level: 30, lights: { scope: 'room', room: 'Bedroom' } },
    { mode: 'off', lights: { scope: 'lights', ids: ['192.168.1.40', '3'] } },
    { mode: 'on', scene: 'evening-reading' },
    { mode: 'adjust', scene: 'movie' },
    { mode: 'adjust', white: 2700, lights: { scope: 'all' } }
  ]) assert.doesNotThrow(() => model.fromWindowsLightRule(lightRule(change)), JSON.stringify(change));
});

test('a light rule can never carry a timer, power or another device', () => {
  const plan = model.fromWindowsLightRule(lightRule({ mode: 'off', lights: { scope: 'all' } }));
  for (const mutate of [
    p => { p.actions.push({ id: 'timer', type: 'timer.start', target: 'local', phase: 'start', parameters: { seconds: 600, endAction: 'shutdown' } }); },
    p => { p.actions.push({ ...p.actions[0], id: 'lights-2' }); },
    p => { p.owner.platform = 'android'; },
    p => { p.actions[0].target = 'another-pc'; },
    p => { p.actions[0].phase = 'timer-complete'; },
    p => { p.schedule = null; },
    p => { p.actions[0].parameters.endAction = 'shutdown'; },
    p => { p.actions[0].parameters.mode = 'shutdown'; }
  ]) {
    const copy = structuredClone(plan); mutate(copy); assert.throws(() => model.validate(copy));
  }
  const timer = model.fromWindowsRule(weekly);
  timer.actions.push({ id: 'lights', type: 'lights.set', target: 'local', phase: 'start', parameters: { mode: 'off', lights: { scope: 'all' } } });
  assert.throws(() => model.validate(timer), 'a timer rule cannot gain a light action');
});

test('light rule changes are checked: one look, ranges, scopes and plain-text rooms', () => {
  const bad = [
    { mode: 'on', lights: { scope: 'all' } },                                   // no look
    { mode: 'off', level: 20, lights: { scope: 'all' } },                       // off takes no look
    { mode: 'on', level: 5, lights: { scope: 'all' } },
    { mode: 'on', level: 50.5, lights: { scope: 'all' } },
    { mode: 'on', white: 9000, lights: { scope: 'all' } },
    { mode: 'on', level: 50 },                                                  // no lights
    { mode: 'on', scene: 'Evening Reading' },                                   // not a scene ID
    { mode: 'on', scene: 'movie', level: 40 },                                  // scene plus a look
    { mode: 'on', scene: 'movie', lights: { scope: 'all' } },                   // a scene names its own lights
    { mode: 'on', level: 50, lights: { scope: 'room', room: '' } },
    { mode: 'on', level: 50, lights: { scope: 'room', room: 'Bed\u2028room' } },
    { mode: 'on', level: 50, lights: { scope: 'room', room: 'x'.repeat(65) } },
    { mode: 'on', level: 50, lights: { scope: 'lights', ids: [] } },
    { mode: 'on', level: 50, lights: { scope: 'lights', ids: ['a', 'a'] } },
    { mode: 'on', level: 50, lights: { scope: 'lights', ids: ['a b'] } },
    { mode: 'on', level: 50, lights: { scope: 'all', ids: ['a'] } },
    { mode: 'on', level: 50, lights: { scope: 'house' } },
    { mode: 'on', level: 50, lights: { scope: 'all' }, color: '#ff0000' },      // unknown field
    JSON.parse('{"mode":"on","level":50,"lights":{"scope":"all"},"__proto__":{"x":1}}'),
    null, 'on'
  ];
  for (const change of bad) assert.throws(() => model.fromWindowsLightRule(lightRule(change)), JSON.stringify(change));
  assert.throws(() => model.fromWindowsLightRule(lightRule({ mode: 'off', lights: { scope: 'all' } }, { id: 'bad id' })));
  assert.throws(() => model.fromWindowsLightRule(lightRule({ mode: 'off', lights: { scope: 'all' } }, { time: '25:00' })));
  assert.throws(() => model.fromWindowsLightRule(null));
});

test('light rules have occurrence keys of their own and never enter routine files', () => {
  const lights = model.fromWindowsLightRule(lightRule({ mode: 'off', lights: { scope: 'all' } }, { id: 'week' }));
  const timer = model.fromWindowsRule(weekly);
  assert.equal(model.occurrenceKey(lights, '2026-10-19'), 'v1:windows:local:lights:week:2026-10-19');
  assert.equal(model.occurrenceKey(timer, '2026-10-19'), 'v1:windows:local:week:2026-10-19', 'timer keys are unchanged');
  assert.throws(() => model.interchange.fromPlan(lights), /do not carry light rules/);
});

test('a Schedule rule with the No PC action ending builds a plan; force, restart, log out and lock never do', () => {
  // The Schedule editor offers "No PC action (lights only)" (3afe924). Until
  // the model accepted it, every such rule failed to save.
  const plan = model.fromWindowsRule({ ...weekly, action: 'none' });
  assert.equal(plan.actions[0].type, 'timer.start');
  assert.equal(plan.actions[0].parameters.endAction, 'none');
  assert.equal(model.availability(plan, 'windows').available, true);
  for (const action of ['force-shutdown', 'restart', 'logout', 'lock', 'reminder']) {
    assert.throws(() => model.fromWindowsRule({ ...weekly, action }), /Unsupported timer end action/, action);
  }
});
