#!/usr/bin/env node
// Builds electron/store/catalog.json, the Studio Store's built-in catalog
// (docs/STORE_V1.md): original clock faces, timer faces, timer presets and
// sets that ship inside the app, so the store works offline and is never
// empty. They are unsigned (the app itself is their source) and validated
// here exactly as main validates them on install.
//
//   node scripts/build-store-starters.js          write the file
//   node scripts/build-store-starters.js --check  fail if the file is stale

'use strict';

const fs = require('fs');
const path = require('path');
const F = require('../faceCanvas');
const S = require('../storeShare');

const L = (type, props) => Object.assign(F.defaultLayer(type), props);
const lin = (angle, ...colors) => ({ type: 'linear', angle, stops: colors.map((c, i) => ({ at: Math.round((i / (colors.length - 1)) * 100) / 100, color: c })) });
const rad = (...colors) => ({ type: 'radial', angle: 0, stops: colors.map((c, i) => ({ at: Math.round((i / (colors.length - 1)) * 100) / 100, color: c })) });
const face = (name, target, background, layers, extra = {}) => ({ lightsOutCustomFace: 1, for: target, name, author: 'Lights Out', license: 'CC0', background, layers, ...extra });
const hands = (color, second, opts = {}) => [
  L('hand', { id: 'hour', hand: 'hour', shape: opts.shape || 'taper', length: opts.hourLen || 24, tail: 4, width: opts.hourW || 3.8, color }),
  L('hand', { id: 'minute', hand: 'minute', shape: opts.shape || 'taper', length: opts.minLen || 38, tail: 5, width: opts.minW || 2.8, color }),
  ...(second ? [L('hand', { id: 'second', hand: 'second', shape: opts.secShape || 'lollipop', length: 40, tail: 9, width: 0.6, color: second, motion: opts.motion || 'sweep' })] : []),
  L('circle', { id: 'cap', r: 1.8, fill: second || color })
];

const clockFaces = [
  face('Aurora', 'clock', lin(160, '#06121c', '#0b2a2f', '#1a1240'), [
    L('circle', { id: 'veil', y: 30, r: 40, fill: rad('#64fff0', '#0b2a2f'), opacity: 0.25 }),
    L('arc', { id: 'sec', r: 46, width: 0.8, color: lin(90, '#64fff0', '#a855f7'), bind: 'seconds' }),
    L('text', { id: 'time', y: 47, text: '{h}:{mm}', font: 'segoe-light', size: 22, color: '#e9fffd' }),
    L('text', { id: 'date', y: 62, text: '{weekday}', size: 5, weight: '400', color: '#7fd8cf', upper: true, spacing: 1.2 })
  ]),
  face('Graphite', 'clock', rad('#2b2f36', '#121418'), [
    L('ticks', { id: 'ticks', r: 47, color: '#5a616c', majorColor: '#e6e8eb', length: 2.4, majorLength: 6, majorWidth: 1.8 }),
    L('numerals', { id: 'nums', r: 35, set: 'quarters', font: 'bahnschrift', size: 9, color: '#e6e8eb' }),
    L('text', { id: 'date', x: 70, y: 50, text: '{day}', font: 'bahnschrift', size: 5, color: '#ff8a3d' }),
    ...hands('#e6e8eb', '#ff8a3d', { shape: 'sword' })
  ]),
  face('Sakura', 'clock', lin(200, '#fff1f3', '#ffd9e0'), [
    L('circle', { id: 'petal-1', x: 30, y: 26, r: 10, fill: '#ffb3c4', opacity: 0.55 }),
    L('circle', { id: 'petal-2', x: 72, y: 70, r: 14, fill: '#ff9fb6', opacity: 0.45 }),
    L('circle', { id: 'petal-3', x: 76, y: 30, r: 6, fill: '#ffc9d5', opacity: 0.7 }),
    L('ticks', { id: 'ticks', r: 46, count: '12', color: '#b0445f', majorColor: '#b0445f', majorLength: 3, majorWidth: 1.4 }),
    ...hands('#6e2238', '#d9466b', { shape: 'dauphine', hourW: 4.4, minW: 3.4 })
  ]),
  face('Terminal', 'clock', '#020603', [
    L('text', { id: 'prompt', x: 14, y: 34, text: '> now', font: 'consolas', size: 5, weight: '400', color: '#2fbf5b', align: 'start' }),
    L('text', { id: 'time', x: 14, y: 48, text: '{hh}:{mm}:{ss}', font: 'consolas', size: 13, weight: '600', color: '#7dff9e', align: 'start' }),
    L('text', { id: 'date', x: 14, y: 60, text: '{year}-{mon}-{day} {wd}', font: 'consolas', size: 4.2, weight: '400', color: '#2fbf5b', align: 'start', upper: true }),
    L('text', { id: 'next', x: 14, y: 68, text: 'next: {next}', font: 'consolas', size: 4.2, weight: '400', color: '#1e7a3a', align: 'start' }),
    L('rect', { id: 'cursor', x: 80, y: 48, w: 2.5, h: 10, rx: 0, fill: '#7dff9e', opacity: 0.8 })
  ]),
  face('Brass Chronometer', 'clock', rad('#3a2a14', '#120c05'), [
    L('circle', { id: 'bezel', r: 47, fill: '', stroke: '#c9a96e', strokeWidth: 1.2 }),
    L('ticks', { id: 'ticks', r: 45, color: '#8a7246', majorColor: '#e8cf98', length: 1.6, majorLength: 4.5, majorWidth: 1.4 }),
    L('numerals', { id: 'nums', r: 35, set: 'roman', font: 'cambria', size: 6.5, weight: '400', color: '#e8cf98' }),
    L('circle', { id: 'sub', y: 66, r: 8, fill: '#1c140a', stroke: '#8a7246', strokeWidth: 0.4 }),
    L('hand', { id: 'sub-sec', y: 66, hand: 'second', shape: 'line', length: 7, tail: 1.5, width: 0.5, color: '#e8cf98', motion: 'tick' }),
    L('hand', { id: 'hour', hand: 'hour', shape: 'arrow', length: 22, tail: 3, width: 1.6, color: '#e8cf98' }),
    L('hand', { id: 'minute', hand: 'minute', shape: 'arrow', length: 36, tail: 4, width: 1.2, color: '#e8cf98' }),
    L('circle', { id: 'cap', r: 2, fill: '#c9a96e' })
  ]),
  face('Neon Arcade', 'clock', '#07020f', [
    L('arc', { id: 'h', r: 44, width: 3, color: lin(0, '#ff3fd2', '#a855f7'), track: '#1a0b2b', bind: 'hours' }),
    L('arc', { id: 'm', r: 38, width: 3, color: lin(0, '#22d3ee', '#5b8cff'), track: '#0b1a2b', bind: 'minutes' }),
    L('arc', { id: 's', r: 32, width: 1.4, color: '#faff6b', track: '#1a1a0b', bind: 'seconds' }),
    L('text', { id: 'time', y: 50, text: '{hh}:{mm}', font: 'impact', size: 12, weight: '400', color: '#ffffff', spacing: 1 })
  ]),
  face('Swiss Rail', 'clock', '#fafafa', [
    L('ticks', { id: 'ticks', r: 47, color: '#111111', majorColor: '#111111', length: 3.5, width: 0.9, majorLength: 10, majorWidth: 3 }),
    L('hand', { id: 'hour', hand: 'hour', shape: 'line', length: 26, tail: 8, width: 4.6, color: '#111111' }),
    L('hand', { id: 'minute', hand: 'minute', shape: 'line', length: 40, tail: 9, width: 3.6, color: '#111111' }),
    L('hand', { id: 'second', hand: 'second', shape: 'lollipop', length: 34, tail: 12, width: 0.9, color: '#e1251b', motion: 'sweep' })
  ]),
  face('Deep Ocean', 'clock', rad('#0b3a5a', '#03111c'), [
    L('circle', { id: 'bubble-1', x: 28, y: 70, r: 3, fill: '', stroke: '#5fc4ff', strokeWidth: 0.4, opacity: 0.6 }),
    L('circle', { id: 'bubble-2', x: 34, y: 62, r: 1.6, fill: '', stroke: '#5fc4ff', strokeWidth: 0.3, opacity: 0.5 }),
    L('arc', { id: 'depth', r: 45, width: 6, start: 200, sweep: 140, color: lin(90, '#5fc4ff', '#0b3a5a'), cap: 'butt', bind: 'none', opacity: 0.6 }),
    L('ticks', { id: 'ticks', r: 47, count: '12', color: '#5fc4ff', majorColor: '#d8f2ff', majorLength: 6, majorWidth: 2.4 }),
    ...hands('#d8f2ff', '#ffb347', { shape: 'sword', hourW: 4.6, minW: 3.4 })
  ]),
  face('Minimal Dot', 'clock', '#0c0c0e', [
    L('ticks', { id: 'hours', r: 44, count: '12', length: 0.2, width: 1.6, color: '#3a3a40', major: 'quarters', majorLength: 0.2, majorWidth: 2.6, majorColor: '#f2f2f2' }),
    L('hand', { id: 'hour', hand: 'hour', shape: 'line', length: 22, tail: 0, width: 2.2, color: '#f2f2f2' }),
    L('hand', { id: 'minute', hand: 'minute', shape: 'line', length: 36, tail: 0, width: 1.4, color: '#f2f2f2' }),
    L('circle', { id: 'cap', r: 2.6, fill: '#ff4d6d' })
  ]),
  face('Sunset Gradient', 'clock', lin(180, '#2b1055', '#d53369', '#ffb347'), [
    L('circle', { id: 'sun', y: 66, r: 16, fill: lin(180, '#ffe29f', '#ff9f43') }),
    L('rect', { id: 'horizon', y: 76, w: 100, h: 0.6, rx: 0, fill: '#2b1055', opacity: 0.6 }),
    L('text', { id: 'time', y: 36, text: '{h}:{mm}', font: 'segoe-light', size: 20, color: '#fff4e6' }),
    L('text', { id: 'ampm', y: 49, text: '{ampm} · {wd}', size: 4.4, color: '#ffe0f0', upper: true, spacing: 1 })
  ]),
  face('Bauhaus', 'clock', '#efe9dc', [
    L('circle', { id: 'red', x: 32, y: 34, r: 14, fill: '#d9402b' }),
    L('rect', { id: 'blue', x: 68, y: 66, w: 26, h: 26, rx: 0, fill: '#2347a8' }),
    L('rect', { id: 'yellow', x: 70, y: 30, w: 18, h: 6, rx: 0, fill: '#f2b51d', rotate: -20 }),
    ...hands('#1b1b1b', '', { shape: 'line', hourW: 3.6, minW: 2.4 })
  ]),
  face('Moon Phase', 'clock', rad('#1b2440', '#05070f'), [
    L('circle', { id: 'moon', y: 34, r: 9, fill: rad('#fdf6d8', '#cfc6a3') }),
    L('circle', { id: 'shadow', x: 54, y: 32, r: 8.6, fill: '#121a30', opacity: 0.92 }),
    L('ticks', { id: 'stars', r: 46, count: '60', length: 0.3, width: 0.5, color: '#4a5580', major: 'hours', majorLength: 0.8, majorWidth: 0.9, majorColor: '#cfd8ff' }),
    L('text', { id: 'time', y: 60, text: '{h}:{mm}', font: 'georgia', size: 13, weight: '400', color: '#f2ecd7' }),
    L('text', { id: 'date', y: 72, text: '{month} {day}', font: 'georgia', size: 4.4, weight: '400', color: '#8f98c2' })
  ]),
  face('Pilot', 'clock', '#101214', [
    L('ticks', { id: 'ticks', r: 47, color: '#cfd3d6', majorColor: '#ffffff', length: 2.4, width: 0.5, majorLength: 6, majorWidth: 1.6 }),
    L('numerals', { id: 'nums', r: 35, font: 'bahnschrift', size: 8, weight: '600', color: '#ffffff' }),
    L('rect', { id: 'marker', y: 8, w: 0.1, h: 0.1, rx: 0, fill: '#ffffff' }),
    L('text', { id: 'tri', y: 6.5, text: '▼', size: 5, color: '#f5c242' }),
    ...hands('#f2f2f2', '#f5c242', { shape: 'sword', hourW: 4.2, minW: 3.2 })
  ]),
  face('Lava Lamp', 'clock', lin(170, '#1b0b2b', '#3a0f2a'), [
    L('circle', { id: 'blob-1', x: 38, y: 64, r: 16, fill: rad('#ff6a3d', '#ff2e63'), opacity: 0.75 }),
    L('circle', { id: 'blob-2', x: 64, y: 34, r: 11, fill: rad('#ffb347', '#ff6a3d'), opacity: 0.7 }),
    L('circle', { id: 'blob-3', x: 62, y: 76, r: 6, fill: '#ff2e63', opacity: 0.6 }),
    L('text', { id: 'time', y: 50, text: '{h}:{mm}', font: 'arial-black', size: 15, color: '#fff2e6' })
  ]),
  face('Typewriter', 'clock', '#f3ecdc', [
    L('text', { id: 'it-is', y: 34, text: 'it is', font: 'courier', size: 6, weight: '400', color: '#6b5d4f' }),
    L('text', { id: 'time', y: 48, text: '{h}:{mm} {ampm}', font: 'courier', size: 11, weight: '600', color: '#2b2622' }),
    L('text', { id: 'date', y: 62, text: '{weekday}, {month} {day}', font: 'courier', size: 4.2, weight: '400', color: '#6b5d4f' }),
    L('rect', { id: 'rule', y: 70, w: 40, h: 0.4, rx: 0, fill: '#6b5d4f' })
  ])
];

const timerFaces = [
  face('Hourglass', 'timer', lin(180, '#1a1208', '#0a0704'), [
    L('rect', { id: 'top', y: 33, w: 30, h: 22, rx: 3, fill: lin(180, '#f3d28a', '#b88a3d'), opacity: 0.85 }),
    L('rect', { id: 'bottom', y: 67, w: 30, h: 22, rx: 3, fill: '#2a1d0c', stroke: '#b88a3d', strokeWidth: 0.5 }),
    L('arc', { id: 'left', r: 47, width: 1.2, color: '#f3d28a', bind: 'left' }),
    L('text', { id: 'time', y: 50, text: '{left}', font: 'georgia', size: 10, weight: '400', color: '#fff3dc' })
  ]),
  face('Pulse', 'timer', '#05070a', [
    L('arc', { id: 'track', r: 44, width: 8, color: '#10161d', bind: 'none' }),
    L('arc', { id: 'left', r: 44, width: 8, cap: 'round', color: lin(0, '#ff2e63', '#ff9f43'), bind: 'left' }),
    L('arc', { id: 'sec', r: 36, width: 0.6, color: '#ff9f43', bind: 'seconds' }),
    L('text', { id: 'time', y: 48, text: '{left}', font: 'bahnschrift', size: 17, weight: '600', color: '#ffffff' }),
    L('text', { id: 'ending', y: 61, text: 'then {ending}', size: 4.2, color: '#ff9f43', upper: true, spacing: 0.8 })
  ]),
  face('Glacier', 'timer', lin(200, '#e9f6ff', '#bfe3f7'), [
    L('arc', { id: 'track', r: 43, width: 3, color: '#d2ecfa', bind: 'none' }),
    L('arc', { id: 'left', r: 43, width: 3, color: lin(90, '#3a8bd6', '#6fd3ff'), bind: 'left' }),
    L('text', { id: 'time', y: 47, text: '{left}', font: 'segoe-light', size: 17, color: '#0d3554' }),
    L('text', { id: 'ends', y: 60, text: 'ends {ends}', size: 4.4, weight: '400', color: '#3a6a8a' }),
    L('text', { id: 'clock', y: 70, text: 'now {h}:{mm}', size: 3.8, weight: '400', color: '#5a8aa8' })
  ]),
  face('Night Sky Countdown', 'timer', rad('#16204a', '#04060f'), [
    L('ticks', { id: 'stars', r: 47, count: '60', length: 0.3, width: 0.5, color: '#3b4a80', major: 'quarters', majorLength: 1.2, majorWidth: 1, majorColor: '#e6ecff' }),
    L('arc', { id: 'done', r: 41, width: 1.6, color: '#c9c4ee', bind: 'done' }),
    L('circle', { id: 'moon', y: 30, r: 5, fill: '#fdf6d8' }),
    L('text', { id: 'time', y: 52, text: '{left}', font: 'georgia', size: 15, weight: '400', color: '#f2ecd7' }),
    L('text', { id: 'name', y: 64, text: '{name}', font: 'georgia', size: 4.6, weight: '400', color: '#9aa3d6' })
  ]),
  face('Battery', 'timer', '#0a0d0b', [
    L('rect', { id: 'shell', y: 50, w: 56, h: 26, rx: 4, fill: '', stroke: '#7dff9e', strokeWidth: 1.2 }),
    L('rect', { id: 'nub', x: 80, y: 50, w: 3, h: 9, rx: 1, fill: '#7dff9e' }),
    L('arc', { id: 'left', r: 46, width: 1, color: '#7dff9e', bind: 'left' }),
    L('text', { id: 'time', y: 50, text: '{left}', font: 'consolas', size: 10, weight: '600', color: '#d8ffe2' }),
    L('text', { id: 'label', y: 72, text: '{ending} at {ends}', font: 'consolas', size: 3.8, weight: '400', color: '#4fb86b', upper: true })
  ])
];

const presets = [
  { name: 'Movie night', icon: '🎬', color: '#a855f7', length: { mode: 'duration', minutes: 150 }, ending: 'sleep', warningMinutes: 5, ring: 'midnight', sound: 'off', description: 'A film and then sleep.' },
  { name: 'Power nap', icon: '⚡', color: '#34d399', length: { mode: 'duration', minutes: 20 }, ending: 'none', warningMinutes: 1, ring: 'neon', sound: 'brownnoise', description: 'Twenty minutes, no PC action.' },
  { name: 'Deep work', icon: '◎', color: '#22d3ee', length: { mode: 'duration', minutes: 50 }, ending: 'lock', warningMinutes: 2, ring: 'minimal', sound: 'whitenoise', description: 'Fifty focused minutes, then lock.' },
  { name: 'Rain and sleep', icon: '🌧', color: '#5b8cff', length: { mode: 'duration', minutes: 45 }, ending: 'sleep', warningMinutes: 3, ring: 'glow', sound: 'rain', description: 'Rain sounds, then sleep.' },
  { name: 'Gaming curfew', icon: '🎮', color: '#fb7185', length: { mode: 'clock', at: '23:00' }, ending: 'sleep', warningMinutes: 10, ring: 'neon', sound: '', description: 'Play until 11 PM, with a ten-minute warning.' },
  { name: 'Ocean wind-down', icon: '🌊', color: '#22d3ee', length: { mode: 'duration', minutes: 30 }, ending: 'sleep', warningMinutes: 2, ring: 'solid', sound: 'ocean', description: 'Waves for half an hour, then sleep.' },
  { name: 'Download overnight', icon: '⬇', color: '#f59e0b', length: { mode: 'duration', minutes: 240 }, ending: 'shutdown', warningMinutes: 5, ring: 'minimal', sound: 'off', description: 'Four hours for a big download, then shut down.' },
  { name: 'Pomodoro', icon: '🍅', color: '#fb7185', length: { mode: 'duration', minutes: 25 }, ending: 'none', warningMinutes: 0, ring: 'solid', sound: '', description: 'One 25-minute focus block.' }
].map(p => ({ lightsOutTimer: 1, author: 'Lights Out', license: 'CC0', ...p, length: { minutes: 30, at: '23:30', ...p.length } }));

const find = (list, name) => list.find(f => f.name === name);
const sets = [
  { name: 'Cinema set', clock: find(clockFaces, 'Moon Phase'), timer: find(timerFaces, 'Night Sky Countdown'), preset: find(presets, 'Movie night') },
  { name: 'Focus set', clock: find(clockFaces, 'Terminal'), timer: F.STARTERS.find(s => s.name === 'Mission Control').face, preset: find(presets, 'Deep work') },
  { name: 'Ember set', clock: F.STARTERS.find(s => s.name === 'Ember').face, timer: F.STARTERS.find(s => s.name === 'Candle').face, preset: find(presets, 'Rain and sleep') },
  { name: 'Arcade set', clock: find(clockFaces, 'Neon Arcade'), timer: find(timerFaces, 'Pulse'), preset: find(presets, 'Gaming curfew') },
  { name: 'Tide set', clock: find(clockFaces, 'Deep Ocean'), timer: find(timerFaces, 'Glacier'), preset: find(presets, 'Ocean wind-down') }
].map(s => ({ lightsOutSet: 1, author: 'Lights Out', license: 'CC0', ...s }));

function validated() {
  const items = [];
  const push = (kind, item) => {
    const r = S.validateItem(kind, item);
    if (!r.ok) throw new Error(`${kind} ${item.name}: ${r.error}`);
    if (r.ignored.length) throw new Error(`${kind} ${item.name}: ${JSON.stringify(r.ignored)}`);
    items.push(r.item);
  };
  for (const s of F.STARTERS) push('custom', s.face);
  for (const f of clockFaces) push('custom', f);
  for (const f of timerFaces) push('custom', f);
  for (const p of presets) push('mode', p);
  for (const s of sets) push('set', s);
  return items;
}

function build() {
  return `${JSON.stringify(S.buildCatalog('Lights Out built-in', validated()), null, 1)}\n`;
}

if (require.main === module) {
  const out = path.join(__dirname, '..', 'store', 'catalog.json');
  const text = build();
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : '';
    if (current !== text) { console.error('store/catalog.json is stale: run node scripts/build-store-starters.js'); process.exit(1); }
    console.log('store/catalog.json is current.');
  } else {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, text);
    const parsed = S.parseCatalogText(text);
    console.log(`Wrote ${out}: ${parsed.items.length} items.`);
  }
}

module.exports = { build, clockFaces, timerFaces, presets, sets };
