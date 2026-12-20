'use strict';

// "After this video": wait for the media that is playing now to stop, then
// start an ordinary short timer (the Timer page's ending, Test Mode and
// guards) so there is still a visible countdown to cancel. The same wait
// serves "When my download finishes" and "When an app closes" (waitFor.js).
//
// - Arming needs something playing now: Windows must report the current media
//   session as Playing (media.js, GlobalSystemMediaTransportControls). Unknown
//   or nothing playing refuses to arm; it never guesses.
// - Playback counts as stopped after two quiet reads in a row (about 30 s at
//   the 15 s poll), so a buffering pause or a quick skip does not end it.
//   A read Lights Out cannot make never counts as quiet.
// - The wait has a hard limit (4 hours by default). Reaching it disarms and
//   starts nothing.
// - Nothing here touches power, lights or the network: the only action is
//   onStop(), which main turns into startTimer() with its usual refusals.

const POLL_MS = 15 * 1000;
const QUIET_READS = 2;
const MAX_WAIT_MS = 4 * 60 * 60 * 1000;
// A download pauses between files and slows down; two quiet minutes is done.
const WAITS = Object.freeze({
  video: { quiet: QUIET_READS, maxMs: MAX_WAIT_MS },
  download: { quiet: 8, maxMs: 12 * 60 * 60 * 1000 },
  app: { quiet: QUIET_READS, maxMs: 12 * 60 * 60 * 1000 }
});
const REFUSALS = Object.freeze({
  video: { unknown: 'Lights Out cannot see what is playing on this PC, so it cannot wait for it. Nothing was started.', idle: 'Nothing is playing right now. Start your video, then press When my video ends.' },
  download: { unknown: 'Lights Out could not read this PC’s network use, so it cannot wait for a download. Nothing was started.', idle: 'Nothing big is downloading right now. Start the download, then press this again.' },
  app: { unknown: 'Lights Out could not check that app. Nothing was started.', idle: 'That app is not open any more. Nothing was started.' }
});
const GRACE_CHOICES = Object.freeze([60, 120, 300, 600]);
const DEFAULT_GRACE_SECONDS = 120;

function createWatcher({ readState, now = () => Date.now(), onStop, onExpire = () => {}, onChange = () => {}, maxWaitMs = null }) {
  let armed = null; // { since, expiresAt, appId, quiet, options, graceSeconds }
  let busy = false;

  const view = () => (armed
    ? { armed: true, since: new Date(armed.since).toISOString(), expiresAt: new Date(armed.expiresAt).toISOString(), appId: armed.appId, graceSeconds: armed.graceSeconds, kind: armed.kind, label: armed.label }
    : { armed: false });

  async function read(kind, target) {
    try {
      const state = await readState(kind, target);
      return state && typeof state.status === 'string' ? state : { status: 'unknown', appId: '' };
    } catch { return { status: 'unknown', appId: '' }; }
  }

  async function arm({ options = {}, graceSeconds = DEFAULT_GRACE_SECONDS, kind = 'video', target = '', label = '' } = {}) {
    if (!Object.hasOwn(WAITS, kind)) return { success: false, code: 'INVALID_REQUEST', message: 'Lights Out cannot wait for that.' };
    if (armed) return { success: false, code: 'ALREADY_ARMED', message: `Already waiting for ${armed.kind === 'video' ? 'your video to end' : armed.kind === 'download' ? 'your download to finish' : `${armed.label || 'an app'} to close`}.` };
    if (!GRACE_CHOICES.includes(graceSeconds)) return { success: false, code: 'INVALID_REQUEST', message: 'Choose 1, 2, 5 or 10 minutes.' };
    const state = await read(kind, target);
    if (armed) return { success: false, code: 'ALREADY_ARMED', message: 'Already waiting.' };
    if (state.status === 'unknown') return { success: false, code: 'MEDIA_UNKNOWN', message: REFUSALS[kind].unknown };
    if (state.status !== 'Playing') return { success: false, code: 'NOT_PLAYING', message: REFUSALS[kind].idle };
    const t = now();
    armed = { since: t, expiresAt: t + (maxWaitMs || WAITS[kind].maxMs), appId: state.appId || '', kind, target, label, quiet: 0, options: { ...options }, graceSeconds };
    onChange(view());
    return { success: true, ...view() };
  }

  function cancel() {
    const was = Boolean(armed);
    armed = null;
    if (was) onChange(view());
    return { success: true, cancelled: was };
  }

  // One poll. Returns what happened: 'idle' | 'waiting' | 'started' | 'expired'.
  async function poll() {
    if (!armed || busy) return armed ? 'waiting' : 'idle';
    busy = true;
    try {
      if (now() >= armed.expiresAt) {
        const was = view();
        armed = null;
        onExpire(was);
        onChange(view());
        return 'expired';
      }
      const waiting = armed;
      const state = await read(waiting.kind, waiting.target);
      // Cancelled, or cancelled and armed again, while Windows was answering.
      if (armed !== waiting) return armed ? 'waiting' : 'idle';
      if (state.status === 'unknown') return 'waiting';
      // The same app playing again, or any app playing, keeps the wait going.
      if (state.status === 'Playing') { armed.quiet = 0; return 'waiting'; }
      armed.quiet++;
      if (armed.quiet < WAITS[armed.kind].quiet) return 'waiting';
      const fire = armed;
      armed = null;
      onChange(view());
      await onStop({ options: fire.options, graceSeconds: fire.graceSeconds, appId: fire.appId, kind: fire.kind, label: fire.label });
      return 'started';
    } finally {
      busy = false;
    }
  }

  return { arm, cancel, poll, status: view, isArmed: () => Boolean(armed) };
}

module.exports = { createWatcher, WAITS, POLL_MS, QUIET_READS, MAX_WAIT_MS, GRACE_CHOICES, DEFAULT_GRACE_SECONDS };
