'use strict';
// Screen map (2026-12-08): every screen has one job. These tests pin the
// layout choices that make that true: Modes reads Whole house, My Modes,
// Presets; Schedule has a jump bar whose every chip lands on a real section;
// empty calendar checks and update errors speak plain words.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('index.html');
const pkg = JSON.parse(read('package.json'));

test('Modes: Whole house, then My Modes, then Presets, then Not available yet', () => {
  const panel = html.slice(html.indexOf('id="ns-panel-modes"'), html.indexOf('<!-- /MODES panel -->'));
  const at = s => panel.indexOf(s);
  assert.ok(at('id="house-modes-section"') > 0);
  assert.ok(at('id="house-modes-section"') < at('id="profiles-section"'));
  assert.ok(at('id="profiles-section"') < at('id="nm-cards-grid"'));
  assert.ok(at('id="nm-cards-grid"') < at('id="nm-later-section"'));
  assert.match(panel, /<span class="nm-tier-eyebrow">Presets for this PC<\/span>/);
  assert.match(panel, /<h2 class="page-title">Pick a Mode, tap once<\/h2>/);
});

test('Schedule jump bar: every chip points at a section that exists once', () => {
  const sch = html.slice(html.indexOf('id="ns-panel-sch"'));
  const nav = sch.slice(sch.indexOf('<nav class="page-jump"'), sch.indexOf('</nav>'));
  const targets = [...nav.matchAll(/data-jump=(?:"([^"]+)"|'([^']+)')/g)].map(m => m[1] || m[2]);
  assert.deepEqual(targets.length, 6);
  for (const t of targets) {
    const id = t.startsWith('#') ? `id="${t.slice(1)}"` : t.slice(1, -1);
    const outside = html.replace(nav, '');
    assert.equal((outside.split(id).length - 1), 1, `${t} must match exactly one element`);
  }
  assert.ok(html.indexOf('id="sch-jump"') < html.indexOf('id="sch-rules"'), 'the bar sits above the first section');
  assert.match(html, /href="page-jump.css"/);
  assert.match(html, /src="renderer-page-jump.js"/);
  assert.ok(pkg.build.files.includes('renderer-page-jump.js'));
  assert.ok(pkg.build.files.includes('page-jump.css'));
});

test('Check calendar with nothing filled in says what to paste', () => {
  const src = read('renderer-calendar.js');
  const fn = src.slice(src.indexOf('async function checkCalendarFeeds'), src.indexOf('function renderScheduleState'));
  assert.match(fn, /'btn-cal-ical-fetch': \[\[els\.calIcalUrl\]/);
  assert.match(fn, /notify\(needs\[1\], 'warning'\)/);
  assert.ok(fn.indexOf('notify(needs[1]') < fn.indexOf("btn.textContent = 'Checking"), 'it warns before Checking…');
});

test('Update errors are plain words, not codes', () => {
  const src = read('renderer-onboarding-updater.js');
  assert.match(src, /RELEASE_DISCOVERY_FAILED: "Couldn't reach the update server\. Check your internet, then try again\."/);
});
