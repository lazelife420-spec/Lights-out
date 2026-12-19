'use strict';

// Quick controls (revived from feat/steam-shell-phase1's drawer, 35a2a49):
// every row drives the real control where it lives, and the mode is shown,
// never switched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-quick-controls.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('each quick row mirrors a real control that exists in the page', () => {
  const pairs = [...src.matchAll(/\['(qc-[a-z-]+)', '([a-z-]+)'\]/g)].map(m => [m[1], m[2]]);
  assert.equal(pairs.length, 3);
  for (const [mine, real] of pairs) {
    assert.match(html, new RegExp(`id="${mine}"`), mine);
    assert.match(html, new RegExp(`id="${real}"`), real);
  }
  assert.match(src, /if \(r\.checked !== \$\(mine\)\.checked\) r\.click\(\);/, 'goes through the real switch, not around it');
});

test('quick controls never change Test Mode or REAL', () => {
  assert.doesNotMatch(src, /chk-dryrun'\)\??\.(click|checked\s*=)/);
  assert.doesNotMatch(src, /setDryRun|saveSettings|updateSettings/);
});

test('the panel is a labelled dialog that Escape closes and returns focus', () => {
  assert.match(html, /id="btn-quick-controls"[^>]*aria-haspopup="dialog"[^>]*aria-controls="qc-panel"/);
  assert.match(html, /id="qc-panel" role="dialog" aria-label="Quick controls" hidden/);
  assert.match(src, /e\.key === 'Escape'/);
  assert.match(src, /if \(returnFocus\) btn\.focus\(\);/);
});
