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

test('Modes: Whole house, then My Modes, then Presets, then what needs setup', () => {
  const panel = html.slice(html.indexOf('id="ns-panel-modes"'), html.indexOf('<!-- /MODES panel -->'));
  const at = s => panel.indexOf(s);
  assert.ok(at('id="house-modes-section"') > 0);
  assert.ok(at('id="house-modes-section"') < at('id="profiles-section"'));
  assert.ok(at('id="profiles-section"') < at('id="nm-cards-grid"'));
  assert.ok(at('id="nm-cards-grid"') < at('id="nm-later-section"'));
  assert.match(panel, /<span class="nm-tier-eyebrow">Presets for this PC<\/span>/);
  assert.match(panel, /<h2 class="page-title">Pick a Mode, tap once<\/h2>/);
});

test('Schedule tabs: every tab has something to show and every block belongs to a tab', () => {
  const sch = html.slice(html.indexOf('id="ns-panel-sch"'), html.indexOf('id="ns-panel-stats"'));
  const nav = sch.slice(sch.indexOf('<nav class="page-jump"'), sch.indexOf('</nav>'));
  const tabs = [...nav.matchAll(/data-part-tab="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(tabs, ['timers', 'dates', 'lights', 'wifi', 'calendars']);
  const named = new Set([...sch.matchAll(/data-part="([^"]+)"/g)].flatMap(m => m[1].split(' ')));
  assert.deepEqual([...named].sort(), [...tabs].sort());
  for (const open of sch.match(/<(?:section|details) class="sch-section[^>]*>/g)) assert.match(open, /data-part="/, open);
  assert.match(html, /href="page-jump.css"/);
  assert.match(html, /src="renderer-page-jump.js"/);
  assert.ok(pkg.build.files.includes('renderer-page-jump.js'));
  assert.ok(pkg.build.files.includes('page-jump.css'));
  assert.ok(pkg.build.files.includes('settings-page.css'));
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

test('what a button opens appears next to it, and nothing floats over a list', () => {
  const rules = html.slice(html.indexOf('id="sch-rules"'));
  assert.ok(rules.indexOf('id="schedule-rule-form"') < rules.indexOf('id="schedule-rules-list"'), 'Add rule opens above the rules');
  const house = read('renderer-house-modes.js');
  const render = house.slice(house.indexOf('  function render() {'));
  assert.ok(render.indexOf("editing === 'new'") < render.indexOf('for (const mode of state.modes)'), 'New house mode opens first in the list');
  assert.doesNotMatch(read('page-jump.css'), /position:\s*(sticky|fixed)/);
});
