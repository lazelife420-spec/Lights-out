'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { worthSecondTry, lightsOffWithSecondTry } = require('../lightsOffSecondTry');

function scripted(...results) {
  const calls = [];
  return { calls, fn: async () => { calls.push(1); return results[calls.length - 1]; } };
}

test('a confirmed off is never sent twice', async () => {
  const s = scripted({ success: true, code: 'OK' });
  const pass = await lightsOffWithSecondTry(s.fn);
  assert.equal(s.calls.length, 1);
  assert.equal(pass.attempts, 1);
});

test('a light that did not confirm gets exactly one second try', async () => {
  const s = scripted({ success: false, code: 'PARTIAL' }, { success: true, code: 'OK' });
  const pass = await lightsOffWithSecondTry(s.fn);
  assert.equal(s.calls.length, 2);
  assert.equal(pass.attempts, 2);
  assert.equal(pass.firstCode, 'PARTIAL');
  assert.equal(pass.result.success, true);
});

test('still failing after the second try is reported, never a third', async () => {
  const s = scripted({ success: false, code: 'PARTIAL' }, { success: false, code: 'PARTIAL' }, { success: true });
  const pass = await lightsOffWithSecondTry(s.fn);
  assert.equal(s.calls.length, 2);
  assert.equal(pass.result.success, false);
});

test('a timeout is not tried again: the bridge is not answering', async () => {
  const s = scripted({ success: false, code: 'TIMEOUT', timedOut: true });
  const pass = await lightsOffWithSecondTry(s.fn);
  assert.equal(s.calls.length, 1);
  assert.equal(pass.attempts, 1);
});

test('no second try once the run is cancelled or the app is quitting', async () => {
  const s = scripted({ success: false, code: 'PARTIAL' }, { success: true });
  const pass = await lightsOffWithSecondTry(s.fn, { stillCurrent: () => false });
  assert.equal(s.calls.length, 1);
  assert.equal(pass.attempts, 1);
});

test('only definite light failures are worth a second try', () => {
  for (const code of ['PARTIAL', 'ALL_FAILED', 'ERROR', 'NETWORK_ERROR', 'DEVICE_REJECTED']) assert.equal(worthSecondTry({ success: false, code }), true, code);
  for (const code of ['NOT_CONFIGURED', 'DISABLED', 'NO_PROVIDER']) assert.equal(worthSecondTry({ success: false, code }), false, code);
  assert.equal(worthSecondTry({ success: true }), false);
  assert.equal(worthSecondTry(null), false);
});

test('main: the second try sits between the stale checks and the proof records it', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /recordProofEvent\(\{ kind: 'lights\.off', source: 'timer'[^}]*attempts: offPass\.attempts \}\)/);
  assert.match(main, /else if \(offPass\.attempts === 2\) recordLightsOffSecondTry\(completingReceiptId, offPass\);/);
});

test('proof: a second try is kept in the night journal and shown', () => {
  const proof = fs.readFileSync(path.join(__dirname, '..', 'proofTimeline.js'), 'utf8');
  assert.match(proof, /if \(event\.attempts === 2\) out\.attempts = 2;/);
  const view = fs.readFileSync(path.join(__dirname, '..', 'renderer-proof-timeline.js'), 'utf8');
  assert.match(view, /on the second try/);
});
