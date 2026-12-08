'use strict';

// Settings › Your data › Erase history. One place that knows what "history"
// means, so the button and its tests agree:
//   - run receipts (Proof page, Full ledger)
//   - streaks, nightly stats and achievements
//   - snooze history and tomorrow's shortening
//   - Schedule history older than two days (newer entries stay: they stop a
//     start, light rule or Wi-Fi timer from running twice)
//   - optional: the signed nightly proof timeline and its event journal (the
//     signing key stays; the chain starts again)
// Settings, rules, lights, profiles and the proof key are never touched.
// Refused while a timer is running or paused, so a live receipt is not lost.

const KEEP_LEDGER_MS = 48 * 60 * 60 * 1000;

function eraseHistory({ includeProof = false, timerActive = false, now = Date.now(), parts } = {}) {
  if (timerActive) return { ok: false, code: 'TIMER_ACTIVE', erased: [], failed: [] };
  const erased = [];
  const failed = [];
  const step = (name, fn) => {
    if (typeof fn !== 'function') return;
    let ok = false;
    try { ok = fn() !== false; } catch { ok = false; }
    (ok ? erased : failed).push(name);
  };
  step('receipts', () => parts.runReceipts.clearReceipts().cleared === true);
  step('streaks', () => parts.streaks.clearHistory());
  step('snoozes', () => parts.overrideTax.clearHistory());
  step('schedule-history', () => { parts.routineLedger.eraseBefore(now - KEEP_LEDGER_MS); return true; });
  if (includeProof && parts.proofTimeline) step('nightly-proof', () => parts.proofTimeline.erase());
  return { ok: failed.length === 0, code: failed.length ? 'PARTIAL' : null, erased, failed };
}

module.exports = { eraseHistory, KEEP_LEDGER_MS };
