'use strict';

// The comparison page (docs/COMPARE.md -> docs/compare.html) must stay sober:
// dated prices, an honest "where other tools are better" section, and no
// claim that nobody else does something.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const md = fs.readFileSync(path.join(root, 'docs', 'COMPARE.md'), 'utf8');

test('docs/compare.html is built from docs/COMPARE.md', () => {
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-trust-page.js'), '--page', 'compare', '--check'], { stdio: 'pipe' });
});

test('prices carry the date they were checked', () => {
  assert.match(md, /checked on \*\*\d{1,2} [A-Z][a-z]+ \d{4}\*\*/);
  assert.match(md, /\| Price \(checked \d{1,2} [A-Z][a-z]{2} \d{4}\) \|/);
});

test('it says where other tools are better, voice, device range and running with the PC off included', () => {
  const better = md.split('## Where other tools are better')[1].split('\n## ')[0];
  for (const topic of ['Voice control', 'Device range', 'Running with the PC off', 'Every device on the network']) assert.ok(better.includes(topic), topic);
});

test('no absolutes about competitors', () => {
  assert.doesNotMatch(md, /\b(nobody|no one|no other|the only|unique|best)\b/i);
});

test('the Pro price matches docs/PRICING.md', () => {
  const pricing = fs.readFileSync(path.join(root, 'docs', 'PRICING.md'), 'utf8');
  assert.match(pricing, /\$19/);
  assert.match(md, /\$19 one-time/);
});

test('the site links the page and the sitemap lists it', () => {
  assert.match(fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8'), /<a href="compare\.html">How it compares<\/a>/);
  assert.match(fs.readFileSync(path.join(root, 'docs', 'sitemap.xml'), 'utf8'), /lights-out\/compare\.html/);
});
