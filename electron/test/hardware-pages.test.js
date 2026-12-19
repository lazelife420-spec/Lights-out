'use strict';

// The drawings on each page (renderer-hardware.js) show what is saved, and
// nothing on them can change a light, a rule or a run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const H = require('../renderer-hardware');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('week drum: a rule sits at its real time, and after midnight belongs to the night before', () => {
  const [late] = H.weekBlocks([{ time: '22:30', days: ['mon'], durationMinutes: 60 }]);
  assert.equal(late.lane, 1);
  assert.equal(late.at, 43.75);
  assert.ok(Math.abs(late.width - 100 / 24) < 1e-9);
  const [early] = H.weekBlocks([{ time: '00:30', days: ['sun'], durationMinutes: 30 }]);
  assert.equal(early.lane, 6);
  const [edge] = H.weekBlocks([{ time: '11:30', days: ['tue'], durationMinutes: 240 }]);
  assert.ok(edge.at + edge.width <= 100);
});

test('week drum: off and Test Mode rules are marked, and rules with no weekday are left to the list', () => {
  const blocks = H.weekBlocks([
    { time: '22:00', days: ['mon'], enabled: false },
    { time: '22:00', days: ['mon'], testMode: true },
    { time: '22:00', days: ['mon'], repeat: 'monthly' },
    { time: 'late', days: ['mon'] }, null
  ]);
  assert.deepEqual(blocks.map(b => [b.on, b.test]), [[false, false], [true, true]]);
  assert.deepEqual(H.weekBlocks(undefined), []);
});

test('lenses: a bulb glows its own colour, or its white from candle to daylight', () => {
  assert.equal(H.lampColor({ color: '#ff7a3c', white: 2700 }), '255, 122, 60');
  assert.equal(H.lampColor({ white: 2200 }), '255, 152, 62');
  assert.equal(H.lampColor({ white: 6500 }), '226, 236, 255');
  assert.equal(H.lampColor({ white: 9000 }), H.lampColor({ white: 6500 }));
  assert.equal(H.lampColor(null), H.lampColor({ white: 2700 }));
});

test('the drawing script has no way to change anything, and ships in the package', () => {
  const src = read('renderer-hardware.js');
  assert.doesNotMatch(src, /electronAPI|\bapi\b|innerHTML|fetch\(/);
  const files = JSON.parse(read('package.json')).build.files;
  for (const file of ['hardware.css', 'renderer-hardware.js', 'wifiSlipWatch.js']) assert.ok(files.includes(file), file);
});

test('Overnight on the Timer page drives the one real switch, and Proof offers it only when something else woke the PC', () => {
  const src = read('renderer-night-guards.js');
  assert.match(src, /'overnight-stay'\)\?\.addEventListener\('change', \(\) => \{ if \(stay && !stay\.disabled\) stay\.click\(\); \}\)/);
  assert.match(src, /offer\.hidden = real\.checked \|\| !\['timer', 'device'\]\.includes\(kind\)/);
  assert.match(src, /u\.success && \(u\.restartPending \|\| \(u\.updateTimers \|\| \[\]\)\.length\)/);
});
