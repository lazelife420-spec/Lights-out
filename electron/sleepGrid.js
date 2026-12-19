'use strict';

// The 30-day night grid (free: it shows the person's own receipts). Rebuilt from the
// receipts with true states only. The grid cut in October called Test Mode
// nights "Missed"; this one never says missed, because Lights Out does not
// know what was planned. Each night shows the strongest thing that is known:
//
//   confirmed   a real run that Windows' own event log confirms
//   refuted     a real run Windows says did not happen, or an unexpected shutdown
//   ended       a real run ended, but Windows has not confirmed it (yet, or cannot)
//   cancelled   a run was cancelled
//   test        Test Mode only (nothing powered off)
//   none        no run that night
//
// Reconstructed summary-only nights (rebuilt from the old streak record) are
// "ended" at most: they were never checked against Windows.

const DAYS = 30;
const ORDER = ['confirmed', 'refuted', 'ended', 'cancelled', 'test', 'none'];
const LABELS = Object.freeze({
  confirmed: 'Windows confirmed',
  refuted: 'Windows says it did not happen',
  ended: 'Ended, not confirmed by Windows',
  cancelled: 'Cancelled',
  test: 'Test Mode only',
  none: 'No run'
});
const FINISHED = new Set(['power_executed', 'completed', 'command_returned_success', 'outcome_unverified', 'action_requested']);

function stateOf(r) {
  if (!r) return 'none';
  if (r.reconstructed === true) return 'ended';
  if (r.dryRun === true) return r.result === 'cancelled' ? 'cancelled' : 'test';
  if (r.result === 'cancelled') return 'cancelled';
  if (r.dryRun !== false) return 'none';
  if (!FINISHED.has(r.result)) return 'none';
  const o = r.powerEvidence && r.powerEvidence.systemOutcome;
  if (o === 'verified') return 'confirmed';
  if (o === 'did_not_happen' || o === 'unexpected_shutdown') return 'refuted';
  return 'ended';
}

// Each night's strongest known state, by key. A receipt's own nightKey uses
// the grid's night boundary, so another boundary passes its own function.
function statesByNight(receipts, nightKey) {
  const out = {};
  for (const r of Array.isArray(receipts) ? receipts : []) {
    const at = r && (r.startedAt || r.endedAt);
    const s = stateOf(r);
    if (!at || s === 'none') continue;
    const key = nightKey(new Date(at));
    if (!out[key] || ORDER.indexOf(s) < ORDER.indexOf(out[key])) out[key] = s;
  }
  return out;
}

// receipts: any order. nightKey(date) -> 'YYYY-MM-DD' (the app's 6 AM night
// boundary). shiftKey(key, n) -> key n days later. today: the current night key.
function buildGrid(receipts, { today, nightKey, shiftKey, days = DAYS }) {
  const byNight = new Map();
  for (const r of Array.isArray(receipts) ? receipts : []) {
    const key = r && (r.nightKey || ((r.startedAt || r.endedAt) ? nightKey(new Date(r.startedAt || r.endedAt)) : null));
    if (!key) continue;
    const s = stateOf(r);
    if (s === 'none') continue;
    const prev = byNight.get(key);
    if (!prev || ORDER.indexOf(s) < ORDER.indexOf(prev)) byNight.set(key, s);
  }
  const nights = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = shiftKey(today, -i);
    const state = byNight.get(key) || 'none';
    nights.push({ night: key, state, label: LABELS[state] });
  }
  const counts = Object.fromEntries(ORDER.map(s => [s, nights.filter(n => n.state === s).length]));
  return { days, nights, counts };
}

module.exports = { DAYS, ORDER, LABELS, stateOf, statesByNight, buildGrid };
