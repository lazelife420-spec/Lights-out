'use strict';

// "Stop it waking this PC" (Pro). Morning Proof names what woke the PC
// (wakeReport.js); this turns that one thing's wake permission off in
// Windows, for good, and can put it back.
//
//   - a device (mouse, network card): powercfg /devicedisablewake. The device
//     keeps working; it only stops waking the PC.
//   - a scheduled task: its "Wake the computer to run this task" box. The
//     task stays and runs the next time the PC is awake.
//
// Safety:
// - One press changes one thing, after Windows' own permission prompt. Nothing
//   here runs by itself.
// - What will be changed is written down BEFORE it changes, so it can always
//   be undone. Undo never needs Pro.
// - "Stopped" is said only when Windows reads back that way. A read Lights Out
//   cannot make is said as that.
// - Names come from Windows' own lists, are checked again here, and reach the
//   elevated command only inside single quotes, never as code.
// - Windows Update's tasks and Lights Out's own alarm are never touched.

const MAX_FIXES = 50;

const validName = n => typeof n === 'string' && n.trim().length > 0 && n.length <= 200 && !/[\u0000-\u001f"*?]/.test(n);
const quote = s => `'${String(s).replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
const plain = s => String(s || '').replace(/^\s*device\s*-\s*/i, '').replace(/\s*\(\d{3}\)\s*$/, '').replace(/\.$/, '').trim().toLowerCase();

// "NT TASK\Vendor\Name" -> { path: '\Vendor\', name: 'Name' }
function taskFromOwner(owner) {
  const m = /NT TASK\\(.+)$/i.exec(String(owner || ''));
  if (!m) return null;
  const parts = m[1].split('\\').filter(Boolean);
  const name = parts.pop();
  if (!validName(name) || !parts.every(validName)) return null;
  return { path: parts.length ? `\\${parts.join('\\')}\\` : '\\', name };
}

// What one press could stop, or null. `wake` is a wake from wakeReport.js.
function targetForWake(wake, armedDevices = [], { ownTask = '' } = {}) {
  if (!wake) return null;
  if (wake.kind === 'timer') {
    const task = taskFromOwner(wake.owner);
    if (!task || task.name === ownTask || /UpdateOrchestrator|WindowsUpdate/i.test(task.path)) return null;
    return { type: 'task', path: task.path, name: task.name, label: task.name };
  }
  if (wake.kind === 'device') {
    const names = armedDevices.filter(d => validName(d) && plain(d) === plain(wake.label));
    return names.length ? { type: 'device', names, label: names[0].replace(/\s*\(\d{3}\)\s*$/, '') } : null;
  }
  return null;
}

function innerCommand(target, on) {
  if (target.type === 'device') {
    return `$ErrorActionPreference='Stop'; foreach($n in @(${target.names.map(quote).join(',')})){ & ($env:SystemRoot + '\\System32\\powercfg.exe') ${on ? '/deviceenablewake' : '/devicedisablewake'} $n }`;
  }
  return `$ErrorActionPreference='Stop'; $t=Get-ScheduledTask -TaskPath ${quote(target.path)} -TaskName ${quote(target.name)}; $t.Settings.WakeToRun=$${on ? 'true' : 'false'}; Set-ScheduledTask -InputObject $t | Out-Null`;
}
function elevatedCommand(inner) {
  // The command line wraps this in double quotes, so it may hold none.
  if (inner.includes('"')) throw new Error('unsafe command');
  return `try { Start-Process -FilePath "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList ${quote(`-NoProfile -NonInteractive -Command "${inner}"`)} -ErrorAction Stop; 'LO_FIX:ran' } catch { 'LO_FIX:refused' }`;
}

function validFix(f) {
  return Boolean(f) && typeof f.id === 'string' && typeof f.label === 'string'
    && (f.type === 'device' ? Array.isArray(f.names) && f.names.length > 0 && f.names.every(validName)
      : f.type === 'task' && validName(f.name) && typeof f.path === 'string' && /^\\([^"*?\u0000-\u001f]+\\)*$/.test(f.path));
}

// executePS(command, timeoutMs) -> stdout; readArmed() -> device names or throws.
function createWakeFix({ executePS, readArmed, read, write, now = () => new Date().toISOString(), newId = () => require('node:crypto').randomUUID() }) {
  let busy = false;
  const list = () => { const l = read(); return Array.isArray(l) ? l.filter(validFix).slice(0, MAX_FIXES) : []; };
  const save = fixes => write(fixes);

  // true = can wake the PC, false = cannot, null = Windows did not say.
  async function canWake(target) {
    try {
      if (target.type === 'device') {
        const armed = await readArmed();
        return target.names.some(n => armed.includes(n));
      }
      const out = await executePS(`'LO_TASK:' + (Get-ScheduledTask -TaskPath ${quote(target.path)} -TaskName ${quote(target.name)} -ErrorAction Stop).Settings.WakeToRun`, 15000);
      const m = /LO_TASK:(True|False)/i.exec(String(out || ''));
      return m ? /true/i.test(m[1]) : null;
    } catch { return null; }
  }
  async function change(target, on) {
    let out = '';
    try { out = await executePS(elevatedCommand(innerCommand(target, on)), 180000); } catch { out = ''; }
    return /LO_FIX:ran/.test(String(out));
  }

  async function exclusive(work) {
    if (busy) return { success: false, code: 'BUSY', message: 'Windows is still asking about the last change.' };
    busy = true;
    try { return await work(); } finally { busy = false; }
  }

  const stop = target => exclusive(async () => {
    const before = await canWake(target);
    if (before === false) return { success: true, already: true, message: `${target.label} already cannot wake this PC.`, fixes: list() };
    if (before === null) return { success: false, code: 'UNREADABLE', message: `Windows did not say whether ${target.label} can wake this PC, so nothing was changed.` };
    const fix = { id: newId(), type: target.type, label: target.label, at: now(), confirmed: false,
      ...(target.type === 'device' ? { names: [...target.names] } : { path: target.path, name: target.name }) };
    if (!validFix(fix)) return { success: false, code: 'INVALID_REQUEST', message: 'That cannot be changed from here. Nothing was changed.' };
    save([...list(), fix]);
    const ran = await change(target, false);
    const after = await canWake(target);
    const others = list().filter(f => f.id !== fix.id);
    if (after === false) {
      save([...others, { ...fix, confirmed: true }]);
      return { success: true, message: `${target.label} can no longer wake this PC. The power button still does.`, fixes: list() };
    }
    if (after === true) {
      save(others);
      return { success: false, code: ran ? 'NOT_CHANGED' : 'REFUSED', message: ran ? `Windows kept ${target.label} as it was. Nothing was changed.` : 'Windows was not given permission, so nothing was changed.' };
    }
    return { success: false, code: 'UNCONFIRMED', message: `Windows did not confirm the change to ${target.label}. You can undo it in Settings › Automatic.`, fixes: list() };
  });

  const undo = id => exclusive(async () => {
    const fix = list().find(f => f.id === id);
    if (!fix) return { success: false, code: 'NOT_FOUND', message: 'That is not on the list any more.' };
    if (await canWake(fix) !== true) await change(fix, true);
    if (await canWake(fix) !== true) return { success: false, code: 'NOT_CHANGED', message: `Windows did not confirm that ${fix.label} can wake this PC again. It stays on the list.` };
    save(list().filter(f => f.id !== id));
    return { success: true, message: `${fix.label} can wake this PC again.`, fixes: list() };
  });

  return { list, stop, undo, canWake };
}

module.exports = { createWakeFix, targetForWake, taskFromOwner, innerCommand, elevatedCommand, validFix };
