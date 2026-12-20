'use strict';
// 11.9.0 problem hunt (2026-12-18): one check for each problem found and fixed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const watch = require('../runWatch');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const main = read('main.js');
const html = read('index.html');

// The named top-level functions (and const/let lines) of a file, run for real.
function lift(src, names) {
  return names.map(name => {
    const m = new RegExp(`^(?:async )?function ${name}\\([^]*?\\n\\}`, 'm').exec(src) || new RegExp(`^(?:const|let) ${name} = [^]*?;$`, 'm').exec(src);
    assert.ok(m, `${name} is there`);
    return m[0].replace(/^(const|let) /, 'var ');
  }).join('\n');
}
function run(src, names, globals) {
  const context = vm.createContext({ Date, Math, Number, Boolean, String, Promise, ...globals });
  vm.runInContext(lift(src, names), context);
  return context;
}

// ---- the final warning ----
function warningWindow({ visible, minimized = false }) {
  const calls = [];
  const w = { visible, minimized, top: null };
  return { calls, w, mainWindow: {
    isDestroyed: () => false, isVisible: () => w.visible, isMinimized: () => w.minimized,
    showInactive: () => { w.visible = true; w.minimized = false; calls.push('showInactive'); },
    setAlwaysOnTop: (on, level) => { w.top = on ? level : false; }, moveTop: () => calls.push('moveTop'), flashFrame: on => calls.push(`flash ${on}`)
  } };
}

test('1: the final warning brings the window to the front without the keyboard, and puts it back', () => {
  for (const state of [{ visible: false }, { visible: true, minimized: true }, { visible: true }]) {
    const { calls, w, mainWindow } = warningWindow(state);
    const c = run(main, ['warningRaised', 'raiseWindowForWarning', 'lowerWindowAfterWarning'], { mainWindow, miniMode: false, windDownChanges: {}, writeStartupLog() {} });
    c.raiseWindowForWarning();
    assert.equal(w.visible, true);
    assert.equal(w.top, 'screen-saver');
    assert.ok(calls.includes('flash true') && !calls.includes('focus'));
    c.lowerWindowAfterWarning();
    assert.equal(w.top, false);
    assert.equal(calls.at(-1), 'flash false');
  }
  const mini = warningWindow({ visible: true });
  const c = run(main, ['warningRaised', 'raiseWindowForWarning', 'lowerWindowAfterWarning'], { mainWindow: mini.mainWindow, miniMode: true, windDownChanges: {}, writeStartupLog() {} });
  c.lowerWindowAfterWarning();
  assert.equal(mini.w.top, null, 'nothing to undo when it was never raised');
  c.raiseWindowForWarning();
  c.lowerWindowAfterWarning();
  assert.equal(mini.w.top, 'floating', 'the mini window stays on top');
  assert.match(main, /if \(type === 'warning' && typeof raiseWindowForWarning === 'function'\) raiseWindowForWarning\(\);/);
  assert.match(read('renderer-settings.js'), /function hideWarningModal\(\) \{[^}]*api\.warningClosed\?\.\(\);\s*\}/);
});

test('2: Settings says when the warning opens and when the action runs, the way the timer does it', () => {
  assert.doesNotMatch(html, /after the timer reaches zero/);
  assert.match(html, /The warning opens this long before the end\. At zero the PC action runs\./);
});

// ---- snooze ----
test('3: a snooze from the tray, taskbar or keyboard says what really happened', () => {
  const said = [];
  const timerState = { running: true, paused: false, action: 'shutdown', remainingSeconds: 95 };
  const globals = { timerState, showNativeNotification: (_t, body) => said.push(body), formatAction: () => 'Shutdown', formatTime: s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` };
  run(main, ['snoozeFromOutside'], { ...globals, snoozeTimer: () => ({ success: true, addedSeconds: 300 }) }).snoozeFromOutside();
  run(main, ['snoozeFromOutside'], { ...globals, snoozeTimer: () => ({ success: true, addedSeconds: 120 }) }).snoozeFromOutside();
  run(main, ['snoozeFromOutside'], { ...globals, snoozeTimer: () => ({ success: false, error: 'You chose a limit of 1 snooze.' }) }).snoozeFromOutside();
  assert.deepEqual(said, ['Snoozed +5 minutes', 'Snoozed +2 minutes', 'Not snoozed. You chose a limit of 1 snooze. Shutdown is still in 1:35.']);
  assert.doesNotMatch(main, /showNativeNotification\('Lights Out', 'Snoozed \+5 minutes'\)/);
});

test('3: the phone is told about a snooze limit, not "no timer"', () => {
  const reasons = require('../remoteControl').REJECTION_REASONS;
  assert.equal(reasons.SNOOZE_REFUSED, 'snooze_refused');
  assert.match(read('companion.html'), /snooze_refused: 'Not snoozed: this run has reached its snooze limit\. Cancel still works\.'/);
  const codes = [...main.matchAll(/code: '(SNOOZE_[A-Z]+)'/g)].map(m => m[1]);
  for (const code of new Set(codes)) assert.ok(main.includes(`snoozed.code === '${code}'`), `${code} reaches the phone`);
  assert.ok(codes.length >= 2);
});

test('4: the shorter timer is announced, never hits a resumed or No PC action run, and waits for a long enough one', () => {
  assert.match(main, /if \(!rehearsal && !resuming && options\.action !== 'none'\) \{\s*shortenedMinutes = overrideTax\.consumeDebt\(\{ maxMinutes: Math\.floor\(\(options\.durationSeconds - 301\) \/ 60\) \}\);/);
  assert.match(main, /if \(!rehearsal && !resuming\) overrideTax\.resetSession\(\);/);
  assert.match(read('renderer.js'), /data\.shortenedMinutes/);
});

// ---- crash and restart ----
test('5: opening after a crash or restart says what happened to the run', () => {
  const end = Date.parse('2026-12-18T07:00:00Z');
  const snap = { endsAt: new Date(end).toISOString(), action: 'shutdown', dryRun: false };
  assert.deepEqual(watch.lostRunNotice(snap, { nowMs: end - 600000 }), { kind: 'recoverable', minutes: 10, dryRun: false });
  assert.deepEqual(watch.lostRunNotice(snap, { nowMs: end + 3600000, bootAtMs: end - 3600000 }), { kind: 'missed', endsAt: end });
  // Windows started again since the end: the PC's own log decides, and without an answer it still says so.
  const later = { nowMs: end + 3600000, bootAtMs: end + 60000 };
  assert.equal(watch.lostRunNotice(snap, { ...later, pcWasOn: false }), null, 'the PC was off then');
  assert.deepEqual(watch.lostRunNotice(snap, { ...later, pcWasOn: true }), { kind: 'missed', endsAt: end });
  assert.deepEqual(watch.lostRunNotice(snap, later), { kind: 'missed', endsAt: end, unsure: true });
  assert.equal(watch.lostRunNotice({ ...snap, dryRun: true }, { nowMs: end + 1 }), null);
  assert.equal(watch.lostRunNotice({ ...snap, action: 'none' }, { nowMs: end + 1 }), null);
  assert.equal(watch.lostRunNotice({ ...snap, paused: true, remainingSeconds: 90 }, { nowMs: end + 9e8 }).minutes, 2);
  assert.equal(watch.lostRunNotice(null, { nowMs: end }), null);
  assert.equal(watch.lostRunNotice({ endsAt: 'x' }, { nowMs: end }), null);
  // A window reloaded during a run is not offered the run that is still going.
  const c = run(main, ['getRecoverableTimer'], { timerState: { running: true }, settingsStore: { getActiveTimer: () => snap } });
  assert.equal(c.getRecoverableTimer(), null);
});

test('6: a long warning starts the wind-down itself, once, instead of skipping it', () => {
  assert.equal(watch.windDownStartsNow('focus', 'dim', 100), true);
  assert.equal(watch.windDownStartsNow('focus', 'lastlight', 60), true);
  assert.equal(watch.windDownStartsNow('dim', 'lastlight', 60), false, 'it already ran in the dim phase');
  assert.equal(watch.windDownStartsNow('focus', 'lastlight', 0), false);
  assert.equal(watch.windDownStartsNow('lastlight', 'focus', 400), false);
});

// ---- websites ----
function blocker({ cfg, active = false, blocked = false, ok = true, state = null, phase = 'idle' }) {
  const calls = [];
  const c = run(main, ['contentBlockerScheduleActive', 'checkContentBlockerSchedules'], {
    QA_POWER_LOCK: false, INSTALLER_QA_MODE: false, mainWindow: null, timerState: { running: phase !== 'idle', phase },
    settingsStore: { getSection: () => cfg }, websitesNotChanged: kind => calls.push(`failed ${kind}`),
    contentBlocker: { DEFAULT_BLOCKLIST: ['a.com'], isAnyScheduleActive: () => active, isBlocked: () => blocked,
      blockSites: async () => { calls.push('block'); return { success: ok }; }, unblockSites: async () => { calls.push('unblock'); return { success: ok }; } }
  });
  c.contentBlockerScheduleActive = state;
  return { calls, check: async () => { c.checkContentBlockerSchedules(); await new Promise(r => setImmediate(r)); } };
}

test('7 and 8: a refused website change is said, and a block left by a crash is cleared at the next start', async () => {
  const left = blocker({ cfg: { enabled: true, schedules: [] }, blocked: true });
  await left.check(); await left.check();
  assert.deepEqual(left.calls, ['unblock']);
  const off = blocker({ cfg: { enabled: false }, blocked: true, ok: false });
  await off.check();
  assert.deepEqual(off.calls, ['unblock', 'failed unblock']);
  const clean = blocker({ cfg: { enabled: true, schedules: [] } });
  await clean.check();
  assert.deepEqual(clean.calls, [], 'nothing to undo, nothing touched');
  const refused = blocker({ cfg: { enabled: true, schedules: [1] }, active: true, ok: false });
  await refused.check();
  assert.deepEqual(refused.calls, ['block', 'failed block']);
  const switchedOff = blocker({ cfg: { enabled: false }, state: true, blocked: true });
  await switchedOff.check();
  assert.deepEqual(switchedOff.calls, ['unblock'], 'switching it off during a window unblocks');
  const said = [];
  const c = run(main, ['websiteFailureSaidAt', 'websitesNotChanged'], { writeStartupLog() {}, mainWindow: null, showNativeNotification: (_t, b) => said.push(b) });
  c.websitesNotChanged('block'); c.websitesNotChanged('block'); c.websitesNotChanged('unblock');
  assert.equal(said.length, 2);
  for (const s of said) assert.match(s, /administrator/);
  assert.match(main, /contentBlocker\.isBlocked\(\)\) \{\s*quitWebsitesAttempted = true;\s*event\.preventDefault\(\);/);
});

test('9: a crashed window is opened again, three times at most in ten minutes', () => {
  let history = [];
  const at = 1e12;
  for (let i = 0; i < 3; i++) { const r = watch.mayReload(history, at + i); assert.equal(r.allowed, true); history = [...r.recent, at + i]; }
  assert.equal(watch.mayReload(history, at + 10).allowed, false);
  assert.equal(watch.mayReload(history, at + 11 * 60000).allowed, true);
  assert.match(main, /recoverCrashedWindow\(details\);/);
});

// ---- leaving a run by accident ----
test('10: one Esc never cancels a real run with time left; the second does', () => {
  const said = [];
  const c = run(read('renderer.js'), ['ESCAPE_CONFIRM_MS', 'escapePressedAt', 'escapeMayCancel'], { state: { dryRun: false, remainingSeconds: 1800 }, notify: m => said.push(m) });
  assert.equal(c.escapeMayCancel(1e12), false);
  assert.deepEqual(said, ['Press Esc again to cancel the timer.']);
  assert.equal(c.escapeMayCancel(1e12 + 3900), true);
  assert.equal(c.escapeMayCancel(1e12 + 4000), false, 'a cancel uses the first press up');
  assert.equal(c.escapeMayCancel(1e12 + 99000), false, 'a late second press starts over');
  for (const easy of [{ dryRun: true, remainingSeconds: 1800 }, { finishing: true }, { remainingSeconds: 45 }]) {
    c.state = easy; c.escapePressedAt = 0;
    assert.equal(c.escapeMayCancel(2e12), true);
  }
});

async function quit({ active = true, dryRun = false, response = 0 } = {}) {
  const calls = [];
  const c = run(main, ['quitQuestionOpen', 'requestQuit'], {
    hasCancellableRun: () => active, timerState: { dryRun, action: 'shutdown' }, formatAction: () => 'Shutdown', mainWindow: null,
    dialog: { showMessageBox: async o => { calls.push(o.buttons[o.defaultId]); return { response }; } },
    cancelTimer: () => calls.push('cancel'), app: { quit: () => calls.push('quit') }
  });
  await c.requestQuit();
  return calls;
}
test('11: Quit asks before it ends a real run, and keeping the timer is the default', async () => {
  assert.deepEqual(await quit(), ['Keep the timer']);
  assert.deepEqual(await quit({ response: 1 }), ['Keep the timer', 'cancel', 'quit']);
  assert.deepEqual(await quit({ dryRun: true }), ['cancel', 'quit'], 'Test Mode just quits');
  assert.deepEqual(await quit({ active: false }), ['quit']);
});

test('12: the three run keys are held only while a run counts; nothing is held while idle', () => {
  const held = new Set();
  let active = false;
  const c = run(main, ['RUN_SHORTCUTS', 'syncRunShortcuts', 'registerRunShortcuts', 'registerGlobalShortcuts', 'registerWindowShortcuts', 'applyGlobalShortcuts', 'toggleMainWindow'], {
    app: { isReady: () => true }, hasCancellableRun: () => active, settingsStore: { getSection: () => c.cfg },
    globalShortcut: { register: key => { held.add(key); return true; }, isRegistered: key => held.has(key), unregister: key => held.delete(key), unregisterAll: () => held.clear() }
  });
  c.cfg = {};
  c.applyGlobalShortcuts();
  assert.deepEqual([...held], []);
  active = true; c.syncRunShortcuts();
  assert.deepEqual([...held].sort(), ['Ctrl+Shift+Space', 'Ctrl+Shift+X', 'Ctrl+Shift+Z']);
  active = false; c.syncRunShortcuts();
  assert.deepEqual([...held], []);
  c.cfg = { globalWindowShortcuts: true }; c.applyGlobalShortcuts();
  assert.deepEqual([...held].sort(), ['Ctrl+Shift+P', 'Ctrl+Shift+S', 'Ctrl+Shift+W']);
  assert.match(html, /id="chk-window-shortcuts" data-live="1"/);
});

test('13: PC-to-PC control stays off, with no card or button that could not work', () => {
  assert.match(main, /const PC_TO_PC_PAIRING = false;/);
  assert.equal((main.match(/family\.start\(/g) || []).length, 1);
  assert.match(main, /if \(PC_TO_PC_PAIRING && result\.ready\) \{\s*family\.start\(/);
  assert.match(html, /<article class="device-card" hidden id="device-card-family"/);
  assert.match(html, /<div class="set-block" hidden><h3>Other PCs at home<\/h3>/);
});

test('14: unreadable settings start in Test Mode, are kept as a copy, and are reported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-damaged-'));
  const script = `
    const Module = require('module'); const o = Module._load;
    Module._load = function (r, ...a) { return r === 'electron' ? { app: { getPath: () => ${JSON.stringify(dir)} }, safeStorage: { isEncryptionAvailable: () => false } } : o.call(this, r, ...a); };
    console.error = console.warn = () => {};
    const s = require(${JSON.stringify(path.join(root, 'settings.js'))});
    console.log(JSON.stringify([s.getSection('app').dryRun, s.getLoadProblem()]));`;
  const open = () => JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
  try {
    const [, fresh] = open();
    assert.equal(fresh, null, 'a first run is not a problem');
    const probe = execFileSync(process.execPath, ['-e', `${script}; console.log(s.getConfigPath ? s.getConfigPath() : '')`], { encoding: 'utf8' }).trim().split('\n')[1];
    const file = probe || path.join(dir, 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"app":{"dryRun":fal');
    fs.writeFileSync(file + '.bak', 'zz');
    assert.deepEqual(open(), [true, 'damaged']);
    assert.ok(fs.readdirSync(path.dirname(file)).some(f => f.includes('.corrupt-')), 'the old file is kept');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- the smaller ones ----
test('16: a paused run reminds after 15 minutes, then every hour', () => {
  const t = 1e12, min = 60000;
  assert.equal(watch.pausedReminderDue(0, 0, t), false);
  assert.equal(watch.pausedReminderDue(t, 0, t + 14 * min), false);
  assert.equal(watch.pausedReminderDue(t, 0, t + 15 * min), true);
  assert.equal(watch.pausedReminderDue(t, t + 15 * min, t + 60 * min), false);
  assert.equal(watch.pausedReminderDue(t, t + 15 * min, t + 75 * min), true);
});

test('18: a clock set back keeps the run its real length; small corrections and jumps ahead change nothing', () => {
  const t = 1e12;
  assert.equal(watch.clockBackShift(t, t + 1000), 0);
  assert.equal(watch.clockBackShift(t, t - 500), 0);
  assert.equal(watch.clockBackShift(t, t + 3600000), 0);
  assert.equal(watch.clockBackShift(t, t - 3600000 + 1000), -3600000);
  assert.equal(watch.clockBackShift(0, t), 0);
});

test('19: the ritual dims with Night Light only and leaves the rest to the countdown', () => {
  assert.doesNotMatch(main, /applyDimPhase\(0, 0/);
  const ps = [];
  const c = run(main, ['applyNightLight'], { timerState: { dryRun: false }, windDownChanges: {}, settingsStore: { getSection: () => ({ nightLightOnDim: true }) }, executePowerShell: async s => { ps.push(s); return 'NONE'; } });
  c.applyNightLight({ dryRun: true });
  assert.equal(ps.length, 0);
  c.applyNightLight({ dryRun: false }); c.applyNightLight({ dryRun: false });
  assert.equal(ps.length, 1);
});

test('20: the widget opens where it was left, while a screen still shows it', () => {
  const size = { width: 232, height: 52 }, one = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  assert.deepEqual(watch.widgetPlace({ x: 700, y: 400 }, one, size), { x: 700, y: 400 });
  assert.deepEqual(watch.widgetPlace({ x: 2500, y: 400 }, one, size), { x: 20, y: 20 }, 'that screen is gone');
  assert.deepEqual(watch.widgetPlace({ x: 2500, y: 400 }, [...one, { x: 1920, y: 0, width: 1920, height: 1040 }], size), { x: 2500, y: 400 });
  for (const bad of [null, undefined, {}, { x: 'a', y: 2 }]) assert.deepEqual(watch.widgetPlace(bad, one, size), { x: 20, y: 20 });
});

test('21: the installer says where Quit is and can try again', () => {
  const nsi = read('scripts/windows-installer.nsi');
  assert.match(nsi, /MB_RETRYCANCEL\|MB_ICONEXCLAMATION "Lights Out is still running, so \$\{ACTION_LABEL\} cannot continue yet\.[^"]*right-click the Lights Out icon next to the clock[^"]*choose Quit, then click Retry\." IDRETRY/);
  assert.match(nsi, /\$\{IfNot\} \$\{Silent\}\s*\$\{AndIf\} \$\{Cmd\}/, 'a silent run still stops at once');
});

test('22: the export says the night receipts are not in it, and no bedtime nudge while a timer runs', () => {
  assert.equal((read('renderer.js').match(/[Nn]ight receipts[^']*Proof, Full ledger/g) || []).length, 2);
  assert.match(main, /isRunActive: \(\) => isRunActive\(\) \|\| ritualMode\.getState\(\)\.active,/);
  assert.match(read('bedtimeReminder.js'), /lastReminderDate = targetKey;\s*\/\/[^\n]*\n\s*if \(isRunActive\(\)\) return;/);
});
