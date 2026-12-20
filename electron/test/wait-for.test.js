'use strict';
// "When my download finishes" and "When an app closes" (waitFor.js). Fake
// PowerShell only: nothing is read from this PC and nothing is started.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const W = require('../waitFor');
const AM = require('../afterMedia');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('a failed or odd read is unknown, never finished', async () => {
  for (const out of ['', 'LO_NET:abc', 'error']) assert.equal((await W.createReader(async () => out).state('download')).status, 'unknown');
  assert.equal((await W.createReader(async () => { throw new Error('no'); }).state('download')).status, 'unknown');
  assert.equal((await W.createReader(async () => 'LO_APPS:{').state('app', 'game')).status, 'unknown');
  assert.equal((await W.createReader(async () => { throw new Error('no'); }).choices()), null);
  assert.equal((await W.createReader(async () => 'LO_NET:900000').state('other')).status, 'unknown');
});

test('a download is steady bytes in; an app is a program with a window', async () => {
  assert.equal((await W.createReader(async () => 'LO_NET:900000').state('download')).status, 'Playing');
  assert.equal((await W.createReader(async () => 'LO_NET:1.2E+07').state('download')).status, 'Playing');
  assert.equal((await W.createReader(async () => 'LO_NET:2000').state('download')).status, 'Stopped');
  const apps = 'LO_APPS:' + JSON.stringify([{ name: 'game', label: 'My Game' }, { name: 'explorer', label: 'Windows Explorer' }, { name: 'notepad', label: '' }]);
  const r = W.createReader(async () => apps);
  assert.equal((await r.state('app', 'game')).status, 'Playing');
  assert.equal((await r.state('app', 'gone')).status, 'Stopped');
  assert.deepEqual(await r.choices(), [{ name: 'game', label: 'My Game' }, { name: 'notepad', label: 'notepad' }]);
  assert.doesNotMatch(W.APPS_COMMAND, /MainWindowTitle/, 'window titles are never read');
});

test('a download is done only after two quiet minutes; a gap between files is not the end', async () => {
  const states = ['Playing', ...Array(7).fill('Stopped'), 'Playing', ...Array(8).fill('Stopped')];
  const stops = [];
  const w = AM.createWatcher({ readState: async (kind) => { assert.equal(kind, 'download'); return { status: states.shift() }; }, onStop: async i => stops.push(i) });
  const armed = await w.arm({ kind: 'download', options: { action: 'shutdown' } });
  assert.equal(armed.kind, 'download');
  assert.equal(new Date(armed.expiresAt) - new Date(armed.since), 12 * 3600 * 1000);
  for (let i = 0; i < 15; i++) assert.equal(await w.poll(), 'waiting', String(i));
  assert.equal(await w.poll(), 'started');
  assert.equal(stops.length, 1);
  assert.ok(AM.WAITS.download.quiet * AM.POLL_MS >= 120000);
});

test('cancelling while Windows is answering starts nothing, also after arming again', async () => {
  let answer = { status: 'Playing' };
  let gate = null;
  const stops = [];
  const w = AM.createWatcher({ readState: async () => { if (gate) await gate; return answer; }, onStop: async i => stops.push(i) });
  await w.arm({ kind: 'app', target: 'game', label: 'My Game' });
  answer = { status: 'Stopped' };
  await w.poll();
  let open;
  gate = new Promise(r => { open = r; });
  const polling = w.poll();
  w.cancel();
  open();
  assert.equal(await polling, 'idle');
  assert.equal(stops.length, 0);
});

test('both waits are free, only the video is Pro; the PC is kept awake while waiting', () => {
  const main = read('main.js');
  const block = main.slice(main.indexOf("ipcMain.handle('arm-after-media'"), main.indexOf("ipcMain.handle('cancel-after-media'"));
  assert.match(block, /kind === 'video' && !proOn\(\)/);
  assert.match(main, /onChange: status => \{\s*holdAwakeForWait\(status\.armed\)/);
  assert.match(main, /prevent-app-suspension/);
  const html = read('index.html');
  for (const id of ['btn-after-download', 'btn-after-app']) {
    const b = new RegExp(`id="${id}"[\\s\\S]*?</button>`).exec(html)[0];
    assert.doesNotMatch(b, /pro-tag/, id);
  }
  const files = JSON.parse(read('package.json')).build.files;
  for (const f of ['waitFor.js', 'wakeFix.js']) assert.ok(files.includes(f), f);
});
