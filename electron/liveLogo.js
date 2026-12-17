'use strict';

// Live logo (11.9, Signal Set): the Lights Out mark, a sun on the horizon
// drawn as Wi-Fi arcs, drawn at runtime so the tray icon tells the truth
// about tonight's run at a glance.
//
//  - idle:       the brand mark: white arcs, the teal proof point (the sun's
//                core) and the lavender horizon.
//  - running:    the arcs and core take the run's colour, amber for a Test
//                Mode run, rose for a REAL power action (the taskbar badge
//                colours). The lit part of each arc is the time left: it
//                sets from east to west, over a faint track.
//  - paused:     the lit arcs dim and the core becomes pause bars.
//  - completing: lights out. The arcs are gone; the horizon and a dot in
//                the run's colour stay until the power request is sent or
//                cancelled.
//  - wifiBlocked: a small blue dot, top right, while Wi-Fi Guard reports
//                the internet blocked.
//
// Geometry is a 64-unit box. At 16 px there is one arc (pixel-aligned: 4
// units a pixel), from 24 px two. A dark keyline under every shape keeps the
// mark readable on a light taskbar. Pixels are drawn in plain JavaScript
// with 4x4 supersampling and encoded as PNG with zlib, so there is no sharp,
// canvas or GPU work at runtime. Progress is quantised to PROGRESS_STEPS, so
// a run redraws the tray at most that many times, and every image is cached.

const zlib = require('zlib');

const PROGRESS_STEPS = 36;
const STATES = Object.freeze(['idle', 'test', 'real', 'completing-test', 'completing-real']);
const COLORS = Object.freeze({
  white: [0xf0, 0xf5, 0xf7],
  teal: [0x00, 0xd2, 0xb4],
  lavender: [0xa9, 0x9c, 0xf5],
  amber: [0xf5, 0xb8, 0x3d],
  rose: [0xff, 0x5c, 0x7a],
  wifi: [0x7a, 0xa2, 0xff],
  keyline: [0x0b, 0x0f, 0x1c]
});

// The sun sits on the horizon line BASE, centred at CX.
const CX = 32;
const BASE = 40;
const BAR = Object.freeze({ x0: 4, x1: 60, y0: 44, y1: 52 });
// [core radius, [[inner, outer] arcs, inside out]] per drawing size.
function geometryFor(px) {
  if (px < 24) return { core: 11, arcs: [[18, 26]] };
  return { core: 9, arcs: [[14, 19], [23, 28]] };
}
// Pixel units of keyline drawn around every shape.
const KEYLINE = 2.5;

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function quantize(progress) {
  return Math.round(clamp01(progress) * PROGRESS_STEPS);
}

// What the logo should show, from the same facts the tray tooltip reads.
// Pure: unit-tested in test/live-logo.test.js.
function describe(input = {}) {
  const running = Boolean(input.running);
  const paused = Boolean(input.paused);
  const completing = Boolean(input.completing) && !running && !paused;
  const dryRun = Boolean(input.dryRun);
  const total = Number(input.totalSeconds) || 0;
  const remaining = Number(input.remainingSeconds) || 0;
  let state = 'idle';
  if (running || paused) state = dryRun ? 'test' : 'real';
  else if (completing) state = dryRun ? 'completing-test' : 'completing-real';
  const step = state === 'test' || state === 'real'
    ? (total > 0 ? quantize(remaining / total) : PROGRESS_STEPS)
    : PROGRESS_STEPS;
  return {
    state,
    paused: (state === 'test' || state === 'real') && paused,
    step,
    wifiBlocked: input.wifiBlocked === true
  };
}

function keyOf(look) {
  const fade = Number.isInteger(look.fade) ? `|f${look.fade}` : '';
  return `${look.state}|${look.paused ? 'p' : '-'}|${look.step}|${look.wifiBlocked ? 'w' : '-'}${fade}`;
}

// The lights-out moment (11.9): when a run reaches its end, the arcs go out
// one by one, outer first, then the sun, leaving the horizon and one point of
// light. fade = how many parts are still lit (arcs + the sun); 0 = out.
const FADE_FRAME_MS = 260;
function fadeLooks(look, px = 32) {
  const parts = geometryFor(px).arcs.length + 1;
  const frames = [];
  for (let fade = parts; fade >= 1; fade--) frames.push({ ...look, fade });
  return frames;
}

// Hit tests in the 64-unit box; m grows a shape by m units (the keyline).
function onCore(x, y, r, m = 0) {
  return y <= BASE + m && Math.hypot(x - CX, y - BASE) <= r + m;
}

// Degrees above the horizon, 0 = east, 180 = west.
function sunAngle(x, y) {
  return Math.atan2(BASE - y, x - CX) * 180 / Math.PI;
}

// On the arc band [ri, ro]; lit from the west for `fill` of its 180 degrees.
function onArc(x, y, ri, ro, fill = 1, m = 0) {
  if (y > BASE + m) return false;
  const d = Math.hypot(x - CX, y - BASE);
  if (d < ri - m || d > ro + m) return false;
  if (fill >= 1) return true;
  if (fill <= 0) return false;
  return sunAngle(x, y) >= 180 - 180 * fill - (m ? 6 : 0);
}

function onBar(x, y, m = 0) {
  const r = (BAR.y1 - BAR.y0) / 2 + m;
  const cy = (BAR.y0 + BAR.y1) / 2;
  const x0 = BAR.x0 + r - m;
  const x1 = BAR.x1 - r + m;
  if (x >= x0 && x <= x1) return Math.abs(y - cy) <= r;
  return Math.hypot(x - (x < x0 ? x0 : x1), y - cy) <= r;
}

function layersFor(look, px = 32) {
  const { core, arcs } = geometryFor(px);
  const layers = [];
  const keyline = hit => layers.push({ color: COLORS.keyline, alpha: 0.85, hit });
  const isTest = look.state === 'test' || look.state === 'completing-test';
  const run = isTest ? COLORS.amber : COLORS.rose;
  if (look.state === 'idle') {
    keyline((x, y) => onBar(x, y, KEYLINE) || onCore(x, y, core, KEYLINE) || arcs.some(([ri, ro]) => onArc(x, y, ri, ro, 1, KEYLINE)));
    layers.push({ color: COLORS.lavender, alpha: 1, hit: (x, y) => onBar(x, y) });
    layers.push({ color: COLORS.white, alpha: 1, hit: (x, y) => arcs.some(([ri, ro]) => onArc(x, y, ri, ro)) });
    layers.push({ color: COLORS.teal, alpha: 1, hit: (x, y) => onCore(x, y, core) });
  } else if (look.state.startsWith('completing') && Number.isInteger(look.fade) && look.fade > 0) {
    // Going out: the sun and the inner arcs still lit, outer ones gone.
    const lit = arcs.slice(0, Math.max(0, look.fade - 1));
    keyline((x, y) => onBar(x, y, KEYLINE) || onCore(x, y, core, KEYLINE) || lit.some(([ri, ro]) => onArc(x, y, ri, ro, 1, KEYLINE)));
    layers.push({ color: COLORS.lavender, alpha: 1, hit: (x, y) => onBar(x, y) });
    layers.push({ color: run, alpha: 0.9, hit: (x, y) => lit.some(([ri, ro]) => onArc(x, y, ri, ro)) });
    layers.push({ color: run, alpha: 1, hit: (x, y) => onCore(x, y, core) });
  } else if (look.state.startsWith('completing')) {
    // Lights out: the horizon and one point of light, in the run's colour.
    const dot = (x, y, m = 0) => Math.hypot(x - 52, y - 33) <= 5 + m;
    keyline((x, y) => onBar(x, y, KEYLINE) || dot(x, y, KEYLINE));
    layers.push({ color: run, alpha: 1, hit: (x, y) => onBar(x, y) || dot(x, y) });
  } else {
    const fill = look.step / PROGRESS_STEPS;
    keyline((x, y) => onBar(x, y, KEYLINE) || onCore(x, y, core, KEYLINE) || arcs.some(([ri, ro]) => onArc(x, y, ri, ro, 1, KEYLINE)));
    layers.push({ color: COLORS.lavender, alpha: 1, hit: (x, y) => onBar(x, y) });
    // Faint track, then the lit part of each arc for the time left.
    layers.push({ color: run, alpha: 0.28, hit: (x, y) => arcs.some(([ri, ro]) => onArc(x, y, ri, ro)) });
    if (fill > 0) layers.push({ color: run, alpha: look.paused ? 0.62 : 1, hit: (x, y) => arcs.some(([ri, ro]) => onArc(x, y, ri, ro, fill)) });
    if (look.paused) {
      layers.push({ color: run, alpha: 1, hit: (x, y) => y <= BASE && y >= BASE - core && (Math.abs(x - (CX - 3.5)) <= 2 || Math.abs(x - (CX + 3.5)) <= 2) });
    } else {
      layers.push({ color: run, alpha: 1, hit: (x, y) => onCore(x, y, core) });
    }
  }
  if (look.wifiBlocked) {
    layers.push({ color: COLORS.keyline, alpha: 1, hit: (x, y) => Math.hypot(x - 54, y - 10) <= 10 });
    layers.push({ color: COLORS.wifi, alpha: 1, hit: (x, y) => Math.hypot(x - 54, y - 10) <= 7 });
  }
  return layers;
}

// Straight RGBA pixels (size x size) for a look.
function renderRgba(look, size) {
  const px = Math.max(8, Math.min(256, Math.round(size) || 16));
  const out = Buffer.alloc(px * px * 4);
  const layers = layersFor(look, px);
  const SS = 4;
  const unit = 64 / px;
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const ux = (x + (sx + 0.5) / SS) * unit;
          const uy = (y + (sy + 0.5) / SS) * unit;
          // Composite the layers for this sample (premultiplied, "over").
          let sr = 0; let sg = 0; let sb = 0; let sa = 0;
          for (const layer of layers) {
            if (!layer.hit(ux, uy)) continue;
            const la = layer.alpha;
            sr = layer.color[0] * la + sr * (1 - la);
            sg = layer.color[1] * la + sg * (1 - la);
            sb = layer.color[2] * la + sb * (1 - la);
            sa = la + sa * (1 - la);
          }
          r += sr; g += sg; b += sb; a += sa;
        }
      }
      const n = SS * SS;
      const alpha = a / n;
      const i = (y * px + x) * 4;
      if (alpha > 0) {
        out[i] = Math.round(r / n / alpha);
        out[i + 1] = Math.round(g / n / alpha);
        out[i + 2] = Math.round(b / n / alpha);
        out[i + 3] = Math.round(alpha * 255);
      }
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgba, size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0;
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function renderPng(look, size) {
  const px = Math.max(8, Math.min(256, Math.round(size) || 16));
  return encodePng(renderRgba(look, px), px);
}

// A small cache of NativeImages keyed by look. createImage is injected
// (main.js passes Electron's nativeImage) so this file stays testable in
// plain Node.
function createLiveLogo({ nativeImage, sizes = [16, 32], maxEntries = 64, onFrame = null, schedule = setTimeout, cancel = clearTimeout } = {}) {
  const cache = new Map();
  let lastKey = null;
  let lastState = null;
  let fadeTimer = null;

  function imageFor(look) {
    const key = keyOf(look);
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const [base, ...more] = sizes;
    const image = nativeImage.createFromBuffer(renderPng(look, base), { scaleFactor: 1 });
    for (const size of more) {
      image.addRepresentation({ scaleFactor: size / base, buffer: renderPng(look, size) });
    }
    cache.set(key, image);
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
    return image;
  }

  // Returns the image only when the look changed since the last call, so the
  // tray is touched at most PROGRESS_STEPS times a run, not every second.
  function stopFade() {
    if (fadeTimer) { cancel(fadeTimer); fadeTimer = null; }
  }

  function update(input) {
    const look = describe(input);
    const key = keyOf(look);
    const entering = look.state.startsWith('completing') && !(lastState || '').startsWith('completing');
    lastState = look.state;
    if (key === lastKey) return null;
    lastKey = key;
    stopFade();
    // The lights-out moment plays only when a run just ended and the caller
    // can show frames; the final image is what update() returns otherwise.
    if (entering && typeof onFrame === 'function') {
      const frames = fadeLooks(look, sizes[0]);
      const play = i => {
        fadeTimer = null;
        if (lastKey !== key) return;
        try { onFrame(imageFor(i < frames.length ? frames[i] : look)); } catch { return; }
        if (i < frames.length) fadeTimer = schedule(() => play(i + 1), FADE_FRAME_MS);
      };
      const first = imageFor(frames[0]);
      fadeTimer = schedule(() => play(1), FADE_FRAME_MS);
      return first;
    }
    return imageFor(look);
  }

  return { update, imageFor, reset: () => { lastKey = null; lastState = null; stopFade(); }, cacheSize: () => cache.size };
}

module.exports = {
  PROGRESS_STEPS,
  STATES,
  COLORS,
  describe,
  keyOf,
  fadeLooks,
  FADE_FRAME_MS,
  renderRgba,
  renderPng,
  encodePng,
  createLiveLogo
};
