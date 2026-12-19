'use strict';

// The rendered watch face (renderer-watchface.js): the light on the hands, the
// evening glow, when it steps aside, and that it ships.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const W = require('../renderer-watchface.js');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const classes = (...list) => ({ contains: c => list.includes(c) });

test('a hand\'s slopes take the light by where it points', () => {
  const at = W.slopes(54);   // pointing a quarter turn past the lamp
  assert.ok(at.left > 0.99 && at.right < 0.01);
  const back = W.slopes(234);
  assert.ok(back.right > 0.99 && back.left < 0.01, 'and swap on the other side');
  const along = W.slopes(-36);
  assert.ok(Math.abs(along.left - along.right) < 1e-9, 'pointing at the lamp, both match');
});

test('the markers glow in the evening and settle by day', () => {
  const at = (h, m = 0) => W.evening(new Date(2026, 11, 19, h, m));
  assert.deepEqual([at(12), at(19), at(23), at(3), at(7), at(8)], [0, 0.5, 1, 1, 0.5, 0]);
});

test('a chosen colour or another style keeps the plain drawing', () => {
  const pick = (dial, list = []) => W.dialFor({ dial, classes: classes(...list) });
  for (const d of W.DIALS) assert.equal(pick(d), d);
  assert.equal(pick('bars', ['has-dial-color']), null);
  assert.equal(pick('bars', ['has-marker-color']), null);
  assert.equal(pick('bars', ['style-neon']), null);
  assert.equal(pick('none'), null);
});

test('it ships, loads before renderer.js, and cannot touch a run', () => {
  const pkg = JSON.parse(read('package.json'));
  const files = ['renderer-watchface.js', ...W.DIALS.flatMap(d => ['day', 'night'].map(h => `assets/watchface/dial-${d}-${h}.webp`))];
  for (const f of files) {
    assert.ok(pkg.build.files.includes(f), `${f} is packaged`);
    assert.ok(fs.existsSync(path.join(root, f)), `${f} exists`);
  }
  const html = read('index.html');
  assert.ok(html.indexOf('src="renderer-watchface.js"') > 0);
  assert.ok(html.indexOf('src="renderer-watchface.js"') < html.indexOf('src="renderer.js"'));
  assert.doesNotMatch(read('renderer-watchface.js').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''), /electronAPI|startTimer|cancelTimer|\bstate\./);
});

test('the dial button steps through every dial and saves only the dial', () => {
  const src = read('renderer.js');
  assert.match(src, /saveAppSettings\(\{ app: \{ clockDial: state\.clockDial \} \}\)/);
  const names = src.match(/const DIAL_NAMES = \{([^}]*)\}/)[1];
  assert.deepEqual([...names.matchAll(/(\w+):/g)].map(m => m[1]), W.DIALS);
  assert.match(read('index.html'), /id="clock-dial-next" hidden/);
});
