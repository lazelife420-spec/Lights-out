'use strict';

// Public copy matches Free vs Pro at $19 (PRICING.md rule 1): no "everything
// in v11.7.0 is free" promise, Pro never claimed on phones, and a founder-key
// request path exists in the app and in every place that promises one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const PUBLIC = ['README.md', 'docs/index.html', 'docs/COMPARE.md', 'docs/compare.html', 'docs/LANDING.md', 'docs/SALES_COPY.md', 'docs/BETA_WELCOME.md', '.github/ISSUE_TEMPLATE/beta_signup.yml', 'docs/RELEASE_NOTES_11.9.0.md', 'CHANGELOG.md'];

test('no public page still says v11.7.0 is free or promises a v11.7.0 founder key', () => {
  // CHANGELOG keeps its history; only live copy is checked here.
  for (const f of PUBLIC.filter(x => x !== 'CHANGELOG.md')) {
    const s = read(f);
    assert.doesNotMatch(s, /(Everything|everything) (in|is free in) v11\.7\.0|Free in v11\.7\.0|v11\.7\.0 is entirely free|use v11\.7\.0 before Pro opens/i, f);
  }
});

test('Pro is never claimed to work on phones', () => {
  for (const f of PUBLIC) assert.doesNotMatch(read(f), /every PC and phone/i, f);
  assert.match(read('docs/RELEASE_NOTES_11.9.0.md'), /phone\s+app is free and has no Pro/);
});

test('the founder-key request path exists and is linked from the app and the promises', () => {
  const form = read('.github/ISSUE_TEMPLATE/founder_key.yml');
  assert.match(form, /11\.6\.0 or earlier/);
  assert.match(form, /beta tester/);
  assert.match(form, /Don't post personal details/);
  assert.match(form, /email support@theprooffoundry\.com/);
  const url = 'mailto:support@theprooffoundry.com?subject=Lights%20Out%20founder%20key';
  for (const f of ['electron/index.html', 'README.md', 'docs/index.html', 'docs/BETA_WELCOME.md', 'docs/COMPARE.md']) assert.ok(read(f).includes(url), f);
  const main = read('electron/main.js');
  assert.match(main, /ipcMain\.handle\('pro-founder-evidence'/);
  // Only that one mailto leaves the app; any other mail link is still denied.
  assert.match(main, /url === FOUNDER_MAILTO\) shell\.openExternal\(url\)/);
  // The history line is dates and counts only.
  const handler = main.slice(main.indexOf("ipcMain.handle('pro-founder-evidence'"), main.indexOf("ipcMain.handle('night-guards-get'"));
  assert.doesNotMatch(handler, /username|hostname|os\.|email/i);
});

test('what Pro covers is the same everywhere: the version bought plus every 11.x update', () => {
  assert.match(read('electron/index.html'), /id="pro-covers">Pro is yours for life: the version you buy and every 11\.x update\. A later major version may be a paid upgrade, at a discount for Pro owners\.</);
  for (const f of [...PUBLIC, 'docs/PRICING.md', 'electron/index.html', 'electron/renderer-pro.js']) {
    const text = read(f).replace(/Never write\s+"every update" or "all future updates"/, '');
    assert.doesNotMatch(text, /(Pro|\$19|key|payment|trial)[^.]{0,160}\b(every|all) (future )?updates?\b/i, f);
  }
});
