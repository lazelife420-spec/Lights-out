'use strict';
// The Windows app icon (assets/icon.ico): one mark at every size, a drawn frame
// for every size Windows asks for, frames NSIS and rcedit both accept, and the
// committed icon in sync with its brand masters. Also guards the brand-SVG
// filter bug that silently dropped the power notch (zero-width line filtered
// with an objectBoundingBox region).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const icons = require('../scripts/make-icons');

const root = path.join(__dirname, '..');
const assets = path.join(root, 'assets');

function readIco(file) {
  const ico = fs.readFileSync(file);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1, 'icon resource');
  const count = ico.readUInt16LE(4);
  const frames = [];
  for (let i = 0; i < count; i++) {
    const dir = 6 + i * 16;
    const size = ico.readUInt8(dir) || 256;
    const bytes = ico.readUInt32LE(dir + 8);
    const offset = ico.readUInt32LE(dir + 12);
    frames.push({ size, bytes, offset, data: ico.subarray(offset, offset + bytes) });
  }
  return frames;
}

// 32bpp bottom-up DIB frame -> top-down RGBA.
function decodeDib(frame) {
  const header = frame.data.readUInt32LE(0);
  const width = frame.data.readInt32LE(4);
  const bpp = frame.data.readUInt16LE(14);
  assert.equal(header, 40, `${frame.size}px frame is a BITMAPINFOHEADER DIB`);
  assert.equal(bpp, 32, `${frame.size}px frame is 32bpp`);
  assert.equal(width, frame.size);
  const rgba = Buffer.alloc(width * width * 4);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const src = 40 + ((width - 1 - y) * width + x) * 4;
      const dst = (y * width + x) * 4;
      rgba[dst] = frame.data[src + 2];
      rgba[dst + 1] = frame.data[src + 1];
      rgba[dst + 2] = frame.data[src];
      rgba[dst + 3] = frame.data[src + 3];
    }
  }
  return { width, rgba };
}

const isBrandTeal = (rgba, i) => rgba[i + 3] > 200 && rgba[i + 1] > 200 && rgba[i + 2] > 160 && rgba[i] < 140;

test('icon.ico has a frame for every Windows icon size (16/20/24/30/32/36/40/48/64/96/128/256)', () => {
  assert.deepEqual([...icons.ICO_SIZES], [16, 20, 24, 30, 32, 36, 40, 48, 64, 96, 128, 256]);
  const frames = readIco(path.join(assets, 'icon.ico'));
  assert.deepEqual(frames.map(frame => frame.size), [...icons.ICO_SIZES], 'no size left for Windows to resample');
  for (const frame of frames) decodeDib(frame); // every frame a 32bpp DIB (pinned NSIS + rcedit)
});

// 11.9: the mark is Signal Set (a sun on the horizon drawn as Wi-Fi arcs).
// Every small frame carries all three parts: white arcs, the teal sun and the
// lavender horizon, on a rounded night tile.
const isArcWhite = (rgba, i) => rgba[i + 3] > 200 && rgba[i] > 200 && rgba[i + 1] > 200 && rgba[i + 2] > 200;
const isLavender = (rgba, i) => rgba[i + 3] > 200 && rgba[i + 2] > 200 && rgba[i] > 130 && rgba[i + 1] < 190 && rgba[i] < 215;
test('the small taskbar frames show the arcs, the teal sun and the lavender horizon', () => {
  const frames = readIco(path.join(assets, 'icon.ico'));
  for (const size of [16, 20, 24, 32, 48]) {
    const { width, rgba } = decodeDib(frames.find(frame => frame.size === size));
    let teal = 0; let white = 0; let lav = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (isBrandTeal(rgba, i)) teal++;
      if (isArcWhite(rgba, i)) white++;
      if (isLavender(rgba, i)) lav++;
    }
    assert.ok(teal >= 3, `${size}px: the teal sun (${teal} px)`);
    assert.ok(white >= width, `${size}px: the white arcs (${white} px)`);
    assert.ok(lav >= width, `${size}px: the lavender horizon (${lav} px)`);
    // Rounded tile: the outermost corner pixel is not opaque.
    assert.ok(rgba[3] < 200, `${size}px: rounded corner`);
  }
});

test('every frame is drawn from its committed brand master (assets in sync with sources)', async () => {
  for (const master of icons.APP_ICON_MASTERS) assert.ok(fs.existsSync(icons.appIconMasterPath(master)), `master ${master}`);
  assert.equal(icons.appIconMasterFor(16), 16);
  assert.equal(icons.appIconMasterFor(30), 32, '30 renders down from the 32 master');
  assert.equal(icons.appIconMasterFor(36), 48);
  assert.equal(icons.appIconMasterFor(40), 48);
  assert.equal(icons.appIconMasterFor(64), 256);
  const frames = readIco(path.join(assets, 'icon.ico'));
  for (const size of [16, 32, 48, 256]) {
    const master = icons.appIconMasterFor(size);
    const expected = await sharp(fs.readFileSync(icons.appIconMasterPath(master)), { density: 72 * (size / master) * 4 })
      .resize(size, size, { kernel: 'lanczos3', fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .ensureAlpha().raw().toBuffer();
    const { rgba } = decodeDib(frames.find(frame => frame.size === size));
    let diff = 0;
    for (let i = 0; i < rgba.length; i++) diff += Math.abs(rgba[i] - expected[i]);
    assert.ok(diff / rgba.length < 2, `${size}px frame matches lights-out-app-${master}.svg (mean diff ${(diff / rgba.length).toFixed(2)}); run npm run icons`);
  }
});

test('the 512/256 app PNGs are the same mark', async () => {
  for (const [file, size] of [['icon-512.png', 512], ['icon-256.png', 256]]) {
    const meta = await sharp(path.join(assets, file)).metadata();
    assert.equal(meta.width, size);
    assert.equal(meta.height, size);
  }
  const small = await sharp(path.join(assets, 'icon-512.png')).resize(256, 256).ensureAlpha().raw().toBuffer();
  const direct = await sharp(path.join(assets, 'icon-256.png')).ensureAlpha().raw().toBuffer();
  let diff = 0;
  for (let i = 0; i < small.length; i++) diff += Math.abs(small[i] - direct[i]);
  assert.ok(diff / small.length < 6, 'icon-512 and icon-256 are renders of one master');
});

test('the brand masters are Signal Set and keep their glow inside the tile', async () => {
  for (const name of ['lights-out-icon.svg', path.join('app-icon', 'lights-out-app-256.svg')]) {
    const svg = fs.readFileSync(path.join(assets, 'brand', name), 'utf8');
    assert.match(svg, /Signal Set/, `${name}: Signal Set master`);
    assert.match(svg, /fill="url\(#sun\)"/, `${name}: the sun`);
  }
  // Rendered: the sun is bright teal just above the horizon, the tile corner is clear.
  const { data, info } = await sharp(path.join(assets, 'brand', 'lights-out-icon.svg'), { density: 72 }).resize(256, 256).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => (y * info.width + x) * 4;
  assert.ok(isBrandTeal(data, at(128, 150)), 'the sun is teal');
  assert.ok(data[at(0, 0) + 3] < 40, 'the tile corner is clear');
});
