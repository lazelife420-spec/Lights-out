'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cs = require('../countdownSteps');

const steps = [
  { id: 'gaming', minutesLeft: 30, ids: ['10.0.0.5', '10.0.0.6'], action: 'off' },
  { id: 'ceiling', minutesLeft: 20, ids: ['3'], action: 'dim', level: 30 },
  { id: 'lamp', minutesLeft: 10, ids: ['4'], action: 'warm' }
];

test('steps validate, sort latest-first, and refuse bad minutes, lights, actions and levels', () => {
  const v = cs.validateSteps({ steps: [...steps].reverse() });
  assert.equal(v.success, true);
  assert.deepEqual(v.steps.map(s => s.id), ['gaming', 'ceiling', 'lamp']);
  assert.equal(cs.validateSteps([{ minutesLeft: 0, ids: ['a'], action: 'off' }]).code, 'INVALID_MINUTES');
  assert.equal(cs.validateSteps([{ minutesLeft: 5, ids: [], action: 'off' }]).code, 'NO_LIGHTS');
  assert.equal(cs.validateSteps([{ minutesLeft: 5, ids: ['a'], action: 'strobe' }]).code, 'INVALID_ACTION');
  assert.equal(cs.validateSteps([{ minutesLeft: 5, ids: ['a'], action: 'dim', level: 100 }]).code, 'INVALID_LEVEL');
  assert.equal(cs.validateSteps(Array.from({ length: 7 }, () => ({ minutesLeft: 5, ids: ['a'], action: 'off' }))).code, 'TOO_MANY_STEPS');
  assert.deepEqual(cs.changeFor(steps[0]), { on: false });
  assert.deepEqual(cs.changeFor(steps[1]), { on: true, level: 30 });
  assert.deepEqual(cs.changeFor(steps[2]), { on: true, white: 2200 });
});

test('a real run fires each step once as the countdown crosses it, with the right change', async () => {
  const applied = [];
  const r = cs.createCountdownSteps({ getSteps: () => steps, apply: async req => { applied.push(req); return { success: true }; } });
  r.start({ totalSeconds: 60 * 60, dryRun: false });
  assert.deepEqual(await r.tick(45 * 60), []);
  assert.deepEqual(await r.tick(30 * 60), ['gaming']);
  assert.deepEqual(await r.tick(29 * 60), [], 'never twice');
  assert.deepEqual(await r.tick(9 * 60), ['ceiling', 'lamp'], 'a skipped tick still fires both');
  assert.deepEqual(applied.map(a => a.change), [{ on: false }, { on: true, level: 30 }, { on: true, white: 2200 }]);
  assert.deepEqual(applied[0].ids, ['10.0.0.5', '10.0.0.6']);
  assert.deepEqual(r.summary().map(s => s.state), ['done', 'done', 'done']);
  // A snooze that moves the countdown back up does not fire again.
  assert.deepEqual(await r.tick(40 * 60), []);
  assert.deepEqual(await r.tick(0), []);
});

test('a short timer skips the steps it never reaches; Test Mode changes no light', async () => {
  const applied = [];
  const r = cs.createCountdownSteps({ getSteps: () => steps, apply: async req => { applied.push(req); return { success: true }; } });
  r.start({ totalSeconds: 20 * 60, dryRun: false });
  assert.deepEqual(await r.tick(20 * 60 - 1), [], 'the 20-min step is at the full length: skipped');
  assert.deepEqual(await r.tick(10 * 60), ['lamp']);
  assert.deepEqual(r.summary().map(s => s.state), ['skipped', 'skipped', 'done']);
  const t = cs.createCountdownSteps({ getSteps: () => steps, apply: async req => { applied.push(req); return { success: true }; } });
  t.start({ totalSeconds: 60 * 60, dryRun: true });
  await t.tick(5 * 60);
  assert.equal(applied.length, 1, 'Test Mode applied nothing');
  assert.deepEqual(t.summary().map(s => s.state), ['test-mode', 'test-mode', 'test-mode']);
});

test('a failed light change is recorded, not retried, and never throws into the timer', async () => {
  const r = cs.createCountdownSteps({ getSteps: () => [steps[0]], apply: async () => { throw new Error('bulb gone'); } });
  r.start({ totalSeconds: 3600, dryRun: false });
  assert.deepEqual(await r.tick(100), ['gaming']);
  assert.equal(r.summary()[0].state, 'failed');
  assert.deepEqual(await r.tick(50), []);
});

test('main runs steps from the one countdown loop, through lightControl, and saves from the main window only', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const start = main.indexOf('countdownSteps.start({ totalSeconds: timerState.totalSeconds, dryRun: timerState.dryRun })');
  const loop = main.indexOf('timerInterval = setInterval(() => {');
  assert.ok(start > 0 && start < loop);
  assert.match(main, /if \(countdownSteps\.active\(\)\) countdownSteps\.tick\(timerState\.remainingSeconds\)\.catch\(\(\) => \{\}\);/);
  assert.match(main, /apply: request => lightControl\.setLights\(request, \{ realLightsAllowed: !\(QA_POWER_LOCK \|\| INSTALLER_QA_MODE\) \}\)/);
  assert.match(main, /ipcMain\.handle\('countdown-steps-set', async \(event, input\) => \{\s*if \(!fromPrimaryWindow\(event\)\)/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /id="sch-countdown-steps"/);
  assert.match(html, /<script src="renderer-countdown-steps\.js"><\/script>/);
});
