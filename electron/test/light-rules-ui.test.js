'use strict';
// The Light rules editor on the Schedule page (renderer-light-rules.js).
//
// LightRulesModel is pure and runs here directly: every rule the editor can
// build is one main accepts (lightRules.validateRule), a saved rule opens in
// the editor exactly as it was saved, each refusal names the field to fix,
// and the words on a card say what the rule does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const M = require('../renderer-light-rules.js');
const lightRules = require('../lightRules');
const recurrence = require('../calendarRecurrence');

const TODAY = '2026-12-06';
const ID = 'light-abc123';
const form = overrides => ({ ...M.blankForm(TODAY), label: 'Wake light', ...overrides });
const build = (overrides, options = {}) => M.ruleFromForm(form(overrides), { id: ID, today: TODAY, ...options });

test('a new rule from the blank editor is one main accepts', () => {
  const built = build({});
  assert.equal(built.ok, true);
  assert.deepEqual(built.rule, {
    id: ID, label: 'Wake light', repeat: 'weekly', time: '07:00', enabled: true,
    days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    change: { mode: 'on', level: 60, white: 3000, lights: { scope: 'all' } }
  });
  assert.equal(lightRules.validateRule(built.rule).ok, true);
});

test('every mode, look and scope the editor offers saves and opens again unchanged', () => {
  const variants = [
    { mode: 'on', look: 'level', level: 35, white: null, scope: 'room', room: 'Bedroom' },
    { mode: 'adjust', look: 'level', level: 20, white: 2200, scope: 'lights', ids: ['127.0.0.21', '1'] },
    { mode: 'off', scope: 'all' },
    { mode: 'off', scope: 'room', room: 'Office' },
    { mode: 'on', look: 'scene', scene: 'evening-reading' },
    { mode: 'adjust', look: 'scene', scene: 'evening-reading' },
    { repeat: 'monthly', monthDays: [-1, 15, 1], months: [6, 7] },
    { repeat: 'once', date: '2026-12-31', time: '23:45' },
    { days: ['sat', 'sun'], months: [1] }
  ];
  for (const variant of variants) {
    const built = build(variant, { enabled: false });
    assert.equal(built.ok, true, JSON.stringify(variant));
    assert.equal(lightRules.validateRule(built.rule).ok, true, `main accepts ${JSON.stringify(variant)}`);
    assert.equal(built.rule.enabled, false);
    const again = M.ruleFromForm(M.formFromRule(built.rule, TODAY), { id: ID, enabled: false, today: TODAY });
    assert.deepEqual(again.rule, built.rule, `round trip ${JSON.stringify(variant)}`);
  }
  assert.deepEqual(build({ repeat: 'monthly', monthDays: [-1, 15, 1] }).rule.monthDays, [1, 15, -1], 'last day sorts last');
  assert.equal(build({ mode: 'off' }).rule.change.level, undefined, 'off takes no level');
  assert.deepEqual(build({ mode: 'on', look: 'scene', scene: 'evening-reading', scope: 'room', room: 'X' }).rule.change,
    { mode: 'on', scene: 'evening-reading' }, 'a scene sets its own lights');
});

test('each refusal names the field to fix', () => {
  const cases = [
    [{ label: '  ' }, 'name'], [{ time: '' }, 'time'], [{ days: [] }, 'days'],
    [{ repeat: 'monthly', monthDays: [] }, 'monthdays'], [{ months: [] }, 'months'],
    [{ repeat: 'once', date: '2026-02-30' }, 'date'], [{ repeat: 'once', date: '2026-12-05' }, 'date'],
    [{ mode: undefined }, 'mode'], [{ look: 'scene', scene: '' }, 'scene'],
    [{ scope: 'room', room: ' ' }, 'room'], [{ scope: 'lights', ids: [] }, 'lights'], [{ scope: 'lights', ids: ['bad id!'] }, 'lights']
  ];
  for (const [overrides, field] of cases) {
    const built = build(overrides);
    assert.equal(built.ok, false, JSON.stringify(overrides));
    assert.equal(built.field, field, JSON.stringify(overrides));
    assert.ok(built.error.length > 5);
  }
  assert.equal(M.ruleFromForm(form({}), { id: 'rule-1', today: TODAY }).ok, false, 'only light- identities');
});

test('values are cleaned and clamped before they leave the editor', () => {
  const built = build({ label: ' Wake\tlight\n  now ', level: 3, white: 9999, room: 'x'.repeat(80), scope: 'room' });
  assert.equal(built.rule.label, 'Wake light now');
  assert.equal(built.rule.change.level, 10);
  assert.equal(built.rule.change.white, 6500);
  assert.equal(built.rule.change.lights.room.length, 64);
  assert.equal(build({ label: 'x'.repeat(60) }).rule.label.length, M.MAX_LABEL);
});

test('any editor input either becomes a rule main accepts or is refused', () => {
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = list => list[Math.floor(rand() * list.length)];
  let accepted = 0;
  for (let i = 0; i < 1500; i++) {
    const values = form({
      label: pick(['A', '', 'Morning', ' x ']), repeat: pick(['weekly', 'monthly', 'once', 'yearly']),
      time: pick(['07:00', '23:59', '7:00', '']), date: pick(['2026-12-06', '2027-01-01', '2026-01-01', 'soon']),
      days: M.DAYS.filter(() => rand() < 0.4), monthDays: [pick([1, 31, -1, 0, 32])], months: [pick([1, 12, 13])],
      mode: pick(['on', 'adjust', 'off', 'dim']), look: pick(['level', 'scene']), level: pick([10, 100, 0, 55.5]),
      white: pick([null, 2200, 6500, 1000]), scene: pick(['evening', '', 'Bad Scene']), scope: pick(['all', 'room', 'lights']),
      room: pick(['Bedroom', '']), ids: pick([[], ['127.0.0.21'], ['a', 'a', 'b']])
    });
    const built = M.ruleFromForm(values, { id: ID, today: TODAY });
    if (!built.ok) continue;
    accepted++;
    assert.equal(lightRules.validateRule(built.rule).ok, true, JSON.stringify(built.rule));
  }
  assert.ok(accepted > 100, `enough accepted cases (${accepted})`);
});

test('a card says when and what, in words', () => {
  const r = overrides => build(overrides).rule;
  assert.equal(M.whenText(r({})), 'Every day');
  assert.equal(M.whenText(r({ days: ['mon', 'tue', 'wed', 'thu', 'fri'] })), 'Weekdays');
  assert.equal(M.whenText(r({ days: ['sat', 'sun'] })), 'Weekends');
  assert.equal(M.whenText(r({ days: ['mon', 'fri'], months: [6, 7] })), 'Mon, Fri · Jun, Jul');
  assert.equal(M.whenText(r({ repeat: 'monthly', monthDays: [1, 15, -1] })), 'Monthly on 1, 15 and the last day');
  assert.equal(M.whenText(r({ repeat: 'once', date: '2026-12-31' })), 'Thu 31 Dec 2026');

  const names = { sceneName: id => (id === 'evening' ? 'Evening' : ''), lightName: id => ({ a: 'Bedside', b: 'Desk' })[id] || '' };
  assert.equal(M.whatText(r({}), names), 'Turn on all lights at 60%, soft white (3000 K)');
  assert.equal(M.whatText(r({ mode: 'adjust', level: 20, white: null, scope: 'room', room: 'Bedroom' }), names), 'Set the lights in Bedroom that are on to 20%');
  assert.equal(M.whatText(r({ mode: 'off', scope: 'lights', ids: ['a', 'b'] }), names), 'Turn off Bedside and Desk');
  assert.equal(M.whatText(r({ mode: 'off', scope: 'lights', ids: ['a', 'b', 'c'] }), names), 'Turn off 3 chosen lights');
  assert.equal(M.whatText(r({ mode: 'off', scope: 'lights', ids: ['zz'] }), names), 'Turn off 1 chosen light');
  assert.equal(M.whatText(r({ look: 'scene', scene: 'evening' }), names), 'Turn on the scene “Evening”');
  assert.equal(M.whatText(r({ mode: 'adjust', look: 'scene', scene: 'gone' }), names), 'Apply a scene that is no longer saved to lights that are on');
  assert.equal(M.whatText(r({ white: 4100 }), names), 'Turn on all lights at 60%, 4100 K');
  const withBuiltIns = { ...names, sceneName: id => ({ night: 'Night', 'proof-foundry': 'Proof Foundry' })[id] || '', sceneOnlyOn: id => id === 'night' };
  assert.equal(M.whatText(r({ look: 'scene', scene: 'proof-foundry' }), withBuiltIns), 'Turn on the scene “Proof Foundry”');
  assert.equal(M.whatText(r({ look: 'scene', scene: 'night' }), withBuiltIns), 'Apply the scene “Night” to lights that are on',
    'Night never switches a light on, so the card does not say Turn on');
});

test('the next run follows the same calendar rules as the schedule', () => {
  const now = new Date(2026, 11, 6, 8, 0); // Sunday 6 December 2026, 08:00
  const r = overrides => build(overrides).rule;
  const next = rule => M.nextRun(rule, now, recurrence.matchesDate);
  assert.deepEqual(next(r({})), new Date(2026, 11, 7, 7, 0), '07:00 today has passed: tomorrow');
  assert.deepEqual(next(r({ time: '09:30' })), new Date(2026, 11, 6, 9, 30));
  assert.deepEqual(next(r({ repeat: 'monthly', monthDays: [-1], time: '21:00' })), new Date(2026, 11, 31, 21, 0));
  assert.deepEqual(next(r({ days: ['mon'], months: [2] })), new Date(2027, 1, 1, 7, 0));
  assert.equal(next({ ...r({}), enabled: false }), null);
  assert.equal(next({ ...r({ repeat: 'once', date: '2026-12-06' }), time: '07:00' }), null, 'a one-date rule that has passed');
});

test('a stored rule without a warmth opens as "keep each light’s warmth"', () => {
  const stored = { id: ID, label: 'Dim', repeat: 'weekly', time: '22:00', days: ['mon'], enabled: true,
    change: { mode: 'adjust', level: 30, lights: { scope: 'all' } } };
  const values = M.formFromRule(stored, TODAY);
  assert.equal(values.white, null);
  assert.deepEqual(M.ruleFromForm(values, { id: ID, today: TODAY }).rule.change, stored.change);
});

test('the page writes user text with textContent, markup only from loGlyph, and calls only light and settings APIs', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-light-rules.js'), 'utf8');
  const markup = src.match(/\.innerHTML\s*=\s*[^;]+;/g) || [];
  assert.ok(markup.length > 0);
  for (const line of markup) assert.match(line, /\.innerHTML\s*=\s*loGlyph\('(?:edit|trash)'\);/);
  assert.ok(!/insertAdjacentHTML|outerHTML|document\.write/.test(src));
  const calls = new Set([...src.matchAll(/\bapi\.([a-zA-Z]+)/g)].map(m => m[1]));
  assert.deepEqual([...calls].sort(), ['getCalendarSettings', 'getHueBridgeRules', 'getLightRules', 'listLightScenes', 'listLights', 'onHueBridgeRulesStatus', 'onLightRuleOutcome', 'saveLightRules', 'saveSunLocation', 'setHueBridgeRules', 'setRunLightRules']);
});

test('queued rule saves build their list from the rules the previous save left', () => {
  // A second quick change (two switches, a switch and a delete) must not be
  // built from the list as it was before the first save returned.
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-light-rules.js'), 'utf8');
  assert.match(src, /api\.saveLightRules\(makeNext\(rules\)\)/, 'the list is built inside the save chain');
  const callers = [...src.matchAll(/\bpersist\(([^,)]+)/g)].map(m => m[1].trim());
  assert.ok(callers.length >= 3);
  for (const arg of callers.filter(arg => arg !== 'makeNext')) assert.match(arg, /^current\s*=>/, `persist(${arg}) takes a function of the current rules`);
});

// The month planner ("Plan your nights") shows light rules too: outline chips
// marked as light rules, in time order with timer rules, never as a countdown.
test('the month planner lists light rules beside timer rules, marked and in time order', () => {
  const vm = require('node:vm');
  const calendarSource = fs.readFileSync(path.join(__dirname, '..', 'renderer-calendar.js'), 'utf8');
  const planner = calendarSource.slice(calendarSource.indexOf('function renderMonthPlanner'), calendarSource.indexOf('function updateRuleRepeatFields'));
  const el = tag => {
    const node = { tag, children: [], attrs: {}, dataset: {}, className: '', textContent: '', title: '',
      classList: { toggle() {} }, setAttribute(k, v) { node.attrs[k] = String(v); },
      append(...c) { node.children.push(...c); }, replaceChildren(...c) { node.children = c; }, addEventListener() {} };
    return node;
  };
  const grid = el('div');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const box = {
    document: { getElementById: id => (id === 'planner-grid' ? grid : null), createElement: el },
    window: { plannerLightRules: () => [
      { id: 'light-wake', label: 'Wake light', repeat: 'weekly', time: '07:00', days: everyDay, enabled: true },
      { id: 'light-off', label: 'Paused', repeat: 'weekly', time: '08:00', days: everyDay, enabled: false }] },
    CalendarRecurrence: require('../calendarRecurrence'), plannerMonth: new Date(2026, 11, 1), String, Date,
    scheduleRules: [{ id: 'rule-bed', label: 'Bedtime', repeat: 'weekly', time: '22:30', days: everyDay, enabled: true }],
    openRuleForm() {}
  };
  vm.runInNewContext(`${planner}\nthis.render = renderMonthPlanner;`, box);
  box.render();
  assert.equal(grid.children.length, 42);
  const day = grid.children.find(b => b.dataset.date === '2026-12-07');
  const chips = day.children.filter(c => c.className.includes('planner-rule'));
  assert.deepEqual(chips.map(c => [c.textContent, c.className]), [
    ['Wake light', 'planner-rule planner-light-rule'], ['Bedtime', 'planner-rule']]);
  assert.equal(chips[0].title, 'Light rule · Wake light');
  assert.match(day.attrs['aria-label'], /: light rule Wake light, Bedtime$/);
  assert.ok(!JSON.stringify(grid.children).includes('Paused'), 'a light rule that is off is not shown');
});

test('the light rules page hands the planner a copy and redraws it after each change', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'renderer-light-rules.js'), 'utf8');
  assert.match(source, /window\.plannerLightRules = \(\) => rules\.map\(rule => \(\{ \.\.\.rule \}\)\);/);
  const render = source.slice(source.indexOf('  function render() {'), source.indexOf('  async function load() {'));
  assert.match(render, /if \(typeof renderMonthPlanner === 'function'\) renderMonthPlanner\(\);/);
});

// Plan by date: a day sheet lists timers, light rules and Wi-Fi timers for
// the chosen date and opens the right editor on that date.
test('the planner day sheet lists all three kinds on a date and adds each kind on that date', () => {
  const vm = require('node:vm');
  const calendarSource = fs.readFileSync(path.join(__dirname, '..', 'renderer-calendar.js'), 'utf8');
  const planner = calendarSource.slice(calendarSource.indexOf('function renderMonthPlanner'), calendarSource.indexOf('function updateRuleRepeatFields'));
  const calls = [];
  const box = {
    window: {
      plannerLightRules: () => [{ id: 'light-1', label: 'Lights off at 11', repeat: 'once', date: '2026-12-24', time: '23:00', enabled: true }],
      plannerWifiTimers: () => [
        { id: 'wifi-1', label: 'School nights', repeat: 'weekly', days: ['thu'], start: '21:00', end: '07:00', enabled: true },
        { id: 'wifi-2', label: 'Weekend', repeat: 'weekly', days: ['sat'], start: '23:00', end: '08:00', enabled: true }],
      plannerOpenLightRule: (id, date) => { calls.push(['light', id, date]); return true; },
      plannerOpenWifiTimer: (id, date) => { calls.push(['wifi', id, date]); return true; }
    },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    CalendarRecurrence: require('../calendarRecurrence'), String, Date,
    scheduleRules: [{ id: 'rule-fri', label: 'Friday timer', repeat: 'weekly', time: '01:00', days: ['fri'], enabled: true },
      { id: 'rule-eve', label: 'Christmas Eve', repeat: 'once', date: '2026-12-24', time: '22:30', enabled: true }],
    openRuleForm: (id, date) => calls.push(['timer', id, date]),
    notify() {}
  };
  vm.runInNewContext(`${planner}\nthis.items = plannerItemsFor; this.open = openPlannerEditor; this.select = k => { plannerSelectedDate = k; };`, box);
  const items = box.items(new Date(2026, 11, 24)); // a Thursday
  assert.deepEqual(JSON.parse(JSON.stringify(items.map(i => [i.kind, i.label]))), [
    ['wifi', 'School nights'], ['timer', 'Christmas Eve'], ['light', 'Lights off at 11']]);
  assert.deepEqual(JSON.parse(JSON.stringify(box.items(new Date(2026, 11, 25)).map(i => i.label))), ['Friday timer']);
  box.select('2026-12-24');
  for (const kind of ['timer', 'light', 'wifi']) box.open(kind, null);
  box.open('light', 'light-1');
  assert.deepEqual(calls, [['timer', null, '2026-12-24'], ['light', null, '2026-12-24'], ['wifi', null, '2026-12-24'], ['light', 'light-1', '2026-12-24']]);
});

test('the light rule and Wi-Fi timer editors open on a planner date as a one-date rule', () => {
  const light = fs.readFileSync(path.join(__dirname, '..', 'renderer-light-rules.js'), 'utf8');
  assert.match(light, /if \(!rule && M\.validDate\(onDate\)\) \{ values\.repeat = 'once'; values\.date = onDate; \}/);
  const wifi = fs.readFileSync(path.join(__dirname, '..', 'renderer-wifi-timers.js'), 'utf8');
  assert.match(wifi, /if \(M\.validDate\(preset\.date\)\) \{ values\.repeat = 'once'; values\.date = preset\.date; \}/);
  assert.match(wifi, /window\.plannerWifiTimers = \(\) =>/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const id of ['planner-day-sheet', 'planner-add-timer', 'planner-add-light', 'planner-add-wifi']) assert.ok(html.includes(`id="${id}"`), id);
});
