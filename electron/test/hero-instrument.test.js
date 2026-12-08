'use strict';

// The hero instrument (renderer-hero.js): the Timer ring shows live state and
// offers quick actions. The model is pure and runs directly; the source checks
// guard that it only ever clicks existing controls (no IPC, no power, no
// lights call of its own) and that it ships with the app.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const Hero = require('../renderer-hero.js');
const source = fs.readFileSync(path.join(root, 'renderer-hero.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'hero.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const NOW = new Date(2026, 11, 8, 21, 0, 0);
const base = { settingsLoaded: true, running: false, paused: false, phase: 'idle', action: 'shutdown', dryRun: false, remainingSeconds: 1680, totalSeconds: 0, lightsReady: false, miniMode: false, nextRun: null, now: NOW };

test('idle: ending badge, tone and Start/Lights quick actions', () => {
  const m = Hero.heroModel(base);
  assert.equal(m.mode, 'idle');
  assert.equal(m.tone, 'power');
  assert.equal(m.badge, 'Shutdown');
  assert.equal(m.badgeInteractive, true);
  assert.deepEqual(m.actions.map(a => [a.id, a.label, a.target]), [['start', 'Start', 'ns-play-btn'], ['lights', 'Set up lights', 'nav-lights']]);
  assert.equal(Hero.heroModel({ ...base, lightsReady: true }).actions[1].label, 'Lights');
});

test('tones follow the ending; Test Mode is always named', () => {
  assert.equal(Hero.heroModel({ ...base, action: 'sleep' }).tone, 'rest');
  assert.equal(Hero.heroModel({ ...base, action: 'hibernate' }).tone, 'rest');
  assert.equal(Hero.heroModel({ ...base, action: 'restart' }).tone, 'power');
  assert.equal(Hero.heroModel({ ...base, action: 'lock' }).tone, 'lock');
  assert.equal(Hero.heroModel({ ...base, action: 'none' }).tone, 'plain');
  assert.equal(Hero.heroModel({ ...base, action: 'bogus' }).tone, 'plain');
  assert.equal(Hero.heroModel({ ...base, dryRun: true }).badge, 'Shutdown · Test');
  assert.equal(Hero.heroModel({ ...base, action: 'none' }).badge, 'No PC action');
});

test('before settings load it says Checking and offers nothing to start', () => {
  const m = Hero.heroModel({ ...base, settingsLoaded: false, dryRun: true });
  assert.equal(m.mode, 'checking');
  assert.equal(m.badge, 'Checking mode');
  assert.deepEqual(m.actions, []);
});

test('running, winding down, paused and the last minute', () => {
  const run = { ...base, running: true, phase: 'focus', remainingSeconds: 600 };
  let m = Hero.heroModel(run);
  assert.equal(m.mode, 'running');
  assert.equal(m.badgeInteractive, false);
  assert.deepEqual(m.actions.map(a => a.label), ['Pause', '+5 min']);
  assert.equal(m.urgent, false);
  assert.equal(Hero.heroModel({ ...run, phase: 'dim' }).badge, 'Winding down');
  assert.equal(Hero.heroModel({ ...run, phase: 'lastlight', dryRun: true }).badge, 'Last light · Test');
  m = Hero.heroModel({ ...run, paused: true });
  assert.equal(m.mode, 'paused');
  assert.equal(m.badge, 'Paused');
  assert.deepEqual(m.actions.map(a => a.label), ['Resume', '+5 min']);
  assert.equal(Hero.heroModel({ ...run, remainingSeconds: 45 }).urgent, true);
  assert.equal(Hero.heroModel({ ...run, paused: true, remainingSeconds: 45 }).urgent, false);
});

test('next-run marker: clock position, within 12 h, idle only', () => {
  const startAt = new Date(2026, 11, 8, 22, 30, 0);
  const m = Hero.heroModel({ ...base, nextRun: { kind: 'schedule', startAt, action: 'sleep' } });
  assert.equal(m.marker.angle, 315); // 10:30 on a 12-hour dial
  assert.equal(m.marker.who, 'Schedule');
  assert.equal(Hero.heroModel({ ...base, nextRun: { kind: 'autopilot', startAt } }).marker.kind, 'autopilot');
  assert.equal(Hero.heroModel({ ...base, nextRun: { kind: 'schedule', startAt: new Date(NOW.getTime() + 13 * 3600e3) } }).marker, null);
  assert.equal(Hero.heroModel({ ...base, nextRun: { kind: 'schedule', startAt: new Date(NOW.getTime() - 60e3) } }).marker, null);
  assert.equal(Hero.heroModel({ ...base, running: true, nextRun: { kind: 'schedule', startAt } }).marker, null);
});

test('mini mode hides the quick actions', () => {
  assert.deepEqual(Hero.heroModel({ ...base, miniMode: true }).actions, []);
});

test('it only clicks existing controls: no IPC, power, lights or network calls', () => {
  assert.doesNotMatch(source, /\bapi\.|ipcRenderer|electronAPI|require\(|fetch\(|XMLHttpRequest|WebSocket/);
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
  const targets = [...source.matchAll(/target: '([\w-]+)'/g)].map(m => m[1]);
  assert.deepEqual([...new Set(targets)].sort(), ['btn-pause', 'btn-snooze', 'nav-lights']);
  // Idle Start clicks the custom timer's Start, or the one-tap button while
  // the home screen leads with it (renderer-one-tap.js oneTapPlan).
  assert.match(source, /target: snap\.startTarget \|\| 'ns-play-btn'/);
  for (const id of [...targets, 'ns-play-btn', 'one-tap-btn', 'plan-next-auto', 'action-chips-row']) assert.match(html, new RegExp(`id="${id}"`), id);
});

test('it ships: loaded after renderer.js, packaged, motion respects reduced-motion', () => {
  assert.ok(html.indexOf('src="renderer-hero.js"') > html.indexOf('src="renderer.js"'));
  assert.match(html, /href="hero\.css"/);
  assert.ok(pkg.build.files.includes('renderer-hero.js'));
  assert.ok(pkg.build.files.includes('hero.css'));
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/);
});

test('Skip next and 30 min later show only when idle with a movable Schedule start', () => {
  const now = new Date(2026, 11, 8, 20, 0);
  const snap = { settingsLoaded: true, now, nextRun: { kind: 'schedule', startAt: new Date(2026, 11, 8, 22, 30) }, movable: true };
  assert.deepEqual(Hero.heroModel(snap).plan.map(p => p.id), ['skip', 'delay']);
  assert.deepEqual(Hero.heroModel({ ...snap, movable: false }).plan, []);
  assert.deepEqual(Hero.heroModel({ ...snap, running: true }).plan, []);
  assert.deepEqual(Hero.heroModel({ ...snap, miniMode: true }).plan, []);
  assert.deepEqual(Hero.heroModel({ ...snap, nextRun: { kind: 'autopilot', startAt: new Date(2026, 11, 8, 22, 30) } }).plan, []);
});
