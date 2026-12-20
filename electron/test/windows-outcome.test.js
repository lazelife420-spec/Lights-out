'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const w = require('../windowsOutcome');

const T = iso => new Date(iso).getTime();
const ev = (id, provider, iso, recordId, data = []) => ({ id, provider, at: T(iso), recordId, data });
const shutdownReceipt = (extra = {}) => ({
  id: 'r_1', dryRun: false, action: 'shutdown', result: 'command_returned_success',
  powerEvidence: { version: 1, systemOutcome: 'unverified', events: [{ state: 'action_requested', at: '2026-12-16T09:00:32.900Z' }] },
  ...extra
});
const NOW = T('2026-12-17T07:00:00Z');
const OLDEST = T('2026-11-20T19:54:54Z');

test('a clean shutdown (1074 shutdown.exe, then 6006, then a boot) is verified with record ids', () => {
  const events = [
    ev(1074, 'User32', '2026-12-16T09:00:33.226Z', 146316, [{ name: 'param1', value: 'C:\\Windows\\System32\\shutdown.exe (PC)' }, { name: 'param5', value: 'power off' }]),
    ev(6006, 'EventLog', '2026-12-16T09:00:36.761Z', 146318),
    ev(6005, 'EventLog', '2026-12-16T16:22:06.893Z', 146327)
  ];
  const r = w.classify(shutdownReceipt(), events, { oldestEventMs: OLDEST, nowMs: NOW });
  assert.equal(r.outcome, 'verified');
  assert.deepEqual(r.check.events.map(e => e.recordId), [146316, 146318, 146327]);
  assert.equal(r.check.final, true);
});

test('a 1074 without the log stopping is not verified', () => {
  const events = [ev(1074, 'User32', '2026-12-16T09:00:33Z', 1, [{ name: 'param1', value: 'shutdown.exe' }])];
  assert.notEqual(w.classify(shutdownReceipt(), events, { oldestEventMs: OLDEST, nowMs: NOW }).outcome, 'verified');
});

test('a run older than the Windows log is not checkable', () => {
  const r = w.classify(shutdownReceipt(), [], { oldestEventMs: T('2026-12-17T00:00:00Z'), nowMs: NOW });
  assert.equal(r.outcome, 'not_checkable');
});

test('the PC going off without a clean shutdown (6008 at the next boot, nothing in between)', () => {
  const events = [
    ev(7040, 'Service Control Manager', '2026-12-16T08:26:06Z', 10),
    ev(6005, 'EventLog', '2026-12-16T15:55:40Z', 20),
    ev(6008, 'EventLog', '2026-12-16T15:55:40Z', 21)
  ];
  assert.equal(w.classify(shutdownReceipt(), events, { oldestEventMs: OLDEST, nowMs: NOW }).outcome, 'unexpected_shutdown');
});

test('no shutdown event while Windows kept logging means it did not happen', () => {
  const events = [ev(7040, 'Service Control Manager', '2026-12-16T09:20:00Z', 30)];
  assert.equal(w.classify(shutdownReceipt(), events, { oldestEventMs: OLDEST, nowMs: NOW }).outcome, 'did_not_happen');
});

test('sleep is verified by Kernel-Power 42; lock is never checkable', () => {
  const sleep = shutdownReceipt({ action: 'sleep' });
  assert.equal(w.classify(sleep, [ev(42, 'Microsoft-Windows-Kernel-Power', '2026-12-16T09:00:40Z', 5)], { oldestEventMs: OLDEST, nowMs: NOW }).outcome, 'verified');
  assert.equal(w.classify(shutdownReceipt({ action: 'lock' }), [], { oldestEventMs: OLDEST, nowMs: NOW }).outcome, 'not_checkable');
});

test('nothing yet and too soon stays unverified and is tried again', () => {
  const recent = shutdownReceipt({ powerEvidence: { events: [{ state: 'action_requested', at: '2026-12-17T06:00:00Z' }] } });
  const r = w.classify(recent, [], { oldestEventMs: OLDEST, nowMs: NOW });
  assert.equal(r.outcome, 'unverified');
  assert.equal(r.check.final, false);
});

test('only real, dispatched, unanswered runs are candidates', () => {
  assert.equal(w.needsCheck(shutdownReceipt(), NOW), true);
  assert.equal(w.needsCheck(shutdownReceipt({ dryRun: true }), NOW), false, 'Test Mode');
  assert.equal(w.needsCheck(shutdownReceipt({ result: 'cancelled' }), NOW), false);
  assert.equal(w.needsCheck(shutdownReceipt({ reconstructed: true }), NOW), false);
  assert.equal(w.needsCheck(shutdownReceipt({ powerEvidence: { systemOutcome: 'verified', events: [] } }), NOW), false);
  assert.equal(w.needsCheck({ dryRun: false, action: 'shutdown', result: 'power_executed', endedAt: '2026-09-21T09:03:25.855Z' }, NOW), true, 'legacy receipts are checked too');
});

test('wevtutil XML is parsed, including named Data fields', () => {
  const xml = `<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='User32' Guid='{x}' EventSourceName='User32'/><EventID Qualifiers='32768'>1074</EventID><TimeCreated SystemTime='2026-12-16T09:00:33.2264830Z'/><EventRecordID>146316</EventRecordID></System><EventData><Data Name='param1'>C:\\Windows\\System32\\shutdown.exe (PC)</Data><Data Name='param5'>power off</Data><Data Name='param6'/></EventData></Event>
<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='EventLog'/><EventID Qualifiers='32768'>6006</EventID><TimeCreated SystemTime='2026-12-16T09:00:36.761Z'/><EventRecordID>146318</EventRecordID></System></Event>`;
  const events = w.parseEventsXml(xml);
  assert.equal(events.length, 2);
  assert.equal(events[0].id, 1074);
  assert.equal(events[0].provider, 'User32');
  assert.equal(events[0].recordId, 146316);
  assert.match(events[0].data.find(d => d.name === 'param1').value, /shutdown\.exe/);
});

test('verifyReceipts reports the log as unavailable without guessing', async () => {
  const applied = [];
  const r = await w.verifyReceipts([shutdownReceipt()], { nowMs: NOW, readLog: () => null, apply: (...a) => applied.push(a) });
  assert.equal(r.unavailable, true);
  assert.equal(applied.length, 0);
});

test('the Windows log says whether the PC was on at a moment, or that it cannot tell', async () => {
  const at = Date.parse('2026-12-18T07:00:00Z'), H = 3600000;
  const log = (id, hours, provider = id === 1 ? 'Microsoft-Windows-Power-Troubleshooter' : id === 42 ? 'Microsoft-Windows-Kernel-Power' : 'EventLog') => ({ id, provider, at: at + hours * H });
  assert.equal(w.pcWasOn([log(6005, -5), log(6006, 1), log(6005, 2)], at), true, 'it shut down after the end');
  assert.equal(w.pcWasOn([log(6005, -5), log(6006, -1), log(6005, 2)], at), false);
  assert.equal(w.pcWasOn([log(42, -1), log(1, 2), log(6006, 3)], at), false, 'asleep');
  assert.equal(w.pcWasOn([log(6005, -5), log(6005, 2)], at), null, 'a crash leaves no stop');
  assert.equal(w.pcWasOn([], at), null);
  assert.equal(w.pcWasOn([log(6005, -5), log(1, 1, 'Microsoft-Windows-Kernel-General')], at), null, 'another program using the same number');
  assert.equal(await w.readPcWasOn(at, { platform: 'win32', run: async () => { throw new Error('x'); } }), null);
});
