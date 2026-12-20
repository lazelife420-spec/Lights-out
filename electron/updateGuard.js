'use strict';

// Windows Update restart guard (Pro). Read-only status plus one hold:
//
// - Names a pending restart: Windows Update's RebootRequired key and Component
//   Based Servicing's RebootPending key (reg query, no admin).
// - Names update wake timers (UpdateOrchestrator tasks in `powercfg
//   /waketimers`, via wakeReport.parseWakeTimers): the ones that wake a
//   sleeping PC at 3 AM to restart it.
// - Holds them to the Lights Out window: when the guard is on, a real Sleep or
//   Hibernate run also holds wake timers until morning (stayAsleep.js), so an
//   update cannot wake the PC to restart it overnight; and when tonight's run
//   ends in Shut down or Restart with a restart pending, Morning Proof says
//   the update had its chance inside the window.
//
// It never installs, defers or cancels an update and never changes Windows
// Update policy.

const PENDING_KEYS = Object.freeze([
  { key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired', why: 'Windows Update installed updates that need a restart' },
  { key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending', why: 'a Windows component update needs a restart' }
]);

function isUpdateTimer(timer) {
  return /UpdateOrchestrator|WindowsUpdate|\\UpdateAssistant|MusNotification/i.test(String(timer && timer.owner || ''));
}

// readKey(key) -> true when the key exists. timers: parsed wake timers, or null
// when Windows would not show them; `unread` is the sentence that says so.
function guardStatus({ readKey, timers = null, unread = 'Could not check wake timers.' }) {
  const pending = [];
  let readable = 0;
  for (const p of PENDING_KEYS) {
    try { if (readKey(p.key)) pending.push(p.why); readable++; } catch { /* unreadable: say nothing */ }
  }
  const updateTimers = (timers || []).filter(isUpdateTimer).map(t => ({ label: t.label, expires: t.expires }));
  const lines = [];
  if (pending.length) lines.push(`A restart is waiting: ${pending.join('; ')}.`);
  for (const t of updateTimers) lines.push(`${t.label} is set to wake this PC at ${t.expires}.`);
  const clear = !pending.length && readable === PENDING_KEYS.length;
  if (timers === null) {
    if (clear) lines.push('No Windows Update restart is waiting.');
    lines.push(`${unread} An update could still wake this PC.`);
  } else if (!lines.length && clear) lines.push('No Windows Update restart is waiting, and no update is set to wake this PC.');
  return { checked: readable > 0, timersRead: timers !== null, restartPending: pending.length > 0, pending, updateTimers, lines };
}

// What Morning Proof says about the night, given the run's action.
function nightLine(status, action, { held = false } = {}) {
  if (!status || !status.checked) return '';
  if (status.restartPending && (action === 'shutdown' || action === 'restart')) {
    return action === 'restart' ? 'A Windows Update restart was waiting; tonight\'s restart gave it its chance inside the Lights Out window.'
      : 'A Windows Update restart was waiting; tonight\'s shut down let it finish inside the Lights Out window.';
  }
  if (status.updateTimers.length && held) return 'Update wake timers were held until morning, so Windows Update could not wake the PC overnight.';
  if (status.updateTimers.length) return 'Windows Update could wake this PC overnight. Turn on Stay asleep tonight to hold it to the Lights Out window.';
  return '';
}

// Reads both keys without blocking the app -> the readKey guardStatus asks.
async function readPendingKeys({ run = require('./windowsOutcome').runText } = {}) {
  const answers = new Map(await Promise.all(PENDING_KEYS.map(async ({ key }) => {
    try { await run('reg.exe', ['query', key], { timeout: 10000 }); return [key, true]; }
    catch (e) { return [key, e && e.status === 1 ? false : null]; } // 1: key not found
  })));
  return key => {
    if (typeof answers.get(key) !== 'boolean') throw new Error('not read');
    return answers.get(key);
  };
}

module.exports = { guardStatus, nightLine, isUpdateTimer, readPendingKeys, PENDING_KEYS };
