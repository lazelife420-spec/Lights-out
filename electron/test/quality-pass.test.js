'use strict';
// 11.9.0 quality pass: what pressing every control turned up, pinned.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const lum = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('the Test or Real sign keeps full strength while it cannot be pressed (a run is on)', () => {
  // The generic disabled rules fade buttons to .58 and .45; these two are signs.
  assert.match(read('styles.css'), /\.app-footer \.status-pill:disabled \{ cursor: default; opacity: 1; \}/);
  assert.match(read('hero.css'), /\.hero-badge\[aria-disabled="true"\] \{ cursor: default; opacity: 1; \}/);
});

test('the snooze cost names a friend only when one really hears about it, and is free in Test Mode', () => {
  const main = read('main.js');
  const at = main.indexOf('function nextSnoozeCost() {');
  const body = main.slice(at, main.indexOf('\n}\n', at) + 2);
  const run = (dryRun, accountability) => new Function('timerState', 'settingsStore', 'overrideTax', `${body}; return nextSnoozeCost();`)(
    { dryRun }, { getSection: () => accountability }, { assessSnoozeCost: opts => opts });
  const sam = { name: 'Sam', url: 'https://example.com/hook' };
  assert.equal(run(true, { enabled: true, partners: [sam] }).level, 0);
  assert.equal(run(false, { enabled: true, partners: [sam] }).friend, 'Sam');
  assert.equal(run(false, { enabled: true, partners: [{ url: sam.url }] }).friend, 'Your friend');
  for (const acc of [undefined, { enabled: false, partners: [sam] }, { enabled: true, partners: [] }, { enabled: true, partners: [{ name: 'Sam', url: '' }] }, { enabled: true, notifyOnSnooze: false, partners: [sam] }]) {
    assert.equal(run(false, acc).friend, '');
  }
  // The dialog, the tray, the taskbar and the phone all ask the same function.
  assert.equal((main.match(/assessSnoozeCost\(/g) || []).length, 1);
  assert.match(read('companion.html'), /cost\.tomorrowAfter/);
});

test('a snooze reason is asked fresh every time', () => {
  assert.match(read('renderer.js'), /if \(reasonInput\) reasonInput\.value = '';/);
});

test('the Pro plate is readable on both metals', () => {
  const css = read('pro.css');
  const blocks = [...css.matchAll(/--pro-metal:([^;]+);\s*--pro-cut: (#[0-9a-f]{6});/g)];
  assert.equal(blocks.length, 2);
  for (const [, metal, cut] of blocks) for (const stop of metal.match(/#[0-9a-f]{6}/g)) assert.ok(contrast(stop, cut) >= 4.5, `${cut} on ${stop}`);
});

test('the machined look covers the mini window and the full screen clock', () => {
  const css = read('knob.css');
  assert.doesNotMatch(css, /:not\(\.mini-mode\):not\(\.fullscreen-clock-mode\)/);
  assert.match(css, /\.mini-mode \{/);
});

test('installing from the Store says so in its details too', () => {
  assert.match(read('renderer-store.js'), /open\.dataset\.name === storeItemName\(entry\)\) storeShowDetail\(entry\);/);
});

test('Stay up and log it always opens, names only a friend who is told, and asks for nothing it does not keep', () => {
  const src = read('renderer-ritual-focus.js');
  const at = src.indexOf('async function showOverrideModal() {');
  const body = src.slice(at, src.indexOf('\n}\n', at) + 2);
  const open = async reply => {
    const classes = new Set(); const box = { innerHTML: '', textContent: '' };
    const els = { overrideConsequences: box, overrideModal: { classList: { add: c => classes.add(c) } } };
    await new Function('api', 'els', 'loGlyph', 'escapeHtml', `${body}; return showOverrideModal();`)({ getOverrideConsequences: reply }, els, g => `<${g}>`, t => t.replace(/</g, '&lt;'));
    assert.ok(classes.has('active'));
    return box.innerHTML;
  };
  return Promise.all([
    open(async () => ({ consequences: [] })),
    open(async () => { throw new Error('gone'); }),
    open(async () => ({ consequences: [{ type: 'streak', severity: 'high', message: '<b>' }] })).then(html => {
      assert.match(html, /&lt;b>/);
      assert.doesNotMatch(html, /HIGH/);
    })
  ]).then(() => {
    assert.doesNotMatch(read('index.html'), /override-reason-input|Emergency Override<\/h2>/);
    const settings = require('../settings');
    const original = settings.getSection;
    try {
      const said = partners => {
        settings.getSection = name => (name === 'accountability' ? { enabled: true, partners } : {});
        return require('../emergencyOverride').getOverrideConsequences({ dryRun: false }).consequences;
      };
      assert.equal(said([{ name: 'Sam', url: '' }]).some(c => c.type === 'accountability'), false);
      assert.match(said([{ name: 'Sam', url: 'https://example.com/hook' }]).find(c => c.type === 'accountability').message, /^Sam gets a message/);
      assert.ok(said([]).some(c => c.type === 'streak'), 'a real override always says it is logged');
    } finally { settings.getSection = original; }
  });
});
