'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', '..', 'companion-android', 'app', 'src', 'main', 'assets', 'phone');
const P = require(path.join(dir, 'alarm-plan.js'));
const hour = 3600000;
const now = Date.UTC(2026, 11, 8, 21, 0);
const clock = ms => new Date(ms).toISOString().slice(11, 16);

test('alarm at 07:00, 8 h goal at 21:00: lights out at 23:00, in 2 h', () => {
  const p = P.plan(now + 10 * hour, now, 480, clock);
  assert.equal(p.minutes, 120);
  assert.equal(p.late, false);
  assert.match(p.text, /Your alarm is at 07:00\. For 8 h of sleep, lights out at 23:00, in 2 h\./);
  assert.equal(p.button, 'Use 120 min');
});

test('too late for the goal: says how much sleep going now gives, no button', () => {
  const p = P.plan(now + 6 * hour + 30 * 60000, now, 480, clock);
  assert.equal(p.late, true);
  assert.equal(p.button, '');
  assert.match(p.text, /going now gives you 6 h 30 min/);
});

test('no alarm, a past alarm or one over a day away: no card', () => {
  assert.equal(P.plan(undefined, now, 480, clock), null);
  assert.equal(P.plan(now - 1, now, 480, clock), null);
  assert.equal(P.plan(now + 25 * hour, now, 480, clock), null);
});

test('an unknown goal falls back to 8 h', () => {
  assert.equal(P.plan(now + 10 * hour, now, 99, clock).minutes, 120);
  assert.equal(P.plan(now + 10 * hour, now, 540, clock).minutes, 60);
});

test('the page only suggests: Use sets the duration, it never starts a timer', () => {
  const js = fs.readFileSync(path.join(dir, 'phone.js'), 'utf8');
  const use = js.slice(js.indexOf("$('alarm-plan-use').onclick"), js.indexOf("$('alarm-plan-use').onclick") + 160);
  assert.match(use, /duration\(alarmPlanMinutes\)/);
  assert.doesNotMatch(use, /send\(/);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.ok(html.indexOf('src="alarm-plan.js"') < html.indexOf('src="phone.js"'));
  const kt = fs.readFileSync(path.join(dir, '..', '..', 'java', 'com', 'lightsout', 'companion', 'AlarmPlan.kt'), 'utf8');
  assert.match(kt, /creatorPackage == c\.packageName/, "Lights Out's own alarms are not the wake-up alarm");
});
