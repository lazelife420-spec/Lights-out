'use strict';

// Wind-down volume fade (Settings › When time’s up, off by default). Through the
// dim phase the PC's master volume steps down to 30% of where it was, so a
// podcast or film gets quieter instead of stopping with a jolt. Sleep-timer
// apps and the best-liked Home Assistant bedtime routines do the same.
//
// - Only ever lowers. A step never sets a volume above the one before it.
// - Hands off: if the volume is now higher than Lights Out last set it (the
//   user turned it up), the fade stops for this run and nothing is put back.
// - Gives it back: a cancel (and a missed or blocked run) puts the starting
//   volume back, but only while the volume is still the one Lights Out set.
//   A run that ends in Sleep, Hibernate, Shut down or Restart puts it back
//   just before the power request, so the PC does not wake up quiet. Lock and
//   No PC action keep it low: the sound may still be playing.
// - Test Mode and QA launches never change the volume (main.js checks).
// - Windows only (Core Audio through PowerShell). A read that fails ends the
//   fade quietly; it never blocks a run.

const FLOOR = 0.3;          // end at 30% of the starting volume
const STEP_MS = 30 * 1000;  // at most one change every 30 s
const SAME = 0.02;          // volume read back within 2 points counts as ours

// Core Audio IAudioEndpointVolume on the default render device. The level is
// passed in LO_VOLUME_LEVEL, never spliced into the command text.
const AUDIO_TYPE = `
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float fLevel, System.Guid pguidEventContext);
  int j();
  int GetMasterVolumeLevelScalar(out float pfLevel);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref System.Guid id, int clsCtx, int activationParams, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class LoMMDeviceEnumerator { }
public class LoAudio {
  static IAudioEndpointVolume Vol() {
    var e = new LoMMDeviceEnumerator() as IMMDeviceEnumerator; IMMDevice d = null;
    Marshal.ThrowExceptionForHR(e.GetDefaultAudioEndpoint(0, 1, out d));
    IAudioEndpointVolume v = null; var id = typeof(IAudioEndpointVolume).GUID;
    Marshal.ThrowExceptionForHR(d.Activate(ref id, 23, 0, out v)); return v;
  }
  public static float Get() { float l = -1; Marshal.ThrowExceptionForHR(Vol().GetMasterVolumeLevelScalar(out l)); return l; }
  public static void Set(float l) { Marshal.ThrowExceptionForHR(Vol().SetMasterVolumeLevelScalar(l, System.Guid.Empty)); }
}
"@`;
const GET_COMMAND = `${AUDIO_TYPE}\n'LO_VOLUME:' + [LoAudio]::Get().ToString([Globalization.CultureInfo]::InvariantCulture)`;
const SET_COMMAND = `${AUDIO_TYPE}\n$l = [float]::Parse($env:LO_VOLUME_LEVEL, [Globalization.CultureInfo]::InvariantCulture); if ($l -lt 0 -or $l -gt 1) { throw 'LEVEL' }; [LoAudio]::Set($l); 'LO_VOLUME:' + [LoAudio]::Get().ToString([Globalization.CultureInfo]::InvariantCulture)`;

function parseLevel(out) {
  const m = /LO_VOLUME:([0-9.]+)/.exec(String(out || ''));
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

// Where the fade should be with `remaining` of `dimSeconds` left: a straight
// line from the start volume to FLOOR × start at the end of the run.
function targetLevel(start, remaining, dimSeconds) {
  if (!(start > 0) || !(dimSeconds > 0)) return start;
  const left = Math.max(0, Math.min(1, remaining / dimSeconds));
  return Math.round(start * (FLOOR + (1 - FLOOR) * left) * 1000) / 1000;
}

const KEEP_LOW_ACTIONS = new Set(['lock', 'none']);

function createFade({ executePS, now = () => Date.now(), log = () => {} }) {
  let run = null; // { start, last, dimSeconds, lastStepAt, stopped, busy }

  async function read() {
    try { return parseLevel(await executePS(GET_COMMAND, 8000)); } catch { return null; }
  }
  async function write(level) {
    try { return parseLevel(await executePS(SET_COMMAND, 8000, { LO_VOLUME_LEVEL: level.toFixed(3) })); } catch { return null; }
  }

  async function begin(dimSeconds) {
    if (run) return run.start !== null;
    run = { start: null, last: null, dimSeconds: Math.max(1, Number(dimSeconds) || 1), lastStepAt: 0, stopped: false, busy: false };
    const start = await read();
    if (!run) return false;
    if (start === null || start <= 0) { run.stopped = true; log('Volume fade: no volume to fade', { start }); return false; }
    run.start = start;
    run.last = start;
    run.lastStepAt = now();
    return true;
  }

  async function step(remaining) {
    if (!run || run.stopped || run.start === null || run.busy) return null;
    if (now() - run.lastStepAt < STEP_MS) return null;
    run.busy = true;
    run.lastStepAt = now();
    try {
      const current = await read();
      if (!run) return null;
      if (current === null) { run.stopped = true; return null; }
      if (current > run.last + SAME) { run.stopped = true; log('Volume fade: turned up by hand; the fade stops'); return null; }
      const target = Math.min(targetLevel(run.start, remaining, run.dimSeconds), current);
      if (target >= current - 0.005) return current;
      const set = await write(target);
      if (run && set !== null) run.last = set;
      return set;
    } finally { if (run) run.busy = false; }
  }

  // Put the starting volume back, only while the volume is still ours.
  async function giveBack(reason) {
    const r = run;
    run = null;
    if (!r || r.start === null || r.last === null || r.last >= r.start - 0.005) return { restored: false, reason: 'unchanged' };
    const current = await read();
    if (current === null) return { restored: false, reason: 'unreadable' };
    if (Math.abs(current - r.last) > SAME) return { restored: false, reason: 'changed-by-hand' };
    const set = await write(r.start);
    log('Volume fade: volume given back', { reason, ok: set !== null });
    return { restored: set !== null, reason };
  }

  function forget() { run = null; }
  function active() { return Boolean(run && !run.stopped && run.start !== null); }
  return { begin, step, giveBack, forget, active };
}

module.exports = { FLOOR, STEP_MS, KEEP_LOW_ACTIONS, GET_COMMAND, SET_COMMAND, parseLevel, targetLevel, createFade };
