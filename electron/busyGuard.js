'use strict';

// Busy guard (Settings › When time’s up, "Wait while this PC is busy", off by
// default). When a real timer reaches its end and a download, upload, big
// copy or heavy job is still running, Lights Out waits before the power
// request instead of cutting it off, then goes ahead. Shutter, Adios and
// other event timers start runs on "download finished"; Lights Out never
// starts anything on an event, it only delays an ending the user already set.
//
// - Only ever delays. Never starts a run, never cancels one.
// - Checks every 5 minutes; stops waiting at the limit (default 60 minutes)
//   and then goes ahead with the action, so a stuck download cannot keep the
//   PC on all night.
// - Cancel works throughout the wait (main passes the completion signal).
// - A read Lights Out cannot make counts as not busy: the guard never holds
//   a run on a guess.
// - Read-only: network counters, CPU load and the game/presentation state.
//   Nothing is changed. Windows only; main skips it in Test Mode and QA.

const CHECK_EVERY_MS = 5 * 60 * 1000;
const LIMIT_CHOICES = Object.freeze([15, 30, 60, 120]);
const DEFAULT_LIMIT_MINUTES = 60;
const NET_BYTES_PER_SEC = 500 * 1024; // above ~500 KB/s down or up = a transfer
const CPU_PERCENT = 60;               // whole-PC load above 60% = working
const SAMPLE_SECONDS = 3;

// Network bytes over SAMPLE_SECONDS, CPU load, and SHQueryUserNotificationState
// (3 = a full-screen Direct3D game, 4 = presentation mode).
const READ_COMMAND = `
$ErrorActionPreference = 'Stop'
function Bytes { $s = Get-NetAdapterStatistics -ErrorAction SilentlyContinue; [pscustomobject]@{ rx = [double](($s | Measure-Object -Property ReceivedBytes -Sum).Sum); tx = [double](($s | Measure-Object -Property SentBytes -Sum).Sum) } }
$a = Bytes; Start-Sleep -Seconds ${SAMPLE_SECONDS}; $b = Bytes
$cpu = [double]((Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average)
$q = -1
try {
  Add-Type -Namespace LoBusy -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);'
  $st = 0; if ([LoBusy.Shell]::SHQueryUserNotificationState([ref]$st) -eq 0) { $q = $st }
} catch { }
$inv = [Globalization.CultureInfo]::InvariantCulture
'LO_BUSY:' + (($b.rx - $a.rx) / ${SAMPLE_SECONDS}).ToString($inv) + ',' + (($b.tx - $a.tx) / ${SAMPLE_SECONDS}).ToString($inv) + ',' + $cpu.ToString($inv) + ',' + $q
`;

function parseReading(out) {
  const m = /LO_BUSY:(-?[0-9.Ee+]+),(-?[0-9.Ee+]+),(-?[0-9.Ee+]+),(-?\d+)/.exec(String(out || ''));
  if (!m) return null;
  const [rx, tx, cpu, state] = m.slice(1).map(Number);
  if (![rx, tx, cpu, state].every(Number.isFinite)) return null;
  return { rxPerSec: Math.max(0, rx), txPerSec: Math.max(0, tx), cpu: Math.max(0, Math.min(100, cpu)), state };
}

// -> null when not busy, else a short plain reason.
function busyReason(reading, { ignoreFullScreen = false } = {}) {
  if (!reading) return null;
  if (reading.rxPerSec >= NET_BYTES_PER_SEC) return 'a download is running';
  if (reading.txPerSec >= NET_BYTES_PER_SEC) return 'an upload is running';
  if (!ignoreFullScreen && reading.state === 3) return 'a full-screen game is running';
  if (!ignoreFullScreen && reading.state === 4) return 'a presentation is running';
  if (reading.cpu >= CPU_PERCENT) return 'the PC is working hard';
  return null;
}

function normalizeSettings(app) {
  const a = app && typeof app === 'object' ? app : {};
  const limit = Number(a.busyGuardMaxMinutes);
  return { enabled: a.busyGuard === true, maxMinutes: LIMIT_CHOICES.includes(limit) ? limit : DEFAULT_LIMIT_MINUTES };
}

function abortableSleep(ms, signal) {
  return new Promise(resolve => {
    if (signal && signal.aborted) return resolve(false);
    const timer = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(true); }, ms);
    const onAbort = () => { clearTimeout(timer); resolve(false); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

// Waits while check() reports busy. -> { waits, plannedMs, reasons, gaveUp, aborted }
// plannedMs is the wait the guard meant to spend (main shifts the run's
// deadline by it, so a PC that slept inside the wait still ends as missed).
async function waitWhileBusy({ check, maxMinutes = DEFAULT_LIMIT_MINUTES, signal = null, onWait = () => {},
  sleep = abortableSleep, everyMs = CHECK_EVERY_MS } = {}) {
  const limitMs = Math.max(1, Number(maxMinutes) || DEFAULT_LIMIT_MINUTES) * 60 * 1000;
  const out = { waits: 0, plannedMs: 0, reasons: [], gaveUp: false, aborted: false };
  for (;;) {
    if (signal && signal.aborted) { out.aborted = true; return out; }
    let reason = null;
    try { reason = await check(); } catch { reason = null; }
    if (signal && signal.aborted) { out.aborted = true; return out; }
    if (!reason) return out;
    if (out.plannedMs + everyMs > limitMs) { out.gaveUp = true; return out; }
    if (!out.reasons.includes(reason)) out.reasons.push(reason);
    out.waits++;
    onWait({ reason, waitedMs: out.plannedMs, nextCheckMs: everyMs, limitMs });
    const slept = await sleep(everyMs, signal);
    out.plannedMs += everyMs;
    if (!slept) { out.aborted = true; return out; }
  }
}

function createReader(executePS, { ignoreFullScreen = () => false } = {}) {
  return async () => {
    let out = '';
    try { out = await executePS(READ_COMMAND, 20000); } catch { return null; }
    return busyReason(parseReading(out), { ignoreFullScreen: ignoreFullScreen() });
  };
}

module.exports = { CHECK_EVERY_MS, LIMIT_CHOICES, DEFAULT_LIMIT_MINUTES, NET_BYTES_PER_SEC, CPU_PERCENT, READ_COMMAND,
  parseReading, busyReason, normalizeSettings, abortableSleep, waitWhileBusy, createReader };
