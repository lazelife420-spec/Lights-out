'use strict';

// "Still here?" pause: decides when a run pauses because the PC is in use in
// its last minute. Pure; main.js performs the pause.

const test = require('node:test');
const assert = require('node:assert/strict');
const stillHere = require('../stillHere');

const base = { enabled: true, running: true, paused: false, action: 'shutdown',
  remainingSeconds: 60, previousRemaining: 61, idleSeconds: 3, alreadyUsed: false };

test('pauses a run in its last minute while the PC is in use', () => {
  assert.equal(stillHere.shouldPause(base), true);
  assert.equal(stillHere.shouldPause({ ...base, remainingSeconds: 1, previousRemaining: 2 }), true);
});

test('is opt-in and once per run', () => {
  assert.equal(stillHere.shouldPause({ ...base, enabled: false }), false);
  assert.equal(stillHere.shouldPause({ ...base, enabled: undefined }), false);
  assert.equal(stillHere.shouldPause({ ...base, alreadyUsed: true }), false);
});

test('never acts outside the last minute or on a finished countdown', () => {
  assert.equal(stillHere.shouldPause({ ...base, remainingSeconds: 61 }), false);
  assert.equal(stillHere.shouldPause({ ...base, remainingSeconds: 0 }), false);
  assert.equal(stillHere.shouldPause({ ...base, previousRemaining: 0 }), false);
});

test('needs recent activity: an idle PC lets the run end', () => {
  assert.equal(stillHere.shouldPause({ ...base, idleSeconds: stillHere.ACTIVE_WITHIN_SECONDS }), false);
  assert.equal(stillHere.shouldPause({ ...base, idleSeconds: 600 }), false);
  assert.equal(stillHere.shouldPause({ ...base, idleSeconds: null }), false);
  assert.equal(stillHere.shouldPause({ ...base, idleSeconds: -1 }), false);
});

test('ignores stopped, paused and No PC action runs', () => {
  assert.equal(stillHere.shouldPause({ ...base, running: false }), false);
  assert.equal(stillHere.shouldPause({ ...base, paused: true }), false);
  assert.equal(stillHere.shouldPause({ ...base, action: 'none' }), false);
  assert.equal(stillHere.shouldPause({}), false);
  assert.equal(stillHere.shouldPause(), false);
});

test('message says Test Mode and never promises a power action', () => {
  assert.match(stillHere.pauseMessage({ dryRun: true }), /Test Mode/);
  assert.match(stillHere.pauseMessage({ dryRun: false }), /will not pause again/);
});

test('main wires the pause into the tick, the receipt and settings (source contract)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /if \(maybeStillHerePause\(previousRemaining\)\) return;/);
  assert.match(main, /timerState\.stillHereUsed = false;/);
  assert.match(main, /stillHerePaused: true/);
  const settings = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
  assert.match(settings, /stillHerePause: false,/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /id="chk-still-here"/);
});
