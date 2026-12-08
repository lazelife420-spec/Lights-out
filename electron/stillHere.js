'use strict';
// "Still here?" pause: when a Timer is about to end and you are still using
// the PC, pause it instead of letting the ending run under your hands.
//
// - Opt-in (app.stillHerePause, default off).
// - Only a run with a PC ending (shutdown, sleep, ...). The No PC action
//   ending has nothing to interrupt.
// - "Still using" means the OS idle time (powerMonitor.getSystemIdleTime) is
//   under ACTIVE_WITHIN_SECONDS when the countdown enters its last
//   WINDOW_SECONDS.
// - Once per run. After that the run ends as planned; this is a safety catch,
//   not an endless snooze. The pause is written on the run's receipt.
// - Test Mode runs behave the same: a pause never powers anything.
//
// Pure: main.js supplies the idle seconds and performs the pause.

const WINDOW_SECONDS = 60;
const ACTIVE_WITHIN_SECONDS = 30;
const RECEIPT_NOTE = 'Paused: the PC was still in use near the end (Still here? pause)';

function shouldPause({ enabled, running, paused, action, remainingSeconds, previousRemaining, idleSeconds, alreadyUsed } = {}) {
  if (enabled !== true || running !== true || paused === true || alreadyUsed === true) return false;
  if (!action || action === 'none') return false;
  const remaining = Number(remainingSeconds);
  if (!Number.isFinite(remaining) || remaining <= 0 || remaining > WINDOW_SECONDS) return false;
  // Act only while the countdown is inside the window, starting on the tick it
  // crosses in; a missing previous value (first tick) still counts.
  const before = Number(previousRemaining);
  if (Number.isFinite(before) && before <= 0) return false;
  if (idleSeconds === null || idleSeconds === undefined || idleSeconds === '') return false;
  const idle = Number(idleSeconds);
  if (!Number.isFinite(idle) || idle < 0) return false;
  return idle < ACTIVE_WITHIN_SECONDS;
}

function pauseMessage({ dryRun } = {}) {
  return dryRun
    ? 'Still here? Test Mode run paused because you are using the PC. Resume when you are ready.'
    : 'Still here? Timer paused because you are using the PC. Resume when you are ready; it will not pause again this run.';
}

module.exports = { shouldPause, pauseMessage, WINDOW_SECONDS, ACTIVE_WITHIN_SECONDS, RECEIPT_NOTE };
