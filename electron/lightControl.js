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
const lightScenes = require('./lightScenes');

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
const RUN_HOLDS_REFUSAL = 'A run is using the lights, so a light rule leaves them alone. Nothing was changed.';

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
  // LIFX and Govee lights ride the WiZ provider (wizLights.request hands them
  // to their own LAN adapter); WiZ's numbered scenes are WiZ only.
  row.brand = ['lifx', 'govee'].includes(device?.brand) ? device.brand : 'wiz';
  row.canScene = row.brand === 'wiz';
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

// A scene may ask a bulb for a look it cannot show (warmth on a dim-only
// bulb). With bestEffort the unsupported part is left out and the rest sent;
// without it the light is not changed.
function withoutUnsupported(change, canColor, canWhite) {
  const out = { ...change };
  if (out.color !== undefined && canColor === false) delete out.color;
  if (out.white !== undefined && canWhite === false) delete out.white;
  return out;
}

async function setWizLight(ip, requested, bestEffort = false) {
  // A bulb whose type is known not to take colour or warmth is not sent one:
  // it might confirm a change it never made. Unknown types are tried.
  const caps = wizCapabilities.get(ip);
  const unsupported = caps && ((requested.color !== undefined && !caps.canColor) || (requested.white !== undefined && !caps.canWhite));
  let change = requested;
  if (unsupported) {
    if (!bestEffort) return { id: ip, ok: false, code: 'UNSUPPORTED', notSent: true };
    change = withoutUnsupported(requested, caps.canColor, caps.canWhite);
    if (change.on === undefined && change.level === undefined && change.scene === undefined) return { id: ip, ok: false, code: 'UNSUPPORTED', notSent: true };
  }
  const adjusting = change.on === undefined;
  if (adjusting) {
    // Adjust only a light that is on; never switch one on.
    const live = await wizLights.request(ip, 'getPilot', {}, { timeoutMs: WIZ_TIMEOUT_MS });
    if (!live.success) return { id: ip, ok: false, code: live.code || 'NO_ANSWER', notSent: true };
    if (!live.result.state) return { id: ip, ok: false, skipped: 'off', code: 'OFF', notSent: true };
  }
  const reply = await wizLights.request(ip, 'setPilot', wizParams(change, adjusting), { timeoutMs: WIZ_TIMEOUT_MS });
  return reply.success ? { id: ip, ok: true, code: 'OK' } : { id: ip, ok: false, code: reply.code || 'NOT_CONFIRMED' };
}

function hueBody(requested, light, bestEffort = false) {
  if (requested.on === false) return { body: { on: false, transitiontime: HUE_TRANSITION } };
  const change = bestEffort ? withoutUnsupported(requested, hueCanColor(light.type), hueCanWhite(light.type)) : requested;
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
  if (!Object.keys(body).length) return { unsupported: true };
  body.transitiontime = HUE_TRANSITION;
  return { body };
}

// pairs: [{ id, change }] in the order they are sent.
async function setHueLights(config, pairs, realLightsAllowed, bestEffort, note, refuseWhileRunHolds = false) {
  return smartLights.runExclusive('hue', async () => {
    const read = await readHue(config);
    if (!read.success) return read;
    const ids = pairs.map(pair => pair.id);
    const byId = new Map(read.lights.map(light => [String(light.id), light]));
    if (!ids.every(id => HUE_ID_PATTERN.test(id) && byId.has(id))) {
      return refuse('UNKNOWN_LIGHT', 'A light in this request is not one of your Hue lights in Lights Out. Nothing was changed.');
    }
    if (!realLightsAllowed && !loopbackOnly(config, ids)) return refuse('QA_LAUNCH', QA_REFUSAL);
    if (refuseWhileRunHolds && smartLights.isRunHoldingLights()) return refuse('RUN_HOLDS_LIGHTS', RUN_HOLDS_REFUSAL);
    const fresh = ids.filter(id => !smartLights.isReleasedFromRun('hue', id));
    const releasedFromRun = smartLights.releaseFromRun('hue', ids);
    const results = [];
    for (let i = 0; i < pairs.length; i++) {
      const { id, change } = pairs[i];
      const light = byId.get(id);
      if (change.on === undefined && !light.on) { results.push({ id, ok: false, skipped: 'off', code: 'OFF', notSent: true }); continue; }
      const { body, unsupported } = hueBody(change, light, bestEffort);
      if (unsupported) { results.push({ id, ok: false, code: 'UNSUPPORTED', notSent: true }); continue; }
      const res = await smartLights.setHueLightState(config.hueBridgeIp, config.hueUsername, id, body, { timeoutMs: HUE_READ_TIMEOUT_MS });
      if (res.released && change.on === undefined) results.push({ id, ok: false, skipped: 'off', code: 'OFF' });
      else results.push(res.success ? { id, ok: true, code: 'OK' } : { id, ok: false, code: res.code || 'NOT_CONFIRMED' });
      if (i < pairs.length - 1) await sleep(HUE_PACE_MS);
    }
    return summarize('hue', results, settleRelease('hue', results, releasedFromRun, fresh), note);
  });
}

async function setWebhook(change, extraNote = '') {
  if (smartLights.isRunHoldingLights()) {
    return refuse('RUN_HOLDS_WEBHOOK', 'A run is using the webhook light, and the webhook cannot report its state, so it cannot be taken out of the run. Change it after the run ends or is cancelled. Nothing was changed.');
  }
  if (change.color !== undefined) return refuse('UNSUPPORTED', 'The webhook takes on, off, level and warmth, not colour.');
  if (change.on === undefined) {
    return summarize('http', [{ id: WEBHOOK_ID, ok: false, skipped: 'unknown', code: 'STATE_UNKNOWN' }], [],
      ['The webhook cannot report whether its light is on, so an adjustment was not sent. Use On with a level instead.', extraNote].filter(Boolean).join(' '));
  }
  const on = change.on === true;
  const brightness = on ? clamp((change.level ?? 100) / 100 * 254, [1, 254]) : 0;
  const colorTemp = change.white !== undefined ? clamp(1000000 / change.white, [153, 500]) : 366;
  const res = await smartLights.runExclusive('http', () => smartLights.invokeHttpLightAction(brightness, colorTemp, on));
  return summarize('http', [res && res.success ? { id: WEBHOOK_ID, ok: true, code: 'OK' }
    : { id: WEBHOOK_ID, ok: false, code: (res && res.code) || 'NOT_CONFIRMED' }], [], extraNote);
}

// Lights are released from a run before anything is sent, so the run cannot
// dim them while the panel's change is on its way. A light this call released
// that was then sent nothing (its bulb cannot show the change, it was off for
// an adjustment, or it did not answer the state read) goes back to the run:
// nothing changed, so the run still restores or switches it off. A light
// that was sent a change stays released even if it did not confirm, because
// it may have changed.
function settleRelease(provider, results, releasedFromRun, fresh) {
  if (!releasedFromRun.length) return releasedFromRun;
  const freshIds = new Set(fresh.map(String));
  const back = results.filter(r => r && r.notSent && freshIds.has(String(r.id))).map(r => String(r.id));
  if (back.length) smartLights.returnToRun(provider, back);
  const returned = new Set(back);
  return releasedFromRun.filter(id => !returned.has(String(id)));
}

function summarize(provider, rawResults, releasedFromRun, note = '') {
  const results = rawResults.map(({ notSent, ...rest }) => rest);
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
    parts.push(releasedFromRun.length === 1 ? 'This light is now yours; the current run will leave it alone.'
      : 'These lights are now yours; the current run will leave them alone.');
  }
  return { success, code, provider, message: parts.join(' '), confirmed, total, skippedOff, unconfirmed, releasedFromRun, lights: results };
}

// request: { ids: [lightId], change: { on?, level?, white?, color?, scene? } }
async function setLights(request, options = {}) {
  return setLightsBatch([request], options);
}

// Several changes at once (a scene): requests = [{ ids, change }]. Every
// request is checked, and every light must be one of the setup's, before a
// single light is touched; a light may appear in only one request. One
// summary covers them all.
// - bestEffort: a light that cannot show part of a look (warmth on a
//   dim-only bulb) gets the rest instead of nothing.
// - note: one more sentence for the summary (for example lights a scene
//   names that are not set up).
// - refuseWhileRunHolds: a light rule's write. It is refused, and nothing is
//   sent or released, if a run holds the lights at the moment of writing
//   (the rule's earlier check can be seconds old after a slow read).
async function setLightsBatch(requests, { realLightsAllowed = true, bestEffort = false, note = '', refuseWhileRunHolds = false } = {}) {
  if (!Array.isArray(requests) || requests.length === 0 || requests.length > MAX_IDS) {
    return refuse('INVALID_REQUEST', 'The light request is not valid.');
  }
  const groups = [];
  for (const request of Array.from(requests)) {
    const valid = validateRequest(request);
    if (!valid.success) return valid;
    groups.push(valid);
  }
  const pairs = groups.flatMap(group => group.ids.map(id => ({ id, change: group.change })));
  const ids = pairs.map(pair => pair.id);
  if (new Set(ids).size !== ids.length) return refuse('CONFLICT', 'A light appears twice in this change. Nothing was changed.');
  if (ids.length > MAX_IDS) return refuse('TOO_MANY_LIGHTS', `At most ${MAX_IDS} lights can be changed at once.`);
  const setup = setupState();
  if (!setup.success) return setup;
  const { config } = setup;
  if (pairs.some(pair => pair.change.scene !== undefined) && config.provider !== 'wiz') {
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
    if (refuseWhileRunHolds && smartLights.isRunHoldingLights()) return refuse('RUN_HOLDS_LIGHTS', RUN_HOLDS_REFUSAL);
    const fresh = ids.filter(id => !smartLights.isReleasedFromRun('wiz', id));
    const releasedFromRun = smartLights.releaseFromRun('wiz', ids);
    const results = await smartLights.runExclusive('wiz', () => Promise.all(pairs.map(pair => setWizLight(pair.id, pair.change, bestEffort))));
    return summarize('wiz', results, settleRelease('wiz', results, releasedFromRun, fresh), note);
  }
  if (config.provider === 'hue') return setHueLights(config, pairs, realLightsAllowed === true, bestEffort, note, refuseWhileRunHolds === true);
  if (!ids.every(id => id === WEBHOOK_ID)) {
    return refuse('UNKNOWN_LIGHT', 'The webhook has one light, called webhook. Nothing was changed.');
  }
  if (realLightsAllowed !== true && !loopbackOnly(config, ids)) return refuse('QA_LAUNCH', QA_REFUSAL);
  return setWebhook(pairs[0].change, note);
}

// The IDs of the lights the current setup has (for a scene's plan).
async function knownLightIds() {
  const setup = setupState();
  if (!setup.success) return setup;
  const { config } = setup;
  if (config.provider === 'wiz') return { success: true, provider: 'wiz', ids: [...config.wizAddresses] };
  if (config.provider === 'hue') {
    const read = await readHue(config);
    if (!read.success) return read;
    return { success: true, provider: 'hue', ids: read.lights.map(light => String(light.id)) };
  }
  return { success: true, provider: 'http', ids: [WEBHOOK_ID] };
}

// ── Scenes (lightScenes.js validates; this applies and captures) ────────────

// ref: { kind: 'builtin' | 'saved', id }; library: the saved scenes.
// onlyLightsAlreadyOn: true applies a scene, saved or built-in, as if it were
// marked "Only lights already on" (a light rule that adjusts lights); it never
// loosens one.
async function applyScene(ref, library, { realLightsAllowed = true, onlyLightsAlreadyOn = false, refuseWhileRunHolds = false } = {}) {
  const checked = lightScenes.validateSceneRef(ref);
  if (!checked) return refuse('INVALID_REQUEST', 'That scene is not valid. Nothing was changed.');
  let scene = checked.kind === 'builtin' ? lightScenes.builtInScene(checked.id)
    : lightScenes.validateLibrary(library).find(item => item.id === checked.id);
  if (!scene) return refuse('UNKNOWN_SCENE', 'That scene no longer exists. Nothing was changed.');
  if (onlyLightsAlreadyOn === true) scene = { ...scene, onlyLightsAlreadyOn: true };
  const known = await knownLightIds();
  if (!known.success) return known;
  const plan = lightScenes.planScene(scene, known.ids, known.provider);
  const notes = [];
  if (plan.notSetUp.length) {
    notes.push(plan.notSetUp.length === 1 ? '1 light in this scene is not set up, so it was skipped.'
      : `${plan.notSetUp.length} lights in this scene are not set up, so they were skipped.`);
  }
  if (plan.unchanged) {
    notes.push(plan.unchanged === 1 ? '1 light was off in this scene and was left as it is.'
      : `${plan.unchanged} lights were off in this scene and were left as they are.`);
  }
  if (!plan.groups.length) {
    return { success: false, code: 'NOTHING_TO_CHANGE', provider: known.provider, scene: scene.name,
      message: [`${scene.name}: nothing to change.`, ...notes].join(' '), confirmed: 0, total: 0, skippedOff: 0,
      unconfirmed: [], releasedFromRun: [], notSetUp: plan.notSetUp, lights: [] };
  }
  const result = await setLightsBatch(plan.groups, { realLightsAllowed, bestEffort: true, note: notes.join(' '), refuseWhileRunHolds });
  return { ...result, scene: scene.name, notSetUp: plan.notSetUp, message: `${scene.name}: ${result.message}` };
}

// Saves the lights as they are now as a new scene.
// request: { name, onlyLightsAlreadyOn? } -> { success, scene, library, message }
async function captureScene(request, library) {
  if (!isPlainObject(request) || unknownKeys(request, ['name', 'onlyLightsAlreadyOn']).length) {
    return refuse('INVALID_REQUEST', 'The scene request is not valid.');
  }
  if (Object.hasOwn(request, 'onlyLightsAlreadyOn') && typeof request.onlyLightsAlreadyOn !== 'boolean') {
    return refuse('INVALID_REQUEST', 'The scene request is not valid.');
  }
  const listed = await listLights();
  if (!listed.ready) return listed;
  if (!listed.success) return listed;
  const made = lightScenes.sceneFromLights({ name: request.name, onlyLightsAlreadyOn: request.onlyLightsAlreadyOn === true,
    provider: listed.provider, lights: listed.lights, library });
  if (!made.ok) return refuse(made.error, made.message);
  const saved = lightScenes.validateLibrary([...lightScenes.validateLibrary(library), made.scene]);
  const parts = [`Saved ${made.scene.name} with ${made.scene.lights.length} light${made.scene.lights.length === 1 ? '' : 's'}.`];
  if (made.skipped) parts.push(made.skipped === 1 ? '1 light was not answering and is not in the scene.' : `${made.skipped} lights were not answering and are not in the scene.`);
  return { success: true, code: 'OK', scene: made.scene, library: saved, message: parts.join(' ') };
}

module.exports = {
  listLights,
  setLights,
  setLightsBatch,
  knownLightIds,
  applyScene,
  captureScene,
  // Exposed for unit tests
  validateRequest,
  hexToXy,
  xyToHex,
  wizCapabilityFrom,
  resetCapabilities: () => wizCapabilities.clear(),
  MAX_IDS,
  WEBHOOK_ID
};
