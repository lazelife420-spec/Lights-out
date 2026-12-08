// Clock Studio faces: the validated, appearance-only face file (Clock Studio
// v1, step 1 — docs/CLOCK_STUDIO_V1.md).
//
// A face only describes how the idle clock looks. This module is the single
// gate a face passes through: it reads only the keys listed here, accepts only
// the values listed here, and returns a fresh plain object. Nothing in a face
// is ever passed to timer, power, lights, network or settings code, and a face
// can hold no images, fonts, URLs, scripts or file paths.
//
// Unknown or invalid input never fails a whole face: each bad field falls back
// to its default and is reported in `ignored` (path + reason), so an older app
// can open a newer face and the user can see what was skipped. Only text that
// is not a face at all (too large, not JSON, not an object, wrong marker) is
// refused.
//
// The same file is bundled byte-for-byte with the Android phone app
// (companion-android/app/src/main/assets/phone/clock-faces.js), so a face
// saved, shared or opened on either side passes the same checks.

(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.ClockFaces = model;
})(typeof globalThis === 'object' ? globalThis : this, function () {
'use strict';

const FACE_FORMAT_VERSION = 1;
const MAX_IMPORT_BYTES = 8 * 1024;
const MAX_TEXT_LENGTH = 60;

const STYLES = Object.freeze(['modern', 'bold', 'minimal', 'neon', 'classic']);
const DIALS = Object.freeze(['bars', 'minutes', 'arabic', 'roman', 'auto']);
const SECOND_MOTIONS = Object.freeze(['tick', 'sweep']);
const SECOND_SHAPES = Object.freeze(['needle', 'lollipop', 'counterweight', 'none']);
const LICENSES = Object.freeze(['', 'CC0', 'CC BY 4.0', 'All rights reserved']);
const COLOR_KEYS = Object.freeze(['hour', 'minute', 'second', 'dial', 'markers']);

const SCALE_MIN = 0.8;
const SCALE_MAX = 1.35;
const DIM_LEVEL_MIN = 0.2;
const DIM_LEVEL_MAX = 1;

// '' in a colour means "the theme's colour" (as clockSecondColor does).
const DEFAULT_FACE = Object.freeze({
  lightsOutFace: FACE_FORMAT_VERSION,
  name: 'My face',
  author: '',
  license: '',
  style: 'modern',
  dial: 'bars',
  colors: Object.freeze({ hour: '', minute: '#9b93d6', second: '', dial: '', markers: '' }),
  secondHand: Object.freeze({ show: true, motion: 'sweep', shape: 'lollipop' }),
  showDate: false,
  scale: 1,
  dim: Object.freeze({ enabled: false, after: '22:00', level: 0.45 })
});

const TOP_KEYS = Object.freeze(Object.keys(DEFAULT_FACE));
const SECOND_KEYS = Object.freeze(Object.keys(DEFAULT_FACE.secondHand));
const DIM_KEYS = Object.freeze(Object.keys(DEFAULT_FACE.dim));

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

// Plain text for names: control and bidi-override characters removed, spaces
// collapsed, at most MAX_TEXT_LENGTH code points. The UI shows it with
// textContent; this only keeps it tidy and bounded.
function cleanText(value) {
  if (typeof value !== 'string') return null;
  const stripped = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ');
  const collapsed = stripped.replace(/\s+/g, ' ').trim();
  return Array.from(collapsed).slice(0, MAX_TEXT_LENGTH).join('');
}

function cleanColor(value) {
  if (value === '') return '';
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

function cleanTime(value) {
  if (typeof value !== 'string') return null;
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(value);
  return m ? `${m[1]}:${m[2]}` : null;
}

function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

// Validate a parsed face. Returns { ok: true, face, ignored, newerVersion }
// or { ok: false, error } when the input is not a face at all. Never throws.
function validateFace(input) {
  if (!isPlainObject(input)) return { ok: false, error: 'NOT_AN_OBJECT' };
  if (!has(input, 'lightsOutFace')) return { ok: false, error: 'NOT_A_FACE' };
  const version = input.lightsOutFace;
  if (!Number.isInteger(version) || version < 1) return { ok: false, error: 'BAD_VERSION' };

  const ignored = [];
  const skip = (path, reason) => { ignored.push({ path, reason }); };
  const face = {
    lightsOutFace: FACE_FORMAT_VERSION,
    name: DEFAULT_FACE.name,
    author: DEFAULT_FACE.author,
    license: DEFAULT_FACE.license,
    style: DEFAULT_FACE.style,
    dial: DEFAULT_FACE.dial,
    colors: { ...DEFAULT_FACE.colors },
    secondHand: { ...DEFAULT_FACE.secondHand },
    showDate: DEFAULT_FACE.showDate,
    scale: DEFAULT_FACE.scale,
    dim: { ...DEFAULT_FACE.dim }
  };

  for (const key of Object.keys(input)) {
    if (!TOP_KEYS.includes(key)) skip(key, 'unknown field');
  }

  for (const key of ['name', 'author']) {
    if (!has(input, key)) continue;
    const text = cleanText(input[key]);
    if (text === null) skip(key, `expected text, got ${describe(input[key])}`);
    else if (key === 'name' && !text) skip(key, 'empty name');
    else face[key] = text;
  }

  const pickEnum = (key, allowed) => {
    if (!has(input, key)) return;
    if (typeof input[key] === 'string' && allowed.includes(input[key])) face[key] = input[key];
    else skip(key, 'not one of the allowed values');
  };
  pickEnum('license', LICENSES);
  pickEnum('style', STYLES);
  pickEnum('dial', DIALS);

  if (has(input, 'colors')) {
    const colors = input.colors;
    if (!isPlainObject(colors)) {
      skip('colors', `expected an object, got ${describe(colors)}`);
    } else {
      for (const key of Object.keys(colors)) {
        if (!COLOR_KEYS.includes(key)) { skip(`colors.${key}`, 'unknown field'); continue; }
        const color = cleanColor(colors[key]);
        if (color === null) skip(`colors.${key}`, 'expected #rrggbb or ""');
        else face.colors[key] = color;
      }
    }
  }

  if (has(input, 'secondHand')) {
    const hand = input.secondHand;
    if (!isPlainObject(hand)) {
      skip('secondHand', `expected an object, got ${describe(hand)}`);
    } else {
      for (const key of Object.keys(hand)) {
        if (!SECOND_KEYS.includes(key)) skip(`secondHand.${key}`, 'unknown field');
      }
      if (has(hand, 'show')) {
        if (typeof hand.show === 'boolean') face.secondHand.show = hand.show;
        else skip('secondHand.show', 'expected true or false');
      }
      if (has(hand, 'motion')) {
        if (SECOND_MOTIONS.includes(hand.motion)) face.secondHand.motion = hand.motion;
        else skip('secondHand.motion', 'not one of the allowed values');
      }
      if (has(hand, 'shape')) {
        if (SECOND_SHAPES.includes(hand.shape)) face.secondHand.shape = hand.shape;
        else skip('secondHand.shape', 'not one of the allowed values');
      }
    }
  }

  if (has(input, 'showDate')) {
    if (typeof input.showDate === 'boolean') face.showDate = input.showDate;
    else skip('showDate', 'expected true or false');
  }

  if (has(input, 'scale')) {
    const scale = input.scale;
    if (typeof scale !== 'number' || !Number.isFinite(scale)) {
      skip('scale', 'expected a number');
    } else {
      const clamped = Math.min(SCALE_MAX, Math.max(SCALE_MIN, scale));
      if (clamped !== scale) skip('scale', `out of range, used ${clamped}`);
      face.scale = Math.round(clamped * 100) / 100;
    }
  }

  if (has(input, 'dim')) {
    const dim = input.dim;
    if (!isPlainObject(dim)) {
      skip('dim', `expected an object, got ${describe(dim)}`);
    } else {
      for (const key of Object.keys(dim)) {
        if (!DIM_KEYS.includes(key)) skip(`dim.${key}`, 'unknown field');
      }
      if (has(dim, 'enabled')) {
        if (typeof dim.enabled === 'boolean') face.dim.enabled = dim.enabled;
        else skip('dim.enabled', 'expected true or false');
      }
      if (has(dim, 'after')) {
        const time = cleanTime(dim.after);
        if (time === null) skip('dim.after', 'expected HH:MM (24-hour)');
        else face.dim.after = time;
      }
      if (has(dim, 'level')) {
        const level = dim.level;
        if (typeof level !== 'number' || !Number.isFinite(level)) {
          skip('dim.level', 'expected a number');
        } else {
          const clamped = Math.min(DIM_LEVEL_MAX, Math.max(DIM_LEVEL_MIN, level));
          if (clamped !== level) skip('dim.level', `out of range, used ${clamped}`);
          face.dim.level = Math.round(clamped * 100) / 100;
        }
      }
    }
  }

  return { ok: true, face, ignored, newerVersion: version > FACE_FORMAT_VERSION };
}

// Parse pasted or imported text. The size limit is checked on the raw text
// before JSON.parse ever runs.
function parseFaceText(text) {
  if (typeof text !== 'string') return { ok: false, error: 'NOT_TEXT' };
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) return { ok: false, error: 'TOO_LARGE' };
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\ufeff/, ''));
  } catch {
    return { ok: false, error: 'NOT_JSON' };
  }
  return validateFace(parsed);
}

// -- Today's clock settings <-> one face (Clock Studio v1, step 2) ----------
// The app.clock* keys stay the keys the renderer reads. A face built from them
// keeps every face-only field (name, licence, dial/marker/hour colours, hand
// shape, night dim) from `base`, so re-deriving after a settings change never
// erases what Studio saved. A clock* key that is missing or invalid leaves the
// face's value as it was.

const LEGACY_DEFAULT_HAND = '#76c9ff'; // the pre-R3 default; renders violet

function faceFromLegacySettings(app, base) {
  const src = app && typeof app === 'object' ? app : {};
  const start = validateFace(isPlainObject(base) ? base : { lightsOutFace: FACE_FORMAT_VERSION });
  const face = start.ok ? start.face : validateFace({ lightsOutFace: FACE_FORMAT_VERSION }).face;
  if (STYLES.includes(src.clockStyle)) face.style = src.clockStyle;
  if (DIALS.includes(src.clockDial)) face.dial = src.clockDial;
  const hand = typeof src.clockHandColor === 'string' ? src.clockHandColor.toLowerCase() : '';
  if (hand === LEGACY_DEFAULT_HAND) face.colors.minute = DEFAULT_FACE.colors.minute;
  else if (/^#[0-9a-f]{6}$/.test(hand)) face.colors.minute = hand;
  // Step 3: '' = the theme's colour, as for the second hand.
  for (const [key, colorKey] of [['clockSecondColor', 'second'], ['clockHourColor', 'hour'], ['clockDialColor', 'dial'], ['clockMarkerColor', 'markers']]) {
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
    const color = cleanColor(src[key]);
    if (color !== null) face.colors[colorKey] = color;
  }
  if (SECOND_SHAPES.includes(src.clockSecondShape)) face.secondHand.shape = src.clockSecondShape;
  if (Object.prototype.hasOwnProperty.call(src, 'clockSeconds')) face.secondHand.show = src.clockSeconds !== false;
  if (Object.prototype.hasOwnProperty.call(src, 'clockSweep')) face.secondHand.motion = src.clockSweep !== false ? 'sweep' : 'tick';
  if (Object.prototype.hasOwnProperty.call(src, 'clockShowDate')) face.showDate = Boolean(src.clockShowDate);
  if (typeof src.clockScale === 'number' && Number.isFinite(src.clockScale)) {
    face.scale = Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, src.clockScale)) * 100) / 100;
  }
  return face;
}

// The app.clock* keys a face sets, so the current renderer shows it. Face-only
// fields (name, author, licence, night dim) have no clock* key.
function legacySettingsFromFace(face) {
  const result = validateFace(face);
  const f = result.ok ? result.face : validateFace({ lightsOutFace: FACE_FORMAT_VERSION }).face;
  return {
    clockStyle: f.style,
    clockDial: f.dial,
    clockHandColor: f.colors.minute || DEFAULT_FACE.colors.minute,
    clockSecondColor: f.colors.second,
    clockHourColor: f.colors.hour,
    clockDialColor: f.colors.dial,
    clockMarkerColor: f.colors.markers,
    clockSecondShape: f.secondHand.shape,
    clockSeconds: f.secondHand.show,
    clockSweep: f.secondHand.motion === 'sweep',
    clockShowDate: f.showDate,
    clockScale: f.scale
  };
}

const LEGACY_CLOCK_KEYS = Object.freeze(['clockStyle', 'clockDial', 'clockHandColor', 'clockSecondColor', 'clockHourColor', 'clockDialColor', 'clockMarkerColor', 'clockSecondShape', 'clockSeconds', 'clockSweep', 'clockShowDate', 'clockScale']);

// -- Saved faces (Clock Studio v1, step 4) -----------------------------------
// app.clockFaceLibrary: [{ id, face }], at most MAX_LIBRARY_FACES. Ids are
// short lowercase slugs so a Night Mode can name one later (step 7). Invalid
// entries and repeated ids are dropped, never repaired into something else.
const MAX_LIBRARY_FACES = 24;
const FACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

function validateFaceLibrary(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of input) {
    if (out.length >= MAX_LIBRARY_FACES) break;
    if (!isPlainObject(entry) || typeof entry.id !== 'string' || !FACE_ID_PATTERN.test(entry.id) || seen.has(entry.id)) continue;
    const result = validateFace(entry.face);
    if (!result.ok) continue;
    seen.add(entry.id);
    out.push({ id: entry.id, face: result.face });
  }
  return out;
}

// -- A face per Night Mode (Clock Studio v1, step 7) --------------------------
// app.clockFaceByMode: { [nightModeId]: faceId }. The face id names a saved
// face; one that no longer exists simply falls back to the face in use.
const MAX_MODE_FACES = 64;
const MODE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

function validateFaceByMode(input) {
  const out = {};
  if (!isPlainObject(input)) return out;
  let count = 0;
  for (const key of Object.keys(input)) {
    if (count >= MAX_MODE_FACES) break;
    const value = input[key];
    if (!MODE_ID_PATTERN.test(key) || typeof value !== 'string' || !FACE_ID_PATTERN.test(value)) continue;
    out[key] = value;
    count++;
  }
  return out;
}

// The export/copy form: a validated face, known keys only, compact JSON.
function serializeFace(face) {
  const result = validateFace(face);
  if (!result.ok) throw new Error(`Cannot serialize: ${result.error}`);
  return JSON.stringify(result.face);
}

return {
  FACE_FORMAT_VERSION,
  MAX_IMPORT_BYTES,
  MAX_TEXT_LENGTH,
  STYLES,
  DIALS,
  SECOND_MOTIONS,
  SECOND_SHAPES,
  LICENSES,
  COLOR_KEYS,
  DEFAULT_FACE,
  LEGACY_CLOCK_KEYS,
  MAX_LIBRARY_FACES,
  FACE_ID_PATTERN,
  validateFace,
  validateFaceLibrary,
  validateFaceByMode,
  MAX_MODE_FACES,
  faceFromLegacySettings,
  legacySettingsFromFace,
  parseFaceText,
  serializeFace
};
});
