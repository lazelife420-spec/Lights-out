'use strict';

// First run ends on tonight, as a timeline, and "By itself, every night" is
// never assumed: it has to be picked.
// Opening at sign-in is a separate switch, and Skip turns nothing on.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const js = read('renderer-onboarding-updater.js');
const cal = read('renderer-calendar.js');
function fn(src, name) {
  const start = src.search(new RegExp(`(async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n}\n', start) + 3);
}
const hhmm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const box = { onboardData: {}, onboardStep: 1, formatClock: hhmm };
vm.createContext(box);
vm.runInContext(['onboardStartsItself', 'onboardNightly', 'firstNightPlan', 'onboardClock', 'onboardPlanSentence', 'onboardStepReady'].map(n => fn(js, n)).join('\n'), box);
const base = { action: 'sleep', at: '23:30', minutes: 30, start: 'tap', runMode: 'test' };
const plan = (patch, now = new Date(2026, 11, 18, 20, 0)) => box.firstNightPlan({ ...base, ...patch }, now, hhmm);

test('tonight: when it starts, when the PC ends, and what Test Mode holds back', () => {
  const p = plan();
  assert.equal(p.title, "Tonight at 23:30, here's what happens");
  assert.deepEqual([...p.rows.map(r => r.time)], ['23:00', 'Until then', '23:30', 'Morning']);
  assert.match(p.rows[0].text, /You tap/);
  assert.match(p.rows[2].text, /would sleep/);
  assert.match(p.rows[2].note, /nothing powers off/);
  const real = plan({ runMode: 'real', action: 'shutdown' });
  assert.equal(real.rows[2].text, 'This PC shuts down');
  assert.equal(real.rows[2].real, true);
});

test('the day is named honestly around midnight and once tonight is too late', () => {
  assert.match(plan({ at: '01:00' }).title, /^Tonight at 01:00/);
  assert.match(plan({}, new Date(2026, 11, 18, 23, 10)).title, /^Tomorrow at 23:30/, 'the wind-down no longer fits tonight');
  assert.match(plan({ at: '02:00' }, new Date(2026, 11, 19, 0, 30)).title, /^Tonight at 02:00/);
  assert.match(plan({ at: '15:00' }, new Date(2026, 11, 18, 9, 0)).title, /^Today at 15:00/);
  assert.equal(hhmm(plan({ at: 'nonsense' }).endAt), '23:30');
});

test('a nightly start saves the wind-down time, so the PC ends when asked; a tap or Lock saves none', () => {
  assert.deepEqual({ ...box.onboardNightly({ ...base, start: 'auto' }) }, { time: '23:00', durationMinutes: 30 });
  assert.deepEqual({ ...box.onboardNightly({ ...base, start: 'auto', at: '00:15', minutes: 60 }) }, { time: '23:15', durationMinutes: 60 });
  assert.equal(box.onboardNightly(base), null);
  assert.equal(box.onboardNightly({ ...base, start: 'auto', action: 'lock' }), null);
  assert.match(js, /start: null, login: true, runMode: null/, 'what starts it and Test or Real are both asked');
  for (const [step, patch, ready] of [[1, { start: null }, false], [1, { start: 'auto' }, true], [1, { start: 'tap' }, true], [1, { start: null, action: 'lock' }, true], [2, { runMode: null }, false], [3, {}, true]]) assert.equal(box.onboardStepReady(step, { ...base, ...patch }), ready, JSON.stringify(patch));
  assert.equal(box.onboardNightly({ ...base, start: null }), null);
  assert.match(js.slice(js.indexOf("getElementById('onboard-skip')?.addEventListener")).slice(0, 260), /onboardData\.start = 'tap'/, 'Skip arms nothing');
});

test('Auto-start turns on only for a nightly choice, after its rule is saved, and never over a changed rule', async () => {
  const run = async (action, nightly, { saved = true, rules } = {}) => {
    const starter = { id: 'default', label: 'Lights out', time: '22:30', action: 'shutdown', durationMinutes: 60, enabled: true, days: [0, 1, 2, 3, 4, 5, 6] };
    const c = { armed: [], rules: null };
    const b = { api: { getCalendarSettings: async () => ({ builtin: { rules: rules || [starter] } }) }, scheduleRules: [], persistScheduleRules: async () => { c.rules = JSON.parse(JSON.stringify(b.scheduleRules)); return saved; }, setScheduleAutoStart: async v => { c.armed.push(v); } };
    vm.createContext(b);
    vm.runInContext(fn(cal, 'isUntouchedStarterRule') + fn(cal, 'adoptFirstRunEnding'), b);
    await b.adoptFirstRunEnding(action, nightly);
    return c;
  };
  const nightly = { time: '23:00', durationMinutes: 30 };
  const on = await run('shutdown', nightly);
  assert.deepEqual(on.armed, [true]);
  assert.equal(on.rules[0].time, '23:00');
  assert.equal(on.rules[0].durationMinutes, 30);
  assert.deepEqual((await run('sleep', null)).armed, []);
  assert.deepEqual((await run('sleep', nightly, { saved: false })).armed, [], 'a rule that was not saved is not armed');
  const changed = await run('sleep', nightly, { rules: [{ id: 'mine', label: 'Mine', time: '21:00' }] });
  assert.deepEqual(changed.armed, []);
  assert.equal(changed.rules, null);
});

test('setup asks Windows to open the app, believes only what Windows says, and never removes the entry', async () => {
  const run = async (wants, saved) => {
    const c = { said: [], sent: null };
    const b = { state: { runAtLogin: false }, els: { chkRunLogin: {} }, notify: m => c.said.push(m), api: { saveAppSettings: async s => { c.sent = s; if (saved instanceof Error) throw saved; return saved; } } };
    vm.createContext(b);
    vm.runInContext(fn(js, 'saveOnboarding'), b);
    await b.saveOnboarding({ app: {}, ...(wants ? { runAtLogin: true } : {}) }, wants);
    return { ...c, state: b.state, box: b.els.chkRunLogin.checked };
  };
  const on = await run(true, { runAtLogin: true });
  assert.equal(on.state.runAtLogin, true);
  assert.equal(on.box, true);
  assert.deepEqual(on.said, []);
  assert.match((await run(true, { runAtLogin: false })).said[0], /not set to open with Windows/);
  assert.match((await run(true, new Error('disk'))).said[0], /not saved/);
  assert.deepEqual((await run(false, { runAtLogin: false })).said, []);
  assert.doesNotMatch(js, /runAtLogin: false/);
});
