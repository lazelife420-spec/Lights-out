'use strict';

// Quiet House and School Night: main.js applyNightModeHouse, run with the real
// nightModes, houseModes and wifiTimers modules and stubbed leaves (settings,
// lights, content blocker). Nothing reaches a light, a router or the hosts file.

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function extractFunction(source, name) {
  const header = source.match(new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`));
  if (!header) throw new Error(`function ${name} not found`);
  let i = header.index + header[0].length;
  for (let depth = 1; depth > 0 && i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')') depth--;
  }
  while (source[i] !== '{') i++;
  i++;
  for (let depth = 1; depth > 0 && i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
  }
  return source.slice(header.index, i);
}

const READY_WIFI = { enabled: true, provider: 'netgear', deviceMacs: ['AA:BB:CC:DD:EE:01'], runTimers: true, timers: [] };

function harness({ wifi = READY_WIFI, app = {}, lights = { enabled: true, provider: 'wiz' }, qa = false, blockSites = { success: true, sites: 40 } } = {}) {
  const sections = { wifiGuard: JSON.parse(JSON.stringify(wifi)), app, contentBlocker: {} };
  const calls = { scenes: [], sites: 0, saves: [], sent: [] };
  // A fixed evening clock (21:30 local) for `new Date()` inside main.js code, so
  // School Night's "Wi-Fi off until 07:00" is a real 9.5 h window whatever time
  // the tests run. With the real clock this failed before 07:00 (window too
  // short) and from 07:00 to 15:00 (more than 16 hours away).
  const evening = new Date(2026, 0, 14, 21, 30, 0).getTime();
  class FixedDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(evening); }
    static now() { return evening; }
  }
  const sandbox = {
    console,
    Date: FixedDate,
    nightModes: require('../nightModes'),
    houseModes: require('../houseModes'),
    wifiTimers: require('../wifiTimers'),
    QA_POWER_LOCK: qa,
    INSTALLER_QA_MODE: false,
    windDownChanges: {},
    settingsStore: {
      getSection: name => sections[name] || null,
      updateSection: (name, patch) => { calls.saves.push({ name, patch }); sections[name] = { ...sections[name], ...patch }; }
    },
    smartLights: { getConfig: () => lights },
    lightControl: { applyScene: async (ref, scenes, options) => { calls.scenes.push({ ref, options }); return { success: true }; } },
    savedLightScenes: () => [],
    contentBlocker: { DEFAULT_BLOCKLIST: ['x.com'], blockSites: async () => { calls.sites++; return blockSites; } },
    mainWindow: { isDestroyed: () => false, webContents: { send: (channel, data) => calls.sent.push({ channel, data }) } },
    writeStartupLog: () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext([
    extractFunction(mainSource, 'nightModeContext'),
    extractFunction(mainSource, 'applyNightModeHouse'),
    'this.apply = applyNightModeHouse; this.ctx = nightModeContext;'
  ].join('\n'), sandbox);
  return { apply: sandbox.apply, ctx: sandbox.ctx, calls, sections };
}

test('School Night is available only when Wi-Fi timers are really ready', () => {
  assert.equal(harness().ctx().wifiTimersReady, true);
  assert.match(harness({ wifi: { ...READY_WIFI, runTimers: false } }).ctx().wifiProblem, /Run Wi-Fi timers is off/);
  assert.match(harness({ wifi: { ...READY_WIFI, provider: 'tplink' } }).ctx().wifiProblem, /TP-Link/);
  assert.match(harness({ wifi: { ...READY_WIFI, provider: 'adapter' } }).ctx().wifiProblem, /adapter/);
  assert.match(harness({ wifi: { ...READY_WIFI, deviceMacs: [] } }).ctx().wifiProblem, /no devices/);
  assert.match(harness({ wifi: { ...READY_WIFI, enabled: false } }).ctx().wifiProblem, /off/);
});

test('School Night: night lights, a one-time Wi-Fi timer until 07:00, and websites blocked', async () => {
  const h = harness();
  const steps = await h.apply('school-night', { dryRun: false });
  assert.equal(steps.lights.status, 'done');
  assert.deepEqual(h.calls.scenes[0].ref, { kind: 'builtin', id: 'night' });
  assert.equal(h.calls.scenes[0].options.realLightsAllowed, true);
  assert.equal(steps.wifi.status, 'scheduled');
  const timer = h.sections.wifiGuard.timers.find(t => t.id === 'wifi-mode-school-night');
  assert.equal(timer.repeat, 'once');
  assert.equal(timer.end, '07:00');
  assert.deepEqual(timer.devices, ['aa:bb:cc:dd:ee:01']);
  assert.equal(steps.sites.status, 'done');
  assert.equal(h.calls.sites, 1);
  assert.ok(h.calls.sent.some(m => m.channel === 'night-mode-house'));
});

test('Test Mode and QA launches never touch Wi-Fi or the hosts file', async () => {
  const dry = harness();
  const steps = await dry.apply('school-night', { dryRun: true });
  assert.equal(steps.wifi.status, 'skipped');
  assert.equal(steps.sites.status, 'skipped');
  assert.equal(dry.calls.saves.length, 0);
  assert.equal(dry.calls.sites, 0);
  const qa = harness({ qa: true });
  const qaSteps = await qa.apply('school-night', { dryRun: false });
  assert.match(qaSteps.wifi.reason, /QA/);
  assert.equal(qa.calls.scenes[0].options.realLightsAllowed, false, 'QA reaches only loopback lights');
  assert.equal(qa.calls.sites, 0);
});

test('a phone start never asks for administrator rights on the PC', async () => {
  const h = harness();
  const steps = await h.apply('school-night', { dryRun: false, remote: true });
  assert.equal(steps.sites.status, 'skipped');
  assert.equal(h.calls.sites, 0);
  assert.equal(steps.wifi.status, 'scheduled');
});

test('Quiet House runs without Wi-Fi timers and says what it left out', async () => {
  const h = harness({ wifi: { enabled: false } });
  const steps = await h.apply('quiet-house', { dryRun: false });
  assert.equal(steps.lights.status, 'done');
  assert.equal(steps.wifi.status, 'skipped');
  assert.match(steps.wifi.reason, /Wi-Fi Guard is off/);
  assert.equal(steps.sites.status, 'skipped');
});

test('School Night without Wi-Fi timers applies nothing', async () => {
  const h = harness({ wifi: { ...READY_WIFI, runTimers: false } });
  assert.equal(await h.apply('school-night', { dryRun: false }), null);
  assert.equal(h.calls.scenes.length, 0);
});

test('a Mode never pushes out one of the owner\'s Wi-Fi timers', async () => {
  const own = Array.from({ length: 16 }, (_, n) => ({ id: `wifi-own-${n}`, label: `Own ${n}`, repeat: 'weekly', days: ['mon'], start: '21:00', end: '22:00', enabled: true, devices: ['aa:bb:cc:dd:ee:01'] }));
  const h = harness({ wifi: { ...READY_WIFI, timers: own } });
  const steps = await h.apply('quiet-house', { dryRun: false });
  assert.equal(steps.wifi.status, 'failed');
  assert.match(steps.wifi.reason, /already 16/);
  assert.equal(h.calls.saves.length, 0);
});

test('modes without house settings change nothing', async () => {
  const h = harness();
  assert.equal(await h.apply('quick-sleep', { dryRun: false }), null);
  assert.equal(h.calls.scenes.length + h.calls.saves.length + h.calls.sites, 0);
});
