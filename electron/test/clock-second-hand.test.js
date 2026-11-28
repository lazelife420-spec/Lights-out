'use strict';

// The second hand is its own, readable part of the clock (2026-11-28):
// a needle with a counterweight tail and a tip, in its own colour ('' follows
// the theme), and the same hand ticks round the countdown ring during a run.
// Appearance only: nothing here starts, stops or changes a timer.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
// CRLF-safe: the Windows CI checkout converts line endings, and these
// tests match source text across lines.
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const settingsSrc = read('renderer-settings.js');
const rendererSrc = read('renderer.js');
const htmlSrc = read('index.html');
const cssSrc = read('styles.css');

function extractFunction(source, name) {
  const header = source.match(new RegExp(`function ${name}\\s*\\(`));
  if (!header) throw new Error(`function ${name} not found`);
  let i = source.indexOf('{', header.index + header[0].length);
  let depth = 1;
  i++;
  while (depth > 0 && i < source.length) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    i++;
  }
  return source.slice(header.index, i);
}

function run(code, exportsExpr, extra = {}) {
  const sandbox = { ...extra };
  vm.createContext(sandbox);
  vm.runInContext(`${code}\nglobalThis.api = ${exportsExpr};`, sandbox);
  return sandbox.api;
}

test('second hand colour: a #rrggbb value or the theme, nothing else', () => {
  const { sanitizeClockSecondColor: s } = run(extractFunction(settingsSrc, 'sanitizeClockSecondColor'), '{ sanitizeClockSecondColor }');
  assert.equal(s('#FF8800'), '#ff8800');
  assert.equal(s('#64fff0'), '#64fff0');
  for (const bad of ['', undefined, null, 42, '#fff', 'red', '#12345g', 'url(x)', '#64fff0; background:red']) {
    assert.equal(s(bad), '', `${String(bad)} falls back to the theme`);
  }
});

test('run seconds tick sits at 12 on every whole minute and steps 6 degrees a second', () => {
  const els = { ringSeconds: { style: {} } };
  const code = `let ringSecondsDeg = '';\n${extractFunction(rendererSrc, 'updateRingSeconds')}`;
  const { updateRingSeconds } = run(code, '{ updateRingSeconds }', { els });
  const at = remaining => { updateRingSeconds(remaining); return els.ringSeconds.style.transform; };
  assert.equal(at(1680), 'rotate(0deg)', '28:00 left: top');
  assert.equal(at(1679), 'rotate(6deg)', '27:59 left: one tick on');
  assert.equal(at(1650), 'rotate(180deg)', '27:30 left: bottom');
  assert.equal(at(1621), 'rotate(354deg)', '27:01 left: one tick before the top');
  assert.equal(at(1620.4), 'rotate(354deg)', 'fractions round up like the readout');
  assert.equal(at(0), 'rotate(0deg)');
  assert.equal(at(-5), 'rotate(0deg)', 'never negative');
});

test('markup: needle, tail and tip in one rotating group; a ring tick for runs', () => {
  const hand = htmlSrc.match(/<g class="analog-hand second" id="clock-second">([\s\S]*?)<\/g>/);
  assert.ok(hand, '#clock-second is a group the renderer rotates');
  assert.match(hand[1], /class="second-needle" x1="50" y1="59" x2="50" y2="13"/, 'needle runs past the centre into a tail');
  assert.match(hand[1], /class="second-tip"/);
  assert.match(hand[1], /class="second-weight"/);
  assert.match(htmlSrc, /<g class="ring-seconds" id="ring-seconds">/);
  assert.match(htmlSrc, /id="cz-clock-second-color"[^>]*data-live="1"/);
  assert.match(htmlSrc, /id="cz-clock-second-auto"/);
});

test('styles: own colour with a theme fallback, hidden with the second hand, no tween on the ring tick', () => {
  assert.match(cssSrc, /\.analog-hand\.second \{\n {2}stroke: var\(--clock-second-color, var\(--clock-second-auto\)\);/);
  assert.match(cssSrc, /\.analog-clock\.hide-seconds :is\(\.analog-hand\.second, \.analog-cap-second\) \{ display: none; \}/);
  const ringRule = cssSrc.match(/\.ring-seconds \{[^}]*\}/)[0];
  assert.doesNotMatch(ringRule, /transition/, 'a tween would spin backwards at the minute wrap');
  assert.match(cssSrc, /body\.is-running:not\(\.hide-ring-seconds\) \.ring-seconds/);
  // The default Midnight analog face follows Clock Size (it used a fixed 44cqw).
  assert.match(cssSrc, /\.clock-idle \.analog-clock \{ width: min\(calc\(52cqw \* var\(--clock-scale, 1\)\), 56cqw\);/);
});

test('the colour is saved with the other clock preferences and defaults to the theme', () => {
  assert.match(rendererSrc, /const CLOCK_PREF_KEYS = \[[^\]]*'clockSecondColor'/);
  assert.match(settingsSrc, /clockSecondColor: sanitizeClockSecondColor\(state\.clockSecondColor\)/);
  assert.match(settingsSrc, /state\.clockSecondColor = sanitizeClockSecondColor\(app\.clockSecondColor\)/);
  const settingsModule = read('settings.js');
  assert.match(settingsModule, /clockSecondColor: '',/);
});

test('step 3: hour, dial and marker colours and the second-hand shape', () => {
  assert.match(htmlSrc, /<circle class="analog-dial" cx="50" cy="50" r="46.5"\/>\s*<circle class="analog-rim"/, 'the dial fill sits under everything');
  for (const id of ['cz-clock-second-shape', 'cz-clock-hour-color', 'cz-clock-dial-color', 'cz-clock-marker-color']) {
    assert.match(htmlSrc, new RegExp(`id="${id}"[^>]*data-live="1"`), id);
  }
  for (const id of ['cz-clock-hour-auto', 'cz-clock-dial-auto', 'cz-clock-marker-auto']) assert.match(htmlSrc, new RegExp(`id="${id}"`));
  // A colour applies only when set, and outranks the Dawn and style rules.
  assert.match(cssSrc, /:root body \.analog-clock\.has-hour-color \.analog-hand\.hour \{ stroke: var\(--clock-hour-color\); \}/);
  assert.match(cssSrc, /:root body \.analog-clock\.has-dial-color \.analog-dial \{ fill: var\(--clock-dial-color\); \}/);
  assert.match(cssSrc, /:root body \.analog-clock\.has-marker-color \.analog-ticks \.tick \{ stroke: var\(--clock-marker-color\); \}/);
  assert.match(cssSrc, /\.analog-clock\[data-second-shape="needle"\] :is\(\.second-tip, \.second-weight\) \{ display: none; \}/);
  assert.match(cssSrc, /\.analog-clock\[data-second-shape="counterweight"\] \.second-tip \{ display: none; \}/);
  const { sanitizeClockSecondShape } = run(`const CLOCK_SECOND_SHAPES = ['needle', 'lollipop', 'counterweight', 'none'];\n${extractFunction(settingsSrc, 'sanitizeClockSecondShape')}`, '{ sanitizeClockSecondShape }');
  assert.equal(sanitizeClockSecondShape('needle'), 'needle');
  assert.equal(sanitizeClockSecondShape('arrow'), 'lollipop');
  assert.equal(sanitizeClockSecondShape(undefined), 'lollipop');
});
