// Light scenes (docs/LIGHT_CONTROL_V1.md, step 3): named looks for some or
// all lights, applied in one click from the Lights page.
//
// This module is the single gate a scene passes through, like clockFaces.js
// for clock faces. It is pure: it reads only the keys listed here, accepts
// only the values listed here and returns fresh plain objects. It never
// contacts a light and never touches a timer, power, Wi-Fi or settings.
//
// - Saved scenes: at most 16, each naming at most 32 lights. A scene holds no
//   secret: a WiZ ID is a local address and a Hue ID a bridge light number.
// - Built-in scenes: Night, Dim, Bright and Off. Night and Dim keep the values
//   and the rule of the run's built-in scenes (smartLights.applyScene): they
//   only adjust lights that are already on.
// - "Only lights already on" (onlyLightsAlreadyOn): the scene adjusts lights
//   that are on and never switches one on, and never switches one off.
// - A bad light entry is dropped, not the whole scene; a scene with no valid
//   light, a bad ID or name, or more than 16 KB of JSON is refused.
// - Names are plain text of at most 60 characters. The renderer shows them
//   with textContent only.

'use strict';

const SCENE_FORMAT_VERSION = 1;
const MAX_SCENES = 16;
const MAX_SCENE_LIGHTS = 32;
const MAX_SCENE_BYTES = 16 * 1024;
const MAX_NAME_LENGTH = 60;
const PROVIDERS = Object.freeze(['wiz', 'hue']);
const LEVEL_RANGE = Object.freeze([10, 100]);
const WHITE_RANGE = Object.freeze([2200, 6500]);
const WIZ_SCENE_RANGE = Object.freeze([1, 28]);
const SCENE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
// Private and loopback IPv4 only: the addresses WiZ setup accepts.
const WIZ_ID_PATTERN = /^(?:10|127)\.\d{1,3}\.\d{1,3}\.\d{1,3}$|^192\.168\.\d{1,3}\.\d{1,3}$|^172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/;
const HUE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SCENE_KEYS = Object.freeze(['lightsOutScene', 'id', 'name', 'provider', 'onlyLightsAlreadyOn', 'lights']);
const LIGHT_KEYS = Object.freeze(['light', 'on', 'level', 'white', 'color', 'scene']);

// Night and Dim: the run's built-in values (brightness 48 and 96 of 254,
// 460 and 410 mired) as a level and a warmth.
const BUILT_IN_SCENES = Object.freeze([
  Object.freeze({ id: 'night', name: 'Night', description: 'Very low and warm. Only lights that are on.', onlyLightsAlreadyOn: true, look: Object.freeze({ level: 19, white: 2200 }) }),
  Object.freeze({ id: 'dim', name: 'Dim', description: 'Low and warm. Only lights that are on.', onlyLightsAlreadyOn: true, look: Object.freeze({ level: 38, white: 2439 }) }),
  Object.freeze({ id: 'bright', name: 'Bright', description: 'Every light on, full and neutral white.', onlyLightsAlreadyOn: false, look: Object.freeze({ on: true, level: 100, white: 4000 }) }),
  // Proof Foundry teal (#00d1b2), the brand's cool accent: the one built-in
  // colour. A bulb that takes no colour comes on at the level in its own white.
  Object.freeze({ id: 'proof-foundry', name: 'Proof Foundry', description: 'Cool teal on every colour light. The rest come on at 80%.', onlyLightsAlreadyOn: false, look: Object.freeze({ on: true, level: 80, color: '#00d1b2' }) }),
  Object.freeze({ id: 'off', name: 'Off', description: 'Every light off.', onlyLightsAlreadyOn: false, look: Object.freeze({ on: false }) })
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isInt = value => Number.isInteger(value);
const inRange = (value, [min, max]) => isInt(value) && value >= min && value <= max;

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

function validLightId(provider, id) {
  if (typeof id !== 'string') return false;
  return provider === 'wiz' ? WIZ_ID_PATTERN.test(id) && id.split('.').every(part => Number(part) <= 255)
    : HUE_ID_PATTERN.test(id);
}

// Own keys outside the allow list, prototype keys by name and symbols.
function unknownKeys(value, allowed) {
  return Reflect.ownKeys(value).filter(key => typeof key !== 'string' || FORBIDDEN_KEYS.has(key) || !allowed.includes(key));
}

// One light entry: { light, on, level?, white? | color? | scene? }.
// Returns { entry } or { reason }.
function validateLight(input, provider) {
  if (!isPlainObject(input)) return { reason: 'not an object' };
  if (!validLightId(provider, input.light)) return { reason: 'light ID is not valid for this provider' };
  if (typeof input.on !== 'boolean') return { reason: 'on must be true or false' };
  const entry = { light: input.light, on: input.on };
  if (!input.on) return { entry };
  if (has(input, 'level')) {
    if (!inRange(input.level, LEVEL_RANGE)) return { reason: 'level must be a whole number from 10 to 100' };
    entry.level = input.level;
  }
  const looks = ['white', 'color', 'scene'].filter(key => has(input, key));
  if (looks.length > 1) return { reason: 'choose one of white, color or scene' };
  if (looks[0] === 'white') {
    if (!inRange(input.white, WHITE_RANGE)) return { reason: 'white must be a whole number from 2200 to 6500' };
    entry.white = input.white;
  } else if (looks[0] === 'color') {
    if (typeof input.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(input.color)) return { reason: 'color must be #rrggbb' };
    entry.color = input.color.toLowerCase();
  } else if (looks[0] === 'scene') {
    if (provider !== 'wiz' || !inRange(input.scene, WIZ_SCENE_RANGE)) return { reason: 'scene must be a WiZ scene from 1 to 28' };
    entry.scene = input.scene;
  }
  return { entry };
}

function byteLength(value) {
  try { return Buffer.byteLength(JSON.stringify(value), 'utf8'); } catch { return Infinity; }
}

// validateScene(input) -> { ok: true, scene, ignored } | { ok: false, error }
// `ignored` lists what was dropped: [{ path, reason }].
function validateScene(input) {
  if (!isPlainObject(input)) return { ok: false, error: 'NOT_A_SCENE' };
  if (byteLength(input) > MAX_SCENE_BYTES) return { ok: false, error: 'TOO_LARGE' };
  if (input.lightsOutScene !== SCENE_FORMAT_VERSION) return { ok: false, error: 'NOT_A_SCENE' };
  const ignored = [];
  for (const key of unknownKeys(input, SCENE_KEYS)) ignored.push({ path: String(key), reason: 'unknown field' });
  if (typeof input.id !== 'string' || !SCENE_ID_PATTERN.test(input.id)) return { ok: false, error: 'BAD_ID' };
  // A built-in's ID is reserved, so a light rule's scene names one scene only.
  if (BUILT_IN_SCENES.some(scene => scene.id === input.id)) return { ok: false, error: 'BAD_ID' };
  const name = cleanName(input.name);
  if (!name) return { ok: false, error: 'BAD_NAME' };
  if (!PROVIDERS.includes(input.provider)) return { ok: false, error: 'BAD_PROVIDER' };
  if (has(input, 'onlyLightsAlreadyOn') && typeof input.onlyLightsAlreadyOn !== 'boolean') {
    ignored.push({ path: 'onlyLightsAlreadyOn', reason: 'must be true or false' });
  }
  if (!Array.isArray(input.lights)) return { ok: false, error: 'NO_LIGHTS' };
  const lights = [];
  const seen = new Set();
  // Array.from turns holes in a sparse array into undefined, which is dropped.
  Array.from(input.lights).forEach((raw, index) => {
    if (lights.length >= MAX_SCENE_LIGHTS) { ignored.push({ path: `lights.${index}`, reason: `more than ${MAX_SCENE_LIGHTS} lights` }); return; }
    const { entry, reason } = validateLight(raw, input.provider);
    if (!entry) { ignored.push({ path: `lights.${index}`, reason }); return; }
    if (seen.has(entry.light)) { ignored.push({ path: `lights.${index}`, reason: 'light listed twice' }); return; }
    if (isPlainObject(raw)) for (const key of unknownKeys(raw, LIGHT_KEYS)) ignored.push({ path: `lights.${index}.${String(key)}`, reason: 'unknown field' });
    seen.add(entry.light);
    lights.push(entry);
  });
  if (!lights.length) return { ok: false, error: 'NO_LIGHTS' };
  return {
    ok: true,
    ignored,
    scene: {
      lightsOutScene: SCENE_FORMAT_VERSION,
      id: input.id,
      name,
      provider: input.provider,
      onlyLightsAlreadyOn: input.onlyLightsAlreadyOn === true,
      lights
    }
  };
}

// The saved library: valid scenes with unique IDs, at most 16.
function validateLibrary(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of Array.from(input)) {
    if (out.length >= MAX_SCENES) break;
    const result = validateScene(raw);
    if (!result.ok || seen.has(result.scene.id)) continue;
    seen.add(result.scene.id);
    out.push(result.scene);
  }
  return out;
}

// An import adds its scenes to this PC's: a scene with the same ID is
// replaced, new ones are added while there is room. Nothing is lost here.
function mergeLibraries(current, imported) {
  const mine = validateLibrary(current);
  const theirs = validateLibrary(imported);
  const byId = new Map(theirs.map(scene => [scene.id, scene]));
  const out = mine.map(scene => byId.get(scene.id) || scene);
  for (const scene of theirs) {
    if (out.length >= MAX_SCENES) break;
    if (!mine.some(own => own.id === scene.id)) out.push(scene);
  }
  return out;
}

// A new scene's ID from its name, unique in the library and never a
// built-in's ID ("Night!" becomes night-2).
function sceneIdFor(name, library) {
  const base = cleanName(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'scene';
  const taken = new Set([...BUILT_IN_SCENES.map(scene => scene.id), ...(library || []).map(scene => scene.id)]);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const id = `${base}-${n}`;
    if (!taken.has(id)) return id;
  }
  return `scene-${Date.now().toString(36)}`;
}

const sameName = (a, b) => cleanName(a).toLocaleLowerCase() === cleanName(b).toLocaleLowerCase();

// A name already used by a built-in scene or another saved one (exceptId: the
// scene being renamed) -> the refusal, or null when the name is free.
function nameTaken(clean, saved, exceptId = null) {
  if (BUILT_IN_SCENES.some(scene => sameName(scene.name, clean))) {
    return { ok: false, error: 'NAME_TAKEN', message: `${clean} is a built-in scene. Choose another name.` };
  }
  if (saved.some(scene => scene.id !== exceptId && sameName(scene.name, clean))) {
    return { ok: false, error: 'NAME_TAKEN', message: `You already have a scene called ${clean}. Choose another name, or delete that one first.` };
  }
  return null;
}

// A scene from the lights as read now (lightControl.listLights rows). Lights
// that are not answering are left out and counted.
// -> { ok: true, scene, skipped } | { ok: false, error, message }
function sceneFromLights({ name, onlyLightsAlreadyOn = false, provider, lights, library }) {
  const clean = cleanName(name);
  if (!clean) return { ok: false, error: 'BAD_NAME', message: 'Give the scene a name.' };
  if (!PROVIDERS.includes(provider)) {
    return { ok: false, error: 'UNSUPPORTED', message: 'The webhook cannot report its state, so its look cannot be saved as a scene.' };
  }
  const saved = validateLibrary(library);
  if (saved.length >= MAX_SCENES) return { ok: false, error: 'LIBRARY_FULL', message: `You have ${MAX_SCENES} scenes, the most Lights Out keeps. Delete one first.` };
  const taken = nameTaken(clean, saved);
  if (taken) return taken;
  const entries = [];
  let skipped = 0;
  for (const light of Array.isArray(lights) ? lights : []) {
    if (!light || !light.reachable || !light.stateKnown || !validLightId(provider, light.id)) { skipped++; continue; }
    if (entries.length >= MAX_SCENE_LIGHTS) { skipped++; continue; }
    const entry = { light: light.id, on: light.on === true };
    if (entry.on) {
      if (inRange(light.level, LEVEL_RANGE)) entry.level = light.level;
      else if (isInt(light.level) && light.level > 0 && light.level < LEVEL_RANGE[0]) entry.level = LEVEL_RANGE[0];
      if (provider === 'wiz' && inRange(light.scene, WIZ_SCENE_RANGE)) entry.scene = light.scene;
      else if (isInt(light.white)) entry.white = Math.max(WHITE_RANGE[0], Math.min(WHITE_RANGE[1], light.white));
      else if (typeof light.color === 'string' && /^#[0-9a-f]{6}$/i.test(light.color)) entry.color = light.color.toLowerCase();
    }
    entries.push(entry);
  }
  if (!entries.length) return { ok: false, error: 'NO_LIGHTS', message: 'No light answered, so there is nothing to save. Check your lights, then try again.' };
  const checked = validateScene({
    lightsOutScene: SCENE_FORMAT_VERSION, id: sceneIdFor(clean, saved), name: clean, provider,
    onlyLightsAlreadyOn: onlyLightsAlreadyOn === true, lights: entries
  });
  if (!checked.ok) return { ok: false, error: checked.error, message: 'The scene could not be saved.' };
  return { ok: true, scene: checked.scene, skipped };
}

// The light changes a scene makes, grouped so lights with the same change go
// in one request (lightControl.setLightsBatch). Lights the scene names but
// the current setup does not have are skipped and listed.
// - onlyLightsAlreadyOn: lights that were on get their level and look without
//   `on` (lightControl adjusts only lights that are on); lights that were off
//   are left alone, so the scene never switches a light on or off.
// knownIds: the light IDs of the current setup.
// -> { groups: [{ ids, change }], notSetUp: [id], unchanged: number }
function planScene(scene, knownIds, provider) {
  const known = new Set((knownIds || []).map(String));
  const groups = new Map();
  const notSetUp = [];
  let unchanged = 0;
  const add = (id, change) => {
    const key = JSON.stringify(change);
    if (!groups.has(key)) groups.set(key, { ids: [], change });
    groups.get(key).ids.push(id);
  };
  if (scene.builtIn) {
    // Applied as "only lights already on" (a light rule that adjusts), a
    // built-in that switches lights on keeps its look but not its `on`.
    const look = { ...scene.look };
    if (scene.onlyLightsAlreadyOn) delete look.on;
    if (Object.keys(look).length) for (const id of known) add(id, look);
    return { groups: [...groups.values()], notSetUp, unchanged };
  }
  if (scene.provider !== provider) {
    return { groups: [], notSetUp: scene.lights.map(light => light.light), unchanged };
  }
  for (const light of scene.lights) {
    if (!known.has(light.light)) { notSetUp.push(light.light); continue; }
    const look = {};
    if (light.level !== undefined) look.level = light.level;
    for (const key of ['white', 'color', 'scene']) if (light[key] !== undefined) look[key] = light[key];
    if (scene.onlyLightsAlreadyOn) {
      if (!light.on || !Object.keys(look).length) { unchanged++; continue; }
      add(light.light, look);
    } else {
      add(light.light, light.on ? { on: true, ...look } : { on: false });
    }
  }
  return { groups: [...groups.values()], notSetUp, unchanged };
}

// Renames a saved scene or changes its "only lights already on" choice.
// patch: { name?, onlyLightsAlreadyOn? }
// -> { ok: true, library, scene } | { ok: false, error, message }
function updateScene(library, id, patch) {
  const saved = validateLibrary(library);
  const index = saved.findIndex(scene => scene.id === id);
  if (index < 0) return { ok: false, error: 'UNKNOWN_SCENE', message: 'That scene no longer exists.' };
  if (!isPlainObject(patch) || unknownKeys(patch, ['name', 'onlyLightsAlreadyOn']).length || !Object.keys(patch).length) {
    return { ok: false, error: 'INVALID_REQUEST', message: 'The scene change is not valid.' };
  }
  const next = { ...saved[index] };
  if (has(patch, 'name')) {
    const clean = typeof patch.name === 'string' ? cleanName(patch.name) : '';
    if (!clean) return { ok: false, error: 'BAD_NAME', message: 'Give the scene a name.' };
    const taken = nameTaken(clean, saved, id);
    if (taken) return taken;
    next.name = clean;
  }
  if (has(patch, 'onlyLightsAlreadyOn')) {
    if (typeof patch.onlyLightsAlreadyOn !== 'boolean') return { ok: false, error: 'INVALID_REQUEST', message: 'The scene change is not valid.' };
    next.onlyLightsAlreadyOn = patch.onlyLightsAlreadyOn;
  }
  const checked = validateScene(next);
  if (!checked.ok) return { ok: false, error: checked.error, message: 'The scene could not be saved.' };
  const out = saved.slice();
  out[index] = checked.scene;
  return { ok: true, library: out, scene: checked.scene };
}

// -> { ok: true, library, scene } | { ok: false, error, message }
function removeScene(library, id) {
  const saved = validateLibrary(library);
  const scene = saved.find(item => item.id === id);
  if (!scene) return { ok: false, error: 'UNKNOWN_SCENE', message: 'That scene no longer exists.' };
  return { ok: true, library: saved.filter(item => item.id !== id), scene };
}

function builtInScene(id) {
  const scene = BUILT_IN_SCENES.find(item => item.id === id);
  return scene ? { ...scene, builtIn: true } : null;
}

// What the Lights page lists: no light IDs, just what the user picks from.
function describeScenes(library, provider) {
  return {
    builtIn: BUILT_IN_SCENES.map(scene => ({ id: scene.id, name: scene.name, description: scene.description, onlyLightsAlreadyOn: scene.onlyLightsAlreadyOn })),
    saved: validateLibrary(library).map(scene => ({
      id: scene.id,
      name: scene.name,
      provider: scene.provider,
      onlyLightsAlreadyOn: scene.onlyLightsAlreadyOn,
      lightCount: scene.lights.length,
      matchesProvider: scene.provider === provider
    })),
    max: MAX_SCENES
  };
}

// { kind: 'builtin' | 'saved', id } from the renderer.
function validateSceneRef(input) {
  if (!isPlainObject(input) || unknownKeys(input, ['kind', 'id']).length) return null;
  if (!['builtin', 'saved'].includes(input.kind) || typeof input.id !== 'string' || !SCENE_ID_PATTERN.test(input.id)) return null;
  return { kind: input.kind, id: input.id };
}

module.exports = {
  SCENE_FORMAT_VERSION,
  MAX_SCENES,
  MAX_SCENE_LIGHTS,
  MAX_SCENE_BYTES,
  MAX_NAME_LENGTH,
  BUILT_IN_SCENES,
  validateScene,
  validateLibrary,
  mergeLibraries,
  sceneIdFor,
  sceneFromLights,
  updateScene,
  removeScene,
  planScene,
  builtInScene,
  describeScenes,
  validateSceneRef,
  cleanName
};
