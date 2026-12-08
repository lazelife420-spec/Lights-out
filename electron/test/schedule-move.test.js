'use strict';

// Moving the next Schedule start from the Timer ring (scheduleMove.js, the
// skipDates rule in calendarRecurrence.js, and main's own event list in
// calendarProviders.js). Pure: no settings file, no timer, no power action.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const SM = require('../scheduleMove.js');
const recurrence = require('../calendarRecurrence.js');
const providers = require('../calendarProviders.js');

const root = path.join(__dirname, '..');
const NOW = new Date(2026, 11, 8, 20, 0, 0);
const nightly = () => [{ id: 'default', label: 'Lights out', time: '22:30', days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], action: 'sleep', durationMinutes: 45, enabled: true, testMode: true, profileId: null }];
const firstEvent = rules => providers.getDefaultCalendarEvents({ rules }, NOW, 3)[0];

test('the event maps back to its rule by the uid main builds', () => {
  const rules = nightly();
  const evt = firstEvent(rules);
  assert.equal(SM.findRuleForEvent(rules, evt).id, 'default');
  assert.equal(SM.findRuleForEvent(rules, { ...evt, source: 'ical' }), null);
  assert.equal(SM.findRuleForEvent(rules, { ...evt, uid: 'lo-default-other-2026-12-08' }), null);
});

test('a dial angle reads as the time nearest the original start, snapped to 5 min', () => {
  const start = new Date(2026, 11, 8, 22, 30);
  assert.equal(SM.hhmm(SM.timeFromAngle(345, start)), '23:30');   // 11:30 on the dial
  assert.equal(SM.hhmm(SM.timeFromAngle(300, start)), '22:00');
  assert.equal(SM.hhmm(SM.timeFromAngle(2, start)), '00:05');     // just past 12 -> next day
  assert.equal(SM.dateKey(SM.timeFromAngle(2, start)), '2026-12-09');
  assert.equal(SM.hhmm(SM.timeFromAngle(316, start)), '22:30');   // 22:32 snaps back
});

test('"just this one" skips that date and adds a one-time rule with the same settings', () => {
  const rules = nightly();
  const evt = firstEvent(rules);
  const plan = SM.planMove(rules, { evt, newStart: new Date(2026, 11, 8, 23, 15), scope: 'once', now: NOW, newId: 'moved' });
  assert.equal(plan.ok, true);
  assert.deepEqual(rules, nightly(), 'input is not mutated');
  assert.deepEqual(plan.rules[0].skipDates, ['2026-12-08']);
  const added = plan.rules[1];
  assert.deepEqual([added.id, added.repeat, added.date, added.time, added.action, added.durationMinutes, added.testMode, added.movedFrom],
    ['moved', 'once', '2026-12-08', '23:15', 'sleep', 45, true, 'default']);
  const events = providers.getDefaultCalendarEvents({ rules: plan.rules }, NOW, 2).map(e => `${e.uid}@${SM.hhmm(new Date(e.start))}`);
  assert.deepEqual(events, ['lo-default-moved-2026-12-08@23:15', 'lo-default-default-2026-12-09@22:30', 'lo-default-default-2026-12-10@22:30']);
});

test('"every time" changes the rule time; refused across midnight', () => {
  const rules = nightly();
  const evt = firstEvent(rules);
  const plan = SM.planMove(rules, { evt, newStart: new Date(2026, 11, 8, 21, 45), scope: 'all', now: NOW });
  assert.equal(plan.ok, true);
  assert.equal(plan.rules.length, 1);
  assert.equal(plan.rules[0].time, '21:45');
  assert.equal(plan.rules[0].skipDates, undefined);
  const late = SM.planMove(rules, { evt, newStart: new Date(2026, 11, 9, 0, 15), scope: 'all', now: NOW });
  assert.deepEqual(late, { ok: false, reason: 'scope' });
  assert.equal(SM.planMove(rules, { evt, newStart: new Date(2026, 11, 9, 0, 15), scope: 'once', now: NOW }).ok, true);
});

test('a one-time rule is simply re-timed', () => {
  const rules = [{ ...nightly()[0], repeat: 'once', date: '2026-12-08' }];
  const evt = firstEvent(rules);
  const opts = SM.moveOptions(evt, rules[0], new Date(2026, 11, 8, 23, 0), NOW);
  assert.deepEqual(opts, { ok: true, once: true, all: false, repeating: false });
  const plan = SM.planMove(rules, { evt, newStart: new Date(2026, 11, 9, 0, 30), scope: 'once', now: NOW });
  assert.equal(plan.rules.length, 1);
  assert.deepEqual([plan.rules[0].date, plan.rules[0].time], ['2026-12-09', '00:30']);
});

test('refused: the past, more than 6 hours, unchanged, imported events', () => {
  const rules = nightly();
  const evt = firstEvent(rules);
  assert.equal(SM.moveOptions(evt, rules[0], new Date(2026, 11, 8, 19, 30), NOW).reason, 'past');
  assert.equal(SM.moveOptions(evt, rules[0], new Date(2026, 11, 9, 5, 0), NOW).reason, 'too-far');
  assert.equal(SM.moveOptions(evt, rules[0], new Date(evt.start), NOW).reason, 'unchanged');
  assert.equal(SM.planMove(rules, { evt: { ...evt, source: 'ical' }, newStart: new Date(2026, 11, 8, 23, 0), scope: 'once', now: NOW }).reason, 'not-builtin');
  assert.equal(SM.planMove(rules, { evt, newStart: new Date(2026, 11, 8, 23, 0), scope: 'bogus', now: NOW }).reason, 'scope');
});

test('old skip dates are dropped when a new one is added', () => {
  const rules = nightly();
  rules[0].skipDates = ['2026-12-01', '2026-12-20'];
  const plan = SM.planMove(rules, { evt: firstEvent(rules), newStart: new Date(2026, 11, 8, 23, 0), scope: 'once', now: NOW });
  assert.deepEqual(plan.rules[0].skipDates, ['2026-12-08', '2026-12-20']);
});

test('skipDates only affects repeating rules', () => {
  const d = new Date(2026, 11, 8);
  assert.equal(recurrence.matchesDate({ repeat: 'weekly', days: ['tue'], skipDates: ['2026-12-08'] }, d), false);
  assert.equal(recurrence.matchesDate({ repeat: 'weekly', days: ['tue'], skipDates: ['2026-12-15'] }, d), true);
  assert.equal(recurrence.matchesDate({ repeat: 'monthly', monthDays: [8], skipDates: ['2026-12-08'] }, d), false);
  assert.equal(recurrence.matchesDate({ repeat: 'once', date: '2026-12-08', skipDates: ['2026-12-08'] }, d), true);
});

test('the move only saves through the Schedule page path and ships', () => {
  const cal = fs.readFileSync(path.join(root, 'renderer-calendar.js'), 'utf8');
  const body = cal.slice(cal.indexOf('async function heroMoveSchedule'));
  assert.match(body, /persistScheduleRules\(\)/);
  assert.doesNotMatch(body, /api\./);
  const hero = fs.readFileSync(path.join(root, 'renderer-hero.js'), 'utf8');
  assert.match(hero, /win\.heroMoveSchedule\(preview, scope\)/);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.indexOf('src="scheduleMove.js"') < html.indexOf('src="renderer-calendar.js"'));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('scheduleMove.js'));
});

test('Skip next: a repeating rule skips that date and runs again the next day', () => {
  const rules = nightly();
  const evt = firstEvent(rules);
  const plan = SM.planSkip(rules, { evt, now: NOW });
  assert.equal(plan.ok, true);
  assert.equal(plan.kind, 'skipped');
  assert.deepEqual(rules, nightly(), 'input is not mutated');
  assert.equal(plan.rules.length, 1);
  assert.deepEqual(plan.rules[0].skipDates, ['2026-12-08']);
  const next = providers.getDefaultCalendarEvents({ rules: plan.rules }, NOW, 1)[0];
  assert.equal(next.uid, 'lo-default-default-2026-12-09');
});

test('Skip next: a one-time rule is switched off, not deleted; refused once started or imported', () => {
  const rules = [{ ...nightly()[0], repeat: 'once', date: '2026-12-08' }];
  const evt = firstEvent(rules);
  const plan = SM.planSkip(rules, { evt, now: NOW });
  assert.deepEqual([plan.ok, plan.kind, plan.rules.length, plan.rules[0].enabled], [true, 'disabled', 1, false]);
  assert.equal(providers.getDefaultCalendarEvents({ rules: plan.rules }, NOW, 3).length, 0);
  assert.equal(SM.planSkip(rules, { evt, now: new Date(2026, 11, 8, 22, 31) }).reason, 'past');
  assert.equal(SM.planSkip(rules, { evt: { ...evt, source: 'ical' }, now: NOW }).reason, 'not-builtin');
});

test('30 min later: just this once, the same as a ring move', () => {
  const rules = nightly();
  const evt = firstEvent(rules);
  const plan = SM.planDelay(rules, { evt, now: NOW, newId: 'later' });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.rules[0].skipDates, ['2026-12-08']);
  assert.deepEqual([plan.added.id, plan.added.time, plan.added.date, plan.added.repeat], ['later', '23:00', '2026-12-08', 'once']);
  assert.equal(SM.planDelay(rules, { evt, minutes: 0, now: NOW }).reason, 'invalid');
  assert.equal(SM.planDelay(rules, { evt, minutes: 999, now: NOW }).reason, 'invalid');
  assert.equal(SM.planDelay(rules, { evt: null, now: NOW }).reason, 'not-builtin');
});

test('Skip next / 30 min later save through the Schedule page path and can be undone', () => {
  const cal = fs.readFileSync(path.join(root, 'renderer-calendar.js'), 'utf8');
  const body = cal.slice(cal.indexOf('async function heroQuickSchedule'), cal.indexOf('/* exported heroScheduleMoveInfo'));
  assert.match(body, /ScheduleMove\.planSkip/);
  assert.match(body, /ScheduleMove\.planDelay/);
  assert.match(body, /persistScheduleRules\(\)/);
  assert.match(body, /const undo = /);
  assert.doesNotMatch(body, /api\./);
});
