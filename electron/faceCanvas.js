// Custom faces: the layer-based clock face (Studio Store v1, docs/STORE_V1.md).
//
// A custom face is a list of layers drawn in order on a 100 x 100 canvas:
// shapes, rings and progress arcs, tick rings, numerals, hands, text with live
// data (time, date, tonight's timer, next schedule) and embedded pictures. It
// has fonts, gradients, free position, size, rotation and opacity per layer.
//
// Safety is the same promise Clock Studio made for classic faces: a face is
// data the app draws itself. This module is the single gate:
//   - only the layer types and fields listed in LAYER_TYPES, only listed values;
//   - numbers clamped, colours #rrggbb, text plain (drawn with textContent);
//   - fonts are names from a fixed list of installed system fonts, never files;
//   - pictures are embedded PNG, JPEG or WebP bytes (data: URLs), checked by
//     their magic bytes and size, at most MAX_IMAGES of MAX_IMAGE_BYTES each.
//     No links, no SVG, no scripts. Main re-encodes every picture through
//     Electron's decoder before saving (storeService.js), dropping metadata;
//   - nothing in a face reaches timer, power, lights, network or settings code.
//
// UMD: main and the tests require() it, the renderer loads it as a script
// (window.FaceCanvas) and uses render() for both the Studio preview and the
// Timer page clock, so the two can never draw a face differently.

/* global self, atob */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FaceCanvas = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT_VERSION = 1;

  // The moon, the season and the greeting come from nightSky.js (pure maths).
  // A face only ever gets strings and numbers from it.
  const Sky = (typeof module === 'object' && module.exports && typeof require === 'function') ? require('./nightSky.js')
    : (typeof self !== 'undefined' ? self.NightSky : null);
  const MAX_LAYERS = 48;
  const MAX_IMAGES = 8;
  const MAX_IMAGE_BYTES = 64 * 1024;
  // Read from the picture's own header before anything decodes it, so a small
  // file that claims a huge canvas (a decompression bomb) never reaches a decoder.
  const MAX_IMAGE_SIDE = 4096;
  const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
  const MAX_FACE_BYTES = 720 * 1024;
  const MAX_TEXT = 60;
  const MAX_LAYER_TEXT = 80;
  const MAX_LIBRARY = 24;
  const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
  const LAYER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,23}$/;
  const HEX = /^#[0-9a-f]{6}$/i;
  const LICENSES = ['', 'CC0', 'CC BY 4.0', 'All rights reserved'];

  // Installed with Windows 10/11, so a shared face looks the same everywhere.
  const FONTS = Object.freeze({
    system: "'Segoe UI', system-ui, sans-serif",
    'segoe-light': "'Segoe UI Light', 'Segoe UI', sans-serif",
    bahnschrift: "Bahnschrift, 'Segoe UI', sans-serif",
    'bahnschrift-condensed': "'Bahnschrift Condensed', Bahnschrift, sans-serif",
    consolas: "Consolas, 'Courier New', monospace",
    georgia: 'Georgia, serif',
    cambria: 'Cambria, Georgia, serif',
    palatino: "'Palatino Linotype', Palatino, serif",
    trebuchet: "'Trebuchet MS', sans-serif",
    impact: 'Impact, sans-serif',
    'arial-black': "'Arial Black', Arial, sans-serif",
    'courier': "'Courier New', monospace",
    script: "'Segoe Script', 'Segoe Print', cursive",
    'ink-free': "'Ink Free', 'Segoe Print', cursive"
  });
  const FONT_LABELS = Object.freeze({
    system: 'Segoe UI', 'segoe-light': 'Segoe UI Light', bahnschrift: 'Bahnschrift',
    'bahnschrift-condensed': 'Bahnschrift Condensed', consolas: 'Consolas', georgia: 'Georgia',
    cambria: 'Cambria', palatino: 'Palatino', trebuchet: 'Trebuchet', impact: 'Impact',
    'arial-black': 'Arial Black', courier: 'Courier New', script: 'Segoe Script', 'ink-free': 'Ink Free'
  });
  const FONT_KEYS = Object.keys(FONTS);
  const WEIGHTS = ['300', '400', '600', '800'];

  // Field specs drive the validator and the editor's controls alike.
  // [key, kind, options]. kind: num | enum | color | paint | text | bool | font | image
  const n = (min, max, step, def) => ({ min, max, step, def });
  const COMMON = [
    ['x', 'num', n(-50, 150, 0.1, 50)],
    ['y', 'num', n(-50, 150, 0.1, 50)],
    ['rotate', 'num', n(-360, 360, 1, 0)],
    ['opacity', 'num', n(0, 1, 0.05, 1)]
  ];
  const LAYER_TYPES = Object.freeze({
    circle: { label: 'Circle', fields: [
      ['r', 'num', n(0, 90, 0.5, 46)],
      ['fill', 'paint', { def: '#141a24' }],
      ['stroke', 'color', { def: '' }],
      ['strokeWidth', 'num', n(0, 20, 0.1, 0)]
    ] },
    rect: { label: 'Rectangle', fields: [
      ['w', 'num', n(0, 150, 0.5, 30)],
      ['h', 'num', n(0, 150, 0.5, 10)],
      ['rx', 'num', n(0, 75, 0.5, 2)],
      ['fill', 'paint', { def: '#9b93d6' }],
      ['stroke', 'color', { def: '' }],
      ['strokeWidth', 'num', n(0, 20, 0.1, 0)]
    ] },
    arc: { label: 'Ring or arc', fields: [
      ['r', 'num', n(1, 90, 0.5, 44)],
      ['width', 'num', n(0.2, 30, 0.1, 2)],
      ['start', 'num', n(-360, 360, 1, 0)],
      ['sweep', 'num', n(0, 360, 1, 360)],
      ['color', 'paint', { def: '#9b93d6' }],
      ['track', 'color', { def: '' }],
      ['cap', 'enum', { values: ['round', 'butt'], def: 'round' }],
      ['bind', 'enum', { values: ['none', 'seconds', 'minutes', 'hours', 'day', 'plan', 'left', 'done'], def: 'none' }]
    ] },
    ticks: { label: 'Tick marks', fields: [
      ['r', 'num', n(1, 90, 0.5, 46)],
      ['count', 'enum', { values: ['60', '12', '24', '4'], def: '60' }],
      ['length', 'num', n(0.2, 30, 0.1, 2)],
      ['width', 'num', n(0.1, 10, 0.1, 0.4)],
      ['color', 'color', { def: '#8a96a3' }],
      ['major', 'enum', { values: ['hours', 'quarters', 'none'], def: 'hours' }],
      ['majorLength', 'num', n(0.2, 30, 0.1, 5)],
      ['majorWidth', 'num', n(0.1, 10, 0.1, 1.2)],
      ['majorColor', 'color', { def: '#f2f7f8' }]
    ] },
    numerals: { label: 'Numbers', fields: [
      ['r', 'num', n(1, 90, 0.5, 37)],
      ['set', 'enum', { values: ['arabic', 'roman', 'quarters', 'roman-quarters', '24h'], def: 'arabic' }],
      ['font', 'font', { def: 'system' }],
      ['size', 'num', n(1, 40, 0.5, 7)],
      ['weight', 'enum', { values: WEIGHTS, def: '600' }],
      ['color', 'paint', { def: '#f2f7f8' }],
      ['upright', 'bool', { def: true }]
    ] },
    hand: { label: 'Hand', fields: [
      ['hand', 'enum', { values: ['hour', 'minute', 'second'], def: 'minute' }],
      ['shape', 'enum', { values: ['taper', 'line', 'sword', 'dauphine', 'lollipop', 'arrow'], def: 'taper' }],
      ['length', 'num', n(1, 90, 0.5, 38)],
      ['tail', 'num', n(0, 40, 0.5, 6)],
      ['width', 'num', n(0.2, 12, 0.1, 2.5)],
      ['color', 'paint', { def: '#f2f7f8' }],
      ['motion', 'enum', { values: ['tick', 'sweep'], def: 'tick' }]
    ] },
    text: { label: 'Text and data', fields: [
      ['text', 'text', { def: '{hh}:{mm}', max: MAX_LAYER_TEXT }],
      ['font', 'font', { def: 'system' }],
      ['size', 'num', n(1, 60, 0.5, 12)],
      ['weight', 'enum', { values: WEIGHTS, def: '600' }],
      ['color', 'paint', { def: '#f2f7f8' }],
      ['align', 'enum', { values: ['middle', 'start', 'end'], def: 'middle' }],
      ['spacing', 'num', n(-2, 10, 0.1, 0)],
      ['upper', 'bool', { def: false }]
    ] },
    moon: { label: 'Moon (tonight\u2019s phase)', fields: [
      ['r', 'num', n(1, 60, 0.5, 12)],
      ['color', 'paint', { def: '#f4ecd2' }],
      ['shadow', 'color', { def: '#1a2030' }]
    ] },
    image: { label: 'Picture', fields: [
      ['image', 'image', { def: '' }],
      ['w', 'num', n(0.2, 150, 0.1, 40)],
      ['h', 'num', n(0.2, 150, 0.1, 40)],
      ['fit', 'enum', { values: ['contain', 'cover'], def: 'contain' }],
      // A picture can be a hand: it turns with the time around its own centre pin.
      ['turn', 'enum', { values: ['none', 'hour', 'minute', 'second'], def: 'none' }],
      ['px', 'num', n(-50, 150, 0.1, 50)],
      ['py', 'num', n(-50, 150, 0.1, 50)]
    ] }
  });
  const TYPE_KEYS = Object.keys(LAYER_TYPES);

  // Live data a text layer can show. Unknown {words} stay as typed.
  const TOKENS = Object.freeze({
    '{hh}': 'Hour, 2 digits', '{h}': 'Hour', '{mm}': 'Minutes', '{ss}': 'Seconds', '{ampm}': 'AM or PM',
    '{weekday}': 'Day name', '{wd}': 'Short day', '{day}': 'Day of month', '{month}': 'Month name',
    '{mon}': 'Short month', '{year}': 'Year', '{plan}': "Timer length", '{next}': 'Next schedule', '{name}': 'Timer name',
    '{left}': 'Time left (running timer)', '{ends}': 'Ends at (running timer)', '{ending}': 'What happens at the end', '{state}': 'Running, Paused or Ready',
    '{moon}': 'Moon phase', '{moonlit}': 'Moon lit, percent', '{season}': 'Season', '{greeting}': 'Good morning, evening\u2026'
  });
  const BIND_LABELS = Object.freeze({
    none: 'Fixed', seconds: 'Seconds', minutes: 'Minutes', hours: 'Hours', day: 'Day',
    plan: 'Timer length (of 3 h)', left: 'Timer: time left', done: 'Timer: time done'
  });
  const TARGETS = ['clock', 'timer'];

  const DEFAULT_FACE = Object.freeze({
    lightsOutCustomFace: FORMAT_VERSION,
    for: 'clock',
    name: 'My custom face',
    author: '',
    license: '',
    background: '#0b0f14',
    dim: { enabled: false, after: '22:00', level: 0.45 },
    images: {},
    layers: []
  });

  // -- helpers -----------------------------------------------------------------
  function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
  function cleanText(value, max) {
    if (typeof value !== 'string') return null;
    const stripped = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ');
    return Array.from(stripped.replace(/\s+/g, ' ').trim()).slice(0, max).join('');
  }
  function cleanColor(value, allowEmpty) {
    if (value === '' && allowEmpty) return '';
    return typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : null;
  }
  function round(value, step) {
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
    const f = Math.pow(10, digits);
    return Math.round(value * f) / f;
  }
  function byteLength(text) {
    if (typeof Buffer !== 'undefined') return Buffer.byteLength(text, 'utf8');
    return new TextEncoder().encode(text).length;
  }
  function base64Bytes(b64) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // The kind and pixel size a picture's header declares, without decoding it.
  // Returns null when the header is not a PNG, JPEG or WebP header we can read.
  function pictureHeader(bytes) {
    if (!bytes || bytes.length < 12) return null;
    const b = i => (i < bytes.length ? bytes[i] : -1);
    const u16be = i => (b(i) << 8) | b(i + 1);
    const u32be = i => ((b(i) << 24) >>> 0) + ((b(i + 1) << 16) | (b(i + 2) << 8) | b(i + 3));
    const u16le = i => b(i) | (b(i + 1) << 8);
    const u24le = i => b(i) | (b(i + 1) << 8) | (b(i + 2) << 16);
    if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) {
      // PNG: signature, then the IHDR chunk with width and height.
      if (bytes.length < 24 || b(12) !== 0x49 || b(13) !== 0x48 || b(14) !== 0x44 || b(15) !== 0x52) return null;
      return { kind: 'png', width: u32be(16), height: u32be(20) };
    }
    if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) {
      // JPEG: walk the segments to the first start-of-frame marker.
      let i = 2;
      while (i + 9 < bytes.length) {
        if (b(i) !== 0xff) return null;
        const marker = b(i + 1);
        if (marker === 0xff) { i++; continue; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        if (marker === 0xd9 || marker === 0xda) return null;
        const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isFrame) return { kind: 'jpeg', width: u16be(i + 7), height: u16be(i + 5) };
        const length = u16be(i + 2);
        if (length < 2) return null;
        i += 2 + length;
      }
      return null;
    }
    if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) {
      const chunk = String.fromCharCode(b(12), b(13), b(14), b(15));
      if (bytes.length < 30) return null;
      if (chunk === 'VP8X') return { kind: 'webp', width: u24le(24) + 1, height: u24le(27) + 1 };
      if (chunk === 'VP8 ') {
        if (b(23) !== 0x9d || b(24) !== 0x01 || b(25) !== 0x2a) return null;
        return { kind: 'webp', width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
      }
      if (chunk === 'VP8L') {
        if (b(20) !== 0x2f) return null;
        const bits = b(21) | (b(22) << 8) | (b(23) << 16) | (b(24) << 24);
        return { kind: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      return null;
    }
    return null;
  }

  // Why a picture header is refused, or '' when its declared size is allowed.
  function pictureSizeProblem(header) {
    if (!header) return 'picture header could not be read';
    const { width, height } = header;
    if (!(width > 0 && height > 0)) return 'picture has no size';
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) return `picture larger than ${MAX_IMAGE_SIDE} x ${MAX_IMAGE_SIDE} pixels`;
    return '';
  }

  // A picture: data:image/(png|jpeg|webp);base64,… whose bytes really are one.
  const DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
  function checkImage(value) {
    if (typeof value !== 'string') return { ok: false, reason: 'expected a picture' };
    if (value.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 40) return { ok: false, reason: `picture over ${MAX_IMAGE_BYTES / 1024} KB` };
    const m = DATA_URL.exec(value);
    if (!m) return { ok: false, reason: 'only embedded PNG, JPEG or WebP pictures' };
    const bytes = base64Bytes(m[2]);
    if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, reason: `picture over ${MAX_IMAGE_BYTES / 1024} KB` };
    const b = i => bytes[i];
    const isPng = b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47;
    const isJpeg = b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff;
    const isWebp = b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50;
    const kind = isPng ? 'png' : isJpeg ? 'jpeg' : isWebp ? 'webp' : '';
    if (!kind || kind !== m[1]) return { ok: false, reason: 'picture bytes do not match its type' };
    const header = pictureHeader(bytes);
    const problem = header && header.kind !== kind ? 'picture bytes do not match its type' : pictureSizeProblem(header);
    if (problem) return { ok: false, reason: problem };
    return { ok: true, mime: `image/${kind}`, bytes, width: header.width, height: header.height };
  }

  // paint: '' | '#rrggbb' | { type: 'linear'|'radial', angle, stops: [{ at, color }] }
  function cleanPaint(value, def, path, skip) {
    if (value === '') return '';
    const color = cleanColor(value, false);
    if (color) return color;
    if (!isPlainObject(value)) { skip(path, 'expected a colour or gradient'); return def; }
    const type = value.type === 'radial' ? 'radial' : value.type === 'linear' ? 'linear' : null;
    if (!type) { skip(`${path}.type`, 'expected linear or radial'); return def; }
    for (const key of Object.keys(value)) if (!['type', 'angle', 'stops'].includes(key)) skip(`${path}.${key}`, 'unknown field');
    const angle = typeof value.angle === 'number' && Number.isFinite(value.angle) ? Math.round(Math.min(360, Math.max(0, value.angle))) : 90;
    const stops = [];
    if (Array.isArray(value.stops)) {
      for (const stop of value.stops.slice(0, 4)) {
        if (!isPlainObject(stop)) continue;
        const c = cleanColor(stop.color, false);
        const at = typeof stop.at === 'number' && Number.isFinite(stop.at) ? round(Math.min(1, Math.max(0, stop.at)), 0.01) : null;
        if (c && at !== null) stops.push({ at, color: c });
      }
    }
    if (stops.length < 2) { skip(`${path}.stops`, 'a gradient needs 2 to 4 colour stops'); return def; }
    stops.sort((a, b2) => a.at - b2.at);
    return { type, angle, stops };
  }

  function defaultLayer(type) {
    const spec = LAYER_TYPES[type];
    const layer = { id: '', type };
    for (const [key, , opts] of COMMON) layer[key] = opts.def;
    for (const [key, , opts] of spec.fields) layer[key] = opts.def;
    return layer;
  }

  function validateLayer(input, index, images, skip) {
    const at = `layers[${index}]`;
    if (!isPlainObject(input)) { skip(at, 'expected an object'); return null; }
    if (!TYPE_KEYS.includes(input.type)) { skip(`${at}.type`, 'unknown layer type'); return null; }
    const spec = LAYER_TYPES[input.type];
    const layer = defaultLayer(input.type);
    layer.id = typeof input.id === 'string' && LAYER_ID_PATTERN.test(input.id) ? input.id : `l${index + 1}`;
    if (has(input, 'label')) {
      const label = cleanText(input.label, 30);
      if (label) layer.label = label;
    }
    if (input.hidden === true) layer.hidden = true;
    const fields = COMMON.concat(spec.fields);
    const known = new Set(['id', 'type', 'label', 'hidden'].concat(fields.map(f => f[0])));
    for (const key of Object.keys(input)) if (!known.has(key)) skip(`${at}.${key}`, 'unknown field');
    for (const [key, kind, opts] of fields) {
      if (!has(input, key)) continue;
      const value = input[key];
      const path = `${at}.${key}`;
      if (kind === 'num') {
        if (typeof value !== 'number' || !Number.isFinite(value)) { skip(path, 'expected a number'); continue; }
        const clamped = Math.min(opts.max, Math.max(opts.min, value));
        if (clamped !== value) skip(path, `out of range, used ${clamped}`);
        layer[key] = round(clamped, opts.step);
      } else if (kind === 'enum') {
        const v = typeof value === 'number' ? String(value) : value;
        if (opts.values.includes(v)) layer[key] = v; else skip(path, 'not one of the allowed values');
      } else if (kind === 'color') {
        const c = cleanColor(value, true);
        if (c === null) skip(path, 'expected #rrggbb or ""'); else layer[key] = c;
      } else if (kind === 'paint') {
        layer[key] = cleanPaint(value, opts.def, path, skip);
      } else if (kind === 'text') {
        const t = cleanText(value, opts.max);
        if (t === null) skip(path, 'expected text'); else layer[key] = t;
      } else if (kind === 'bool') {
        if (typeof value === 'boolean') layer[key] = value; else skip(path, 'expected true or false');
      } else if (kind === 'font') {
        if (FONT_KEYS.includes(value)) layer[key] = value; else skip(path, 'not one of the listed fonts');
      } else if (kind === 'image') {
        if (typeof value === 'string' && has(images, value)) layer[key] = value;
        else { skip(path, 'names no picture in this face'); return null; }
      }
    }
    if (input.type === 'image' && !layer.image) { skip(at, 'picture layer with no picture'); return null; }
    return layer;
  }

  // Validate a parsed custom face. { ok, face, ignored, newerVersion } or { ok: false, error }.
  function validateFace(input) {
    if (!isPlainObject(input)) return { ok: false, error: 'NOT_AN_OBJECT' };
    if (!has(input, 'lightsOutCustomFace')) return { ok: false, error: 'NOT_A_FACE' };
    const version = input.lightsOutCustomFace;
    if (!Number.isInteger(version) || version < 1) return { ok: false, error: 'BAD_VERSION' };
    const ignored = [];
    const skip = (path, reason) => { ignored.push({ path, reason }); };
    const face = {
      lightsOutCustomFace: FORMAT_VERSION,
      for: 'clock',
      name: DEFAULT_FACE.name,
      author: '',
      license: '',
      background: DEFAULT_FACE.background,
      dim: { ...DEFAULT_FACE.dim },
      images: {},
      layers: []
    };
    for (const key of Object.keys(input)) if (!has(DEFAULT_FACE, key) && key !== 'remixOf') skip(key, 'unknown field');
    // Remix credit: "Name by Maker" of the face this one started from. Kept
    // only when present, so faces without it stay byte-for-byte the same.
    if (has(input, 'remixOf')) {
      const t = cleanText(input.remixOf, MAX_TEXT * 2);
      if (t) face.remixOf = t; else if (t === null) skip('remixOf', 'expected text');
    }
    for (const key of ['name', 'author']) {
      if (!has(input, key)) continue;
      const t = cleanText(input[key], MAX_TEXT);
      if (t === null) skip(key, 'expected text');
      else if (key === 'name' && !t) skip(key, 'empty name');
      else face[key] = t;
    }
    if (has(input, 'for')) {
      if (TARGETS.includes(input.for)) face.for = input.for; else skip('for', 'expected clock or timer');
    }
    if (has(input, 'license')) {
      if (LICENSES.includes(input.license)) face.license = input.license; else skip('license', 'not one of the allowed values');
    }
    if (has(input, 'background')) face.background = cleanPaint(input.background, DEFAULT_FACE.background, 'background', skip);
    if (has(input, 'dim')) {
      const dim = input.dim;
      if (!isPlainObject(dim)) skip('dim', 'expected an object');
      else {
        if (typeof dim.enabled === 'boolean') face.dim.enabled = dim.enabled;
        if (typeof dim.after === 'string' && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(dim.after)) face.dim.after = dim.after;
        if (typeof dim.until === 'string' && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(dim.until)) face.dim.until = dim.until;
        if (typeof dim.level === 'number' && Number.isFinite(dim.level)) face.dim.level = round(Math.min(1, Math.max(0.2, dim.level)), 0.01);
      }
    }
    if (has(input, 'images')) {
      if (!isPlainObject(input.images)) skip('images', 'expected an object');
      else {
        for (const id of Object.keys(input.images)) {
          if (Object.keys(face.images).length >= MAX_IMAGES) { skip(`images.${id}`, `more than ${MAX_IMAGES} pictures`); continue; }
          if (!LAYER_ID_PATTERN.test(id)) { skip(`images.${id}`, 'bad picture id'); continue; }
          const checked = checkImage(input.images[id]);
          if (!checked.ok) { skip(`images.${id}`, checked.reason); continue; }
          face.images[id] = input.images[id];
        }
      }
    }
    if (has(input, 'layers')) {
      if (!Array.isArray(input.layers)) skip('layers', 'expected a list');
      else {
        if (input.layers.length > MAX_LAYERS) skip('layers', `more than ${MAX_LAYERS} layers, kept the first ${MAX_LAYERS}`);
        const ids = new Set();
        input.layers.slice(0, MAX_LAYERS).forEach((raw, i) => {
          const layer = validateLayer(raw, i, face.images, skip);
          if (!layer) return;
          let id = layer.id;
          for (let k = 2; ids.has(id); k++) id = `${layer.id.slice(0, 20)}-${k}`;
          layer.id = id;
          ids.add(id);
          face.layers.push(layer);
        });
      }
    }
    // Pictures no layer uses are dropped.
    const used = new Set(face.layers.filter(l => l.type === 'image').map(l => l.image));
    for (const id of Object.keys(face.images)) if (!used.has(id)) delete face.images[id];
    return { ok: true, face, ignored, newerVersion: version > FORMAT_VERSION };
  }

  function parseFaceText(text) {
    if (typeof text !== 'string') return { ok: false, error: 'NOT_TEXT' };
    if (byteLength(text) > MAX_FACE_BYTES) return { ok: false, error: 'TOO_LARGE' };
    let parsed;
    try { parsed = JSON.parse(text.replace(/^\ufeff/, '')); } catch { return { ok: false, error: 'NOT_JSON' }; }
    return validateFace(parsed);
  }

  function validateLibrary(input) {
    if (!Array.isArray(input)) return [];
    const seen = new Set();
    const out = [];
    for (const entry of input) {
      if (out.length >= MAX_LIBRARY) break;
      if (!isPlainObject(entry) || typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id) || seen.has(entry.id)) continue;
      const r = validateFace(entry.face);
      if (!r.ok) continue;
      seen.add(entry.id);
      out.push({ id: entry.id, face: r.face });
    }
    return out;
  }

  // -- drawing (renderer only) ----------------------------------------------------
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ROMAN = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];

  function pad(v) { return String(v).padStart(2, '0'); }

  function resolveText(template, ctx) {
    const now = ctx.now || new Date();
    const h24 = now.getHours();
    const twelve = ctx.hour12 !== false;
    const h = twelve ? (h24 % 12 || 12) : h24;
    const data = ctx.data || {};
    const locale = ctx.locale;
    const map = {
      '{hh}': pad(h), '{h}': String(h), '{mm}': pad(now.getMinutes()), '{ss}': pad(now.getSeconds()),
      '{ampm}': twelve ? (h24 < 12 ? 'AM' : 'PM') : '',
      '{weekday}': now.toLocaleDateString(locale, { weekday: 'long' }),
      '{wd}': now.toLocaleDateString(locale, { weekday: 'short' }),
      '{day}': String(now.getDate()),
      '{month}': now.toLocaleDateString(locale, { month: 'long' }),
      '{mon}': now.toLocaleDateString(locale, { month: 'short' }),
      '{year}': String(now.getFullYear()),
      '{plan}': data.plan || '', '{next}': data.next || '', '{name}': data.name || '',
      '{left}': data.left || '', '{ends}': data.ends || '', '{ending}': data.ending || '', '{state}': data.state || ''
    };
    if (Sky) {
      const moon = Sky.moonPhase(now);
      map['{moon}'] = moon.name;
      map['{moonlit}'] = `${Math.round(moon.illumination * 100)}%`;
      map['{season}'] = Sky.seasonFor(now);
      map['{greeting}'] = Sky.greetingFor(now);
    }
    return String(template).replace(/\{[a-z]+\}/g, token => (has(map, token) ? map[token] : token));
  }

  function el(doc, name, attrs) {
    const node = doc.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== undefined && v !== null && v !== '') node.setAttribute(k, String(v));
    return node;
  }

  function paintRef(doc, defs, paint, gradId) {
    if (!paint) return 'none';
    if (typeof paint === 'string') return paint;
    const grad = paint.type === 'radial'
      ? el(doc, 'radialGradient', { id: gradId, cx: 0.5, cy: 0.5, r: 0.5 })
      : (() => {
        const a = (paint.angle - 90) * Math.PI / 180;
        return el(doc, 'linearGradient', { id: gradId, x1: round(0.5 - Math.cos(a) / 2, 0.01), y1: round(0.5 - Math.sin(a) / 2, 0.01), x2: round(0.5 + Math.cos(a) / 2, 0.01), y2: round(0.5 + Math.sin(a) / 2, 0.01) });
      })();
    for (const stop of paint.stops) grad.appendChild(el(doc, 'stop', { offset: stop.at, 'stop-color': stop.color }));
    defs.appendChild(grad);
    return `url(#${gradId})`;
  }

  function polar(cx, cy, r, deg) {
    const a = (deg - 90) * Math.PI / 180;
    return [round(cx + r * Math.cos(a), 0.01), round(cy + r * Math.sin(a), 0.01)];
  }

  function arcPath(cx, cy, r, start, sweep) {
    const [x1, y1] = polar(cx, cy, r, start);
    const [x2, y2] = polar(cx, cy, r, start + sweep);
    return `M ${x1} ${y1} A ${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${x2} ${y2}`;
  }

  function bindFraction(bind, now, data) {
    const s = now.getSeconds() + now.getMilliseconds() / 1000;
    if (bind === 'seconds') return s / 60;
    if (bind === 'minutes') return (now.getMinutes() + s / 60) / 60;
    if (bind === 'hours') return ((now.getHours() % 12) + now.getMinutes() / 60) / 12;
    if (bind === 'day') return (now.getHours() * 60 + now.getMinutes()) / 1440;
    if (bind === 'plan') return Math.min(1, Math.max(0, Number(data.planFraction) || 0));
    if (bind === 'left') return Math.min(1, Math.max(0, Number(data.leftFraction) || 0));
    if (bind === 'done') return Math.min(1, Math.max(0, 1 - (Number(data.leftFraction) || 0)));
    return 1;
  }

  function handAngle(hand, motion, now) {
    const sweep = motion === 'sweep';
    const s = now.getSeconds() + (sweep ? now.getMilliseconds() / 1000 : 0);
    if (hand === 'second') return s * 6;
    if (hand === 'minute') return now.getMinutes() * 6 + s * 0.1;
    return (now.getHours() % 12) * 30 + now.getMinutes() * 0.5;
  }

  function drawHand(doc, g, layer, fill) {
    const { x, y, length: L, tail: T, width: w } = layer;
    const pts = list => list.map(p => p.map(v => round(v, 0.01)).join(',')).join(' ');
    if (layer.shape === 'line' || layer.shape === 'lollipop' || layer.shape === 'arrow') {
      const stroke = fill;
      g.appendChild(el(doc, 'line', { x1: x, y1: y + T, x2: x, y2: y - L, stroke, 'stroke-width': w, 'stroke-linecap': 'round' }));
      if (layer.shape === 'lollipop') g.appendChild(el(doc, 'circle', { cx: x, cy: y - L * 0.78, r: Math.max(w * 1.3, 0.8), fill }));
      if (layer.shape === 'arrow') g.appendChild(el(doc, 'polygon', { points: pts([[x - w * 1.6, y - L + w * 3], [x, y - L - w], [x + w * 1.6, y - L + w * 3]]), fill }));
      return;
    }
    let shape;
    if (layer.shape === 'sword') shape = [[x - w / 2, y + T], [x + w / 2, y + T], [x + w / 2, y - L + w * 2], [x, y - L], [x - w / 2, y - L + w * 2]];
    else if (layer.shape === 'dauphine') shape = [[x, y + T], [x + w / 2, y - L * 0.22], [x, y - L], [x - w / 2, y - L * 0.22]];
    else shape = [[x - w / 2, y + T], [x + w / 2, y + T], [x + w * 0.16, y - L], [x - w * 0.16, y - L]];
    g.appendChild(el(doc, 'polygon', { points: pts(shape), fill, 'stroke-linejoin': 'round' }));
  }

  // Dimmed from dim.after until dim.until (06:00 when a face predates it),
  // across midnight when after is later than until.
  function dimLevel(face, now) {
    if (!face.dim || !face.dim.enabled) return 1;
    const minutesOf = text => { const [h, m] = String(text || '').split(':').map(Number); return h * 60 + m; };
    const mins = now.getHours() * 60 + now.getMinutes();
    const after = minutesOf(face.dim.after);
    const until = /^\d{2}:\d{2}$/.test(face.dim.until || '') ? minutesOf(face.dim.until) : 360;
    if (after === until) return 1;
    const inDim = after > until ? (mins >= after || mins < until) : (mins >= after && mins < until);
    return inDim ? face.dim.level : 1;
  }

  // Draw `face` into `svg` (viewBox 0 0 100 100). ctx: { now, hour12, locale,
  // data: { plan, next, name, planFraction }, selectedId }. Everything is built
  // with createElementNS/setAttribute/textContent; nothing is parsed as markup.
  function render(svg, face, ctx) {
    const doc = svg.ownerDocument;
    const c = ctx || {};
    const now = c.now || new Date();
    const data = c.data || {};
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const prefix = `${svg.id || 'fc'}-g`;
    let gid = 0;
    const defs = el(doc, 'defs');
    svg.appendChild(defs);
    const paint = p => paintRef(doc, defs, p, `${prefix}${gid++}`);
    // Faces are round: every layer is clipped to the dial.
    const clip = el(doc, 'clipPath', { id: `${prefix}-clip` });
    clip.appendChild(el(doc, 'circle', { cx: 50, cy: 50, r: 50 }));
    defs.appendChild(clip);
    const root = el(doc, 'g', { opacity: dimLevel(face, now), 'clip-path': `url(#${prefix}-clip)` });
    svg.appendChild(root);
    if (face.background) {
      root.appendChild(el(doc, 'circle', { cx: 50, cy: 50, r: 50, fill: paint(face.background), 'data-layer': '' }));
    }
    for (const layer of face.layers) {
      if (layer.hidden) continue;
      const g = el(doc, 'g', { 'data-layer': layer.id, opacity: layer.opacity === 1 ? '' : layer.opacity });
      const { x, y } = layer;
      let rotate = layer.rotate;
      switch (layer.type) {
        case 'circle':
          g.appendChild(el(doc, 'circle', { cx: x, cy: y, r: layer.r, fill: paint(layer.fill), stroke: layer.stroke || '', 'stroke-width': layer.stroke ? layer.strokeWidth : '' }));
          break;
        case 'rect':
          g.appendChild(el(doc, 'rect', { x: round(x - layer.w / 2, 0.01), y: round(y - layer.h / 2, 0.01), width: layer.w, height: layer.h, rx: layer.rx, fill: paint(layer.fill), stroke: layer.stroke || '', 'stroke-width': layer.stroke ? layer.strokeWidth : '' }));
          break;
        case 'arc': {
          const sweep = Math.max(0, Math.min(360, layer.sweep * bindFraction(layer.bind, now, data)));
          if (layer.track) g.appendChild(el(doc, 'circle', { cx: x, cy: y, r: layer.r, fill: 'none', stroke: layer.track, 'stroke-width': layer.width }));
          const stroke = paint(layer.color);
          if (sweep >= 359.99) g.appendChild(el(doc, 'circle', { cx: x, cy: y, r: layer.r, fill: 'none', stroke, 'stroke-width': layer.width }));
          else if (sweep > 0.01) g.appendChild(el(doc, 'path', { d: arcPath(x, y, layer.r, layer.start, sweep), fill: 'none', stroke, 'stroke-width': layer.width, 'stroke-linecap': layer.cap }));
          break;
        }
        case 'ticks': {
          const count = Number(layer.count);
          for (let i = 0; i < count; i++) {
            const major = layer.major === 'hours' ? (count === 60 ? i % 5 === 0 : count === 24 ? i % 2 === 0 : true)
              : layer.major === 'quarters' ? i % (count / 4) === 0 : false;
            const len = major ? layer.majorLength : layer.length;
            const [x1, y1] = polar(x, y, layer.r, i * 360 / count);
            const [x2, y2] = polar(x, y, layer.r - len, i * 360 / count);
            g.appendChild(el(doc, 'line', { x1, y1, x2, y2, stroke: (major ? layer.majorColor : layer.color) || 'currentColor', 'stroke-width': major ? layer.majorWidth : layer.width, 'stroke-linecap': 'round' }));
          }
          break;
        }
        case 'numerals': {
          const fill = paint(layer.color);
          let labels;
          if (layer.set === 'roman') labels = ROMAN.map((t, i) => [t, i * 30]);
          else if (layer.set === 'quarters') labels = [['12', 0], ['3', 90], ['6', 180], ['9', 270]];
          else if (layer.set === 'roman-quarters') labels = [['XII', 0], ['III', 90], ['VI', 180], ['IX', 270]];
          else if (layer.set === '24h') labels = Array.from({ length: 24 }, (_, i) => [String(i === 0 ? 24 : i), i * 15]);
          else labels = Array.from({ length: 12 }, (_, i) => [String(i === 0 ? 12 : i), i * 30]);
          for (const [label, deg] of labels) {
            const [tx, ty] = polar(x, y, layer.r, deg);
            const t = el(doc, 'text', { x: tx, y: ty, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-family': FONTS[layer.font], 'font-size': layer.size, 'font-weight': layer.weight, fill, transform: layer.upright ? '' : `rotate(${deg} ${tx} ${ty})` });
            t.textContent = label;
            g.appendChild(t);
          }
          break;
        }
        case 'hand':
          rotate += handAngle(layer.hand, layer.motion, now);
          drawHand(doc, g, layer, paint(layer.color));
          break;
        case 'text': {
          let value = resolveText(layer.text, { now, hour12: c.hour12, locale: c.locale, data });
          if (layer.upper) value = value.toUpperCase();
          const t = el(doc, 'text', { x, y, 'text-anchor': layer.align, 'dominant-baseline': 'central', 'font-family': FONTS[layer.font], 'font-size': layer.size, 'font-weight': layer.weight, 'letter-spacing': layer.spacing || '', fill: paint(layer.color) });
          t.textContent = value;
          g.appendChild(t);
          break;
        }
        case 'moon': {
          g.appendChild(el(doc, 'circle', { cx: x, cy: y, r: layer.r, fill: layer.shadow || 'none' }));
          const lit = Sky ? Sky.moonLitPath(x, y, layer.r, Sky.moonPhase(now).fraction) : '';
          if (lit) g.appendChild(el(doc, 'path', { d: lit, fill: paint(layer.color) }));
          break;
        }
        case 'image':
          g.appendChild(el(doc, 'image', { href: face.images[layer.image], x: round(x - layer.w / 2, 0.01), y: round(y - layer.h / 2, 0.01), width: layer.w, height: layer.h, preserveAspectRatio: layer.fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet' }));
          break;
        default:
          break;
      }
      const turned = layer.type === 'image' && layer.turn !== 'none' ? `rotate(${round(handAngle(layer.turn, 'tick', now), 0.01)} ${layer.px} ${layer.py})` : '';
      if (rotate || turned) g.setAttribute('transform', `${turned}${rotate ? ` rotate(${round(rotate, 0.01)} ${x} ${y})` : ''}`.trim());
      if (c.selectedId && c.selectedId === layer.id) g.setAttribute('class', 'fc-selected');
      root.appendChild(g);
    }
    return svg;
  }

  // Does the face need a redraw more often than once a second?
  function needsSmoothFrames(face) {
    return face.layers.some(l => !l.hidden && ((l.type === 'hand' && l.hand === 'second' && l.motion === 'sweep') || (l.type === 'arc' && (l.bind === 'seconds' || l.bind === 'left' || l.bind === 'done'))));
  }

  // -- starters -----------------------------------------------------------------
  function layer(type, props) { return Object.assign(defaultLayer(type), props); }
  const STARTERS = [
    { name: 'Orbit', face: { background: { type: 'radial', angle: 0, stops: [{ at: 0, color: '#1a1f3a' }, { at: 1, color: '#05060c' }] }, layers: [
      layer('arc', { id: 'track', r: 44, width: 1.4, color: '#2a2f52', bind: 'none' }),
      layer('arc', { id: 'sec-ring', r: 44, width: 1.4, color: { type: 'linear', angle: 90, stops: [{ at: 0, color: '#64fff0' }, { at: 1, color: '#9b93d6' }] }, bind: 'seconds' }),
      layer('text', { id: 'time', y: 46, text: '{hh}:{mm}', font: 'bahnschrift', size: 20, weight: '300' }),
      layer('text', { id: 'date', y: 61, text: '{wd} {day} {mon}', size: 5.5, weight: '400', color: '#8a96a3', upper: true, spacing: 0.6 }),
      layer('text', { id: 'plan', y: 70, text: 'timer {plan}', size: 4.5, weight: '400', color: '#64fff0' })
    ] } },
    { name: 'Railway', face: { background: '#f4efe6', layers: [
      layer('ticks', { id: 'ticks', r: 47, color: '#2b2622', majorColor: '#2b2622', length: 3, width: 0.6, majorLength: 8, majorWidth: 2.6 }),
      layer('numerals', { id: 'nums', r: 33, font: 'bahnschrift', size: 8, color: '#2b2622', weight: '600' }),
      layer('hand', { id: 'hour', hand: 'hour', shape: 'taper', length: 24, tail: 6, width: 4.2, color: '#2b2622' }),
      layer('hand', { id: 'minute', hand: 'minute', shape: 'taper', length: 40, tail: 7, width: 3.2, color: '#2b2622' }),
      layer('hand', { id: 'second', hand: 'second', shape: 'lollipop', length: 36, tail: 10, width: 0.8, color: '#d3402f', motion: 'sweep' }),
      layer('circle', { id: 'cap', r: 2.2, fill: '#d3402f' })
    ] } },
    { name: 'Ember', face: { background: { type: 'linear', angle: 160, stops: [{ at: 0, color: '#2a1206' }, { at: 1, color: '#070302' }] }, layers: [
      layer('arc', { id: 'hours', r: 42, width: 4, color: { type: 'linear', angle: 0, stops: [{ at: 0, color: '#ff9f43' }, { at: 1, color: '#fb7185' }] }, track: '#2a1a12', bind: 'hours' }),
      layer('arc', { id: 'minutes', r: 35, width: 2, color: '#ffd29a', track: '#2a1a12', bind: 'minutes' }),
      layer('text', { id: 'time', y: 48, text: '{h}:{mm}', font: 'segoe-light', size: 17, color: '#ffe8cf' }),
      layer('text', { id: 'ampm', y: 61, text: '{ampm}', size: 5, color: '#ff9f43', spacing: 1 })
    ] } },
    { name: 'Observatory', face: { background: '#06090f', layers: [
      layer('ticks', { id: 'ticks', r: 47, count: '60', color: '#3a4656', majorColor: '#c9a96e', majorLength: 4, majorWidth: 1 }),
      layer('numerals', { id: 'nums', r: 38, set: 'roman', font: 'palatino', size: 6.5, color: '#c9a96e', weight: '400' }),
      layer('circle', { id: 'sub', x: 50, y: 68, r: 9, fill: '#0d131c', stroke: '#3a4656', strokeWidth: 0.4 }),
      layer('arc', { id: 'day', x: 50, y: 68, r: 7.5, width: 1, color: '#c9a96e', bind: 'day' }),
      layer('text', { id: 'wd', x: 50, y: 31, text: '{wd} {day}', font: 'palatino', size: 4.5, color: '#8a96a3', upper: true, spacing: 0.5 }),
      layer('hand', { id: 'hour', hand: 'hour', shape: 'dauphine', length: 24, tail: 4, width: 4, color: '#e8dcc2' }),
      layer('hand', { id: 'minute', hand: 'minute', shape: 'dauphine', length: 38, tail: 5, width: 3.2, color: '#e8dcc2' }),
      layer('hand', { id: 'second', hand: 'second', shape: 'line', length: 40, tail: 8, width: 0.5, color: '#c9a96e', motion: 'sweep' }),
      layer('circle', { id: 'cap', r: 1.6, fill: '#c9a96e' })
    ] } }
  ,
    { name: 'Afterglow', face: { for: 'timer', background: { type: 'radial', angle: 0, stops: [{ at: 0, color: '#1b1436' }, { at: 1, color: '#04030a' }] }, layers: [
      layer('arc', { id: 'track', r: 43, width: 5, color: '#1d1a33', bind: 'none' }),
      layer('arc', { id: 'left', r: 43, width: 5, color: { type: 'linear', angle: 45, stops: [{ at: 0, color: '#a855f7' }, { at: 0.6, color: '#5b8cff' }, { at: 1, color: '#64fff0' }] }, bind: 'left' }),
      layer('ticks', { id: 'beads', r: 35, count: '60', length: 0.6, width: 0.6, color: '#3b3566', major: 'quarters', majorLength: 2.5, majorWidth: 1, majorColor: '#c9c4ee' }),
      layer('text', { id: 'left-time', y: 47, text: '{left}', font: 'bahnschrift', size: 17, weight: '300', color: '#f2f7f8' }),
      layer('text', { id: 'ending', y: 60, text: '{ending} at {ends}', size: 4.2, weight: '400', color: '#9b93d6', upper: true, spacing: 0.5 }),
      layer('text', { id: 'clock', y: 31, text: '{hh}:{mm}', size: 4.6, weight: '600', color: '#64fff0', spacing: 0.4 })
    ] } },
    { name: 'Candle', face: { for: 'timer', background: { type: 'linear', angle: 180, stops: [{ at: 0, color: '#120804' }, { at: 1, color: '#2a1206' }] }, layers: [
      layer('arc', { id: 'done', r: 45, width: 1.2, color: '#3a2216', bind: 'none' }),
      layer('arc', { id: 'burn', r: 45, width: 1.2, start: 0, color: { type: 'linear', angle: 90, stops: [{ at: 0, color: '#ffd29a' }, { at: 1, color: '#ff6a2a' }] }, bind: 'left' }),
      layer('circle', { id: 'glow', y: 38, r: 14, fill: { type: 'radial', angle: 0, stops: [{ at: 0, color: '#ff9f43' }, { at: 1, color: '#120804' }] }, opacity: 0.6 }),
      layer('text', { id: 'left-time', y: 58, text: '{left}', font: 'georgia', size: 15, weight: '400', color: '#ffe8cf' }),
      layer('text', { id: 'name', y: 70, text: '{name}', font: 'georgia', size: 4.6, weight: '400', color: '#c98a5a' })
    ] } },
    { name: 'Mission Control', face: { for: 'timer', background: '#030607', layers: [
      layer('ticks', { id: 'scale', r: 47, count: '60', length: 1.6, width: 0.35, color: '#1f3b3a', majorColor: '#64fff0', majorLength: 3.5, majorWidth: 0.6 }),
      layer('arc', { id: 'done', r: 41, width: 2.4, cap: 'butt', color: '#64fff0', track: '#0d1d1d', bind: 'done' }),
      layer('arc', { id: 'sec', r: 37, width: 0.6, color: '#2fb8aa', bind: 'seconds' }),
      layer('text', { id: 'label', y: 34, text: 'T-minus', font: 'consolas', size: 4, weight: '400', color: '#2fb8aa', upper: true, spacing: 1 }),
      layer('text', { id: 'left-time', y: 48, text: '{left}', font: 'consolas', size: 14, weight: '600', color: '#d8fffb' }),
      layer('text', { id: 'ends', y: 61, text: '{ending} {ends}', font: 'consolas', size: 3.6, weight: '400', color: '#5c8a87', upper: true }),
      layer('text', { id: 'now', y: 68, text: 'now {hh}:{mm}:{ss}', font: 'consolas', size: 3.6, weight: '400', color: '#5c8a87', upper: true })
    ] } },
    // 11.9: tonight's real moon, drawn from its phase, over a quiet night sky.
    { name: 'Moonrise', face: { background: { type: 'radial', angle: 0, stops: [{ at: 0, color: '#18203a' }, { at: 1, color: '#04050b' }] }, layers: [
      layer('circle', { id: 'halo', y: 31, r: 19, fill: { type: 'radial', angle: 0, stops: [{ at: 0, color: '#3a3f5c' }, { at: 1, color: '#04050b' }] }, opacity: 0.55 }),
      layer('moon', { id: 'moon', y: 31, r: 11, color: { type: 'radial', angle: 0, stops: [{ at: 0, color: '#fff8e4' }, { at: 1, color: '#d9cfae' }] }, shadow: '#141a2c' }),
      layer('circle', { id: 'star-1', x: 22, y: 24, r: 0.5, fill: '#cfd6ff', opacity: 0.8 }),
      layer('circle', { id: 'star-2', x: 77, y: 19, r: 0.4, fill: '#cfd6ff', opacity: 0.6 }),
      layer('circle', { id: 'star-3', x: 81, y: 40, r: 0.35, fill: '#cfd6ff', opacity: 0.5 }),
      layer('circle', { id: 'star-4', x: 17, y: 44, r: 0.3, fill: '#cfd6ff', opacity: 0.5 }),
      layer('text', { id: 'time', y: 59, text: '{h}:{mm}', font: 'segoe-light', size: 17, weight: '300', color: '#f2f0ea' }),
      layer('text', { id: 'phase', y: 71, text: '{moon} \u00b7 {moonlit}', size: 3.8, weight: '400', color: '#9aa3c4', upper: true, spacing: 0.6 }),
      layer('text', { id: 'date', y: 78, text: '{wd} {day} {mon}', size: 3.4, weight: '400', color: '#5d6585', upper: true, spacing: 0.6 })
    ] } },
    // 11.9: says the season and the time of day in words, with a slow day ring.
    { name: 'Seasons', face: { background: { type: 'linear', angle: 180, stops: [{ at: 0, color: '#0d1420' }, { at: 1, color: '#05070b' }] }, layers: [
      layer('arc', { id: 'day', r: 45, width: 1.2, color: { type: 'linear', angle: 0, stops: [{ at: 0, color: '#ffcf8a' }, { at: 0.5, color: '#9b93d6' }, { at: 1, color: '#2f5d8a' }] }, track: '#141c28', bind: 'day' }),
      layer('ticks', { id: 'hours', r: 41, count: '24', length: 0.8, width: 0.3, color: '#2a3444', major: 'quarters', majorLength: 2.4, majorWidth: 0.6, majorColor: '#8a96a3' }),
      layer('text', { id: 'season', y: 33, text: '{season}', font: 'georgia', size: 5.5, weight: '400', color: '#d8c9a8', upper: true, spacing: 1.2 }),
      layer('text', { id: 'time', y: 50, text: '{h}:{mm}', font: 'georgia', size: 16, weight: '400', color: '#f4efe6' }),
      layer('text', { id: 'greeting', y: 63, text: '{greeting}', font: 'georgia', size: 4.4, weight: '400', color: '#9aa7b8' }),
      layer('text', { id: 'date', y: 71, text: '{weekday} {day} {month}', size: 3.2, weight: '400', color: '#5c6878', upper: true, spacing: 0.5 })
    ] } }
  ].map(s => ({ name: s.name, face: validateFace(Object.assign({ lightsOutCustomFace: 1, name: s.name, license: 'CC0', author: 'Lights Out' }, s.face)).face }));

  // New-face templates: the app's own Digital, Analog, Hybrid and Timer ring
  // looks rebuilt from layers, so every kind of face can be opened and changed
  // piece by piece. Blank is a background and nothing else.
  const NIGHT_BG = { type: 'radial', angle: 0, stops: [{ at: 0, color: '#141a2a' }, { at: 1, color: '#05070c' }] };
  const analogLayers = () => [
    layer('ticks', { id: 'ticks', r: 46, color: '#3a4656', majorColor: '#c9c4ee', length: 1.6, width: 0.4, majorLength: 4.5, majorWidth: 1.2 }),
    layer('hand', { id: 'hour', hand: 'hour', shape: 'taper', length: 24, tail: 4, width: 3.6, color: '#f2f7f8' }),
    layer('hand', { id: 'minute', hand: 'minute', shape: 'taper', length: 37, tail: 5, width: 2.6, color: '#9b93d6' }),
    layer('hand', { id: 'second', hand: 'second', shape: 'lollipop', length: 38, tail: 8, width: 0.6, color: '#64fff0', motion: 'sweep' }),
    layer('circle', { id: 'cap', r: 1.8, fill: '#64fff0' })
  ];
  const TEMPLATES = [
    { key: 'digital', name: 'Digital', hint: 'Big numbers and the date', face: { background: NIGHT_BG, layers: [
      layer('text', { id: 'time', y: 47, text: '{hh}:{mm}', font: 'bahnschrift', size: 24, weight: '300', color: '#f2f7f8' }),
      layer('text', { id: 'date', y: 63, text: '{weekday} {day} {mon}', size: 5, weight: '400', color: '#8a96a3', upper: true, spacing: 0.6 })
    ] } },
    { key: 'analog', name: 'Analog', hint: 'Hands and hour marks', face: { background: NIGHT_BG, layers: analogLayers() } },
    { key: 'hybrid', name: 'Hybrid', hint: 'Hands with the time in numbers', face: { background: NIGHT_BG, layers: [
      ...analogLayers().slice(0, 1),
      layer('text', { id: 'time', y: 68, text: '{hh}:{mm}', font: 'bahnschrift', size: 8, weight: '400', color: '#c9c4ee' }),
      layer('text', { id: 'date', y: 32, text: '{wd} {day}', size: 4.2, weight: '400', color: '#8a96a3', upper: true, spacing: 0.5 }),
      ...analogLayers().slice(1)
    ] } },
    { key: 'ring', name: 'Timer ring', hint: 'Shows while a timer runs', face: { for: 'timer', background: NIGHT_BG, layers: [
      layer('arc', { id: 'track', r: 43, width: 3, color: '#1d2133', bind: 'none' }),
      layer('arc', { id: 'left', r: 43, width: 3, color: { type: 'linear', angle: 45, stops: [{ at: 0, color: '#9b93d6' }, { at: 1, color: '#64fff0' }] }, bind: 'left' }),
      layer('text', { id: 'left-time', y: 48, text: '{left}', font: 'bahnschrift', size: 16, weight: '300', color: '#f2f7f8' }),
      layer('text', { id: 'ending', y: 61, text: '{ending} at {ends}', size: 4.2, weight: '400', color: '#9b93d6', upper: true, spacing: 0.5 }),
      layer('text', { id: 'name', y: 33, text: '{name}', size: 4.6, weight: '600', color: '#8a96a3' })
    ] } },
    { key: 'blank', name: 'Blank', hint: 'Start from nothing', face: { background: '#0b0f14', layers: [] } }
  ].map(t => ({ key: t.key, name: t.name, hint: t.hint, face: validateFace(Object.assign({ lightsOutCustomFace: 1, name: t.key === 'blank' ? 'My face' : `My ${t.name.toLowerCase()} face` }, t.face)).face }));

  return {
    FORMAT_VERSION, MAX_LAYERS, MAX_IMAGES, MAX_IMAGE_BYTES, MAX_IMAGE_SIDE, MAX_IMAGE_PIXELS, MAX_FACE_BYTES, MAX_LIBRARY, ID_PATTERN,
    FONTS, FONT_LABELS, FONT_KEYS, LAYER_TYPES, COMMON, TOKENS, BIND_LABELS, TARGETS, DEFAULT_FACE, STARTERS, TEMPLATES, LICENSES,
    defaultLayer, validateFace, parseFaceText, validateLibrary, checkImage, pictureHeader, pictureSizeProblem, resolveText, render, needsSmoothFrames, dimLevel
  };
}));
