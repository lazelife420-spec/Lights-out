'use strict';
// The Lights panel in main (docs/LIGHT_CONTROL_V1.md, step 1): read the
// configured lights and change them now.
//
// - The renderer sends light IDs, never addresses. Each ID must name a light
//   of the verified setup: a WiZ ID is one of the configured addresses, a Hue
//   ID a bridge light in the configured scope, the webhook is 'webhook'.
//   Anything else is refused before a single light is touched.
// - Values are checked and clamped here: level 10-100 %, warmth 2200-6500 K,
//   colour #rrggbb, WiZ scene 1-28.
// - Every write goes through the provider's own queue
//   (smartLights.runExclusive), so it never interleaves with a run's dim step,
//   restore or final off.
// - A click is explicit intent, so the panel may switch a light on, like Send
//   test action. Test Mode does not stop it: Test Mode governs runs, and the
//   panel is not a run.
// - While a run holds the lights, a changed light leaves the run for good
//   (smartLights.releaseFromRun). The webhook cannot report its state, so it
//   cannot leave a run: it is read-only while a run holds the lights.
// - QA, proof and installer-verification launches change only loopback test
//   lights (realLightsAllowed: false).
//
// This module never starts, pauses or ends a timer, and never touches PC
// power, Wi-Fi or settings.

const wizLights = require('./wizLights');
const smartLights = require('./smartLights');

const MAX_IDS = 64;
const LEVEL_RANGE = [10, 100];
const WHITE_RANGE = [2200, 6500];
const SCENE_RANGE = [1, 28];
const WEBHOOK_ID = 'webhook';
const REQUEST_KEYS = ['ids', 'change'];
const CHANGE_KEYS = ['on', 'level', 'white', 'color', 'scene'];
const LOOK_KEYS = ['white', 'color', 'scene'];
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const HUE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const WIZ_TIMEOUT_MS = 1500;
const HUE_READ_TIMEOUT_MS = 4000;
const HUE_PACE_MS = 120;
const HUE_TRANSITION = 4; // 400 ms: a click should feel immediate
const QA_REFUSAL = 'QA, proof and installer-verification launches change only loopback test lights. Nothing was changed.';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function refuse(code, message, extra = {}) {
  return { success: false, code, message, ...extra };
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Own keys outside the allow list, including prototype keys by name and any
// symbol key.
function unknownKeys(value, allowed) {
  return Reflect.ownKeys(value).filter(key => typeof key !== 'string' || FORBIDDEN_KEYS.has(key) || !allowed.includes(key));
}

const isNumber = value => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, [min, max]) => Math.max(min, Math.min(max, Math.round(value)));
const plainText = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60) : '';

// ── Request validation ──────────────────────────────────────────────────────

// change: { on?, level?, white?, color?, scene? }
// - on: false switches off and takes nothing else;
// - on: true switches on, with the given look;
// - no `on` adjusts only lights that are on and never switches one on.
function validateChange(change) {
  if (!isPlainObject(change)) return refuse('INVALID_REQUEST', 'The light change is not valid.');
  if (unknownKeys(change, CHANGE_KEYS).length) return refuse('INVALID_REQUEST', 'The light change has a field Lights Out does not accept.');
  const out = {};
  if (Object.hasOwn(change, 'on')) {
    if (typeof change.on !== 'boolean') return refuse('INVALID_VALUE', 'On must be true or false.');
    out.on = change.on;
  }
  if (Object.hasOwn(change, 'level')) {
    if (!isNumber(change.level)) return refuse('INVALID_VALUE', 'Level must be a number from 10 to 100.');
    out.level = clamp(change.level, LEVEL_RANGE);
  }
  if (Object.hasOwn(change, 'white')) {
    if (!isNumber(change.white)) return refuse('INVALID_VALUE', 'Warmth must be a number from 2200 to 6500 K.');
    out.white = clamp(change.white, WHITE_RANGE);
  }
  if (Object.hasOwn(change, 'color')) {
    if (typeof change.color !== 'string' || !COLOR_PATTERN.test(change.color)) return refuse('INVALID_VALUE', 'Colour must be written as #rrggbb.');
    out.color = change.color.toLowerCase();
  }
  if (Object.hasOwn(change, 'scene')) {
    if (!Number.isInteger(change.scene) || change.scene < SCENE_RANGE[0] || change.scene > SCENE_RANGE[1]) {
      return refuse('INVALID_VALUE', 'A WiZ scene is a whole number from 1 to 28.');
    }
    out.scene = change.scene;
  }
  const keys = Object.keys(out);
  if (!keys.length) return refuse('INVALID_REQUEST', 'The light change is empty.');
  if (out.on === false && keys.length > 1) return refuse('CONFLICT', 'Switching lights off takes no level, warmth, colour or scene.');
  if (LOOK_KEYS.filter(key => key in out).length > 1) return refuse('CONFLICT', 'Choose one of warmth, colour or scene.');
  return { success: true, change: out };
}

function validateRequest(request) {
  if (!isPlainObject(request)) return refuse('INVALID_REQUEST', 'The light request is not valid.');
  if (unknownKeys(request, REQUEST_KEYS).length) return refuse('INVALID_REQUEST', 'The light request has a field Lights Out does not accept.');
  const { ids } = request;
  if (!Array.isArray(ids) || ids.length === 0) return refuse('INVALID_REQUEST', 'Choose at least one light.');
  if (ids.length > MAX_IDS) return refuse('TOO_MANY_LIGHTS', `At most ${MAX_IDS} lights can be changed at once.`);
  // Array.from turns holes in a sparse array into undefined, which fails here.
  if (!Array.from(ids).every(id => typeof id === 'string' && id.length > 0 && id.length <= 64)) {
    return refuse('INVALID_REQUEST', 'A light ID is not valid.');
  }
  const change = validateChange(request.change);
  if (!change.success) return change;
  return { success: true, ids: [...new Set(ids)], change: change.change };
}

// ── Setup ───────────────────────────────────────────────────────────────────

function setupState() {
  const config = smartLights.getConfig();
  if (!['wiz', 'hue', 'http'].includes(config.provider)) {
    return refuse('NOT_SET_UP', 'Choose and verify your lights in Settings › Lighting first.');
  }
  if (!smartLights.isVerifiedForSetup()) {
    return refuse('NOT_VERIFIED', 'Verify your lights in Settings › Lighting first. Nothing was changed.');
  }
  return { success: true, config };
}

const isLoopbackIp = host => /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || host === '::1';

function hueBridgeHost(value) {
  const raw = String(value || '').trim();
  if (raw.startsWith('[')) return raw.slice(1, raw.indexOf(']'));
  return raw.replace(/:\d{1,5}$/, '');
}

function webhookHost(url) {
  try { return new URL(String(url || '')).hostname.replace(/^\[|\]$/g, ''); } catch { return ''; }
}

// Whether a QA, proof or installer-verification launch may write to these
// lights: loopback test lights only.
function loopbackOnly(config, ids) {
  if (config.provider === 'wiz') return ids.every(isLoopbackIp);
  if (config.provider === 'hue') return isLoopbackIp(hueBridgeHost(config.hueBridgeIp));
  const host = webhookHost(config.httpUrl);
  return isLoopbackIp(host) || host === 'localhost';
}

// ── Colour helpers (Hue speaks CIE xy) ──────────────────────────────────────

const linear = c => (c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92);
const gamma = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function hexToXy(hex) {
  const [r, g, b] = [1, 3, 5].map(i => linear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const X = r * 0.4124 + g * 0.3576 + b * 0.1805;
  const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const Z = r * 0.0193 + g * 0.1192 + b * 0.9505;
  const sum = X + Y + Z;
  if (sum <= 0) return [0.3127, 0.329]; // black has no hue: the white point
  return [Number((X / sum).toFixed(4)), Number((Y / sum).toFixed(4))];
}

function xyToHex(xy) {
  if (!Array.isArray(xy) || xy.length < 2) return null;
  const [x, y] = xy.map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y) || y <= 0) return null;
  const X = x / y, Y = 1, Z = (1 - x - y) / y;
  let rgb = [
    X * 3.2406 - Y * 1.5372 - Z * 0.4986,
    -X * 0.9689 + Y * 1.8758 + Z * 0.0415,
    X * 0.0557 - Y * 0.2040 + Z * 1.0570
  ].map(c => Math.max(0, c));
  const max = Math.max(...rgb);
  if (max <= 0) return null;
  rgb = rgb.map(c => Math.round(Math.max(0, Math.min(1, gamma(c / max))) * 255));
  return '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('');
}

// ── Rows ────────────────────────────────────────────────────────────────────

function emptyRow(id, provider, name, room) {
  return {
    id, provider, name, room, reachable: false, stateKnown: false,
    on: null, level: null, white: null, color: null, scene: null,
    canColor: null, canWhite: null, canScene: false, readOnly: false
  };
}

// WiZ reports its module type in getSystemConfig: RGB bulbs take colour and
// white, TW bulbs tunable white, DW bulbs only a level. Read once per light
// per launch. (WiZ colour on real bulbs is still field-unproven.)
const wizCapabilities = new Map();
function wizCapabilityFrom(moduleName) {
  const name = typeof moduleName === 'string' ? moduleName.toUpperCase() : '';
  if (!name) return null;
  return { canColor: /RGB/.test(name), canWhite: /RGB|TW/.test(name) };
}

function wizRow(ip, device, reply) {
  const row = emptyRow(ip, 'wiz', device?.name || ip, device?.room || '');
  row.canScene = true;
  const caps = wizCapabilities.get(ip);
  if (caps) { row.canColor = caps.canColor; row.canWhite = caps.canWhite; }
  if (!reply || !reply.success) return row;
  const pilot = reply.result;
  row.reachable = true;
  row.stateKnown = true;
  row.on = pilot.state === true;
  if (isNumber(pilot.dimming)) row.level = clamp(pilot.dimming, [0, 100]);
  if (isNumber(pilot.temp) && pilot.temp > 0) row.white = Math.round(pilot.temp);
  if (Number.isInteger(pilot.sceneId) && pilot.sceneId >= SCENE_RANGE[0] && pilot.sceneId <= SCENE_RANGE[1]) row.scene = pilot.sceneId;
  if ([pilot.r, pilot.g, pilot.b].every(Number.isInteger) && !row.white && !row.scene) {
    row.color = '#' + [pilot.r, pilot.g, pilot.b].map(c => clamp(c, [0, 255]).toString(16).padStart(2, '0')).join('');
  }
  return row;
}

async function listWiz(config) {
  const devices = new Map(config.wizDevices.map(device => [device.ip, device]));
  const rows = await Promise.all(config.wizAddresses.map(async ip => {
    const [reply, system] = await Promise.all([
      wizLights.request(ip, 'getPilot', {}, { timeoutMs: WIZ_TIMEOUT_MS }),
      wizCapabilities.has(ip) ? null : wizLights.request(ip, 'getSystemConfig', {}, { timeoutMs: WIZ_TIMEOUT_MS })
    ]);
    if (system && system.success) {
      const caps = wizCapabilityFrom(system.result.moduleName);
      if (caps) wizCapabilities.set(ip, caps);
    }
    return wizRow(ip, devices.get(ip), reply);
  }));
  return rows;
}

const hueCanColor = type => /color light/i.test(String(type || ''));
const hueCanWhite = type => /color temperature|extended color/i.test(String(type || ''));

// Lights of the configured Hue scope (the chosen light IDs, else the chosen
// room's members, else every light on the bridge) and each light's room.
async function readHue(config) {
  // Groups give each light its room, and the room scope its members.
  const [lights, groups] = await Promise.all([
    smartLights.getHueLights(config.hueBridgeIp, config.hueUsername, { timeoutMs: HUE_READ_TIMEOUT_MS }),
    smartLights.getHueGroups(config.hueBridgeIp, config.hueUsername, { timeoutMs: HUE_READ_TIMEOUT_MS })
  ]);
  if (!lights.success) return lights;
  let scope = null;
  if (config.hueLightIds.length) scope = new Set(config.hueLightIds.map(String));
  else if (config.hueGroupId) {
    if (!groups.success) return groups;
    const group = groups.groups.find(g => String(g.id) === String(config.hueGroupId));
    scope = new Set(((group && group.lights) || []).map(String));
  }
  const roomOf = new Map();
  if (groups.success) {
    for (const group of groups.groups) {
      if (group.type !== 'Room' || !Array.isArray(group.lights)) continue;
      for (const id of group.lights) if (!roomOf.has(String(id))) roomOf.set(String(id), plainText(group.name));
    }
  }
  const inScope = lights.lights.filter(light => !scope || scope.has(String(light.id)));
  return { success: true, lights: inScope, roomOf };
}

function hueRow(light, room) {
  const row = emptyRow(String(light.id), 'hue', plainText(light.name) || `Hue light ${light.id}`, room || '');
  row.canColor = hueCanColor(light.type);
  row.canWhite = hueCanWhite(light.type);
  row.reachable = light.reachable !== false;
  row.stateKnown = row.reachable;
  row.on = light.on === true;
  if (light.bri > 0) row.level = clamp(light.bri / 254 * 100, [1, 100]);
  if (light.colormode === 'ct' && light.ct > 0) row.white = Math.round(1000000 / light.ct);
  if (light.colormode === 'xy') row.color = xyToHex(light.xy);
  return row;
}

function webhookRow(runHoldsLights) {
  const row = emptyRow(WEBHOOK_ID, 'http', 'Webhook light', '');
  row.readOnly = runHoldsLights;
  row.canWhite = true;
  return row;
}

function listResult(provider, lights, runHoldsLights, message) {
  const rooms = [...new Set(lights.map(light => light.room).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { success: true, code: 'OK', ready: true, provider, runHoldsLights, lights, rooms, message };
}

// Reads never change a light.
async function listLights() {
  const setup = setupState();
  if (!setup.success) return { ...setup, ready: false, lights: [], rooms: [] };
  const { config } = setup;
  const runHoldsLights = smartLights.isRunHoldingLights();
  if (config.provider === 'wiz') {
    const rows = await listWiz(config);
    const answered = rows.filter(row => row.reachable).length;
    return listResult('wiz', rows, runHoldsLights, `${answered} of ${rows.length} WiZ light${rows.length === 1 ? '' : 's'} answered.`);
  }
  if (config.provider === 'hue') {
    const read = await readHue(config);
    if (!read.success) return { ...read, ready: true, provider: 'hue', runHoldsLights, lights: [], rooms: [] };
    return listResult('hue', read.lights.map(light => hueRow(light, read.roomOf.get(String(light.id)))), runHoldsLights,
      `${read.lights.length} Hue light${read.lights.length === 1 ? '' : 's'} read.`);
  }
  return listResult('http', [webhookRow(runHoldsLights)], runHoldsLights,
    runHoldsLights ? 'A run is using the webhook light. Change it after the run ends or is cancelled.'
      : 'State unknown: the webhook cannot report it.');
}

// ── Writes ──────────────────────────────────────────────────────────────────

function wizParams(change, adjusting) {
  if (change.on === false) return { state: false };
  const params = adjusting ? {} : { state: true };
  if (change.level !== undefined) params.dimming = change.level;
  if (change.white !== undefined) params.temp = change.white;
  if (change.color !== undefined) {
    params.r = parseInt(change.color.slice(1, 3), 16);
    params.g = parseInt(change.color.slice(3, 5), 16);
    params.b = parseInt(change.color.slice(5, 7), 16);
  }
  if (change.scene !== undefined) params.sceneId = change.scene;
  return params;
}

async function setWizLight(ip, change) {
  const adjusting = change.on === undefined;
  // A bulb whose type is known not to take colour or warmth is not sent one:
  // it might confirm a change it never made. Unknown types are tried.
  const caps = wizCapabilities.get(ip);
  if (caps && ((change.color !== undefined && !caps.canColor) || (change.white !== undefined && !caps.canWhite))) {
    return { id: ip, ok: false, code: 'UNSUPPORTED' };
  }
  if (adjusting) {
    // Adjust only a light that is on; never switch one on.
    const live = await wizLights.request(ip, 'getPilot', {}, { timeoutMs: WIZ_TIMEOUT_MS });
    if (!live.success) return { id: ip, ok: false, code: live.code || 'NO_ANSWER' };
    if (!live.result.state) return { id: ip, ok: false, skipped: 'off', code: 'OFF' };
  }
  const reply = await wizLights.request(ip, 'setPilot', wizParams(change, adjusting), { timeoutMs: WIZ_TIMEOUT_MS });
  return reply.success ? { id: ip, ok: true, code: 'OK' } : { id: ip, ok: false, code: reply.code || 'NOT_CONFIRMED' };
}

function hueBody(change, light) {
  if (change.on === false) return { body: { on: false, transitiontime: HUE_TRANSITION } };
  const body = change.on === true ? { on: true } : {};
  if (change.level !== undefined) body.bri = clamp(change.level / 100 * 254, [1, 254]);
  if (change.white !== undefined) {
    if (!hueCanWhite(light.type)) return { unsupported: true };
    body.ct = clamp(1000000 / change.white, [153, 500]);
  }
  if (change.color !== undefined) {
    if (!hueCanColor(light.type)) return { unsupported: true };
    body.xy = hexToXy(change.color);
  }
  body.transitiontime = HUE_TRANSITION;
  return { body };
}

async function setHueLights(config, ids, change, realLightsAllowed) {
  return smartLights.runExclusive('hue', async () => {
    const read = await readHue(config);
    if (!read.success) return read;
    const byId = new Map(read.lights.map(light => [String(light.id), light]));
    if (!ids.every(id => HUE_ID_PATTERN.test(id) && byId.has(id))) {
      return refuse('UNKNOWN_LIGHT', 'A light in this request is not one of your Hue lights in Lights Out. Nothing was changed.');
    }
    if (!realLightsAllowed && !loopbackOnly(config, ids)) return refuse('QA_LAUNCH', QA_REFUSAL);
    const releasedFromRun = smartLights.releaseFromRun('hue', ids);
    const results = [];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const light = byId.get(id);
      if (change.on === undefined && !light.on) { results.push({ id, ok: false, skipped: 'off', code: 'OFF' }); continue; }
      const { body, unsupported } = hueBody(change, light);
      if (unsupported) { results.push({ id, ok: false, code: 'UNSUPPORTED' }); continue; }
      const res = await smartLights.setHueLightState(config.hueBridgeIp, config.hueUsername, id, body, { timeoutMs: HUE_READ_TIMEOUT_MS });
      if (res.released && change.on === undefined) results.push({ id, ok: false, skipped: 'off', code: 'OFF' });
      else results.push(res.success ? { id, ok: true, code: 'OK' } : { id, ok: false, code: res.code || 'NOT_CONFIRMED' });
      if (i < ids.length - 1) await sleep(HUE_PACE_MS);
    }
    return summarize('hue', results, releasedFromRun);
  });
}

async function setWebhook(change) {
  if (smartLights.isRunHoldingLights()) {
    return refuse('RUN_HOLDS_WEBHOOK', 'A run is using the webhook light, and the webhook cannot report its state, so it cannot be taken out of the run. Change it after the run ends or is cancelled. Nothing was changed.');
  }
  if (change.color !== undefined) return refuse('UNSUPPORTED', 'The webhook takes on, off, level and warmth, not colour.');
  if (change.on === undefined) {
    return summarize('http', [{ id: WEBHOOK_ID, ok: false, skipped: 'unknown', code: 'STATE_UNKNOWN' }], [],
      'The webhook cannot report whether its light is on, so an adjustment was not sent. Use On with a level instead.');
  }
  const on = change.on === true;
  const brightness = on ? clamp((change.level ?? 100) / 100 * 254, [1, 254]) : 0;
  const colorTemp = change.white !== undefined ? clamp(1000000 / change.white, [153, 500]) : 366;
  const res = await smartLights.runExclusive('http', () => smartLights.invokeHttpLightAction(brightness, colorTemp, on));
  return summarize('http', [res && res.success ? { id: WEBHOOK_ID, ok: true, code: 'OK' }
    : { id: WEBHOOK_ID, ok: false, code: (res && res.code) || 'NOT_CONFIRMED' }], []);
}

function summarize(provider, results, releasedFromRun, note = '') {
  const total = results.length;
  const confirmed = results.filter(r => r.ok).length;
  const skippedOff = results.filter(r => r.skipped === 'off').length;
  const unconfirmed = results.filter(r => !r.ok && !r.skipped).map(r => r.id);
  const unknown = results.filter(r => r.skipped === 'unknown').length;
  const success = unconfirmed.length === 0 && unknown === 0;
  const code = success ? 'OK' : unknown ? 'SKIPPED' : confirmed ? 'PARTIAL' : 'FAILED';
  const parts = [`${confirmed} of ${total} light${total === 1 ? '' : 's'} confirmed.`];
  if (skippedOff) parts.push(`${skippedOff} ${skippedOff === 1 ? 'was' : 'were'} off and left off.`);
  if (unconfirmed.length) parts.push(`${unconfirmed.length} did not confirm.`);
  if (note) parts.push(note);
  if (releasedFromRun.length) {
    parts.push(releasedFromRun.length === 1 ? 'This light is now yours; tonight\'s run will leave it alone.'
      : 'These lights are now yours; tonight\'s run will leave them alone.');
  }
  return { success, code, provider, message: parts.join(' '), confirmed, total, skippedOff, unconfirmed, releasedFromRun, lights: results };
}

// request: { ids: [lightId], change: { on?, level?, white?, color?, scene? } }
async function setLights(request, { realLightsAllowed = true } = {}) {
  const valid = validateRequest(request);
  if (!valid.success) return valid;
  const setup = setupState();
  if (!setup.success) return setup;
  const { config } = setup;
  const { ids, change } = valid;
  if (change.scene !== undefined && config.provider !== 'wiz') {
    return refuse('UNSUPPORTED', 'Built-in scenes are WiZ only. Nothing was changed.');
  }
  if (config.provider === 'wiz') {
    // Exact match against the configured addresses: an address that is not
    // set up, even a valid local one, is never written to.
    const configured = new Set(config.wizAddresses);
    if (!ids.every(id => configured.has(id))) {
      return refuse('UNKNOWN_LIGHT', 'A light in this request is not one of your WiZ lights in Lights Out. Nothing was changed.');
    }
    if (realLightsAllowed !== true && !loopbackOnly(config, ids)) return refuse('QA_LAUNCH', QA_REFUSAL);
    const releasedFromRun = smartLights.releaseFromRun('wiz', ids);
    const results = await smartLights.runExclusive('wiz', () => Promise.all(ids.map(ip => setWizLight(ip, change))));
    return summarize('wiz', results, releasedFromRun);
  }
  if (config.provider === 'hue') return setHueLights(config, ids, change, realLightsAllowed === true);
  if (!ids.every(id => id === WEBHOOK_ID)) {
    return refuse('UNKNOWN_LIGHT', 'The webhook has one light, called webhook. Nothing was changed.');
  }
  if (realLightsAllowed !== true && !loopbackOnly(config, ids)) return refuse('QA_LAUNCH', QA_REFUSAL);
  return setWebhook(change);
}

module.exports = {
  listLights,
  setLights,
  // Exposed for unit tests
  validateRequest,
  hexToXy,
  xyToHex,
  wizCapabilityFrom,
  resetCapabilities: () => wizCapabilities.clear(),
  MAX_IDS,
  WEBHOOK_ID
};
