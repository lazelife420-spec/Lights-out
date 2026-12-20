'use strict';

// Small decisions about a run that main.js acts on. Pure: no timers, windows,
// files or settings here, so every rule can be tested with plain values.

// The wall clock went back (a manual change, a time sync). The run keeps its
// real length: its end moves back by the same amount. Returns ms to add to
// endsAt (zero or negative). A jump forward is never corrected, because it
// looks exactly like a PC that slept, and a slept-through end must not fire.
const CLOCK_SLACK_MS = 2000;
function clockBackShift(lastTickMs, nowMs, stepMs = 1000) {
  if (!Number.isFinite(lastTickMs) || !Number.isFinite(nowMs) || lastTickMs <= 0) return 0;
  return nowMs < lastTickMs - CLOCK_SLACK_MS ? nowMs - lastTickMs - stepMs : 0;
}

// The wind-down steps (Wi-Fi, websites, volume, Night Light, closing apps)
// belong to the dim phase. When the warning is as long as the last quarter of
// the run there is no dim phase, so they start with the warning instead.
function windDownStartsNow(prevPhase, phase, remainingSeconds) {
  if (phase === 'dim') return true;
  return phase === 'lastlight' && prevPhase === 'focus' && remainingSeconds > 0;
}

// What to say when Lights Out opens and the last run never finished.
// snapshot: the saved run; bootAtMs: when Windows last started (0 = unknown);
// pcWasOn: what the Windows log says about the end time when the PC has been
// started again since (null = it does not say).
//   { kind: 'recoverable', minutes }  there is time left to carry on
//   { kind: 'missed', endsAt }        a real end passed while Lights Out was
//                                     closed but the PC was on (unsure: true when
//                                     the PC may have been off)
// A PC that was off at the end time needs no message, and neither does a Test
// Mode or No PC action run.
function lostRunNotice(snapshot, { nowMs, bootAtMs = 0, pcWasOn = null } = {}) {
  if (!snapshot || !snapshot.endsAt) return null;
  const endsAt = new Date(snapshot.endsAt).getTime();
  if (!Number.isFinite(endsAt)) return null;
  const left = snapshot.paused ? Math.round(Number(snapshot.remainingSeconds) || 0) : Math.round((endsAt - nowMs) / 1000);
  if (left > 0) return { kind: 'recoverable', minutes: Math.max(1, Math.ceil(left / 60)), dryRun: snapshot.dryRun === true };
  if (snapshot.dryRun === true || snapshot.action === 'none') return null;
  if (!(bootAtMs > 0 && bootAtMs > endsAt) || pcWasOn === true) return { kind: 'missed', endsAt };
  return pcWasOn === false ? null : { kind: 'missed', endsAt, unsure: true };
}

// A paused run never ends by itself. Say so after 15 minutes, then hourly.
const PAUSE_FIRST_MS = 15 * 60 * 1000;
const PAUSE_REPEAT_MS = 60 * 60 * 1000;
function pausedReminderDue(pausedAtMs, lastReminderMs, nowMs) {
  if (!(pausedAtMs > 0)) return false;
  if (!(lastReminderMs > 0)) return nowMs - pausedAtMs >= PAUSE_FIRST_MS;
  return nowMs - lastReminderMs >= PAUSE_REPEAT_MS;
}

// Reloading a crashed window: at most 3 times in 10 minutes.
const RELOAD_MAX = 3;
const RELOAD_WINDOW_MS = 10 * 60 * 1000;
function mayReload(history, nowMs) {
  const recent = history.filter(at => nowMs - at < RELOAD_WINDOW_MS);
  return { allowed: recent.length < RELOAD_MAX, recent };
}

// A saved widget place is used only while a screen still shows it.
function widgetPlace(saved, workAreas, size, fallback = { x: 20, y: 20 }) {
  const x = Number(saved && saved.x), y = Number(saved && saved.y);
  if (!saved || !Number.isFinite(x) || !Number.isFinite(y)) return fallback;
  const fits = (workAreas || []).some(a => x >= a.x - size.width / 2 && y >= a.y && x + size.width / 2 <= a.x + a.width && y + size.height <= a.y + a.height + size.height / 2);
  return fits ? { x: Math.round(x), y: Math.round(y) } : fallback;
}

module.exports = { clockBackShift, windDownStartsNow, lostRunNotice, pausedReminderDue, mayReload, widgetPlace };
