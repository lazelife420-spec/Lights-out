'use strict';

// The drawn knob (renderer-knob.js, dialPhysics.js, knob.css): the pure model,
// the motion, and the contracts that keep it from owning a plan or a run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Knob = require('../renderer-knob.js');
const P = require('../dialPhysics.js');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const source = read('renderer-knob.js');
const css = read('knob.css');
const html = read('index.html');
const pkg = JSON.parse(read('package.json'));

test('idle: the mark points at the time the timer would end on a 12-hour ring', () => {
  const now = new Date(2026, 11, 18, 23, 0, 0);
  const m = Knob.knobModel({ now, planSeconds: 160 * 60 });
  assert.equal(m.start, 330, '11 o\'clock');
  assert.equal(m.end % 360, 50, '1:40');
  assert.equal(m.arc, 80, 'the lit seam runs from now to the mark');
});

test('a run drains the seam into the mark, and the lamp goes down with it', () => {
  const now = new Date(2026, 11, 18, 23, 0, 0);
  const at = remainingSeconds => Knob.knobModel({ now, active: true, totalSeconds: 3600, remainingSeconds });
  assert.equal(at(3600).arc, 360);
  assert.equal(at(1800).arc, 180);
  assert.equal(at(0).arc, 0);
  assert.equal(at(3600).light, 1);
  assert.ok(at(900).light < at(1800).light && at(1800).light < at(3600).light);
  assert.ok(at(0).light > 0 && at(0).light < 0.2, 'nearly dark, never gone');
  assert.equal(Knob.knobModel({ now, active: true, totalSeconds: 0, remainingSeconds: 60 }).arc, 360, 'an unknown total claims no progress');
});

test('typed hours and minutes', () => {
  assert.equal(Knob.typedMinutes('1', '30', 480), 90);
  assert.equal(Knob.typedMinutes('', '47', 480), 47);
  assert.equal(Knob.typedMinutes('2', '', 480), 120);
  assert.equal(Knob.typedMinutes('', '90', 480), 90, '90 minutes is fine as 90');
  assert.equal(Knob.typedMinutes('9', '0', 480), 480, 'held at the timer\'s longest');
  for (const [h, m] of [['', ''], ['0', '0'], ['a', '5'], ['1', '-5'], ['1.5', '']]) assert.equal(Knob.typedMinutes(h, m, 480), null, `${h}:${m}`);
});

test('"at 1:40" rounds up into that minute and is not offered out of reach', () => {
  const end = new Date(2026, 11, 19, 1, 40, 0);
  assert.equal(Knob.minutesUntil(end, new Date(2026, 11, 18, 23, 0, 0), 480), 160);
  assert.equal(Knob.minutesUntil(end, new Date(2026, 11, 18, 23, 0, 30), 480), 160);
  assert.equal(Knob.minutesUntil(end, new Date(2026, 11, 18, 12, 0, 0), 480), null);
  assert.equal(Knob.minutesUntil(end, new Date(2026, 11, 19, 1, 41, 0), 480), null);
});

test('the motion: a click seats exactly, a flick spins on and is caught by a detent, at any frame rate', () => {
  const settle = (body, fps) => { const clock = { left: 0 }; let n = 0; while (P.advance(body, clock, 1 / fps, 2.5) && n < 5000) n++; assert.ok(n < 5000, 'it always comes to rest'); return body.x; };
  const a = P.restAt(0); P.turnTo(a, 2.5);
  assert.equal(settle(a, 60), 2.5);
  const ends = [60, 144].map(fps => { const b = P.restAt(0); P.flick(b, 1000, 2.5); return settle(b, fps); });
  assert.equal(ends[0], ends[1]);
  assert.ok(ends[0] > 90, 'it carries');
  assert.ok(Math.abs(ends[0] / 2.5 - Math.round(ends[0] / 2.5)) < 1e-9, 'and stops on a click');
  const slow = P.restAt(7); assert.equal(P.flick(slow, 100, 2.5), false, 'letting go is not a flick');
  assert.equal(P.notched(5, 2.5), 5);
  assert.ok(Math.abs(P.notched(5.5, 2.5) - 5) < 0.5, 'it sits into the notch under the hand');
});

test('the knob owns no plan and cannot touch a run; it writes only through the dial', () => {
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert.doesNotMatch(code, /startTimer|startTonightPlan|togglePause|cancelTimer|snooze|saveAppSettings|electronAPI|ipcRenderer|\.click\(\)/);
  assert.doesNotMatch(code, /state\.\w+\s*=[^=]/, 'it reads state, never writes it');
  assert.match(code, /tonightDial\.commitMinutes\(/);
});

test('it ships, loads after the dial and the hero, and the lamp never colours a truth pill', () => {
  for (const f of ['knob.css', 'dialPhysics.js', 'renderer-knob.js', 'assets/knob/knob-base.webp', 'assets/knob/knob-knob.webp', 'assets/knob/knob-sheen.webp']) {
    assert.ok(pkg.build.files.includes(f), `${f} is packaged`);
    assert.ok(fs.existsSync(path.join(root, f)), `${f} exists`);
  }
  const order = ['tonightDial.js', 'dialPhysics.js', 'renderer.js', 'renderer-hero.js', 'renderer-knob.js'].map(f => html.indexOf(`src="${f}"`));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order[0] > 0);
  assert.ok(html.indexOf('href="knob.css"') > html.indexOf('href="signature.css"'));
  assert.doesNotMatch(css, /testmode-pill|status-pill|data-truth/);
});

test('the ring marks the present time, and only while it is a clock', () => {
  const read = f => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', f), 'utf8');
  const src = read('renderer-knob.js');
  assert.match(src, /nowWord\.textContent = 'NOW'/);
  assert.match(src, /nowMark\.setAttribute\('transform', `rotate\(\$\{m\.start\.toFixed\(2\)\} 100 100\)`\)/);
  assert.match(read('stage.css'), /:is\(\.knob-hour, \.knob-tick, \.knob-now, \.knob-now-word\) \{ opacity: 0;/, 'a run hides it with the hours');
});

test('the ring under the pointer: only the rim counts, and it reads as a clock', () => {
  const rect = { left: 0, top: 0, width: 200, height: 200 };
  assert.equal(Knob.rimAngle(100, 5, rect), 0);
  assert.equal(Knob.rimAngle(195, 100, rect), 90);
  assert.equal(Knob.rimAngle(5, 100, rect), 270);
  assert.equal(Knob.rimAngle(100, 40, rect), null, 'the knob is not the ring');
  assert.equal(Knob.rimAngle(2, 2, rect), null, 'nor is the corner');
});

test('a click on the ring means the next time the clock shows it', () => {
  const now = new Date(2026, 11, 18, 23, 2, 20);
  const at = (angle, due) => Knob.rimTime(angle, now, 480, due);
  assert.deepEqual([at(45).at.getHours(), at(45).at.getMinutes(), at(45).minutes], [1, 30, 148], '1:30 is past midnight');
  assert.equal(at(45).at.getDate(), 19);
  assert.deepEqual([at(346).at.getHours(), at(346).at.getMinutes()], [23, 30], 'on a 5-minute mark');
  assert.equal(at(270).ok, false, '9:00 is ten hours off: refused, not shortened');
  assert.equal(at(330).ok, false, '11:00 has just passed');
  assert.equal(at(359.9).at.getHours(), 0, 'the top is midnight, not noon');
  const due = new Date(2026, 11, 19, 1, 42);
  assert.equal(at(50, due).at.getMinutes(), 42, 'close to a scheduled end it means that');
  assert.equal(at(60, due).at.getMinutes(), 0);
  const noon = new Date(2026, 11, 18, 11, 50);
  assert.equal(Knob.rimTime(30, noon, 480).at.getHours(), 13);
});

test('a run\'s stages match what main does', () => {
  const s = o => Knob.runStages(o).map(x => [x.key, x.left]);
  assert.deepEqual(s({ totalSeconds: 3600, graceMinutes: 2, action: 'sleep' }), [['wind', 0.25], ['warn', 120 / 3600]]);
  assert.deepEqual(s({ totalSeconds: 3600, graceMinutes: 2, action: 'none' }), [['wind', 0.25]], 'no power action, no warning');
  assert.deepEqual(s({ totalSeconds: 300, graceMinutes: 2, action: 'sleep' }), [['warn', 0.4]], 'a short run goes straight to the warning');
  assert.deepEqual(s({ totalSeconds: 60, graceMinutes: 2, action: 'sleep' }), []);
  assert.deepEqual(s({}), []);
  assert.match(read('main.js'), /if \(remaining \/ total <= 0\.25\) return 'dim';/);
});
