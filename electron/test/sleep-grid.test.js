'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const g = require('../sleepGrid');
const streaks = require('../streaks');

const real = (at, extra = {}) => ({ startedAt: at, dryRun: false, result: 'outcome_unverified', ...extra });
const ok = { powerEvidence: { systemOutcome: 'verified' } };

test('each receipt maps to one true state; nothing is ever "missed"', () => {
  assert.equal(g.stateOf(real('x', ok)), 'confirmed');
  assert.equal(g.stateOf(real('x', { powerEvidence: { systemOutcome: 'did_not_happen' } })), 'refuted');
  assert.equal(g.stateOf(real('x', { powerEvidence: { systemOutcome: 'unexpected_shutdown' } })), 'refuted');
  assert.equal(g.stateOf(real('x')), 'ended');
  assert.equal(g.stateOf(real('x', { powerEvidence: { systemOutcome: 'not_checkable' } })), 'ended');
  assert.equal(g.stateOf({ dryRun: true, result: 'dry_run_completed' }), 'test');
  assert.equal(g.stateOf({ dryRun: false, result: 'cancelled' }), 'cancelled');
  assert.equal(g.stateOf({ reconstructed: true, result: 'reconstructed' }), 'ended', 'rebuilt nights are never shown as confirmed');
  assert.equal(g.stateOf({ dryRun: undefined, result: 'completed' }), 'none', 'a run with no mode is never counted as real');
  assert.ok(!Object.values(g.LABELS).some(l => /miss/i.test(l)));
});

test('the nightly list gets the same states, under its own night boundary', () => {
  const noon = require('../proofTimeline').nightKeyFor;
  const states = g.statesByNight([real('2026-12-17T23:00:00'), real('2026-12-18T08:00:00', ok), { dryRun: true, result: 'dry_run_completed', startedAt: '2026-12-16T22:00:00' }, null], at => noon(at.getTime()));
  assert.deepEqual(states, { '2026-12-17': 'confirmed', '2026-12-16': 'test' });
});

test('30 nights, oldest first, ending tonight; the strongest state of a night wins', () => {
  const today = '2026-12-17';
  const receipts = [
    { dryRun: true, result: 'dry_run_completed', startedAt: '2026-12-17T23:00:00' },
    real('2026-12-18T01:00:00', ok), // after midnight, before 6 AM: still the 17th
    real('2026-12-15T23:30:00'),
    { dryRun: false, result: 'cancelled', startedAt: '2026-12-14T22:00:00' },
    real('2026-11-01T23:00:00', ok) // older than the window
  ];
  const r = g.buildGrid(receipts, { today, nightKey: streaks.nightKey, shiftKey: streaks.shiftKey });
  assert.equal(r.nights.length, 30);
  assert.equal(r.nights[29].night, today);
  assert.equal(r.nights[0].night, streaks.shiftKey(today, -29));
  const at = k => r.nights.find(n => n.night === k).state;
  assert.equal(at('2026-12-17'), 'confirmed');
  assert.equal(at('2026-12-15'), 'ended');
  assert.equal(at('2026-12-14'), 'cancelled');
  assert.equal(at('2026-12-16'), 'none');
  assert.equal(r.counts.confirmed, 1);
  assert.equal(r.counts.none, 27);
});

test('the grid is free: no Pro check, no Pro tag, no offer', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const handler = main.slice(main.indexOf("ipcMain.handle('proof-grid'"), main.indexOf("// What an export would hold"));
  assert.ok(handler.length > 0);
  assert.doesNotMatch(handler, /proOn|proRefusal|proQuietRefusal/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /id="sleep-grid"/);
  assert.doesNotMatch(html.slice(html.indexOf('id="sleep-grid"'), html.indexOf('id="sleep-grid-cells"')), /pro-tag/);
  assert.match(html, /<script src="renderer-sleep-grid\.js"><\/script>/);
});
