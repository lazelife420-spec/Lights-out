'use strict';
// "After this video" (afterMedia.js). A fake media reader and clock: no
// PowerShell, no media key, no timer, no power action.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AM = require('../afterMedia');

function harness(states, { maxWaitMs } = {}) {
  const reads = [...states];
  const clock = { now: 1_000_000 };
  const stops = [];
  const expired = [];
  const changes = [];
  const w = AM.createWatcher({
    readState: async () => { const next = reads.length > 1 ? reads.shift() : reads[0]; if (next instanceof Error) throw next; return next; },
    now: () => clock.now,
    onStop: async info => { stops.push(info); },
    onExpire: info => expired.push(info),
    onChange: v => changes.push(v),
    ...(maxWaitMs ? { maxWaitMs } : {})
  });
  return { w, clock, stops, expired, changes, reads };
}
const playing = { status: 'Playing', appId: 'chrome' };
const paused = { status: 'Paused', appId: 'chrome' };

test('arming needs something playing now; unknown never guesses', async () => {
  assert.equal((await harness([paused]).w.arm({})).code, 'NOT_PLAYING');
  assert.equal((await harness([{ status: 'none', appId: '' }]).w.arm({})).code, 'NOT_PLAYING');
  assert.equal((await harness([{ status: 'unknown', appId: '' }]).w.arm({})).code, 'MEDIA_UNKNOWN');
  assert.equal((await harness([new Error('no powershell')]).w.arm({})).code, 'MEDIA_UNKNOWN');
  assert.equal((await harness([playing]).w.arm({ graceSeconds: 45 })).code, 'INVALID_REQUEST');
  const h = harness([playing]);
  const armed = await h.w.arm({ options: { action: 'sleep', dryRun: true } });
  assert.deepEqual([armed.success, armed.armed, armed.graceSeconds], [true, true, 120]);
  assert.equal((await h.w.arm({})).code, 'ALREADY_ARMED');
});

test('two quiet reads in a row start the timer once, with the chosen options', async () => {
  const h = harness([playing, playing, paused, playing, paused, paused, paused]);
  await h.w.arm({ options: { action: 'sleep', dryRun: true }, graceSeconds: 300 });
  assert.equal(await h.w.poll(), 'waiting'); // playing
  assert.equal(await h.w.poll(), 'waiting'); // paused (1)
  assert.equal(await h.w.poll(), 'waiting'); // playing again: reset
  assert.equal(await h.w.poll(), 'waiting'); // paused (1)
  assert.equal(await h.w.poll(), 'started'); // paused (2)
  assert.deepEqual(h.stops, [{ options: { action: 'sleep', dryRun: true }, graceSeconds: 300, appId: 'chrome', kind: 'video', label: '' }]);
  assert.equal(h.w.isArmed(), false);
  assert.equal(await h.w.poll(), 'idle');
  assert.equal(h.stops.length, 1, 'never twice');
});

test('a read Lights Out cannot make never counts as quiet', async () => {
  const h = harness([playing, { status: 'unknown', appId: '' }, { status: 'unknown', appId: '' }, { status: 'unknown', appId: '' }]);
  await h.w.arm({});
  for (let i = 0; i < 3; i++) assert.equal(await h.w.poll(), 'waiting');
  assert.equal(h.stops.length, 0);
});

test('the wait gives up after its limit and starts nothing; cancel stops it', async () => {
  const h = harness([playing], { maxWaitMs: 60_000 });
  await h.w.arm({});
  h.clock.now += 60_000;
  assert.equal(await h.w.poll(), 'expired');
  assert.equal(h.stops.length, 0);
  assert.equal(h.expired.length, 1);
  assert.equal(AM.MAX_WAIT_MS, 4 * 60 * 60 * 1000);
  const c = harness([playing, paused, paused]);
  await c.w.arm({});
  assert.deepEqual(c.w.cancel(), { success: true, cancelled: true });
  assert.equal(await c.w.poll(), 'idle');
  assert.equal(c.stops.length, 0);
});

test('wired: main refuses a live run, QA launches read nothing, the renderer only arms and cancels', () => {
  const root = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const block = main.slice(main.indexOf('const afterMediaWatcher'), main.indexOf('function pollAfterMedia'));
  assert.match(block, /QA_POWER_LOCK \|\| INSTALLER_QA_MODE \|\| process\.platform !== 'win32'/);
  assert.match(block, /if \(isRunActive\(\)\) \{\s*showNativeNotification/);
  assert.match(block, /startTimer\(\{ \.\.\.options, durationSeconds: graceSeconds/);
  assert.match(block, /ipcMain\.handle\('arm-after-media', async \(event, request = \{\}\) => \{\s*if \(!fromPrimaryWindow\(event\)\)/);
  assert.doesNotMatch(block, /SendKeys|pauseAll|resumeAll/, 'it only reads the media state, it never presses a media key');
  const media = require('../media');
  assert.equal(typeof media.readMediaSessionState, 'function');
  assert.doesNotMatch(media.MEDIA_SESSION_STATE_COMMAND, /SendKeys/);
  const r = fs.readFileSync(path.join(root, 'renderer-after-video.js'), 'utf8');
  assert.doesNotMatch(r, /startTimer/);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const f of ['afterMedia.js', 'renderer-after-video.js']) assert.ok(pkg.build.files.includes(f), f);
});
