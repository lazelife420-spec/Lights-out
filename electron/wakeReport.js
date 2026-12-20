'use strict';

// What woke this PC? Read-only. After a sleep or hibernate run, Morning Proof
// says when the PC woke and why, from what Windows itself recorded:
//
//   - Power-Troubleshooter event 1 in the System log (wevtutil, no admin):
//     sleep time, wake time, and the wake source. WakeTimerOwner names the
//     program or task that set a wake timer; WakeSourceText names a device
//     (a mouse, a network card); WakeSourceType 1 is the power button.
//   - `powercfg /waketimers`: the wake timers set right now (what could wake
//     the PC tonight). Windows shows these only to an administrator, and Lights
//     Out runs as you, so this is often refused. Refused is never "none".
//   - `powercfg /devicequery wake_armed`: devices allowed to wake the PC.
//
// Nothing here changes a setting, runs a power action or uses the network.
// Field names are read, not the localized message text, so it works in any
// Windows language; only the power-button type number is mapped.

const WAKE_PROVIDER = 'Microsoft-Windows-Power-Troubleshooter';
const MAX_WAKES = 50;

const UNKNOWN_TEXT = /^\W*(unknown|n\/?a|none|-)?\W*$/i;
const VAGUE_SOURCE = /\b(root (hub|port|complex)|host controller|usb (composite device|hub)|generic hub|pci(e| express)?\b.*\b(bridge|port)|acpi (fixed feature|lid|x64))/i;

function ms(value) {
  const t = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
}
function field(e, name) {
  const d = (e.data || []).find(x => x.name === name);
  return d ? String(d.value || '').trim() : '';
}

// Plain words for a wake timer owner such as
// "NT TASK\Microsoft\Windows\UpdateOrchestrator\Reboot" or
// "\Device\HarddiskVolume3\Windows\System32\svchost.exe (SystemEventsBroker)".
function timerOwnerLabel(owner, context = '') {
  const raw = String(owner || '').trim();
  if (!raw) return '';
  const task = /NT TASK\\(.+)$/i.exec(raw);
  if (task) {
    const parts = task[1].split('\\').filter(Boolean);
    const name = parts.slice(-2).join(': ');
    if (/UpdateOrchestrator|WindowsUpdate/i.test(task[1])) return `Windows Update (${parts[parts.length - 1]})`;
    return `scheduled task ${name}`;
  }
  const exe = /([^\\/]+\.exe)(?:\s*\(([^)]+)\))?/i.exec(raw);
  if (exe) return exe[2] ? `${exe[1]} (${exe[2]})` : exe[1];
  const ctx = String(context || '').trim();
  return ctx ? `${raw} (${ctx})` : raw;
}

// One Power-Troubleshooter event -> a wake.
function wakeFromEvent(e) {
  if (!e || e.id !== 1 || !new RegExp(WAKE_PROVIDER, 'i').test(e.provider || '')) return null;
  const wokeAt = ms(field(e, 'WakeTime')) ?? e.at;
  const sleptAt = ms(field(e, 'SleepTime'));
  const owner = field(e, 'WakeTimerOwner');
  const context = field(e, 'WakeTimerContext');
  const device = field(e, 'WakeSourceText');
  const type = Number(field(e, 'WakeSourceType'));
  let kind = 'unknown';
  let label = 'Windows did not record what woke it';
  // "A USB hub" is where the signal came in, not what sent it.
  const vague = device && VAGUE_SOURCE.test(device);
  if (owner && !UNKNOWN_TEXT.test(owner)) { kind = 'timer'; label = `a wake timer set by ${timerOwnerLabel(owner, context)}`; }
  else if (vague) label = `Windows only named ${device.replace(/\.$/, '')}, which does not say what woke it`;
  else if (device && !UNKNOWN_TEXT.test(device)) { kind = 'device'; label = device; }
  else if (type === 1) { kind = 'power-button'; label = 'the power button'; }
  return { wokeAt, sleptAt, kind, label, recordId: e.recordId ?? null, ...(kind === 'timer' ? { owner } : {}) };
}

function wakesFromEvents(events) {
  return (events || []).map(wakeFromEvent).filter(Boolean).sort((a, b) => a.wokeAt - b.wokeAt);
}

// `powercfg /waketimers` (English or not: the lines that matter carry paths).
//   Timer set by [SERVICE] \Device\HarddiskVolume3\...\svchost.exe (SystemEventsBroker) expires at 3:00:00 AM on 12/18/2026.
//     Reason: Windows will execute 'NT TASK\Microsoft\Windows\UpdateOrchestrator\Reboot' scheduled task that requested waking the computer.
function parseWakeTimers(text) {
  const lines = String(text || '').split(/\r?\n/);
  const timers = [];
  for (let i = 0; i < lines.length; i++) {
    const set = /^\s*Timer set by\s+(.+?)\s+expires at\s+(.+?)\.?\s*$/i.exec(lines[i]);
    if (!set) continue;
    const reasonLine = (lines[i + 1] || '') + ' ' + (lines[i + 2] || '');
    const task = /'(NT TASK\\[^']+)'/i.exec(reasonLine);
    const owner = task ? task[1] : set[1].replace(/^\[[^\]]+\]\s*/, '');
    timers.push({ owner, label: timerOwnerLabel(owner), expires: set[2].trim() });
  }
  return timers;
}

// The same, or null when the answer can't be trusted. "None" only when Windows
// says so in words known here: any other text may be a refusal, or a list in
// another language.
function readWakeTimers(text) {
  const timers = parseWakeTimers(text);
  if (timers.length) return timers;
  return /^\s*There are no active wake timers in the system\.?\s*$/i.test(String(text || '')) ? [] : null;
}

// `powercfg /devicequery wake_armed`: one device per line; "NONE" when empty.
function parseArmedDevices(text) {
  return [...new Set(String(text || '').split(/\r?\n/).map(s => s.trim()).filter(s => s && !/^NONE$/i.test(s)))];
}

// The wake that ended this run's sleep: slept within the run's request
// window, woke after it. `run` = { requestedAt, action }. A sleep hours later is
// someone else's: the run's own request never took, so its wake says nothing.
function wakeForRun(run, wakes, { slackMs = 10 * 60 * 1000 } = {}) {
  const at = ms(run && run.requestedAt);
  if (at === null || !['sleep', 'hibernate'].includes(run.action) || run.outcome === 'did_not_happen') return null;
  const list = (wakes || []).filter(w => w.wokeAt > at && (w.sleptAt === null || w.sleptAt >= at - slackMs));
  if (!list.length || (list[0].sleptAt !== null && list[0].sleptAt > at + slackMs)) return null;
  const first = list[0];
  return { ...first, laterWakes: list.length - 1 };
}

// One honest sentence for Morning Proof.
function wakeSentence(wake, { time = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) } = {}) {
  if (!wake) return '';
  const when = time(wake.wokeAt);
  if (wake.kind === 'power-button') return `Stayed asleep until ${when}, when the power button woke it.`;
  if (wake.kind === 'device') return `Woke at ${when}: ${wake.label} woke it.`;
  if (wake.kind === 'timer') return `Woke at ${when}: ${wake.label}.`;
  return `Woke at ${when}. Cause: Unknown. ${wake.label}.`;
}

// The free edition's line: when it woke, never what woke it. It points to Pro
// only when Pro really has a cause to show, and never over your own button.
function freeWakeView(wake, { time = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) } = {}) {
  if (!wake) return { sentence: '', proHasCause: false };
  const when = time(wake.wokeAt);
  if (wake.kind === 'power-button') return { sentence: `Stayed asleep until ${when}.`, proHasCause: false };
  if (wake.kind === 'timer' || wake.kind === 'device') return { sentence: `Your PC woke at ${when}. Pro shows what woke it.`, proHasCause: true };
  return { sentence: `Your PC woke at ${when}. Windows did not say what woke it.`, proHasCause: false };
}

// Every read is off the main thread, so a slow answer never freezes the window.
function createWakeReporter({ run = require('./windowsOutcome').runText, platform = process.platform, parseEventsXml } = {}) {
  const parse = parseEventsXml || require('./windowsOutcome').parseEventsXml;
  async function wakesSince(sinceMs) {
    if (platform !== 'win32') return null;
    try {
      const since = new Date(Math.max(0, sinceMs || 0)).toISOString();
      const q = `*[System[Provider[@Name='${WAKE_PROVIDER}'] and (EventID=1) and TimeCreated[@SystemTime>='${since}']]]`;
      return wakesFromEvents(parse(await run('wevtutil.exe', ['qe', 'System', `/q:${q}`, '/rd:false', '/f:xml', `/c:${MAX_WAKES}`])));
    } catch { return null; }
  }
  // Two parts of the page ask at the same moment: one read serves both.
  let reading = null;
  function tonight() {
    if (!reading) reading = readTonight().finally(() => { reading = null; });
    return reading;
  }
  async function readTonight() {
    // timers null: not read, so nothing may be said about there being none.
    if (platform !== 'win32') return { available: false, timers: null, needsAdmin: false, armedDevices: [] };
    let needsAdmin = false;
    let timers = null;
    let armedDevices = null;
    try { timers = readWakeTimers(await run('powercfg.exe', ['/waketimers'])); } catch (e) { needsAdmin = Boolean(e && e.status === 1); }
    try { armedDevices = parseArmedDevices(await run('powercfg.exe', ['/devicequery', 'wake_armed'])); } catch { armedDevices = null; }
    return { available: timers !== null || armedDevices !== null, timers, needsAdmin, armedDevices: armedDevices || [] };
  }
  return { wakesSince, tonight };
}

// What to say when the timers could not be read.
function wakeTimersUnread(tonight) {
  return tonight && tonight.timers === null ? `Could not check wake timers${tonight.needsAdmin ? ' (needs admin)' : ''}.` : '';
}

module.exports = { wakeFromEvent, wakesFromEvents, parseWakeTimers, readWakeTimers, wakeTimersUnread, parseArmedDevices, timerOwnerLabel, wakeForRun, wakeSentence, freeWakeView, createWakeReporter, WAKE_PROVIDER };
