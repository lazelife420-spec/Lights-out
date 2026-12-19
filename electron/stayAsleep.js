'use strict';

// "Stay asleep tonight" (Pro). Right before a real Sleep or Hibernate, Lights
// Out turns off "Allow wake timers" for the active power plan and, where
// Windows allows it, stops wake-armed devices (a mouse, a network card) from
// waking the PC. When the PC wakes (or Lights Out next starts), every setting
// is put back exactly as it was.
//
// Safety:
// - The journal (what was changed, and the values before) is written BEFORE
//   anything changes and is complete enough on its own, so a crash, a power
//   cut or a half-finished change still restores on next start. A restore
//   counts only when Windows reads back the earlier values.
// - Only the active plan's RTCWAKE value and the devices Lights Out itself
//   disarmed are touched; restore puts back the saved values, never defaults.
// - Stopping a device from waking needs administrator rights on most PCs.
//   Without them the device is listed as "could still wake the PC"; nothing
//   pretends it was held.
// - First Light (the wake alarm, alarm.js) is itself a wake timer, and Windows
//   has no setting that spares one task. So while it is set, or whenever that
//   cannot be checked, wake timers are left on and only devices are held.
// - Never runs in Test Mode or under the QA power lock (main decides).

const RTCWAKE_SUB = 'SUB_SLEEP';
const RTCWAKE = 'RTCWAKE';

function parseActiveScheme(text) {
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(String(text || ''));
  return m ? m[1].toLowerCase() : null;
}

// powercfg /query <scheme> SUB_SLEEP RTCWAKE. The two "Current ... Index"
// lines are AC then DC in every language; read the hex values in order.
function parseRtcWake(text) {
  const values = [...String(text || '').matchAll(/:\s*0x([0-9a-f]{8})\s*$/gim)].map(m => parseInt(m[1], 16));
  if (values.length < 2) return null;
  const [ac, dc] = values.slice(-2);
  if (![0, 1, 2].includes(ac) || ![0, 1, 2].includes(dc)) return null;
  return { ac, dc };
}

// What hold() may do about wake timers, from alarm.getWakeAlarmStatus(). Only a
// plain "no alarm will fire" lets them be turned off; any doubt keeps them.
const NO_ALARM = new Set(['NOT_SCHEDULED', 'TARGET_MISSING', 'NO_FUTURE_RUN']);
function firstLightGuard(status) {
  if (status && status.active === true) return { keepTimers: true, set: true, at: status.nextRunTime || null };
  if (status && NO_ALARM.has(status.code)) return { keepTimers: false, set: false, at: null };
  return { keepTimers: true, set: null, at: null };
}

// Gives up putting a setting back after this many starts (the power plan was
// deleted, say), instead of writing to it on every start for ever.
const MAX_RESTORE_TRIES = 5;

function createStayAsleep({ run, readJournal, writeJournal, now = () => new Date().toISOString() }) {
  // null: nothing held. { unreadable }: a journal is there but cannot be read.
  const journal = () => { try { return readJournal() || null; } catch { return { unreadable: true }; } };
  const readTimers = scheme => parseRtcWake(run('powercfg.exe', ['/query', scheme, RTCWAKE_SUB, RTCWAKE]));
  // Writes both values, then reads them back: "done" is what Windows reports.
  function setTimers(scheme, ac, dc) {
    run('powercfg.exe', ['/setacvalueindex', scheme, RTCWAKE_SUB, RTCWAKE, String(ac)]);
    run('powercfg.exe', ['/setdcvalueindex', scheme, RTCWAKE_SUB, RTCWAKE, String(dc)]);
    run('powercfg.exe', ['/setactive', scheme]);
    const is = readTimers(scheme);
    if (!is || is.ac !== ac || is.dc !== dc) throw new Error('not confirmed');
  }

  function status() {
    const j = journal();
    if (j && j.unreadable) return { held: true, unreadable: true, timersHeld: false, devicesHeld: [], devicesNotHeld: [] };
    return j ? { held: true, since: j.at, timersHeld: j.timersHeld === true, devicesHeld: j.devices || [], devicesNotHeld: j.devicesNotHeld || [] }
      : { held: false };
  }

  // armedDevices: names from `powercfg /devicequery wake_armed`.
  function hold({ armedDevices = [], keepTimers = false } = {}) {
    if (journal()) return { success: true, already: true, ...status() };
    let scheme;
    let before;
    try {
      scheme = parseActiveScheme(run('powercfg.exe', ['/getactivescheme']));
      before = scheme && readTimers(scheme);
    } catch { scheme = null; }
    if (!scheme || !before) return { success: false, code: 'UNREADABLE', message: 'Windows did not report the wake timer setting, so nothing was changed.' };
    // From this write on, a crash at any point is put back by release(): the
    // journal says what was there, whether or not a change got through.
    const entry = { v: 2, at: now(), scheme, ac: before.ac, dc: before.dc, timersKept: keepTimers, timersHeld: false, devices: [], devicesNotHeld: [] };
    writeJournal(entry);
    let timersDirty = false;
    if (!keepTimers) try {
      setTimers(scheme, 0, 0);
      entry.timersHeld = true;
    } catch {
      // Half-changed: put it back now. If even that fails, the journal stays.
      try { setTimers(scheme, before.ac, before.dc); } catch { timersDirty = true; }
    }
    writeJournal(entry);
    for (const name of [...new Set(armedDevices)].slice(0, 20)) {
      // Journaled before the change; enabling wake on it again is harmless.
      entry.devices.push(name);
      writeJournal(entry);
      try { run('powercfg.exe', ['/devicedisablewake', name]); } catch {
        entry.devices.pop();
        entry.devicesNotHeld.push(name);
        writeJournal(entry);
      }
    }
    if (!entry.timersHeld && !entry.devices.length && !timersDirty) {
      writeJournal(null);
      if (keepTimers) return { success: true, held: false, timersHeld: false, timersKept: true, devicesHeld: [], devicesNotHeld: entry.devicesNotHeld };
      return { success: false, code: 'NOT_CHANGED', message: 'Windows did not let Lights Out hold the wake timers. Nothing was changed.', devicesNotHeld: entry.devicesNotHeld };
    }
    return { success: true, ...status(), timersKept: keepTimers };
  }

  // Put back exactly what hold() changed. Safe to call any number of times.
  function release() {
    const j = journal();
    if (!j) return { success: true, released: false };
    if (j.unreadable) {
      writeJournal(null);
      return { success: false, code: 'JOURNAL_LOST', message: 'Lights Out lost its note of your wake settings. Check Allow wake timers in Windows Power Options, Sleep.' };
    }
    const problems = [];
    // Always put back unless this hold left the timers alone: a crash can
    // come after Windows changed but before that was written down.
    const timers = Boolean(j.scheme) && j.timersKept !== true;
    let timersLeft = timers;
    if (timers) {
      try { setTimers(j.scheme, j.ac, j.dc); timersLeft = false; } catch { problems.push('wake timers'); }
    }
    const still = [];
    for (const name of j.devices || []) {
      try { run('powercfg.exe', ['/deviceenablewake', name]); } catch { still.push(name); problems.push(name); }
    }
    if (problems.length) {
      const tries = (Number(j.tries) || 0) + 1;
      const last = tries >= MAX_RESTORE_TRIES;
      writeJournal(last ? null : { ...j, tries, timersKept: !timersLeft, timersHeld: timersLeft && j.timersHeld === true, devices: still });
      return { success: false, code: last ? 'RESTORE_GAVE_UP' : 'RESTORE_INCOMPLETE', message: `Lights Out could not put back: ${problems.join(', ')}. ${last ? 'Set it yourself in Windows Power Options or Device Manager.' : 'It will try again next start.'}` };
    }
    writeJournal(null);
    return { success: true, released: true, restored: { scheme: j.scheme, ac: j.ac, dc: j.dc, devices: j.devices || [] } };
  }

  return { status, hold, release };
}

module.exports = { createStayAsleep, firstLightGuard, parseActiveScheme, parseRtcWake };
