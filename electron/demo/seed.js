'use strict';
// Builds demo/seed.json for the browser demo (demo/demo-api.js) by running the
// app's own main-process code on made-up nights: run receipts (runReceipts.js),
// the Windows check (windowsOutcome.js, fed a synthetic System log), the
// 30-night grid (sleepGrid.js), sealed nightly proof (proofTimeline.js, with a
// throwaway key) and last night's wake report (wakeReport.js). Nothing here
// touches a real PC, log or key.
//
//   TZ=UTC node demo/seed.js [out.json]
//
// Times are written as wall-clock times in UTC; the demo moves them to the
// visitor's own clock and calendar (the latest night is always last night).
if (process.env.TZ !== 'UTC') {
  console.error('Run with TZ=UTC (times are stored as wall-clock times).');
  process.exit(2);
}
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// A clock the seed moves by hand.
const RealDate = Date;
let NOW = RealDate.parse('2026-12-21T09:00:00Z');
global.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(NOW); }
  static now() { return NOW; }
};
const TODAY = new RealDate(NOW);
const at = (daysAgo, hh, mm, ss = 0) => RealDate.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth(), TODAY.getUTCDate() - daysAgo, hh, mm, ss);
const iso = t => new RealDate(t).toISOString();

const runReceipts = require('../runReceipts');
const windowsOutcome = require('../windowsOutcome');
const sleepGrid = require('../sleepGrid');
const proofTimelineModule = require('../proofTimeline');
const wakeReport = require('../wakeReport');
const countdownSteps = require('../countdownSteps');
const proAccess = require('../proAccess');
const streaks = require('../streaks');
const updateGuard = require('../updateGuard');

runReceipts.clearReceipts();
runReceipts._reset();

// -- The nights ------------------------------------------------------------
// [days ago (the evening), kind, start h:m, minutes, action]
const PC = 'DESK';
const NIGHTS = [
  [21, 'confirmed', '23:10', 30, 'sleep'],
  [20, 'confirmed', '23:42', 20, 'sleep'],
  [18, 'confirmed', '00:05', 45, 'sleep'],
  [17, 'test', '22:30', 15, 'shutdown'],
  [16, 'confirmed', '23:20', 30, 'sleep'],
  [14, 'confirmed', '23:35', 30, 'hibernate'],
  [13, 'refuted', '23:50', 15, 'sleep'],
  [11, 'confirmed', '23:15', 60, 'sleep'],
  [10, 'cancelled', '23:30', 30, 'sleep'],
  [9, 'confirmed', '23:05', 30, 'sleep'],
  [7, 'confirmed', '23:40', 25, 'sleep'],
  [6, 'confirmed', '23:25', 30, 'sleep'],
  [5, 'confirmed', '23:55', 20, 'shutdown'],
  [4, 'confirmed', '23:10', 45, 'sleep'],
  [3, 'confirmed', '23:30', 30, 'sleep'],
  [2, 'confirmed', '23:45', 30, 'sleep'],
  [1, 'confirmed', '23:20', 30, 'sleep']
];
const events = [];
let record = 9000;
const ev = (id, provider, t, data = []) => events.push({ id, provider, at: t, recordId: record++, data });
const wakeEvent = (slept, woke, fields) => ev(1, 'Microsoft-Windows-Power-Troubleshooter', woke, [
  { name: 'SleepTime', value: iso(slept) }, { name: 'WakeTime', value: iso(woke) }, ...fields]);
ev(6005, 'EventLog', at(30, 8, 0));   // the oldest event in the log

const COMMAND = { sleep: ['rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']], hibernate: ['shutdown.exe', ['/h']], shutdown: ['shutdown.exe', ['/s', '/t', '0']] };
let lastRun = null;
for (const [d, kind, hm, minutes, action] of NIGHTS) {
  const [h, m] = hm.split(':').map(Number);
  const start = at(h < 12 ? d - 1 : d, h, m);
  const end = start + minutes * 60000;
  NOW = start;
  const dryRun = kind === 'test';
  const r = runReceipts.createRunReceipt({ action, dryRun, totalSeconds: minutes * 60, endsAt: iso(end), origin: d % 3 ? 'timer' : 'schedule',
    nightModeId: d % 4 === 0 ? 'lights-down' : null, nightModeTitle: d % 4 === 0 ? 'Lights Down' : null, nightModeVersion: d % 4 === 0 ? 1 : null });
  if (kind === 'cancelled') {
    NOW = start + 12 * 60000;
    runReceipts.updateRunReceipt(r.id, { result: 'cancelled', endedAt: iso(NOW), cancelReason: 'user', remainingSeconds: (minutes - 12) * 60 });
    continue;
  }
  if (d === 9) { runReceipts.receiptSnoozed(r.id); }
  NOW = end;
  runReceipts.recordActionEvent(r.id, { state: 'timer_elapsed', at: iso(end) });
  if (dryRun) {
    runReceipts.updateRunReceipt(r.id, { result: 'completed', endedAt: iso(end), notes: 'Test Mode: nothing was powered off.' });
    continue;
  }
  const [command, args] = COMMAND[action];
  runReceipts.recordActionEvent(r.id, { state: 'action_requested', at: iso(end + 400), command, arguments: args });
  runReceipts.recordActionEvent(r.id, { state: 'command_returned_success', at: iso(end + 900) });
  runReceipts.updateRunReceipt(r.id, { endedAt: iso(end + 900) });
  const morning = at(d - 1, 7, 2 + (d % 9), 14);
  if (kind === 'refuted') {   // the PC stayed on: a game kept it awake
    ev(7040, 'Service Control Manager', end + 12 * 60000);
    continue;
  }
  if (action === 'shutdown') {
    ev(1074, 'User32', end + 1200, [{ name: 'param1', value: `C:\\Windows\\System32\\shutdown.exe (${PC})` }, { name: 'param5', value: 'power off' }]);
    ev(6006, 'EventLog', end + 9000);
    ev(6005, 'EventLog', morning);
    continue;
  }
  ev(42, 'Microsoft-Windows-Kernel-Power', end + 2500);
  const fields = d === 1
    ? [{ name: 'WakeTimerOwner', value: 'NT TASK\\Microsoft\\Windows\\UpdateOrchestrator\\Reboot_AC' }, { name: 'WakeSourceType', value: '5' }]
    : d === 6
      ? [{ name: 'WakeSourceText', value: 'HID-compliant mouse' }, { name: 'WakeSourceType', value: '0' }]
      : [{ name: 'WakeSourceType', value: '1' }];
  wakeEvent(end + 2500, d === 1 ? at(0, 3, 2, 41) : morning, fields);
  lastRun = { id: r.id, action, requestedAt: iso(end + 400), outcome: null };
}

// -- What Windows says about each run (the app's own check) -----------------
NOW = at(0, 13, 5);   // after noon: last night is sealed
const readLog = async () => ({ events: [...events].sort((a, b) => a.at - b.at), oldestEventMs: events[0].at });

(async () => {
  const checked = await windowsOutcome.verifyReceipts(runReceipts.getAllReceiptsForExport(), { nowMs: NOW, readLog, apply: runReceipts.applySystemOutcome });
  const all = runReceipts.getAllReceiptsForExport();
  lastRun.outcome = (all.find(r => r.id === lastRun.id).powerEvidence || {}).systemOutcome || null;

  // Streak summary, from the same nights.
  for (const r of all) { try { streaks.recordNight?.(r); } catch { /* optional */ } }

  // -- Nightly proof: sealed with a throwaway key -----------------------------
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-demo-proof-'));
  const timeline = proofTimelineModule.createProofTimeline({ now: () => NOW, appVersion: require('../package.json').version,
    keyStore: proofTimelineModule.createKeyStore({ file: path.join(dir, 'proof-key', 'night-signing-key.json') }),
    sources: () => ({ receipts: runReceipts.getAllReceiptsForExport(), ledger: [] }) });
  timeline.seal();
  const listed = timeline.list(14);
  const states = sleepGrid.statesByNight(all, t => proofTimelineModule.nightKeyFor(t.getTime()));
  const proofList = { available: true, ...listed, nights: (listed.nights || []).map(n => ({ ...n, outcome: states[n.night] || 'none' })) };
  const proofVerify = timeline.verifyAll();
  const bundle = timeline.exportBundle();
  const nights = bundle.receipts.map(r => r.body && r.body.night).filter(Boolean);

  // -- The 30-night grid ------------------------------------------------------
  const grid = { success: true, ...sleepGrid.buildGrid(all, { today: streaks.nightKey(new Date(NOW)), nightKey: streaks.nightKey, shiftKey: streaks.shiftKey }), labels: sleepGrid.LABELS };

  // -- Last night's wake (Morning Proof, Pro) ---------------------------------
  const wakes = wakeReport.wakesFromEvents(events);
  const wake = wakeReport.wakeForRun(lastRun, wakes);
  const armedDevices = wakeReport.parseArmedDevices('HID-compliant mouse\r\nHID Keyboard Device\r\nIntel(R) Ethernet Connection (7) I219-V\r\n');
  const timers = wakeReport.parseWakeTimers([
    'Timer set by [SERVICE] \\Device\\HarddiskVolume3\\Windows\\System32\\svchost.exe (SystemEventsBroker) expires at 3:00:00 AM on 12/22/2026.',
    "  Reason: Windows will execute 'NT TASK\\Microsoft\\Windows\\UpdateOrchestrator\\Reboot_AC' scheduled task that requested waking the computer."
  ].join('\r\n'));
  const tonight = { timers, armedDevices, timersReadable: true };
  const wakeView = { success: true, available: true, run: lastRun, wake, sentence: wakeReport.wakeSentence(wake, { time: t => `{{time:${iso(t)}}}` }),
    timers, timersUnread: wakeReport.wakeTimersUnread(tonight), armedDevices, held: { held: false }, stoppable: 'Windows Update (Reboot_AC)' };

  // -- Lights at countdown times (countdownSteps.js validates them) ----------
  const steps = countdownSteps.validateSteps([
    { id: 'dim-living', minutesLeft: 20, action: 'dim', level: 40, ids: ['192.168.1.41', '192.168.1.42'] },
    { id: 'warm-desk', minutesLeft: 10, action: 'warm', ids: ['192.168.1.43'] },
    { id: 'off-all', minutesLeft: 1, action: 'off', ids: ['192.168.1.41', '192.168.1.42', '192.168.1.43', '192.168.1.44'] }
  ]);
  if (!steps.success) throw new Error('countdown steps: ' + steps.message);

  // -- Pro: the real status shape, shown as a demo key ------------------------
  let record = null;
  const access = proAccess.createProAccess({ now: () => NOW, readRecord: () => record, writeRecord: r => { record = r; return true; },
    getSecret: () => Buffer.alloc(32, 7), readMarker: () => null, writeMarker: () => {} });
  const free = access.status();
  const pro = { success: true, ...free, edition: 'pro', pro: true, license: { id: 'DEMO', issued: iso(at(20, 12, 0)), to: 'Demo visitor' }, buyUrl: 'https://theprooffoundry.com/lights-out/', previewOnly: [], reminderDue: null, recapDue: false };

  const seed = {
    seededAt: iso(NOW), today: iso(at(0, 0, 0)), pcName: PC,
    receipts: runReceipts.listReceipts(20), latestReceipt: runReceipts.getLatestReceipt(), receiptStats: runReceipts.getReceiptStats(),
    windowsCheck: checked, proofList, proofVerify,
    proofExportPreview: { success: true, count: bundle.receipts.length, first: nights[0] || null, last: nights[nights.length - 1] || null, fingerprint: bundle.fingerprint, previewOnly: false },
    grid, wakeView, wakeFixes: { success: true, fixes: [] },
    nightGuards: { success: true, stayAsleep: true, updateGuard: true, pro: true, held: { held: false } },
    updateGuard: { success: true, ...updateGuard.guardStatus({ readKey: () => false, timers }), on: true },
    countdownSteps: { success: true, steps: steps.steps, run: null }, proStatus: pro
  };
  const out = process.argv[2] || path.join(__dirname, 'seed.json');
  fs.writeFileSync(out, JSON.stringify(seed, null, 1) + '\n');
  console.log(`seed: ${seed.receipts.length} receipts, ${proofList.nights?.length || 0} sealed nights, verify ${proofVerify.ok}, wake: ${wakeView.sentence}`);
  fs.rmSync(dir, { recursive: true, force: true });
})();
