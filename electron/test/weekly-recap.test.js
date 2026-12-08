'use strict';

// Weekly recap: counts of stored records (receipts and the routine ledger),
// the narrative lines and when the Sunday notification is due.

const test = require('node:test');
const assert = require('node:assert/strict');
const recap = require('../weeklyRecap');

const nightKey = d => new Date(d).toISOString().slice(0, 10);
const win = { weekStart: '2026-12-01', weekEnd: '2026-12-07', nightKey };

test('counts missed runs and missed schedules once each', () => {
  const receipts = [
    { id: 'r1', result: 'missed', startedAt: '2026-12-03T22:00:00Z' },
    { id: 'r2', result: 'completed', startedAt: '2026-12-04T22:00:00Z', snoozeCount: 2, stillHerePaused: true },
    { id: 'r3', result: 'missed', startedAt: '2026-11-20T22:00:00Z' }, // last week
    { id: 'r4', result: 'missed', dryRun: true, startedAt: '2026-12-05T22:00:00Z' } // Test Mode
  ];
  const entries = [
    { status: 'missed', scheduledFor: '2026-12-03T22:00:00Z', timerReceiptId: 'r1', actions: [{ type: 'timer.start' }] },
    { status: 'interrupted', scheduledFor: '2026-12-02T22:00:00Z', actions: [{ type: 'timer.start' }] },
    { status: 'done', scheduledFor: '2026-12-02T07:00:00Z', actions: [{ type: 'lights.set' }] },
    { status: 'missed', scheduledFor: '2026-12-03T07:00:00Z', actions: [{ type: 'lights.set' }] },
    { status: 'skipped', scheduledFor: '2026-12-04T07:00:00Z', actions: [{ type: 'lights.set' }] },
    { status: 'failed', scheduledFor: '2026-12-05T07:00:00Z', actions: [{ type: 'lights.set' }] },
    { status: 'done', scheduledFor: '2026-11-02T07:00:00Z', actions: [{ type: 'lights.set' }] }
  ];
  const r = recap.summarize({ receipts, entries, ...win });
  assert.deepEqual(r, {
    missedRuns: 1, missedSchedules: 1,
    lightSchedules: { done: 1, missed: 1, skipped: 1, failed: 1 },
    snoozes: 2, stillHerePauses: 1
  });
  const lines = recap.recapLines(r);
  assert.deepEqual(lines, [
    'Missed this week: 1 run the PC slept through and 1 schedule that did not start.',
    'Light schedules: 1 of 4 ran (1 missed, 1 skipped, 1 not confirmed by the lights).',
    'Snoozes used: 2.',
    'Still here? paused 1 run while you were using the PC.'
  ]);
});

test('an empty week says nothing was missed and tolerates bad input', () => {
  const r = recap.summarize({ receipts: null, entries: [null, {}], ...win });
  assert.equal(r.missedRuns + r.missedSchedules, 0);
  assert.deepEqual(recap.recapLines(r), ['No missed runs or schedules this week.']);
  assert.deepEqual(recap.recapLines(null), []);
});

test('headline is one short line', () => {
  const r = recap.summarize({ ...win });
  assert.equal(recap.headline({ nightsThisWeek: 5, streak: 3 }, r), '5 of the last 7 nights logged · 3-night streak · nothing missed.');
  assert.equal(recap.headline({ nightsThisWeek: 0, streak: 0 }, { missedRuns: 1, missedSchedules: 1 }),
    '0 of the last 7 nights logged · no streak yet · 2 missed.');
});

test('notification is opt-in, Sunday from 10:00, once a week', () => {
  const sun9 = new Date(2026, 11, 6, 9, 30);
  const sun10 = new Date(2026, 11, 6, 10, 0);
  assert.equal(recap.notificationDue({ enabled: false, now: sun10, today: '2026-12-06' }), false);
  assert.equal(recap.notificationDue({ enabled: true, now: sun9, today: '2026-12-06' }), false);
  assert.equal(recap.notificationDue({ enabled: true, now: sun10, today: '2026-12-06' }), true);
  assert.equal(recap.notificationDue({ enabled: true, now: sun10, today: '2026-12-06', lastSentDay: '2026-12-06' }), false);
  // A first week that starts on a weekday waits for Sunday.
  assert.equal(recap.notificationDue({ enabled: true, now: new Date(2026, 11, 8, 12), today: '2026-12-08' }), false);
});

test('a missed Sunday is caught up later in the week, only once', () => {
  const mon = new Date(2026, 11, 7, 12);
  assert.equal(recap.notificationDue({ enabled: true, now: mon, today: '2026-12-07', lastSentDay: '2026-11-29' }), true);
  assert.equal(recap.notificationDue({ enabled: true, now: mon, today: '2026-12-07', lastSentDay: '2026-11-30' }), true);
  assert.equal(recap.notificationDue({ enabled: true, now: mon, today: '2026-12-07', lastSentDay: '2026-12-01' }), false);
});

test('the Routine report carries the recap lines before its disclaimer', () => {
  const streaks = require('../streaks');
  const text = streaks.buildWeeklyNarrative({ nightsThisWeek: 2, totalNights: 4, streak: 2, bestStreak: 3,
    trend: [], consistency: 0, snoozeRate: 0, realActionCounts: {}, recapLines: ['No missed runs or schedules this week.'] });
  const lines = text.split('\n');
  assert.equal(lines[lines.length - 2], 'No missed runs or schedules this week.');
  assert.match(lines[lines.length - 1], /^Run records include/);
});
