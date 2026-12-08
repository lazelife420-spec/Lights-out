'use strict';

// Live logo: the Lights Out broken power ring, drawn at runtime so the tray
// icon tells the truth about tonight's run at a glance.
//
//  - idle:      the full teal ring and power notch (the brand mark).
//  - running:   a faint track plus a bright arc for the time that is left,
//               amber for a Test Mode run, rose for a REAL power action
//               (the same colours as the taskbar badge).
//  - paused:    the arc dims and the notch splits into pause bars.
//  - completing: the whole ring in the run's colour until the power request
//               is sent or cancelled.
//  - wifiBlocked: a small blue dot, bottom right, while Wi-Fi Guard reports
//               the internet blocked.
//
// Geometry follows assets/brand/lights-out-tray.svg (64-unit box, ring
// r=20, stroke 8.5, top gap for the notch). Pixels are drawn in plain
// JavaScript with 4x4 supersampling and encoded as PNG with zlib, so there is
// no sharp, canvas or GPU work at runtime. Progress is quantised to
// PROGRESS_STEPS, so a run redraws the tray at most that many times, and
// every image is cached.

const zlib = require('zlib');

const PROGRESS_STEPS = 36;
const STATES = Object.freeze(['idle', 'test', 'real', 'completing-test', 'completing-real']);
const COLORS = Object.freeze({
  teal: [0x00, 0xf5, 0xd4],
  notch: [0x3d, 0xf5, 0xda],
  amber: [0xf5, 0xb8, 0x3d],
  rose: [0xff, 0x5c, 0x7a],
  wifi: [0x7a, 0xa2, 0xff]
});

// Ring geometry in the 64-unit art box.
const CX = 32;
const CY = 32;
const R = 20;
const STROKE = 8.5;
// The top gap holds the notch: the arc runs clockwise from GAP_START to
// GAP_END (degrees, 0 = 12 o'clock).
const GAP_START = 26;
const GAP_END = 334;
// The brand's one flicker break, lower right.
const FLICKER = [138, 176];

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
  return `${look.state}|${look.paused ? 'p' : '-'}|${look.step}|${look.wifiBlocked ? 'w' : '-'}`;
}

function angleOf(x, y) {
  // Degrees clockwise from 12 o'clock.
  let a = Math.atan2(x - CX, -(y - CY)) * 180 / Math.PI;
  if (a < 0) a += 360;
  return a;
}

function pointOnRing(deg) {
  const rad = deg * Math.PI / 180;
  return [CX + R * Math.sin(rad), CY - R * Math.cos(rad)];
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  const qx = ax + t * dx - px;
  const qy = ay + t * dy - py;
  return Math.sqrt(qx * qx + qy * qy);
}

// Is (x, y) on a round-capped arc from a0 to a1 (degrees, a0 <= a1)?
function onArc(x, y, a0, a1, half) {
  if (a1 <= a0) return false;
  const d = Math.sqrt((x - CX) * (x - CX) + (y - CY) * (y - CY));
  if (Math.abs(d - R) <= half) {
    const a = angleOf(x, y);
    if (a >= a0 && a <= a1) return true;
  }
  const [sx, sy] = pointOnRing(a0);
  const [ex, ey] = pointOnRing(a1);
  return Math.hypot(x - sx, y - sy) <= half || Math.hypot(x - ex, y - ey) <= half;
}

function layersFor(look) {
  const half = STROKE / 2;
  const span = GAP_END - GAP_START;
  const layers = [];
  const notch = { color: COLORS.notch, alpha: 1, hit: (x, y) => distToSegment(x, y, 32, 7, 32, 29) <= half };
  if (look.state === 'idle') {
    layers.push({ color: COLORS.teal, alpha: 1, hit: (x, y) => onArc(x, y, GAP_START, FLICKER[0], half) || onArc(x, y, FLICKER[1], GAP_END, half) });
    layers.push(notch);
  } else {
    const isTest = look.state === 'test' || look.state === 'completing-test';
    const color = isTest ? COLORS.amber : COLORS.rose;
    const fill = look.state.startsWith('completing') ? 1 : look.step / PROGRESS_STEPS;
    const end = GAP_START + span * fill;
    // Faint track, then the bright arc for the time left.
    layers.push({ color, alpha: 0.28, hit: (x, y) => onArc(x, y, GAP_START, GAP_END, half) });
    if (fill > 0) layers.push({ color, alpha: look.paused ? 0.62 : 1, hit: (x, y) => onArc(x, y, GAP_START, end, half) });
    if (look.paused) {
      layers.push({ color, alpha: 1, hit: (x, y) => distToSegment(x, y, 27.5, 9, 27.5, 26) <= 2.6 || distToSegment(x, y, 36.5, 9, 36.5, 26) <= 2.6 });
    } else {
      layers.push({ ...notch, color });
    }
  }
  if (look.wifiBlocked) {
    layers.push({ color: [0x0b, 0x10, 0x18], alpha: 1, hit: (x, y) => Math.hypot(x - 53, y - 53) <= 10 });
    layers.push({ color: COLORS.wifi, alpha: 1, hit: (x, y) => Math.hypot(x - 53, y - 53) <= 7 });
  }
  return layers;
}

// Straight RGBA pixels (size x size) for a look.
function renderRgba(look, size) {
  const px = Math.max(8, Math.min(256, Math.round(size) || 16));
  const out = Buffer.alloc(px * px * 4);
  const layers = layersFor(look);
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
function createLiveLogo({ nativeImage, sizes = [16, 32], maxEntries = 64 } = {}) {
  const cache = new Map();
  let lastKey = null;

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
  function update(input) {
    const look = describe(input);
    const key = keyOf(look);
    if (key === lastKey) return null;
    lastKey = key;
    return imageFor(look);
  }

  return { update, imageFor, reset: () => { lastKey = null; }, cacheSize: () => cache.size };
}

module.exports = {
  PROGRESS_STEPS,
  STATES,
  COLORS,
  describe,
  keyOf,
  renderRgba,
  renderPng,
  encodePng,
  createLiveLogo
};
