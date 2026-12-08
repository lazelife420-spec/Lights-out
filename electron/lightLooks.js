// Light looks (Studio, v11.8): a light colour design you make, save and share,
// that does not depend on whose lights it lands on.
//
// A saved light scene (lightScenes.js) names your own lights by their local
// address or bridge number, so it cannot travel to another home and should not
// be shared. A look is the portable part: one to six colours or warm whites,
// each with a brightness, and how they spread across lights. "Make it a light
// scene" turns a look into a normal saved scene for the lights you have
// (sceneFromLook), without contacting any light; you apply it from the Lights
// page or a Mode as usual.
//
// This module is the single gate a look passes through: only the fields
// listed here, numbers clamped, colours #rrggbb, names plain text. A look is
// data only: it holds no light address, no command, no link and no code.
//
// UMD: main and the tests require() it; the renderer loads it as a script
// (window.LightLooks) for the editor preview and the night check.

/* global self */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LightLooks = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT_VERSION = 1;
  const MAX_COLORS = 6;
  const MAX_LIBRARY = 32;
  const MAX_TEXT = 60;
  const LEVEL = Object.freeze([10, 100]);
  const WHITE = Object.freeze([2200, 6500]);
  const HEX = /^#[0-9a-f]{6}$/i;
  const SPREADS = Object.freeze(['same', 'spread']);
  const LICENSES = Object.freeze(['', 'CC0', 'CC BY 4.0', 'All rights reserved']);
  const LOOK_KEYS = Object.freeze(['lightsOutLightLook', 'name', 'author', 'license', 'remixOf', 'spread', 'onlyLightsAlreadyOn', 'colors']);
  const COLOR_KEYS = Object.freeze(['color', 'white', 'level']);

  function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  function cleanText(value, max) {
    if (typeof value !== 'string') return null;
    const stripped = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ');
    return Array.from(stripped.replace(/\s+/g, ' ').trim()).slice(0, max).join('');
  }
  const clampInt = (value, [min, max]) => Math.round(Math.min(max, Math.max(min, value)));

  // One colour slot: { color: '#rrggbb', level } or { white: kelvin, level }.
  function validateColor(input, path, skip) {
    if (!isPlainObject(input)) { skip(path, 'expected an object'); return null; }
    for (const key of Object.keys(input)) if (!COLOR_KEYS.includes(key)) skip(`${path}.${key}`, 'unknown field');
    const out = {};
    if (typeof input.color === 'string' && HEX.test(input.color)) out.color = input.color.toLowerCase();
    else if (typeof input.white === 'number' && Number.isFinite(input.white)) out.white = clampInt(input.white, WHITE);
    else { skip(path, 'needs a colour or a white'); return null; }
    if (has(input, 'color') && has(input, 'white') && out.color) skip(`${path}.white`, 'a slot is a colour or a white, not both');
    out.level = typeof input.level === 'number' && Number.isFinite(input.level) ? clampInt(input.level, LEVEL) : 60;
    return out;
  }

  // -> { ok: true, look, ignored, newerVersion } | { ok: false, error }
  function validateLook(input) {
    if (!isPlainObject(input) || !has(input, 'lightsOutLightLook')) return { ok: false, error: 'NOT_A_LOOK' };
    if (!Number.isInteger(input.lightsOutLightLook) || input.lightsOutLightLook < 1) return { ok: false, error: 'BAD_VERSION' };
    const ignored = [];
    const skip = (path, reason) => ignored.push({ path, reason });
    for (const key of Object.keys(input)) if (!LOOK_KEYS.includes(key)) skip(key, 'unknown field');
    const look = { lightsOutLightLook: FORMAT_VERSION, name: 'My light look', author: '', license: '', spread: 'spread', onlyLightsAlreadyOn: false, colors: [] };
    for (const key of ['name', 'author', 'remixOf']) {
      if (!has(input, key)) continue;
      const t = cleanText(input[key], MAX_TEXT);
      if (t === null) skip(key, 'expected text');
      else if (key === 'name' && !t) skip(key, 'empty name');
      else if (t) look[key] = t;
    }
    if (has(input, 'license')) { if (LICENSES.includes(input.license)) look.license = input.license; else skip('license', 'not one of the allowed values'); }
    if (has(input, 'spread')) { if (SPREADS.includes(input.spread)) look.spread = input.spread; else skip('spread', 'expected same or spread'); }
    if (has(input, 'onlyLightsAlreadyOn')) { if (typeof input.onlyLightsAlreadyOn === 'boolean') look.onlyLightsAlreadyOn = input.onlyLightsAlreadyOn; else skip('onlyLightsAlreadyOn', 'expected true or false'); }
    if (!Array.isArray(input.colors)) return { ok: false, error: 'NO_COLORS' };
    input.colors.forEach((slot, i) => {
      if (look.colors.length >= MAX_COLORS) { skip(`colors.${i}`, `more than ${MAX_COLORS} colours`); return; }
      const c = validateColor(slot, `colors.${i}`, skip);
      if (c) look.colors.push(c);
    });
    if (!look.colors.length) return { ok: false, error: 'NO_COLORS' };
    return { ok: true, look, ignored, newerVersion: input.lightsOutLightLook > FORMAT_VERSION };
  }

  function validateLibrary(items) {
    const out = [];
    const ids = new Set();
    for (const entry of Array.isArray(items) ? items : []) {
      if (out.length >= MAX_LIBRARY) break;
      if (!isPlainObject(entry) || typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(entry.id) || ids.has(entry.id)) continue;
      const r = validateLook(entry.look);
      if (!r.ok) continue;
      ids.add(entry.id);
      out.push({ id: entry.id, look: r.look });
    }
    return out;
  }

  // -- colour helpers (preview and the night check) ------------------------------
  function hexRgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  // Kelvin to an sRGB colour (Tanner Helland's approximation), for the preview.
  function whiteRgb(kelvin) {
    const t = kelvin / 100;
    const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    return [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v))));
  }
  function slotRgb(slot) { return slot.color ? hexRgb(slot.color) : whiteRgb(slot.white); }
  function slotHex(slot) { return `#${slotRgb(slot).map(v => v.toString(16).padStart(2, '0')).join('')}`; }

  // A gentle, local check for late-evening looks: bright, cool or blue-heavy
  // light is harder to wind down under. It is advice shown in Studio, never a
  // block, and it reads nothing but the look itself.
  function nightCheck(look) {
    const notes = [];
    const v = validateLook(look);
    if (!v.ok) return { friendly: false, notes: ['Not a light look.'] };
    let bright = 0;
    let blue = 0;
    let cool = 0;
    for (const slot of v.look.colors) {
      if (slot.level > 70) bright++;
      if (slot.white && slot.white > 4000) cool++;
      if (slot.color) {
        const [r, g, b] = hexRgb(slot.color);
        if (b > 150 && b > r * 1.25 && b >= g) blue++;
      }
    }
    if (bright) notes.push(bright === 1 ? 'One colour is above 70% brightness.' : `${bright} colours are above 70% brightness.`);
    if (cool) notes.push('Cool white (above 4000 K) reads as daytime light.');
    if (blue) notes.push('Strong blue light is the hardest to wind down under.');
    return { friendly: notes.length === 0, notes };
  }

  // The look as a saved scene for the lights you have, never contacting one.
  // ids: your light ids, in your order. scenes: your scene module
  // (lightScenes.js), passed in so this file stays free of main-only code.
  function sceneFromLook({ look, name, provider, ids, library, scenes }) {
    const v = validateLook(look);
    if (!v.ok) return { ok: false, error: v.error, message: 'That is not a light look.' };
    if (!scenes || !['wiz', 'hue'].includes(provider)) return { ok: false, error: 'UNSUPPORTED', message: 'Looks work with WiZ or Hue lights. A webhook cannot take colours.' };
    const list = (Array.isArray(ids) ? ids : []).slice(0, scenes.MAX_SCENE_LIGHTS);
    if (!list.length) return { ok: false, error: 'NO_LIGHTS', message: 'Add your lights on the Lights page first.' };
    const clean = scenes.cleanName(name || v.look.name);
    if (!clean) return { ok: false, error: 'BAD_NAME', message: 'Give the scene a name.' };
    const saved = scenes.validateLibrary(library);
    if (saved.length >= scenes.MAX_SCENES) return { ok: false, error: 'LIBRARY_FULL', message: `You have ${scenes.MAX_SCENES} scenes, the most Lights Out keeps. Delete one first.` };
    if (saved.some(s => s.name.toLowerCase() === clean.toLowerCase())) return { ok: false, error: 'NAME_TAKEN', message: `You already have a scene called ${clean}. Rename the look first.` };
    const lights = list.map((light, i) => {
      const slot = v.look.spread === 'same' ? v.look.colors[0] : v.look.colors[i % v.look.colors.length];
      return slot.color ? { light, on: true, level: slot.level, color: slot.color } : { light, on: true, level: slot.level, white: slot.white };
    });
    const checked = scenes.validateScene({
      lightsOutScene: scenes.SCENE_FORMAT_VERSION, id: scenes.sceneIdFor(clean, saved), name: clean, provider,
      onlyLightsAlreadyOn: v.look.onlyLightsAlreadyOn, lights
    });
    if (!checked.ok) return { ok: false, error: checked.error, message: 'The scene could not be made.' };
    return { ok: true, scene: checked.scene, library: [...saved, checked.scene] };
  }

  const look = (name, spread, colors, extra) => validateLook(Object.assign({ lightsOutLightLook: 1, name, author: 'Lights Out', license: 'CC0', spread, colors }, extra || {})).look;
  const STARTERS = Object.freeze([
    look('Candlelight', 'spread', [{ white: 2200, level: 30 }, { color: '#ff8a3d', level: 22 }, { white: 2200, level: 18 }]),
    look('Sunset porch', 'spread', [{ color: '#ff6a2a', level: 55 }, { color: '#ff9f43', level: 45 }, { color: '#d94f70', level: 35 }]),
    look('Movie night', 'spread', [{ color: '#5b3cc4', level: 20 }, { color: '#2a1a6e', level: 12 }], { onlyLightsAlreadyOn: true }),
    look('Ocean', 'spread', [{ color: '#1f9bb3', level: 45 }, { color: '#2f6fd6', level: 35 }, { color: '#64fff0', level: 30 }]),
    look('Aurora', 'spread', [{ color: '#34d399', level: 40 }, { color: '#22d3ee', level: 35 }, { color: '#a855f7', level: 30 }]),
    look('Reading', 'same', [{ white: 3500, level: 80 }]),
    look('Night light', 'same', [{ color: '#ff5a1f', level: 10 }], { onlyLightsAlreadyOn: true })
  ]);

  return { FORMAT_VERSION, MAX_COLORS, MAX_LIBRARY, LEVEL, WHITE, SPREADS, LICENSES, STARTERS, validateLook, validateLibrary, sceneFromLook, nightCheck, slotHex, whiteRgb };
}));
