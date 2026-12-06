'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const model = require('../routineModel'), { createLedger } = require('../routineLedger');
const source = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
const check = source.match(/async function checkCalendarAutoStart\(\) \{[\s\S]*?\n\}/)[0];
const now = Date.UTC(2026, 9, 19, 22), startAt = new Date(now - 1000);
const plan = model.fromWindowsRule({ id: 'night', label: 'Night', time: '22:00', days: ['mon'], durationMinutes: 10, action: 'sleep' });
function setup(options = {}) {
  const disk = options.disk || { value: null }, starts = [], calendar = { enabled: true, autoStartFromEvents: true, ...options.calendar };
  const ledger = createLedger({ read: () => disk.value, write: data => { if (options.failWrite) return false; disk.value = structuredClone(data); return true; } });
  const Clock = class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } };
  const event = { uid: 'local', source: 'builtin', start: startAt.toISOString(), end: new Date(now + 600000).toISOString(),
    action: 'sleep', routinePlan: options.plan || plan, profileId: options.profileId || null };
  const sandbox = { Date: Clock, String, Set, Boolean, Math, calendarAutoStartBusy: false, calendarStartedOccurrences: new Set(),
    calendarCheckedThrough: options.checkedThrough ?? null, CALENDAR_START_MAX_LATENESS_MS: 5 * 60 * 1000,
    CALENDAR_MISSED_LOOKBACK_MS: 24 * 3600 * 1000, calendarLaunchedAt: options.launchedAt ?? now - 3600000,
    notifyRoutineOutcome: () => { sandbox.notified = (sandbox.notified || 0) + 1; },
    routineModel: model, routineLedger: ledger, settingsStore: { getSection: name => name === 'calendar' ? calendar : { dryRun: true },
      updateSection: (_, patch) => Object.assign(calendar, patch) },
    isRunActive: () => !!options.busy || sandbox.timerState.running, calProviders: { fetchAllEvents: async () => options.events || [event], eventTimeIsTrusted: require('../calendarProviders').eventTimeIsTrusted }, isBedtimeEvent: () => true,
    profiles: { getById: () => null }, timerState: { running: false }, activeReceiptId: 'run-1',
    startTimer: input => { assert.equal(disk.value.entries.at(-1).status, 'claimed', 'must persist BEFORE dispatch'); starts.push(input); sandbox.timerState.running = true; return { success: true }; },
    showNativeNotification() {}, getEventTitle: () => 'Night' };
  vm.runInNewContext(check + ';globalThis.check=checkCalendarAutoStart;', sandbox);
  return { disk, starts, sandbox, ledger, event };
}
test('v1 actual main dispatcher claims before existing timer start and cannot replay after restart/edit', async () => {
  const first = setup(); await first.sandbox.check(); assert.equal(first.starts.length, 1);
  assert.equal(first.starts[0].dryRun, true); assert.equal(first.starts[0].forceShutdown, false);
  assert.equal(first.ledger.list()[0].timerReceiptId, 'run-1');
  const edited = structuredClone(plan); edited.schedule.time = '23:00';
  const next = setup({ disk: first.disk, plan: edited }); await next.sandbox.check(); assert.equal(next.starts.length, 0);
});
test('v1 storage failure prevents any timer start', async () => {
  const r = setup({ failWrite: true }); await r.sandbox.check(); assert.equal(r.starts.length, 0); assert.equal(r.disk.value, null);
});
test('busy and removed-profile occurrences are visibly skipped, never substituted', async () => {
  for (const options of [{ busy: true }, { profileId: 'deleted' }]) {
    const r = setup(options); await r.sandbox.check(); assert.equal(r.starts.length, 0);
    assert.equal(r.ledger.list()[0].status, 'skipped'); await r.sandbox.check(); assert.equal(r.ledger.list().length, 1);
  }
});
test('foreign owner and unsupported adapter cannot dispatch on this PC', async () => {
  const phone = model.fromPhoneRoutine({ id: 'phone', name: 'Phone', seconds: 60, targets: [] });
  const r = setup({ plan: phone }); await r.sandbox.check(); assert.equal(r.starts.length, 0); assert.equal(r.disk.value, null);
});
test('legacy consumed occurrence keys remain honored after the model upgrade', async () => {
  const r = setup({ calendar: { lastStartedOccurrences: ['local@' + startAt.toISOString()] } });
  await r.sandbox.check(); assert.equal(r.starts.length, 0); assert.equal(r.disk.value, null);
});

// Every rule due in a check is handled, and no due rule vanishes without a
// trace: one the PC slept through, or one due while Lights Out was closed, is
// recorded as missed (never started late).
const late = model.fromWindowsRule({ id: 'late', label: 'Late', time: '22:00', days: ['mon'], durationMinutes: 10, action: 'shutdown' });
const third = model.fromWindowsRule({ id: 'third', label: 'Third', time: '22:00', days: ['mon'], durationMinutes: 10, action: 'sleep' });
const due = (routinePlan, startMs) => ({ uid: routinePlan.id, source: 'builtin', start: new Date(startMs).toISOString(),
  end: new Date(now + 600000).toISOString(), action: 'sleep', routinePlan, profileId: null });
const byName = r => Object.fromEntries(r.ledger.list().map(e => [e.name, e]));

test('two rules due in the same check: the first starts, the second is recorded skipped (a timer was running)', async () => {
  const r = setup({ events: [due(plan, now - 1000), due(late, now - 1000)] });
  await r.sandbox.check();
  assert.equal(r.starts.length, 1);
  const entries = byName(r);
  assert.equal(entries.Night.status, 'running');
  assert.deepEqual([entries.Late.status, entries.Late.reason], ['skipped', 'timer-active']);
  assert.ok(r.sandbox.notified >= 1, 'an open Schedule page is told');
});

test('a rule the PC slept through is recorded missed and never started', async () => {
  // Launched 4 h ago; the PC slept from 3 h ago until now.
  const r = setup({ checkedThrough: now - 3 * 3600000, launchedAt: now - 4 * 3600000, events: [due(plan, now - 2 * 3600000)] });
  await r.sandbox.check();
  assert.equal(r.starts.length, 0);
  assert.deepEqual([byName(r).Night.status, byName(r).Night.reason], ['missed', 'missed-late']);
  await r.sandbox.check();
  assert.equal(r.ledger.list().length, 1, 'recorded once');
  assert.equal(r.sandbox.calendarCheckedThrough, now);
});

test('after a launch, rules due while Lights Out was closed are missed; one due in the launch minute starts', async () => {
  // The last run's checks reached 3 h ago; this launch began 30 s ago.
  const r = setup({ checkedThrough: now - 3 * 3600000, launchedAt: now - 30000,
    events: [due(plan, now - 2 * 3600000), due(third, now - 3 * 60000), due(late, now - 50000)] });
  await r.sandbox.check();
  const entries = byName(r);
  assert.deepEqual([entries.Night.status, entries.Night.reason], ['missed', 'missed-not-running']);
  assert.deepEqual([entries.Third.status, entries.Third.reason], ['missed', 'missed-not-running'], 'under 5 minutes late but before the launch');
  assert.equal(r.starts.length, 1);
  assert.equal(entries.Late.status, 'running');
});

test('a history write that fails starts nothing and holds the watermark at that rule; the next check handles it', async () => {
  const options = { failWrite: true };
  const r = setup(options);
  await r.sandbox.check();
  assert.equal(r.starts.length, 0);
  assert.equal(r.sandbox.calendarCheckedThrough, startAt.getTime() - 1, 'not moved past the rule');
  options.failWrite = false;
  await r.sandbox.check();
  assert.equal(r.starts.length, 1);
  assert.equal(r.sandbox.calendarCheckedThrough, now);
});

test('while Auto-start is off, the watermark keeps up, so turning it on catches nothing up', async () => {
  const r = setup({ checkedThrough: now - 3 * 3600000, calendar: { autoStartFromEvents: false }, events: [due(plan, now - 2 * 3600000)] });
  await r.sandbox.check();
  assert.equal(r.sandbox.calendarCheckedThrough, now);
  r.sandbox.settingsStore.getSection('calendar').autoStartFromEvents = true;
  await r.sandbox.check();
  assert.equal(r.ledger.list().length, 0);
  assert.equal(r.starts.length, 0);
});


test('an open Schedule page is told when main records a timer-rule outcome, in plain words', () => {
  const preload = fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8');
  const calendarUi = fs.readFileSync(path.join(__dirname, '../renderer-calendar.js'), 'utf8');
  assert.match(source, /mainWindow\.webContents\.send\('routine-outcome'\)/);
  assert.match(preload, /onRoutineOutcome: \(cb\) => ipcRenderer\.on\('routine-outcome', \(\) => cb\(\)\),/);
  assert.match(calendarUi, /api\.onRoutineOutcome\(\(\) => \{\s*api\.getCalendarSettings\(\)\.then\(cal => \{ if \(cal\) renderRoutineOutcomes\(cal\.routineOutcomes \|\| \[\]\); \}\)/);
  for (const code of ['timer-active', 'routine-unavailable', 'missed-late', 'missed-not-running']) {
    assert.ok(calendarUi.includes(`'${code}': '`), `${code} has plain words`);
  }
  // Saved only while Auto-start is on; null (nothing to catch up) while it is off.
  assert.match(source, /scheduleWatermark\.set\('timer', cal\.enabled && cal\.autoStartFromEvents \? calendarCheckedThrough : null\);/);
  assert.match(source, /setInterval\(runScheduleCheck, 60000\);/);
});
