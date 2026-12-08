'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../busyGuard');

const reading = (o = {}) => ({ rxPerSec: 0, txPerSec: 0, cpu: 5, state: 1, ...o });
const noSleep = async () => true;

test('a download, an upload, a game or a busy CPU counts as busy', () => {
  assert.equal(B.busyReason(reading({ rxPerSec: 2e6 })), 'a download is running');
  assert.equal(B.busyReason(reading({ txPerSec: 1e6 })), 'an upload is running');
  assert.equal(B.busyReason(reading({ state: 3 })), 'a full-screen game is running');
  assert.equal(B.busyReason(reading({ state: 4 })), 'a presentation is running');
  assert.equal(B.busyReason(reading({ cpu: 85 })), 'the PC is working hard');
  assert.equal(B.busyReason(reading()), null);
  assert.equal(B.busyReason(reading({ state: 3 }), { ignoreFullScreen: true }), null);
});

test('an unreadable reading is never busy (no holding a run on a guess)', () => {
  assert.equal(B.busyReason(null), null);
  assert.equal(B.parseReading('nothing here'), null);
  assert.deepEqual(B.parseReading('LO_BUSY:1024,0,12.5,1'), { rxPerSec: 1024, txPerSec: 0, cpu: 12.5, state: 1 });
});

test('not busy: no wait at all', async () => {
  const out = await B.waitWhileBusy({ check: async () => null, sleep: noSleep });
  assert.deepEqual(out, { waits: 0, plannedMs: 0, reasons: [], gaveUp: false, aborted: false });
});

test('busy twice, then free: waits two checks and records why', async () => {
  const answers = ['a download is running', 'a download is running', null];
  const seen = [];
  const out = await B.waitWhileBusy({ check: async () => answers.shift(), sleep: noSleep, onWait: w => seen.push(w.reason) });
  assert.equal(out.waits, 2);
  assert.equal(out.plannedMs, 2 * B.CHECK_EVERY_MS);
  assert.deepEqual(out.reasons, ['a download is running']);
  assert.equal(seen.length, 2);
  assert.equal(out.gaveUp, false);
});

test('never waits past the limit, then goes ahead', async () => {
  const out = await B.waitWhileBusy({ check: async () => 'the PC is working hard', maxMinutes: 15, sleep: noSleep });
  assert.equal(out.waits, 3);
  assert.equal(out.plannedMs, 15 * 60 * 1000);
  assert.equal(out.gaveUp, true);
});

test('cancel during the wait stops it at once', async () => {
  const controller = new AbortController();
  const pending = B.waitWhileBusy({ check: async () => 'a download is running', signal: controller.signal, everyMs: 60000 });
  setTimeout(() => controller.abort(), 20);
  const out = await pending;
  assert.equal(out.aborted, true);
});

test('a check that throws counts as not busy', async () => {
  const out = await B.waitWhileBusy({ check: async () => { throw new Error('no counters'); }, sleep: noSleep });
  assert.equal(out.waits, 0);
});

test('settings: off by default, limit only from the offered choices', () => {
  assert.deepEqual(B.normalizeSettings({}), { enabled: false, maxMinutes: 60 });
  assert.deepEqual(B.normalizeSettings({ busyGuard: true, busyGuardMaxMinutes: 120 }), { enabled: true, maxMinutes: 120 });
  assert.equal(B.normalizeSettings({ busyGuard: true, busyGuardMaxMinutes: 9999 }).maxMinutes, 60);
  assert.equal(B.normalizeSettings({ busyGuard: 'yes' }).enabled, false);
});

test('main: only real runs with a PC action, never Test Mode or QA, deadline shifts by the wait', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /busySettings\.enabled && !completionOptions\.dryRun && !noPcAction && process\.platform === 'win32' && !QA_POWER_LOCK && !INSTALLER_QA_MODE/);
  assert.match(main, /completionOptions\.endsAt = new Date\(endsAtMs \+ waited\.plannedMs\)\.toISOString\(\)/);
  assert.match(main, /recordProofEvent\(\{ kind: 'power\.waited'/);
  const settings = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
  assert.match(settings, /busyGuard: false,/);
  // The read is read-only: no Set-, Stop-, Remove- or shutdown in the command.
  assert.doesNotMatch(B.READ_COMMAND, /\b(Set-|Stop-|Remove-|Disable-|shutdown)/i);
});
