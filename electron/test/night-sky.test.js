'use strict';

// 11.9 "feel special": the moon, the season, the greeting, the milestones and
// the two new faces. All pure; nothing here may reach timer or power code.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Sky = require('../nightSky');
const F = require('../faceCanvas');

test('moon phase matches known 2026 new and full moons', () => {
  assert.equal(Sky.moonPhase(new Date('2026-12-09T12:00:00Z')).key, 'new');
  assert.equal(Sky.moonPhase(new Date('2026-12-24T02:00:00Z')).key, 'full');
  assert.equal(Sky.moonPhase(new Date('2026-11-24T15:00:00Z')).key, 'full');
  const q = Sky.moonPhase(new Date('2026-12-17T08:00:00Z'));
  assert.equal(q.key, 'first-quarter');
  assert.ok(q.waxing);
  assert.ok(q.illumination > 0.4 && q.illumination < 0.7);
});

test('moon phase is total: bad input falls back to now, fraction stays in [0,1)', () => {
  for (const v of [undefined, 'nonsense', NaN, 0, -1e15, 8.64e15]) {
    const m = Sky.moonPhase(v);
    assert.ok(m.fraction >= 0 && m.fraction < 1, String(v));
    assert.ok(m.illumination >= 0 && m.illumination <= 1);
    assert.equal(typeof m.name, 'string');
  }
});

test('lit path: empty at new moon, a closed path otherwise, waxing on the right', () => {
  assert.equal(Sky.moonLitPath(50, 50, 10, 0), '');
  assert.equal(Sky.moonLitPath(50, 50, 10, 0.999), '');
  for (const f of [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9]) {
    const d = Sky.moonLitPath(50, 50, 10, f);
    assert.match(d, /^M 50 40 A 10 10 0 0 [01] 50 60 A [\d.]+ 10 0 0 [01] 50 40 Z$/, String(f));
  }
  assert.match(Sky.moonLitPath(50, 50, 10, 0.1), /A 10 10 0 0 1 50 60/, 'waxing limb sweeps clockwise (right side)');
  assert.match(Sky.moonLitPath(50, 50, 10, 0.9), /A 10 10 0 0 0 50 60/, 'waning limb on the left');
});

test('season and greeting follow the local clock', () => {
  assert.equal(Sky.seasonFor(new Date(2026, 11, 17)), 'Winter');
  assert.equal(Sky.seasonFor(new Date(2026, 3, 1)), 'Spring');
  assert.equal(Sky.seasonFor(new Date(2026, 6, 1)), 'Summer');
  assert.equal(Sky.seasonFor(new Date(2026, 9, 1)), 'Autumn');
  assert.equal(Sky.greetingFor(new Date(2026, 11, 17, 7)), 'Good morning');
  assert.equal(Sky.greetingFor(new Date(2026, 11, 17, 13)), 'Good afternoon');
  assert.equal(Sky.greetingFor(new Date(2026, 11, 17, 20)), 'Good evening');
  assert.equal(Sky.greetingFor(new Date(2026, 11, 17, 23)), 'Late night');
  assert.equal(Sky.greetingFor(new Date(2026, 11, 17, 3)), 'Late night');
});

test('milestones only on their exact night', () => {
  assert.equal(Sky.milestoneFor(7).nights, 7);
  assert.equal(Sky.milestoneFor(8), null);
  assert.equal(Sky.milestoneFor(0), null);
  assert.equal(Sky.milestoneFor('x'), null);
  assert.equal(Sky.milestoneFor(-7), null);
  assert.ok(Sky.milestoneFor(365).line.includes('year'));
});

test('faces get moon, season and greeting tokens and a validated moon layer', () => {
  const now = new Date(2026, 11, 17, 21, 5);
  assert.equal(F.resolveText('{season} {greeting}', { now }), 'Winter Good evening');
  assert.match(F.resolveText('{moon} {moonlit}', { now }), /^[A-Z][a-z]+( [a-z]+)? \d{1,3}%$/);
  assert.ok(F.LAYER_TYPES.moon);
  const ok = F.validateFace({ lightsOutCustomFace: 1, name: 'M', layers: [Object.assign(F.defaultLayer('moon'), { id: 'm', r: 500 })] });
  assert.ok(ok.face, JSON.stringify(ok.errors || ok));
  assert.ok(ok.face.layers[0].r <= 60, 'radius clamped');
  for (const name of ['Moonrise', 'Seasons']) {
    const s = F.STARTERS.find(x => x.name === name);
    assert.ok(s && s.face && s.face.for === 'clock', name);
  }
  assert.ok(F.STARTERS.find(x => x.name === 'Moonrise').face.layers.some(l => l.type === 'moon'));
});

test('nightSky is pure: no require, no IPC, no timers, shipped and loaded before faceCanvas', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'nightSky.js'), 'utf8');
  assert.doesNotMatch(src, /require\(|ipcRenderer|window\.api|setTimeout|setInterval|fetch\(/);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('nightSky.js'));
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.indexOf('src="nightSky.js"') > 0 && html.indexOf('src="nightSky.js"') < html.indexOf('src="faceCanvas.js"'));
  assert.ok(html.indexOf('src="nightSky.js"') < html.indexOf('src="renderer.js"'));
});
