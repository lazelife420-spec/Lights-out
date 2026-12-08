'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const V = require('../volumeFade');

// A fake Windows mixer: executePS answers GET and SET like the real command.
function mixer(level) {
  const calls = [];
  let clock = 0;
  const box = { level, calls, advance: ms => { clock += ms; }, now: () => clock };
  box.executePS = async (command, _timeout, env) => {
    if (command === V.SET_COMMAND) { box.level = Number(env.LO_VOLUME_LEVEL); calls.push(['set', box.level]); }
    else calls.push(['get']);
    return `LO_VOLUME:${box.level}`;
  };
  return box;
}

test('the target runs from the start volume to 30% of it at the end', () => {
  assert.equal(V.targetLevel(0.8, 600, 600), 0.8);
  assert.equal(V.targetLevel(0.8, 0, 600), 0.24);
  assert.equal(V.targetLevel(0.8, 300, 600), 0.52);
});

test('a fade only ever lowers the volume, at most every 30 s', async () => {
  const m = mixer(0.8);
  const fade = V.createFade({ executePS: m.executePS, now: m.now });
  assert.equal(await fade.begin(600), true);
  assert.equal(await fade.step(590), null, 'too soon after the start');
  m.advance(30000);
  const first = await fade.step(300);
  assert.equal(first, 0.52);
  m.advance(30000);
  await fade.step(0);
  assert.equal(m.level, 0.24);
  const sets = m.calls.filter(c => c[0] === 'set').map(c => c[1]);
  for (let i = 1; i < sets.length; i++) assert.ok(sets[i] <= sets[i - 1]);
});

test('turned up by hand: the fade stops and nothing is put back', async () => {
  const m = mixer(0.8);
  const fade = V.createFade({ executePS: m.executePS, now: m.now });
  await fade.begin(600);
  m.advance(30000);
  await fade.step(300);
  m.level = 0.9; // the user turns it up
  m.advance(30000);
  assert.equal(await fade.step(100), null);
  assert.equal(fade.active(), false);
  const back = await fade.giveBack('cancel');
  assert.equal(back.restored, false);
  assert.equal(m.level, 0.9);
});

test('a cancel gives the starting volume back while it is still ours', async () => {
  const m = mixer(0.6);
  const fade = V.createFade({ executePS: m.executePS, now: m.now });
  await fade.begin(600);
  m.advance(30000);
  await fade.step(0);
  assert.equal(m.level, 0.18);
  const back = await fade.giveBack('cancel');
  assert.equal(back.restored, true);
  assert.equal(m.level, 0.6);
});

test('nothing changed means nothing is written back', async () => {
  const m = mixer(0.6);
  const fade = V.createFade({ executePS: m.executePS, now: m.now });
  await fade.begin(600);
  const back = await fade.giveBack('cancel');
  assert.equal(back.restored, false);
  assert.equal(m.calls.filter(c => c[0] === 'set').length, 0);
});

test('muted or unreadable volume: no fade', async () => {
  const fade = V.createFade({ executePS: async () => 'LO_VOLUME:0' });
  assert.equal(await fade.begin(600), false);
  const broken = V.createFade({ executePS: async () => { throw new Error('no audio'); } });
  assert.equal(await broken.begin(600), false);
  assert.equal(V.parseLevel('LO_VOLUME:1.5'), null);
  assert.equal(V.parseLevel('garbage'), null);
});

test('the level reaches PowerShell through the environment, never the command text', () => {
  assert.match(V.SET_COMMAND, /\$env:LO_VOLUME_LEVEL/);
  assert.doesNotMatch(V.SET_COMMAND, /\$\{/);
});

test('main: off by default, never in Test Mode or QA, Lock and No PC action keep it low', () => {
  const dir = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(dir, 'main.js'), 'utf8');
  assert.match(main, /appSettings\.fadeVolumeOnDim === true && process\.platform === 'win32' && !QA_POWER_LOCK && !INSTALLER_QA_MODE/);
  assert.match(main, /if \(reason !== 'complete' && typeof runVolumeFade !== 'undefined'\) runVolumeFade\.giveBack\(reason\)/);
  assert.deepEqual([...V.KEEP_LOW_ACTIONS].sort(), ['lock', 'none']);
  assert.match(fs.readFileSync(path.join(dir, 'settings.js'), 'utf8'), /fadeVolumeOnDim: false,/);
  // applyDimPhase returns before any wind-down effect in Test Mode.
  const dim = main.slice(main.indexOf('function applyDimPhase('));
  assert.ok(dim.indexOf('if (dryRun) {') < dim.indexOf('runVolumeFade.begin('));
});
