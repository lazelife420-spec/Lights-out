'use strict';
// Sunset-aware light rules: sunTimes.js (offline sun maths), the lightRules.js
// timing beside the rules, the editor model, and older-build safety.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const sunTimes = require('../sunTimes');
const L = require('../lightRules');
const M = require('../renderer-light-rules.js');

// Runs a snippet in a child process with a fixed time zone.
function inZone(tz, code) {
  const r = spawnSync(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), env: { ...process.env, TZ: tz }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const hhmm = 'const t = ms => { const d = new Date(ms); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };';
const minutes = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const near = (got, want, tol = 3) => assert.ok(Math.abs(minutes(got) - minutes(want)) <= tol, `${got} is not within ${tol} min of ${want}`);

test('sun times match published tables within a few minutes', () => {
  // Published values (timeanddate.com / NOAA): London 21 Jun sunrise 04:43,
  // sunset 21:21 BST; New York 8 Dec sunrise 07:07, sunset 16:28 EST;
  // Sydney 8 Dec sunrise 05:37, sunset 19:56 AEDT.
  const london = inZone('Europe/London', `${hhmm} const s = require('./sunTimes'); const e = s.sunEvents('2026-06-21', { lat: 51.51, lon: -0.13 }); console.log(JSON.stringify([t(e.sunrise), t(e.sunset)]));`);
  near(london[0], '04:43'); near(london[1], '21:21');
  const ny = inZone('America/New_York', `${hhmm} const s = require('./sunTimes'); const e = s.sunEvents('2026-12-08', { lat: 40.71, lon: -74.01 }); console.log(JSON.stringify([t(e.sunrise), t(e.sunset)]));`);
  near(ny[0], '07:07'); near(ny[1], '16:28');
  const syd = inZone('Australia/Sydney', `${hhmm} const s = require('./sunTimes'); const e = s.sunEvents('2026-12-08', { lat: -33.87, lon: 151.21 }); console.log(JSON.stringify([t(e.sunrise), t(e.sunset)]));`);
  near(syd[0], '05:37'); near(syd[1], '19:56');
});

test('polar day and night have no sunset; bad input gives null', () => {
  assert.deepEqual(sunTimes.sunEvents('2026-06-21', { lat: 78.2, lon: 15.6 }), { sunrise: null, sunset: null });
  assert.deepEqual(sunTimes.sunEvents('2026-12-21', { lat: 78.2, lon: 15.6 }), { sunrise: null, sunset: null });
  assert.equal(sunTimes.sunEvents('2026-02-30', { lat: 0, lon: 0 }), null);
  assert.equal(sunTimes.sunEvents('2026-06-21', { lat: 91, lon: 0 }), null);
  assert.equal(sunTimes.sunEvents('2026-06-21', null), null);
});

test('the time zone gives a rough place; unknown zones give none', () => {
  assert.deepEqual(sunTimes.guessLocation('Europe/Paris'), { lat: 48.86, lon: 2.35, label: 'Paris' });
  assert.equal(sunTimes.guessLocation('Mars/Olympus'), null);
  for (const [zone, [lat, lon]] of Object.entries(sunTimes.ZONE_PLACES)) assert.ok(sunTimes.validLocation({ lat, lon }), zone);
});

test('sun timing and location are validated strictly', () => {
  assert.deepEqual(L.validateSun({ event: 'sunset', offset: -30 }), { event: 'sunset', offset: -30 });
  assert.deepEqual(L.validateSun({ event: 'sunrise' }), { event: 'sunrise', offset: 0 });
  assert.equal(L.validateSun({ event: 'noon' }), null);
  assert.equal(L.validateSun({ event: 'sunset', offset: 181 }), null);
  assert.equal(L.validateSun({ event: 'sunset', offset: 1.5 }), null);
  assert.equal(L.validateSun({ event: 'sunset', offset: 0, x: 1 }), null);
  assert.deepEqual(L.validateLocation({ lat: 51.50735, lon: -0.12776, label: 'Home' }), { lat: 51.51, lon: -0.13, label: 'Home' });
  assert.equal(L.validateLocation({ lat: '51', lon: 0 }), null);
  assert.equal(L.validateLocation({ lat: 100, lon: 0 }), null);
  assert.equal(L.validateLocation({ lat: 1, lon: 1, script: 'x' }), null);
  assert.deepEqual(L.validateSunMap({ 'light-a': { event: 'sunset' }, 'light-gone': { event: 'sunset' }, 'light-b': { event: 'x' } }, [{ id: 'light-a' }, { id: 'light-b' }]),
    { 'light-a': { event: 'sunset', offset: 0 } });
});

const rule = { id: 'light-warm', label: 'Warm at sunset', repeat: 'weekly', time: '19:00', days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
  enabled: true, change: { mode: 'adjust', level: 40, white: 2700, lights: { scope: 'all' } } };

test('save splits sun timing off the rules, so the rules stay what older builds accept', () => {
  const split = L.splitSunForSave([{ ...rule, sun: { event: 'sunset', offset: -15 } }, { ...rule, id: 'light-plain', sun: null }]);
  assert.equal(split.ok, true);
  assert.deepEqual(split.sun, { 'light-warm': { event: 'sunset', offset: -15 } });
  for (const r of split.rules) assert.equal('sun' in r, false);
  for (const r of split.rules) assert.equal(L.validateRule(r).ok, true);
  assert.equal(L.splitSunForSave([{ ...rule, sun: { event: 'sunset', offset: 999 } }]).ok, false);
  assert.equal(L.checkRulesForSave([{ ...rule, sun: { event: 'sunset' } }]).ok, false, 'a rule never stores sun inside itself');
});

test('a sun rule runs at that day\'s sunset plus its offset, and at its time with no location', () => {
  const out = inZone('Europe/London', `${hhmm}
    const L = require('./lightRules');
    const rule = ${JSON.stringify(rule)};
    const from = new Date(2026, 5, 20, 12).getTime(), to = new Date(2026, 5, 22, 12).getTime();
    const sun = { 'light-warm': { event: 'sunset', offset: -30 } };
    const withLoc = L.occurrencesBetween([rule], from, to, { sun, location: { lat: 51.51, lon: -0.13 } }).map(o => o.day + ' ' + t(o.at));
    const noLoc = L.occurrencesBetween([rule], from, to, { sun }).map(o => o.day + ' ' + t(o.at));
    const polar = L.occurrencesBetween([rule], from, to, { sun, location: { lat: 78.2, lon: 15.6 } }).length;
    console.log(JSON.stringify({ withLoc, noLoc, polar }));`);
  // 20 Jun 12:00 to 22 Jun 12:00: the 20th's and 21st's sunsets (21:21 BST) less 30 min.
  assert.equal(out.withLoc.length, 2);
  assert.deepEqual(out.withLoc.map(x => x.slice(0, 10)), ['2026-06-20', '2026-06-21']);
  near(out.withLoc[1].slice(11), '20:51');
  assert.deepEqual(out.noLoc, ['2026-06-20 19:00', '2026-06-21 19:00']);
  assert.equal(out.polar, 0, 'no sunset, no occurrence');
});

test('the saved place wins over the time-zone guess', () => {
  assert.equal(L.effectiveLocation({ sunLocation: { lat: 10, lon: 20 } }, 'Europe/London').source, 'saved');
  assert.deepEqual(L.effectiveLocation({}, 'Europe/London'), { lat: 51.51, lon: -0.13, label: 'London', source: 'time-zone' });
  assert.equal(L.effectiveLocation({ sunLocation: { lat: 999, lon: 0 } }, 'Nowhere/Here'), null);
});

test('the runner uses the sun map and place from settings', async () => {
  const calls = [];
  const claims = new Set();
  const runner = L.createRunner({
    now: () => Date.UTC(2026, 5, 21, 19, 55),
    launchedAt: Date.UTC(2026, 5, 21, 12),
    timeZone: 'Europe/London',
    getCalendar: () => ({ runLightRules: true, lightRules: [rule], lightRuleSun: { 'light-warm': { event: 'sunset', offset: -30 } }, sunLocation: { lat: 51.51, lon: -0.13 } }),
    ledger: { claim: (plan, day, at) => { const key = `${plan.id}:${day}`; if (claims.has(key)) return null; claims.add(key); return { occurrenceKey: key, actions: [], at }; }, update: () => ({}) },
    lightControl: { listLights: async () => ({ success: true, ready: true, lights: [{ id: 'a' }] }), setLights: async req => { calls.push(req); return { success: true }; } },
    getScenes: () => [], realLightsAllowed: () => false, runHoldsLights: () => false,
    // The checks reached 10 minutes ago; sunset less 30 min is about 19:53 UTC.
    savedCheckedThrough: () => Date.UTC(2026, 5, 21, 19, 42)
  });
  await runner.check();
  assert.equal(calls.length, 1, 'the warm-up ran once, at sunset minus 30 minutes');
});

test('editor: timing round-trips and reads in words', () => {
  const form = M.formFromRule({ ...rule, sun: { event: 'sunrise', offset: 45 } }, '2026-06-01');
  assert.equal(form.timing, 'sunrise');
  assert.equal(form.offset, 45);
  const built = M.ruleFromForm(form, { id: 'light-warm', today: '2026-06-01' });
  assert.deepEqual(built.rule.sun, { event: 'sunrise', offset: 45 });
  assert.equal('sun' in M.ruleFromForm({ ...form, timing: 'time' }, { id: 'light-warm' }).rule, false);
  assert.equal(M.ruleFromForm({ ...form, offset: 500 }, { id: 'light-warm' }).ok, false);
  assert.equal(M.sunText({ event: 'sunset', offset: 0 }), 'Sunset');
  assert.equal(M.sunText({ event: 'sunset', offset: -30 }), '30 min before sunset');
  assert.equal(M.sunText({ event: 'sunrise', offset: 90 }), '1 h 30 min after sunrise');
});

test('main stores sun timing beside the rules and keeps it out of the calendar save', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(src, /lightRules\.splitSunForSave\(rules\)/);
  assert.match(src, /delete patch\.lightRuleSun;\s*delete patch\.sunLocation;/);
  assert.match(src, /ipcMain\.handle\('save-sun-location', async \(event, location\) => \{\s*if \(!fromPrimaryWindow\(event\)\)/);
  const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
  assert.match(settingsSrc, /lightRuleSun: \{\},\s*sunLocation: null/);
});
