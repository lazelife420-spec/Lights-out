// Whole-house Modes: one tap sets the lights, Wi-Fi Guard, the timer and how
// the PC ends, together.
//
// - A house mode is data, never a script: a name, an optional light scene, a
//   Wi-Fi choice ('leave' or 'block'), a timer length and an ending. main.js
//   validates it again on every start, so a hand-edited file never reaches a
//   light, a router or the PC.
// - The timer is the owner. A house mode starts an ordinary run first; only a
//   run that really started changes the lights or Wi-Fi. A refused start
//   (another run active, a ritual turned off) changes nothing.
// - Wi-Fi 'block' uses the run's own Wi-Fi Guard session, the same one the
//   dim phase uses, so the run's end restores it and the power gate waits for
//   that restore exactly as today. Test Mode and QA launches never block.
// - Lights go through lightControl.applyScene with the usual QA rule (QA,
//   proof and installer launches reach only loopback lights).
//
// Everything here is pure; main.js wires it to the run, lights and Wi-Fi.

'use strict';

const lightScenes = require('./lightScenes');

const SETTINGS_SECTION = 'houseModes';
const MAX_MODES = 8;
const MAX_NAME_LENGTH = 32;
const MIN_MINUTES = 1;
const MAX_MINUTES = 24 * 60;
const MODE_ID_PATTERN = /^house-[a-z0-9-]{1,40}$/;
const MODE_KEYS = Object.freeze(['id', 'name', 'lights', 'wifi', 'minutes', 'action']);
const WIFI_CHOICES = Object.freeze(['leave', 'block']);
// Endings a house mode may use. Restart and log out are left out: neither
// settles a house for the night.
const HOUSE_ACTIONS = Object.freeze(['sleep', 'shutdown', 'hibernate', 'lock']);

// Shown until the user saves their own list.
const DEFAULT_MODES = Object.freeze([
  Object.freeze({ id: 'house-quiet', name: 'Quiet Evening', lights: Object.freeze({ kind: 'builtin', id: 'night' }), wifi: 'block', minutes: 30, action: 'sleep' }),
  Object.freeze({ id: 'house-movie', name: 'Movie Night', lights: Object.freeze({ kind: 'builtin', id: 'dim' }), wifi: 'leave', minutes: 120, action: 'sleep' }),
  Object.freeze({ id: 'house-all-off', name: 'All Off', lights: Object.freeze({ kind: 'builtin', id: 'off' }), wifi: 'block', minutes: 10, action: 'shutdown' })
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

// -> { ok: true, mode } | { ok: false, error }
function validateMode(input) {
  if (!isPlainObject(input)) return { ok: false, error: 'This house mode is not valid.' };
  if (Object.keys(input).some(key => !MODE_KEYS.includes(key))) return { ok: false, error: 'This house mode has a field Lights Out does not accept.' };
  if (typeof input.id !== 'string' || !MODE_ID_PATTERN.test(input.id)) return { ok: false, error: 'This house mode has no valid identity.' };
  const name = cleanName(input.name);
  if (!name) return { ok: false, error: 'Name the house mode.' };
  let lights = null;
  if (input.lights !== null && input.lights !== undefined) {
    lights = lightScenes.validateSceneRef(input.lights);
    if (!lights) return { ok: false, error: `Choose a light scene for ${name}, or leave the lights alone.` };
    if (lights.kind === 'builtin' && !lightScenes.builtInScene(lights.id)) return { ok: false, error: `${name} uses a light scene Lights Out does not have.` };
  }
  const wifi = input.wifi === undefined ? 'leave' : input.wifi;
  if (!WIFI_CHOICES.includes(wifi)) return { ok: false, error: `Choose what ${name} does with Wi-Fi.` };
  const minutes = input.minutes;
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) {
    return { ok: false, error: `Set a timer for ${name} between 1 minute and 24 hours.` };
  }
  if (!HOUSE_ACTIONS.includes(input.action)) return { ok: false, error: `Choose how ${name} ends the PC.` };
  return { ok: true, mode: { id: input.id, name, lights, wifi, minutes, action: input.action } };
}

function cloneDefaults() {
  return DEFAULT_MODES.map(mode => ({ ...mode, lights: mode.lights ? { ...mode.lights } : null }));
}

// The stored list: valid modes with unique IDs, at most 8. A section that was
// never saved shows the defaults; a saved empty list stays empty.
function validateLibrary(section) {
  if (!isPlainObject(section) || !Array.isArray(section.modes)) return cloneDefaults();
  const out = [];
  const seen = new Set();
  for (const raw of section.modes) {
    const checked = validateMode(raw);
    if (!checked.ok || seen.has(checked.mode.id) || out.length >= MAX_MODES) continue;
    seen.add(checked.mode.id);
    out.push(checked.mode);
  }
  return out;
}

// What the editor saves: every mode valid, or nothing is saved.
function checkForSave(input) {
  if (!Array.isArray(input)) return { ok: false, error: 'The house modes are not valid. Nothing was saved.' };
  if (input.length > MAX_MODES) return { ok: false, error: `Keep at most ${MAX_MODES} house modes. Nothing was saved.` };
  const out = [];
  const seen = new Set();
  const names = new Set();
  for (const raw of input) {
    const checked = validateMode(raw);
    if (!checked.ok) return { ok: false, error: `${checked.error} Nothing was saved.` };
    if (seen.has(checked.mode.id)) return { ok: false, error: 'Two house modes share an identity. Nothing was saved.' };
    const key = checked.mode.name.toLowerCase();
    if (names.has(key)) return { ok: false, error: `Two house modes are called ${checked.mode.name}. Nothing was saved.` };
    seen.add(checked.mode.id);
    names.add(key);
    out.push(checked.mode);
  }
  return { ok: true, modes: out };
}

function newModeId(modes, random = Math.random) {
  const taken = new Set((modes || []).map(mode => mode.id));
  for (let n = 0; n < 64; n++) {
    const id = `house-${Math.floor(random() * 0x7fffffff).toString(36)}`;
    if (MODE_ID_PATTERN.test(id) && !taken.has(id)) return id;
  }
  return `house-${Date.now().toString(36)}`;
}

// Wi-Fi Guard set up well enough for a house mode to block: on, with a
// router or webhook provider. The Wi-Fi adapter (this PC's own Wi-Fi) is left
// out, as for Wi-Fi timers: it would cut this PC's lights and phone link too.
// TP-Link is left out as well: its driver refuses, it cannot confirm a block.
function wifiReady(wifiConfig) {
  return Boolean(isPlainObject(wifiConfig) && wifiConfig.enabled === true
    && ['asus', 'netgear', 'hitron', 'unifi', 'mikrotik', 'webhook'].includes(wifiConfig.provider));
}

// The light ids a saved scene names; null for a built-in scene (every light
// that is set up) or none.
function sceneLightIds(ref, savedScenes = []) {
  if (!ref || ref.kind !== 'saved') return null;
  const scene = (Array.isArray(savedScenes) ? savedScenes : []).find(item => item && item.id === ref.id);
  return scene && Array.isArray(scene.lights) ? scene.lights.map(light => String(light.light)) : null;
}

// The devices a Mode's Wi-Fi block covers, by the names given in Settings.
function wifiDevices(wifiConfig) {
  const config = isPlainObject(wifiConfig) ? wifiConfig : {};
  if (config.provider === 'webhook') return { webhook: true, names: [], unnamed: 0 };
  const { macKey, validateDeviceNames } = require('./wifiTimers');
  const macs = [...new Set((Array.isArray(config.deviceMacs) ? config.deviceMacs : []).map(macKey).filter(Boolean))];
  const known = validateDeviceNames(config.deviceNames, macs);
  const names = macs.map(mac => known[mac]).filter(Boolean);
  return { webhook: false, names, unnamed: macs.length - names.length };
}

// The plan for one start, before anything happens. ctx:
//   wifiConfig   the wifiGuard settings section
//   lightsReady  smart lights are set up (a provider is on)
//   dryRun       Test Mode is on
//   qaLaunch     a QA, proof or installer-verification launch
// -> { timer, lights: { run, ref?, reason? }, wifi: { run, reason? } }
// True when a Mode's light scene turns every light it names off: the built-in
// Off scene, or a saved scene whose every light is off. Used for the nightly
// proof, so it errs towards false (a scene that leaves any light on is not
// "lights off").
function sceneTurnsLightsOff(ref, savedScenes = []) {
  if (!ref || typeof ref !== 'object') return false;
  if (ref.kind === 'builtin') {
    const scene = lightScenes.builtInScene(ref.id);
    return Boolean(scene && scene.look && scene.look.on === false);
  }
  if (ref.kind === 'saved') {
    const scene = (Array.isArray(savedScenes) ? savedScenes : []).find(item => item && item.id === ref.id);
    return Boolean(scene && Array.isArray(scene.lights) && scene.lights.length && scene.lights.every(light => light && light.on === false));
  }
  return false;
}

// Tonight only: the length and ending set on the Timer page, for one start.
// The saved Mode keeps its own. Anything out of range refuses the start, so
// the run is never a different one from the plan on screen.
const TONIGHT_ACTIONS = Object.freeze([...HOUSE_ACTIONS, 'restart', 'none']);
function forTonight(mode, tonight) {
  if (tonight === undefined || tonight === null) return { ok: true, mode };
  if (!isPlainObject(tonight) || !Number.isInteger(tonight.seconds) || tonight.seconds < 1
    || tonight.seconds > MAX_MINUTES * 60 || !TONIGHT_ACTIONS.includes(tonight.action)) {
    return { ok: false, error: 'The time or ending on the Timer page is not valid. Nothing was changed.' };
  }
  return { ok: true, mode: { ...mode, seconds: tonight.seconds, action: tonight.action } };
}

function planStart(mode, ctx = {}) {
  const plan = {
    timer: { durationSeconds: mode.seconds || mode.minutes * 60, action: mode.action },
    lights: { run: false, reason: 'left as they are' },
    wifi: { run: false, reason: 'left as it is' }
  };
  if (mode.lights) {
    if (!ctx.lightsReady) plan.lights = { run: false, reason: 'smart lights are not set up' };
    // Test Mode promises that no lights or Wi-Fi change (first run says so).
    else if (ctx.dryRun) plan.lights = { run: false, reason: 'Test Mode leaves the lights as they are' };
    else plan.lights = { run: true, ref: { ...mode.lights } };
  }
  if (mode.wifi === 'block') {
    if (!wifiReady(ctx.wifiConfig)) plan.wifi = { run: false, reason: 'Wi-Fi Guard is off or uses this PC\'s Wi-Fi adapter' };
    else if (ctx.qaLaunch) plan.wifi = { run: false, reason: 'a QA launch never changes the network' };
    else if (ctx.dryRun) plan.wifi = { run: false, reason: 'Test Mode keeps Wi-Fi on' };
    else plan.wifi = { run: true };
  }
  return plan;
}

// One line for the card and the start notice.
function describe(mode, sceneNames = {}) {
  const parts = [];
  if (mode.lights) parts.push(`Lights: ${sceneNames[mode.lights.id] || lightScenes.builtInScene(mode.lights.id)?.name || 'saved scene'}`);
  parts.push(mode.wifi === 'block' ? 'Wi-Fi blocked' : 'Wi-Fi left on');
  const h = Math.floor(mode.minutes / 60);
  const m = mode.minutes % 60;
  const length = h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
  const verb = { sleep: 'sleep', shutdown: 'shut down', hibernate: 'hibernate', lock: 'lock' }[mode.action];
  parts.push(`${length}, then ${verb}`);
  return parts.join(' · ');
}

module.exports = {
  sceneLightIds,
  wifiDevices,
  SETTINGS_SECTION,
  MAX_MODES,
  MAX_NAME_LENGTH,
  MAX_MINUTES,
  MODE_ID_PATTERN,
  HOUSE_ACTIONS,
  forTonight,
  WIFI_CHOICES,
  DEFAULT_MODES,
  validateMode,
  validateLibrary,
  checkForSave,
  newModeId,
  wifiReady,
  planStart,
  sceneTurnsLightsOff,
  describe,
  cleanName
};
