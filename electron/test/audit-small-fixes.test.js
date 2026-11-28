'use strict';

// 2026-11-27 audit, smaller findings: timer bounds in main, no phantom
// "cancelled" partner message, autopilot never forces, and First Light is
// never changed from a QA launch. Real main.js / autopilot.js functions run
// in a sandbox; nothing is spawned or scheduled.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const autopilotSource = fs.readFileSync(path.join(__dirname, '..', 'autopilot.js'), 'utf8');

function extractFunction(source, name) {
  const headerMatch = source.match(new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`));
  if (!headerMatch) throw new Error(`function ${name} not found`);
  const start = headerMatch.index;
  let i = start + headerMatch[0].length;
  let parenDepth = 1;
  while (parenDepth > 0 && i < source.length) {
    if (source[i] === '(') parenDepth++;
    else if (source[i] === ')') parenDepth--;
    i++;
  }
  while (i < source.length && source[i] !== '{') i++;
  i++;
  let braceDepth = 1;
  while (braceDepth > 0 && i < source.length) {
    if (source[i] === '{') braceDepth++;
    else if (source[i] === '}') braceDepth--;
    i++;
  }
  return source.slice(start, i);
}

function normalizer() {
  const context = vm.createContext({ settingsStore: { getSection: () => ({ dryRun: true }) } });
  vm.runInContext(`${extractFunction(mainSource, 'normalizeTimerOptions')}\nthis.normalize = normalizeTimerOptions;`, context);
  return context.normalize;
}

test('main bounds every start to 1 s .. 24 h, and a non-finite duration never gets through', () => {
  const normalize = normalizer();
  assert.equal(normalize({ durationSeconds: 8.7e12 }).durationSeconds, 24 * 60 * 60);
  assert.equal(normalize({ durationSeconds: Infinity }).durationSeconds, 60);
  assert.equal(normalize({ durationSeconds: 'abc' }).durationSeconds, 60);
  assert.equal(normalize({ durationSeconds: 0.2 }).durationSeconds, 1);
  assert.equal(normalize({ durationSeconds: 1800 }).durationSeconds, 1800);
  assert.equal(normalize({ minutes: 1440 }).durationSeconds, 24 * 60 * 60, 'a 24 h calendar rule still fits');
  // The bounded end time is always representable (the old failure mode).
  assert.doesNotThrow(() => new Date(Date.now() + normalize({ durationSeconds: 1e15 }).durationSeconds * 1000).toISOString());
});

function snoozer(timerState) {
  const calls = { emitted: [], accountability: [] };
  const context = vm.createContext({
    timerState,
    Date, Math, Number,
    overrideTax: { recordSnooze: () => ({ allowed: true, cost: 'free', level: 0, consequences: [] }) },
    persistActiveTimer() {},
    emitTimerUpdate: (type, data) => calls.emitted.push([type, data]),
    activeReceiptId: null,
    runReceipts: { receiptSnoozed() {} },
    sendAccountability: (...a) => calls.accountability.push(a),
    smartLights: { getConfig: () => ({ enabled: false }) },
    refreshShellSurfaces() {}, setTaskbarProgress() {}, applyTaskbarPresence() {}
  });
  vm.runInContext(`${extractFunction(mainSource, 'snoozeTimer')}\nthis.snooze = snoozeTimer;`, context);
  return { snooze: context.snooze, calls };
}

test('a snooze adds at most an hour and never pushes a run past 24 h', () => {
  const state = { running: true, paused: false, dryRun: true, totalSeconds: 600, remainingSeconds: 600, endsAt: null };
  const { snooze } = snoozer(state);
  snooze(1e12);
  assert.equal(state.remainingSeconds, 600 + 3600, 'capped at one hour');
  assert.doesNotThrow(() => new Date(state.endsAt).toISOString());

  const nearCap = { running: true, paused: false, dryRun: true, totalSeconds: 86000, remainingSeconds: 86000, endsAt: null };
  snoozer(nearCap).snooze(3600);
  assert.equal(nearCap.remainingSeconds, 86400, 'clamped to the 24 h ceiling');

  const atCap = { running: true, paused: false, dryRun: true, totalSeconds: 86400, remainingSeconds: 86400, endsAt: null };
  const r = snoozer(atCap).snooze(300);
  assert.equal(r.success, false);
  assert.equal(r.code, 'SNOOZE_LIMIT');
  assert.equal(atCap.remainingSeconds, 86400, 'nothing changed');
});

test('a cancel with no run tidies up but tells no partner it cancelled', () => {
  const fn = extractFunction(mainSource, 'cancelTimer');
  assert.match(fn, /const hadRun = hasCancellableRun\(\);/, 'reads the run state before resetting it');
  assert.ok(fn.indexOf('const hadRun = hasCancellableRun();') < fn.indexOf('timerState.running = false;'), 'before the reset');
  assert.match(fn, /if \(accountabilityEvent && hadRun\) sendAccountability\(accountabilityEvent\);/);
});

test('autopilot never inherits a saved Force setting', () => {
  const at = autopilotSource.indexOf('const result = startTimerFn({');
  assert.ok(at > 0, 'the autopilot fire call exists');
  const fire = autopilotSource.slice(at, autopilotSource.indexOf("origin: 'autopilot'", at));
  assert.match(fire, /forceShutdown: false,/);
  assert.doesNotMatch(fire, /fireSettings\.forceShutdown/);
});

test('First Light is never created, replaced or deleted from a QA or installer-verification launch', () => {
  const isolated = extractFunction(mainSource, 'firstLightHostIsolated');
  assert.match(isolated, /return QA_POWER_LOCK \|\| process\.env\.LIGHTS_OUT_INSTALLER_QA === '1';/);
  for (const channel of ['schedule-wake-alarm', 'remove-wake-alarm']) {
    const start = mainSource.indexOf(`ipcMain.handle('${channel}'`);
    const block = mainSource.slice(start, mainSource.indexOf('});', start));
    assert.match(block, /if \(firstLightHostIsolated\(\)\) return \{ \.\.\.FIRST_LIGHT_QA_REFUSAL \};/, `${channel} refuses in QA`);
    assert.ok(block.indexOf('firstLightHostIsolated()') < block.indexOf('alarm.'), `${channel}: the guard precedes the task call`);
  }
  // Reading the status stays allowed.
  const status = mainSource.slice(mainSource.indexOf("ipcMain.handle('get-wake-alarm-status'"), mainSource.indexOf("ipcMain.handle('get-wake-alarm-status'") + 120);
  assert.doesNotMatch(status, /firstLightHostIsolated/);
});
