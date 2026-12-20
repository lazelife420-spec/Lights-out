'use strict';

// Windows outcome check: did the power action a receipt asked for really
// happen? Read-only. It asks the Windows System event log (wevtutil, no admin)
// for the few events Windows writes when it shuts down, restarts, sleeps or
// logs a user off, and matches them to each receipt's request time.
//
//   shutdown / restart : User32 1074 (a process asked Windows to shut down or
//                        restart) then EventLog 6006 (the log service stopped
//                        cleanly). 6005 (log started) records the next boot.
//   sleep / hibernate  : Kernel-Power 42 (the system is entering sleep).
//   logout             : Winlogon 7002 (user logoff notification).
//   lock               : Windows writes no System event, so it is never checked.
//
// Outcomes it can write (receipt.powerEvidence.systemOutcome):
//   'verified'       the matching Windows events exist; their record ids are kept.
//   'did_not_happen' the log covers the moment, none of those events exist, and
//                    Windows kept logging other events afterwards (the PC was on).
//   'unexpected_shutdown' the PC went off, but not cleanly: no shutdown or
//                    sleep event, and the next start logs 6008 (unexpected
//                    shutdown) with nothing logged in between.
//   'not_checkable'  the log no longer reaches back that far, or the action is
//                    one Windows does not record (lock).
// Anything else stays 'unverified' and is tried again on a later start, until
// a day has passed, when 'unverified' becomes final.
//
// It never changes receipt.result, never runs a power action and never needs
// the network.

const WINDOW_BEFORE_MS = 60 * 1000;           // event may be logged a little before our own timestamp
const WINDOW_AFTER_MS = 5 * 60 * 1000;        // shutdown/sleep request -> Windows event
const STOP_AFTER_REQUEST_MS = 10 * 60 * 1000; // 1074 -> 6006 (apps closing can take a while)
const ALIVE_AFTER_MS = 30 * 60 * 1000;        // window in which "the PC stayed on" is judged
const SETTLE_MS = 10 * 60 * 1000;             // do not judge a request younger than this
const FINAL_AFTER_MS = 24 * 3600 * 1000;      // 'unverified' becomes final after a day

const CHECKED_RESULTS = new Set(['power_executed', 'completed', 'action_requested', 'command_spawned',
  'command_returned_success', 'outcome_unverified', 'interrupted']);
const ACTIONS = new Set(['shutdown', 'restart', 'sleep', 'hibernate', 'logout', 'lock']);
const EVENT_IDS = [1074, 6005, 6006, 6008, 42, 7002];

function ms(value) {
  const t = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
}

// The moment the power action was asked for: the first recorded request, else
// the timer's end, else the receipt's end, else the planned end.
function requestTime(receipt) {
  const events = receipt?.powerEvidence?.events;
  if (Array.isArray(events)) {
    for (const state of ['action_requested', 'command_spawned', 'command_returned_success', 'timer_elapsed']) {
      const e = events.find(x => x && x.state === state && ms(x.at) !== null);
      if (e) return ms(e.at);
    }
  }
  return ms(receipt?.timerElapsedAt) ?? ms(receipt?.endedAt) ?? ms(receipt?.plannedEndsAt);
}

// A receipt is a candidate when it is a real run whose power action may have
// been dispatched and no final Windows answer is stored yet.
function needsCheck(receipt, nowMs = Date.now()) {
  if (!receipt || receipt.dryRun !== false || receipt.reconstructed === true) return false;
  if (!CHECKED_RESULTS.has(receipt.result) || !ACTIONS.has(receipt.action)) return false;
  if (receipt.result === 'interrupted' && !receipt.timerElapsedAt) return false;
  const outcome = receipt.powerEvidence?.systemOutcome;
  if (outcome && outcome !== 'unverified') return false;
  if (receipt.powerEvidence?.windowsCheck?.final === true) return false;
  const at = requestTime(receipt);
  return at !== null && nowMs - at >= SETTLE_MS;
}

// Parse `wevtutil qe System /f:xml` output: one <Event> per record.
function parseEventsXml(xml) {
  const out = [];
  const re = /<Event[\s>][\s\S]*?<\/Event>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const block = m[0];
    const id = Number((/<EventID[^>]*>(\d+)<\/EventID>/.exec(block) || [])[1]);
    const provider = (/<Provider\s+Name=['"]([^'"]+)['"]/.exec(block) || [])[1] || '';
    const at = ms((/<TimeCreated\s+SystemTime=['"]([^'"]+)['"]/.exec(block) || [])[1]);
    const recordId = Number((/<EventRecordID>(\d+)<\/EventRecordID>/.exec(block) || [])[1]);
    if (!Number.isFinite(id) || at === null) continue;
    const data = [];
    const dre = /<Data(?:\s+Name=['"]([^'"]*)['"])?\s*(?:\/>|>([\s\S]*?)<\/Data>)/g;
    let d;
    while ((d = dre.exec(block))) data.push({ name: d[1] || '', value: (d[2] || '').trim() });
    out.push({ id, provider, at, recordId: Number.isFinite(recordId) ? recordId : null, data });
  }
  return out.sort((a, b) => a.at - b.at);
}

// 1074's fields: param1 = process, param5 = "power off" / "restart" (localized
// in other languages, so it only refines a match, never rejects one).
function is1074(e) { return e.id === 1074 && /User32/i.test(e.provider); }
function processOf(e) { return (e.data.find(d => d.name === 'param1') || e.data[0] || {}).value || ''; }
function kindOf(e) { return ((e.data.find(d => d.name === 'param5') || e.data[4] || {}).value || '').toLowerCase(); }

function brief(e) {
  return { id: e.id, provider: e.provider, recordId: e.recordId, at: new Date(e.at).toISOString() };
}

// Classify one receipt against a sorted event list and the log's oldest event time.
function classify(receipt, events, { oldestEventMs, nowMs = Date.now() } = {}) {
  const at = requestTime(receipt);
  const action = receipt.action;
  const base = { checkedAt: new Date(nowMs).toISOString(), method: 'Windows System event log', requestedAt: at === null ? null : new Date(at).toISOString() };
  if (at === null) return { outcome: 'unverified', check: { ...base, reason: 'no request time on the receipt', final: true } };
  if (action === 'lock') return { outcome: 'not_checkable', check: { ...base, reason: 'Windows does not log a lock in the System log', final: true } };
  if (oldestEventMs === null || oldestEventMs === undefined || oldestEventMs > at - WINDOW_BEFORE_MS) {
    return { outcome: 'not_checkable', check: { ...base, reason: 'the Windows log no longer reaches back to this run', final: true } };
  }
  const inWindow = e => e.at >= at - WINDOW_BEFORE_MS && e.at <= at + WINDOW_AFTER_MS;
  let found = null;
  if (action === 'shutdown' || action === 'restart') {
    const requests = events.filter(e => is1074(e) && inWindow(e));
    const request = requests.find(e => /shutdown\.exe/i.test(processOf(e)) && (action === 'restart' ? /restart/.test(kindOf(e)) || !kindOf(e) : !/restart/.test(kindOf(e))))
      || requests.find(e => /shutdown\.exe/i.test(processOf(e))) || requests[0];
    if (request) {
      const stop = events.find(e => e.id === 6006 && e.at >= request.at && e.at <= request.at + STOP_AFTER_REQUEST_MS);
      if (stop) {
        const boot = events.find(e => e.id === 6005 && e.at > stop.at);
        found = [request, stop, ...(boot ? [boot] : [])];
      }
    }
  } else if (action === 'sleep' || action === 'hibernate') {
    const sleep = events.find(e => e.id === 42 && /Kernel-Power/i.test(e.provider) && inWindow(e));
    if (sleep) found = [sleep];
  } else if (action === 'logout') {
    const off = events.find(e => e.id === 7002 && /Winlogon/i.test(e.provider) && inWindow(e));
    if (off) found = [off];
  }
  if (found) return { outcome: 'verified', check: { ...base, events: found.map(brief), final: true } };

  // The PC went off without a clean shutdown: the next boot logs 6008
  // ("the previous system shutdown was unexpected") and Windows logged
  // nothing between the request window and that boot.
  const boot = events.find(e => e.id === 6005 && e.at > at);
  if (boot) {
    const unexpected = events.find(e => e.id === 6008 && Math.abs(e.at - boot.at) <= 2 * 60 * 1000);
    const between = events.some(e => e.at > at + WINDOW_AFTER_MS && e.at < boot.at - 2 * 60 * 1000);
    if (unexpected && !between) {
      return { outcome: 'unexpected_shutdown', check: { ...base, reason: 'the PC went off without a clean Windows shutdown (Windows logged an unexpected shutdown at the next start)', events: [brief(unexpected), brief(boot)], final: true } };
    }
  }

  // Nothing matched. "Did not happen" needs positive proof the PC stayed on:
  // no stop, sleep or unexpected-shutdown event near the request, and other
  // events logged after the window.
  const downEvent = events.find(e => [6006, 6008, 42].includes(e.id) && e.at >= at - WINDOW_BEFORE_MS && e.at <= at + ALIVE_AFTER_MS);
  const aliveAfter = events.find(e => e.at > at + WINDOW_AFTER_MS && e.at <= at + ALIVE_AFTER_MS && ![6005, 6006, 6008].includes(e.id));
  if (!downEvent && aliveAfter && nowMs - at >= ALIVE_AFTER_MS) {
    return { outcome: 'did_not_happen', check: { ...base, reason: 'no Windows shutdown or sleep event, and Windows kept running', events: [brief(aliveAfter)], final: true } };
  }
  return { outcome: 'unverified', check: { ...base, reason: 'no matching Windows event yet', final: nowMs - at >= FINAL_AFTER_MS } };
}

// Run a Windows program and give back its text. Never blocks the app: the main
// process also draws the window and runs the timer. Rejects with .status = the
// exit code when the program ran and refused.
function runText(cmd, args, { timeout = 20000, maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    require('node:child_process').execFile(cmd, args, { encoding: 'utf8', windowsHide: true, timeout, maxBuffer }, (error, stdout) => {
      if (!error) { resolve(stdout); return; }
      if (typeof error.code === 'number') error.status = error.code;
      reject(error);
    });
  });
}

// Was the PC on at this moment? events: the starts, stops, sleeps and wakes
// around it. true / false, or null when the log does not settle it (a crash
// leaves no stop event).
const isStart = e => (e.id === 6005 && /EventLog/i.test(e.provider)) || (e.id === 1 && /Power-Troubleshooter/i.test(e.provider));
const isStop = e => (e.id === 6006 && /EventLog/i.test(e.provider)) || (e.id === 42 && /Kernel-Power/i.test(e.provider));
function pcWasOn(events, atMs) {
  const list = (events || []).filter(e => isStart(e) || isStop(e)).sort((a, b) => a.at - b.at);
  const before = list.filter(e => e.at <= atMs).pop();
  const after = list.find(e => e.at > atMs);
  if (after && isStop(after)) return true;
  if (after && before && isStop(before)) return false;
  return null;
}
async function readPcWasOn(atMs, { run = runText, platform = process.platform } = {}) {
  if (platform !== 'win32') return null;
  try {
    const since = new Date(atMs - 14 * 86400000).toISOString();
    const query = `*[System[(EventID=1 or EventID=42 or EventID=6005 or EventID=6006) and TimeCreated[@SystemTime>='${since}']]]`;
    return pcWasOn(parseEventsXml(await run('wevtutil.exe', ['qe', 'System', `/q:${query}`, '/rd:false', '/f:xml'])), atMs);
  } catch { return null; }
}

// Run wevtutil. Returns { events, oldestEventMs } or null if unavailable.
async function readSystemLog({ sinceMs, run: runProgram = runText, platform = process.platform } = {}) {
  if (platform !== 'win32') return null;
  const run = args => runProgram('wevtutil.exe', args);
  try {
    const oldestXml = await run(['qe', 'System', '/c:1', '/rd:false', '/f:xml']);
    const oldest = parseEventsXml(oldestXml)[0];
    const since = new Date(Math.max(0, (sinceMs || 0) - WINDOW_BEFORE_MS)).toISOString();
    const ids = EVENT_IDS.map(id => `EventID=${id}`).join(' or ');
    const query = `*[System[(${ids}) and TimeCreated[@SystemTime>='${since}']]]`;
    const events = parseEventsXml(await run(['qe', 'System', `/q:${query}`, '/rd:false', '/f:xml']));
    // Liveness: a sample of any events after each window is needed for
    // 'did_not_happen'; fetch the event-log-independent ones too (any id),
    // bounded to the same span.
    const anyQuery = `*[System[TimeCreated[@SystemTime>='${since}']]]`;
    const any = parseEventsXml(await run(['qe', 'System', `/q:${anyQuery}`, '/rd:false', '/f:xml', '/c:20000']));
    const byRecord = new Map();
    for (const e of [...events, ...any]) byRecord.set(e.recordId ?? `${e.id}@${e.at}`, e);
    return { events: [...byRecord.values()].sort((a, b) => a.at - b.at), oldestEventMs: oldest ? oldest.at : null };
  } catch {
    return null;
  }
}

// Check every candidate receipt. `apply(id, outcome, check)` stores a result.
async function verifyReceipts(receipts, { nowMs = Date.now(), readLog = readSystemLog, apply } = {}) {
  const candidates = (receipts || []).filter(r => needsCheck(r, nowMs));
  if (!candidates.length) return { checked: 0, verified: 0, didNotHappen: 0, notCheckable: 0, unavailable: false };
  const since = Math.min(...candidates.map(requestTime));
  const log = await readLog({ sinceMs: since });
  if (!log) return { checked: 0, verified: 0, didNotHappen: 0, notCheckable: 0, unavailable: true };
  const counts = { checked: candidates.length, verified: 0, didNotHappen: 0, notCheckable: 0, unavailable: false };
  for (const r of candidates) {
    const { outcome, check } = classify(r, log.events, { oldestEventMs: log.oldestEventMs, nowMs });
    if (outcome === 'verified') counts.verified++;
    else if (outcome === 'did_not_happen') counts.didNotHappen++;
    else if (outcome === 'not_checkable') counts.notCheckable++;
    else if (outcome === 'unexpected_shutdown') counts.unexpected = (counts.unexpected || 0) + 1;
    if (typeof apply === 'function') apply(r.id, outcome, check);
  }
  return counts;
}

module.exports = { verifyReceipts, classify, parseEventsXml, needsCheck, requestTime, readSystemLog, runText, pcWasOn, readPcWasOn, EVENT_IDS };
