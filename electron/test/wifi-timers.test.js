'use strict';
// Wi-Fi timers (wifiTimers.js, docs/WIFI_TIMERS_V1.md): validation, windows
// across midnight, and the engine against fake providers: blocks, restores,
// missed starts, late ends, QA launches, run/timer ownership, failures and a
// restart in the window.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const wt = require('../wifiTimers');
const { createLedger } = require('../routineLedger');
const { createLifecycle } = require('../wifiGuardLifecycle');

const A = 'AA:BB:CC:DD:EE:01';
const B = 'aa-bb-cc-dd-ee-02';
const a = 'aa:bb:cc:dd:ee:01';
const b = 'aa:bb:cc:dd:ee:02';

function timer(overrides = {}) {
  return { id: 'wifi-school', label: 'School nights', repeat: 'weekly', start: '21:00', end: '07:00',
    days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], devices: [A], ...overrides };
}
const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).getTime();

function memoryLedger() {
  let data = null;
  return { ledger: createLedger({ read: () => data, write: next => { data = structuredClone(next); return true; } }), entries: () => (data ? data.entries : []) };
}

function harness({ timers = [timer()], runTimers = true, provider = 'webhook', now, networkAllowed = true, journalWindows = [], runHeld = [], launchedAt, saved = null } = {}) {
  const clock = { now };
  const calls = [];
  const journal = { windows: journalWindows.slice(), writes: 0, fail: false,
    read() { return this.windows.slice(); },
    write(next) { if (this.fail) return false; this.writes++; this.windows = next.map(w => ({ ...w })); return true; } };
  const settings = { provider, configured: true, webhookUrl: 'http://192.168.1.2/hook', deviceMacs: [A, B], timers, runTimers };
  const provide = { block: { success: true }, unblock: { success: true } };
  const { ledger, entries } = memoryLedger();
  const engine = wt.createEngine({
    now: () => clock.now,
    getWifiGuard: () => settings,
    ledger,
    journal,
    block: async config => { calls.push({ op: 'block', macs: config.deviceMacs, provider: config.provider, journaled: journal.windows.length }); return provide.block; },
    unblock: async config => { calls.push({ op: 'unblock', macs: config.deviceMacs, provider: config.provider }); return provide.unblock; },
    networkAllowed: config => networkAllowed || wt.isLoopbackWebhook(config),
    runHeldMacs: () => new Set(runHeld),
    launchedAt: launchedAt ?? now - 10 * 60 * 1000,
    savedCheckedThrough: () => saved,
    saveCheckedThrough: () => {}
  });
  return { engine, clock, calls, journal, settings, provide, entries };
}

// ── Validation ───────────────────────────────────────────────────────────────
test('a timer across midnight is valid, and its MACs are normalised', () => {
  const checked = wt.validateTimer(timer({ devices: [A, 'AA-BB-CC-DD-EE-01', B] }));
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.timer.devices, [a, b]);
  assert.equal(wt.windowMinutes('21:00', '07:00'), 600);
});

test('every window has an end within 16 hours and lasts at least 15 minutes', () => {
  assert.match(wt.validateTimer(timer({ start: '06:00', end: '23:00' })).error, /at most 16 hours/);
  assert.match(wt.validateTimer(timer({ start: '21:00', end: '21:00' })).error, /at least 5 minutes/);
  assert.match(wt.validateTimer(timer({ start: '21:00', end: '21:04' })).error, /at least 5 minutes/);
  assert.equal(wt.validateTimer(timer({ start: '21:00', end: '21:05' })).ok, true);
  assert.equal(wt.validateTimer(timer({ start: '15:00', end: '07:00' })).ok, true);
});

test('unknown fields, bad identities, no devices and bad MACs are refused', () => {
  assert.equal(wt.validateTimer({ ...timer(), action: 'shutdown' }).ok, false);
  assert.equal(wt.validateTimer(timer({ id: 'light-x' })).ok, false);
  assert.equal(wt.validateTimer(timer({ devices: [] })).ok, false);
  assert.equal(wt.validateTimer(timer({ devices: ["'; rm -rf"] })).ok, false);
  assert.equal(wt.validateTimer(timer({ days: [] })).ok, false);
  assert.equal(wt.checkTimersForSave([timer(), timer()]).ok, false);
  assert.equal(wt.checkTimersForSave(Array.from({ length: 17 }, (_, i) => timer({ id: `wifi-${i}` }))).ok, false);
});

test('the Wi-Fi adapter provider is never used by a timer (decision 2)', () => {
  assert.match(wt.setupProblem({ provider: 'adapter', configured: true }), /not this PC/);
  assert.equal(wt.setupProblem({ provider: 'asus', configured: true }), null);
  assert.match(wt.setupProblem({ provider: 'netgear', configured: false }), /not set up/);
  assert.match(wt.setupProblem({ provider: 'tplink', configured: true }), /TP-Link/, 'TP-Link cannot confirm a block');
});

test('a window that ends at or before its start ends the next day', () => {
  const [win] = wt.windowsStartingBetween([wt.validateTimer(timer()).timer], at(2026, 12, 7, 20, 59), at(2026, 12, 7, 21, 0));
  assert.equal(win.startAt.getTime(), at(2026, 12, 7, 21, 0));
  assert.equal(win.endAt.getTime(), at(2026, 12, 8, 7, 0));
  assert.equal(win.key, 'v1:windows:local:wifi:wifi-school:2026-12-07');
});

// ── The engine ───────────────────────────────────────────────────────────────
test('a window blocks at its start, recorded before the request, and gives Wi-Fi back at its end', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0) });
  await h.engine.check();
  assert.deepEqual(h.calls, [{ op: 'block', macs: [a], provider: 'webhook', journaled: 1 }]);
  assert.equal(h.entries()[0].status, 'wifi_blocked');
  assert.deepEqual([...h.engine.heldMacs()], [a]);
  h.clock.now = at(2026, 12, 8, 7, 0);
  await h.engine.check();
  assert.deepEqual(h.calls[1], { op: 'unblock', macs: [a], provider: 'webhook' });
  assert.equal(h.journal.windows.length, 0);
  assert.equal(h.entries()[0].status, 'wifi_restored');
});

test('a start the PC slept through blocks on wake for the rest of the window (decision 3, 11.9)', async () => {
  const h = harness({ now: at(2026, 12, 7, 20, 59) });
  await h.engine.check();
  h.clock.now = at(2026, 12, 7, 23, 0);
  await h.engine.check();
  assert.deepEqual(h.calls, [{ op: 'block', macs: [a], provider: 'webhook', journaled: 1 }]);
  assert.equal(h.entries()[0].status, 'wifi_blocked');
  assert.equal(h.entries()[0].reason, 'started-late-on-wake');
  // Only the rest of that window: the record still ends at 07:00.
  assert.equal(h.journal.windows[0].endsAt, new Date(at(2026, 12, 8, 7, 0)).toISOString());
  h.clock.now = at(2026, 12, 8, 7, 0);
  await h.engine.check();
  assert.deepEqual(h.calls[1], { op: 'unblock', macs: [a], provider: 'webhook' });
  assert.equal(h.journal.windows.length, 0);
});

test('a start while Lights Out was closed blocks at launch, marked started late', async () => {
  // The last run's checks reached 20:00; Lights Out started again at 21:02.
  const h = harness({ now: at(2026, 12, 7, 21, 2), launchedAt: at(2026, 12, 7, 21, 2), saved: at(2026, 12, 7, 20, 0) });
  await h.engine.check();
  assert.deepEqual(h.calls.map(c => c.op), ['block']);
  assert.equal(h.entries()[0].status, 'wifi_blocked');
  assert.equal(h.entries()[0].reason, 'started-late-on-wake');
});

test('a window that ended while the PC slept is missed, never blocked after its end', async () => {
  const h = harness({ now: at(2026, 12, 7, 20, 59) });
  await h.engine.check();
  h.clock.now = at(2026, 12, 8, 7, 30);
  await h.engine.check();
  assert.deepEqual(h.calls, []);
  assert.equal(h.entries()[0].status, 'missed');
  assert.equal(h.entries()[0].reason, 'missed-late');
});

test('a late start with under 5 minutes of the window left is missed', async () => {
  const h = harness({ now: at(2026, 12, 7, 20, 59) });
  await h.engine.check();
  h.clock.now = at(2026, 12, 8, 6, 56);
  await h.engine.check();
  assert.deepEqual(h.calls, []);
  assert.equal(h.entries()[0].status, 'missed');
  // At 06:55 exactly five minutes are left: that still blocks.
  const h2 = harness({ now: at(2026, 12, 7, 20, 59) });
  await h2.engine.check();
  h2.clock.now = at(2026, 12, 8, 6, 55);
  await h2.engine.check();
  assert.equal(h2.entries()[0].status, 'wifi_blocked');
});

test('a late start in a QA launch still sends nothing', async () => {
  const h = harness({ now: at(2026, 12, 7, 20, 59), networkAllowed: false });
  await h.engine.check();
  h.clock.now = at(2026, 12, 7, 23, 0);
  await h.engine.check();
  assert.deepEqual(h.calls, []);
  assert.equal(h.entries()[0].status, 'blocked');
  assert.equal(h.entries()[0].reason, 'qa-launch');
});

test('an end the PC was off for is restored at the next check, marked late (decision 4)', async () => {
  const window = { key: 'v1:windows:local:wifi:wifi-school:2026-12-07', timerId: 'wifi-school', label: 'School nights', provider: 'webhook',
    macs: [a], endsAt: new Date(at(2026, 12, 8, 7, 0)).toISOString(), restoreFailed: false };
  const h = harness({ now: at(2026, 12, 8, 9, 0), journalWindows: [window] });
  await h.engine.check();
  assert.deepEqual(h.calls, [{ op: 'unblock', macs: [a], provider: 'webhook' }]);
  assert.equal(h.journal.windows.length, 0);
});

test('a restart inside the window keeps the block and restores at the end', async () => {
  const first = harness({ now: at(2026, 12, 7, 21, 0) });
  await first.engine.check();
  const second = harness({ now: at(2026, 12, 7, 23, 0), journalWindows: first.journal.windows });
  await second.engine.check();
  assert.deepEqual(second.calls, []);
  assert.deepEqual([...second.engine.heldMacs()], [a]);
  second.clock.now = at(2026, 12, 8, 7, 1);
  await second.engine.check();
  assert.deepEqual(second.calls, [{ op: 'unblock', macs: [a], provider: 'webhook' }]);
});

test('ends happen even while Run Wi-Fi timers is off; starts do not', async () => {
  const window = { key: 'v1:windows:local:wifi:wifi-school:2026-12-07', timerId: 'wifi-school', label: 'School nights', provider: 'webhook',
    macs: [a], endsAt: new Date(at(2026, 12, 8, 7, 0)).toISOString() };
  const h = harness({ now: at(2026, 12, 8, 7, 0), runTimers: false, journalWindows: [window] });
  await h.engine.check();
  assert.deepEqual(h.calls.map(c => c.op), ['unblock']);
  h.clock.now = at(2026, 12, 8, 21, 0);
  await h.engine.check();
  assert.deepEqual(h.calls.map(c => c.op), ['unblock']);
});

test('a QA launch never changes the network: the start is recorded blocked', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0), networkAllowed: false });
  await h.engine.check();
  assert.deepEqual(h.calls, []);
  assert.equal(h.entries()[0].status, 'blocked');
  assert.equal(h.entries()[0].reason, 'qa-launch');
  assert.equal(h.journal.windows.length, 0);
});

test('a QA launch reaches only a loopback webhook, never a router or a LAN webhook', async () => {
  assert.equal(wt.isLoopbackWebhook({ provider: 'webhook', webhookUrl: 'http://127.0.0.1:5000/hook' }), true);
  assert.equal(wt.isLoopbackWebhook({ provider: 'webhook', webhookUrl: 'http://[::1]:5000/hook' }), true);
  assert.equal(wt.isLoopbackWebhook({ provider: 'webhook', webhookUrl: 'http://192.168.1.2/hook' }), false);
  assert.equal(wt.isLoopbackWebhook({ provider: 'webhook', webhookUrl: 'http://127.0.0.1.evil.example/hook' }), false);
  assert.equal(wt.isLoopbackWebhook({ provider: 'tplink', routerIp: '127.0.0.1', webhookUrl: 'http://127.0.0.1/' }), false);
  const h = harness({ now: at(2026, 12, 7, 21, 0), networkAllowed: false });
  h.settings.webhookUrl = 'http://127.0.0.1:5000/hook';
  await h.engine.check();
  assert.deepEqual(h.calls.map(c => c.op), ['block']);
});

test('the adapter provider is refused at the start and nothing is sent', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0), provider: 'adapter' });
  await h.engine.check();
  assert.deepEqual(h.calls, []);
  assert.equal(h.entries()[0].status, 'failed');
});

test('no recovery record, no request', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0) });
  h.journal.fail = true;
  await h.engine.check();
  assert.deepEqual(h.calls, []);
  assert.equal(h.entries()[0].status, 'failed');
});

test('a timer end leaves a device a run is blocking alone', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0), timers: [timer({ devices: [A, B] })] });
  await h.engine.check();
  h.clock.now = at(2026, 12, 8, 7, 0);
  // The same record, with a run now holding B.
  const h2 = harness({ now: h.clock.now, journalWindows: h.journal.windows, runHeld: [b] });
  await h2.engine.check();
  assert.deepEqual(h2.calls, [{ op: 'unblock', macs: [a], provider: 'webhook' }]);
});

test('a device a run already blocks is owned by the timer but not sent again', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0), timers: [timer({ devices: [A, B] })], runHeld: [b] });
  await h.engine.check();
  assert.deepEqual(h.calls, [{ op: 'block', macs: [a], provider: 'webhook', journaled: 1 }]);
  assert.deepEqual([...h.engine.heldMacs()].sort(), [a, b]);
});

test('two overlapping timers share a device: it comes back only when both have ended', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0), timers: [
    timer({ id: 'wifi-one', start: '21:00', end: '23:00', devices: [A] }),
    timer({ id: 'wifi-two', start: '21:00', end: '07:00', devices: [A, B] })
  ] });
  await h.engine.check();
  assert.deepEqual(h.calls.filter(c => c.op === 'block').map(c => c.macs), [[a], [b]]);
  h.clock.now = at(2026, 12, 7, 23, 0);
  await h.engine.check();
  assert.equal(h.calls.filter(c => c.op === 'unblock').length, 0, 'wifi-two still holds A');
  h.clock.now = at(2026, 12, 8, 7, 0);
  await h.engine.check();
  assert.deepEqual(h.calls.filter(c => c.op === 'unblock').map(c => c.macs), [[a, b]]);
});

test('a failed block is compensated at once', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0) });
  h.provide.block = { success: false };
  await h.engine.check();
  assert.deepEqual(h.calls.map(c => c.op), ['block', 'unblock']);
  assert.equal(h.journal.windows.length, 0);
  assert.equal(h.entries()[0].status, 'failed');
});

test('a block refused before any change needs no compensation', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0) });
  h.provide.block = { success: false, mutationAttempted: false };
  await h.engine.check();
  assert.deepEqual(h.calls.map(c => c.op), ['block']);
  assert.equal(h.journal.windows.length, 0);
});

test('a failed restore stays recorded and is tried again every check', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0) });
  await h.engine.check();
  h.provide.unblock = { success: false };
  h.clock.now = at(2026, 12, 8, 7, 0);
  await h.engine.check();
  assert.equal(h.journal.windows.length, 1);
  assert.equal(h.journal.windows[0].restoreFailed, true);
  assert.equal(h.entries()[0].reason, 'restore-failed');
  h.provide.unblock = { success: true };
  h.clock.now = at(2026, 12, 8, 7, 1);
  await h.engine.check();
  assert.equal(h.journal.windows.length, 0);
  assert.equal(h.entries()[0].status, 'wifi_restored');
});

test('Restore internet ends every window now', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0) });
  await h.engine.check();
  const result = await h.engine.restoreAll({ why: 'restored-by-user' });
  assert.equal(result.success, true);
  assert.equal(h.entries()[0].reason, 'restored-by-user');
  assert.equal(h.engine.held().length, 0);
});

test('each start is claimed once: a second check in the same minute sends nothing', async () => {
  const h = harness({ now: at(2026, 12, 7, 21, 0) });
  await h.engine.check();
  await h.engine.check();
  assert.equal(h.calls.length, 1);
});

// ── The recovery record holds no credential ──────────────────────────────────
test('the recovery record keeps only the timer, provider, devices and end', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'wifi-timers-'));
  const journal = wt.createFileJournal({ getFilePath: () => path.join(dir, 'wifi-timer-recovery.json') });
  assert.equal(journal.write([{ key: 'v1:windows:local:wifi:wifi-x:2026-12-07', timerId: 'wifi-x', label: 'X', provider: 'tplink',
    macs: [A], endsAt: '2026-12-08T07:00:00.000Z', routerPass: 'secret', webhookUrl: 'http://x' }]), true);
  const text = fs.readFileSync(path.join(dir, 'wifi-timer-recovery.json'), 'utf8');
  assert.doesNotMatch(text, /secret|http:\/\/x/);
  assert.equal(journal.read()[0].macs[0], a);
  // An adapter window is never read back (a timer never uses the adapter).
  journal.write([{ key: 'v1:windows:local:wifi:wifi-x:2026-12-07', provider: 'adapter', macs: [A], endsAt: '2026-12-08T07:00:00.000Z' }]);
  assert.deepEqual(journal.read(), []);
});

// ── The ledger and the run's lifecycle ──────────────────────────────────────
test('a Wi-Fi occurrence interrupted by a restart says Wi-Fi still comes back', () => {
  const { ledger, entries } = memoryLedger();
  ledger.claimOccurrence({ occurrenceKey: 'v1:windows:local:wifi:wifi-x:2026-12-07', routineId: 'wifi-x', name: 'X',
    scheduledFor: 'x', actions: [{ id: 'wifi', type: 'wifi.block' }] });
  assert.throws(() => ledger.claimOccurrence({ occurrenceKey: 'v1:windows:local:lights:x:2026-12-07' }));
  ledger.interruptPending();
  assert.equal(entries()[0].status, 'interrupted');
  assert.equal(entries()[0].reason, 'app-restarted-before-wifi');
});

test('the run lifecycle reports the devices it holds', async () => {
  const life = createLifecycle({ block: async () => ({ success: true }), unblock: async () => ({ success: true }) });
  const session = life.begin();
  await life.block(session, { provider: 'webhook', deviceMacs: [A] });
  assert.deepEqual(life.heldConfigs().map(c => c.deviceMacs), [[A]]);
  await life.finish(session, { reason: 'complete' });
  assert.deepEqual(life.heldConfigs(), []);
});

// ── main.js wiring (source contract) ─────────────────────────────────────────
test('main.js: a run never restores a timer device, and settings saves never change timers', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(src, /unblock: config => \{\s*const remaining = withoutTimerDevices\(config\);/);
  assert.match(src, /const runConfig = withoutTimerDevices\(wifiConfig\);/);
  assert.match(src, /ipcMain\.handle\('save-wifi-guard-settings'[\s\S]{0,200}timers: _timers, runTimers: _runTimers/);
  assert.match(src, /Imported Wi-Fi timers come in checked, with Run Wi-Fi timers off\.\s*const timerImport = \{ runTimers: false \};/);
  assert.match(src, /networkAllowed: config => !\(QA_POWER_LOCK \|\| INSTALLER_QA_MODE\) \|\| wifiTimers\.isLoopbackWebhook\(config\)/);
  assert.match(src, /setInterval\(checkWifiTimers, 60000\)/);
  // Quitting keeps a timer's block (decisions 1 and 4): the next launch restores it.
  const quit = src.slice(src.indexOf("app.on('before-quit'"));
  assert.doesNotMatch(quit.slice(0, 3000), /wifiTimerEngine/);
});

// ── By device (per-device off-times) ────────────────────────────────────────
test('device names: display only, cleaned, kept only for Wi-Fi Guard devices', () => {
  const W = require('../wifiTimers');
  const names = W.validateDeviceNames({ 'AA-BB-CC-DD-EE-01': '  Sam’s   tablet ', 'aa:bb:cc:dd:ee:02': 'Gone', 'nonsense': 'x', 'aa:bb:cc:dd:ee:03': 42 },
    ['aa:bb:cc:dd:ee:01', 'AA:BB:CC:DD:EE:03']);
  assert.deepEqual(names, { 'aa:bb:cc:dd:ee:01': 'Sam’s tablet' });
  assert.equal(W.validateDeviceNames({ 'aa:bb:cc:dd:ee:01': 'x'.repeat(80) }, ['aa:bb:cc:dd:ee:01'])['aa:bb:cc:dd:ee:01'].length, W.MAX_DEVICE_NAME_LENGTH);
  assert.deepEqual(W.validateDeviceNames(null, ['aa:bb:cc:dd:ee:01']), {});
});

test('by device: each device lists the timers that block it', () => {
  const M = require('../renderer-wifi-timers.js');
  const timers = [
    { id: 'wifi-a', label: 'School nights', devices: ['aa:bb:cc:dd:ee:01', 'aa:bb:cc:dd:ee:02'] },
    { id: 'wifi-b', label: 'Tablet', devices: ['aa:bb:cc:dd:ee:01'] }
  ];
  const rows = M.byDevice(['aa:bb:cc:dd:ee:01', 'aa:bb:cc:dd:ee:02', 'aa:bb:cc:dd:ee:03'], timers, { 'aa:bb:cc:dd:ee:01': 'Sam' });
  assert.deepEqual(rows.map(r => [r.mac.slice(-2), r.name, r.timers.map(t => t.id)]),
    [['01', 'Sam', ['wifi-a', 'wifi-b']], ['02', '', ['wifi-a']], ['03', '', []]]);
  assert.equal(M.deviceTimerLabel('Sam', 'aa:bb:cc:dd:ee:01'), 'Sam off-times');
  assert.equal(M.deviceTimerLabel('', 'aa:bb:cc:dd:ee:01'), 'AA:BB:CC:DD:EE:01 off-times');
});

test('device names save through a primary-window handler that never touches the network', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'main.js'), 'utf8');
  const at = src.indexOf("ipcMain.handle('save-wifi-device-names'");
  assert.ok(at > 0);
  const body = src.slice(at, src.indexOf('\n});', at));
  assert.match(body, /fromPrimaryWindow\(event\)/);
  assert.match(body, /wifiTimers\.validateDeviceNames\(names, config\.deviceMacs/);
  assert.doesNotMatch(body, /block|unblock|wifiGuard\.|wifiTimerEngine/);
});
