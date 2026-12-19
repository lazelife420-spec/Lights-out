'use strict';
// Live logo (v11.8): the tray ring tells the truth about tonight's run, and
// the header wordmark opens a quick menu that only presses the app's own
// controls. These tests pin both.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const L = require('../liveLogo');
const M = require('../renderer-logo.js');

function decodePng(buf) {
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8; let width = 0; const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('ascii', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') width = data.readUInt32BE(0);
    if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  return { width, raw };
}

test('describe: idle, Test Mode, REAL, paused, completing, Wi-Fi', () => {
  assert.deepEqual(L.describe({}), { state: 'idle', paused: false, step: L.PROGRESS_STEPS, wifiBlocked: false });
  const test60 = L.describe({ running: true, dryRun: true, totalSeconds: 100, remainingSeconds: 60 });
  assert.equal(test60.state, 'test');
  assert.equal(test60.step, Math.round(0.6 * L.PROGRESS_STEPS));
  assert.equal(L.describe({ running: true, dryRun: false, totalSeconds: 100, remainingSeconds: 10 }).state, 'real');
  const paused = L.describe({ paused: true, dryRun: false, totalSeconds: 100, remainingSeconds: 50 });
  assert.equal(paused.state, 'real');
  assert.equal(paused.paused, true);
  assert.equal(L.describe({ completing: true, dryRun: true }).state, 'completing-test');
  assert.equal(L.describe({ completing: true }).state, 'completing-real');
  // A countdown outranks a stale completion flag.
  assert.equal(L.describe({ running: true, completing: true, totalSeconds: 10, remainingSeconds: 5 }).state, 'real');
  assert.equal(L.describe({ wifiBlocked: true }).wifiBlocked, true);
  assert.equal(L.describe({ wifiBlocked: 'yes' }).wifiBlocked, false);
});

test('describe never trusts bad numbers', () => {
  assert.equal(L.describe({ running: true, totalSeconds: 0, remainingSeconds: 5 }).step, L.PROGRESS_STEPS);
  assert.equal(L.describe({ running: true, totalSeconds: 10, remainingSeconds: 50 }).step, L.PROGRESS_STEPS);
  assert.equal(L.describe({ running: true, totalSeconds: 10, remainingSeconds: -5 }).step, 0);
  assert.equal(L.describe({ running: true, totalSeconds: 'x', remainingSeconds: NaN }).step, L.PROGRESS_STEPS);
});

test('renders a valid PNG at each size with the state colour', () => {
  for (const size of [16, 24, 32]) {
    const { width, raw } = decodePng(L.renderPng(L.describe({}), size));
    assert.equal(width, size);
    assert.equal(raw.length, (size * 4 + 1) * size);
  }
  const colourCount = (look, rgb) => {
    const px = L.renderRgba(look, 32);
    let n = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 200 && Math.abs(px[i] - rgb[0]) < 8 && Math.abs(px[i + 1] - rgb[1]) < 8 && Math.abs(px[i + 2] - rgb[2]) < 8) n++;
    }
    return n;
  };
  // 11.9 Signal Set: white arcs, the teal core and the lavender horizon.
  assert.ok(colourCount(L.describe({}), L.COLORS.white) > 40, 'idle has the white arcs');
  assert.ok(colourCount(L.describe({}), L.COLORS.teal) > 15, 'idle has the teal proof point');
  assert.ok(colourCount(L.describe({}), L.COLORS.lavender) > 40, 'idle has the lavender horizon');
  assert.ok(colourCount(L.describe({ completing: true }), L.COLORS.rose) > 40, 'lights out keeps the horizon in the run colour');
  assert.equal(colourCount(L.describe({ completing: true }), L.COLORS.white), 0, 'lights out has no arcs');
  assert.ok(colourCount(L.describe({ running: true, dryRun: true, totalSeconds: 1, remainingSeconds: 1 }), L.COLORS.amber) > 40, 'Test Mode is amber');
  assert.ok(colourCount(L.describe({ running: true, totalSeconds: 1, remainingSeconds: 1 }), L.COLORS.rose) > 40, 'REAL is rose');
  assert.equal(colourCount(L.describe({ running: true, totalSeconds: 1, remainingSeconds: 1 }), L.COLORS.amber), 0, 'REAL is never drawn amber');
  assert.ok(colourCount(L.describe({ wifiBlocked: true }), L.COLORS.wifi) > 4, 'a Wi-Fi block adds the blue dot');
  const full = colourCount(L.describe({ running: true, totalSeconds: 100, remainingSeconds: 100 }), L.COLORS.rose);
  const quarter = colourCount(L.describe({ running: true, totalSeconds: 100, remainingSeconds: 25 }), L.COLORS.rose);
  assert.ok(quarter < full * 0.6, 'the bright arc shrinks with the time left');
});

test('the cache redraws only when what the logo shows changes', () => {
  const made = [];
  const nativeImage = {
    createFromBuffer: (buf, opts) => { const img = { reps: [opts], addRepresentation: r => img.reps.push(r) }; made.push(img); return img; }
  };
  const logo = L.createLiveLogo({ nativeImage });
  const first = logo.update({});
  assert.ok(first);
  assert.equal(first.reps.length, 2, '1x and 2x');
  assert.equal(logo.update({}), null, 'unchanged look: no tray call');
  let changes = 0;
  for (let s = 3600; s >= 0; s -= 1) {
    if (logo.update({ running: true, totalSeconds: 3600, remainingSeconds: s })) changes++;
  }
  assert.ok(changes <= L.PROGRESS_STEPS + 1, `an hour run redraws at most ${L.PROGRESS_STEPS + 1} times (got ${changes})`);
  logo.update({});
  logo.reset();
  assert.ok(logo.update({}), 'reset forces the next image');
  assert.ok(logo.cacheSize() <= 64);
});

test('main uses the live logo for the tray, with the old icons as fallback', () => {
  const main = read('main.js');
  assert.match(main, /require\('\.\/liveLogo'\)/);
  assert.match(main, /function applyTrayImage\(fallback, force\)/);
  assert.match(main, /applyTrayImage\(trayIcons && trayIcons\.idle, forceImage\)/);
  assert.doesNotMatch(main, /if \(trayIcons\) tray\.setImage/);
  assert.match(main, /wifiBlockedNow = status\.blocked;/);
  // One tap from the tray runs the first whole-house Mode on the same path
  // as the window, and says what happened, Test Mode included.
  assert.match(main, /Put the house to bed · /);
  assert.match(main, /ipcMain\.handle\('start-house-mode'[\s\S]{0,200}fromPrimaryWindow\(event\)[\s\S]{0,120}startHouseModeNow\(id, 'this-pc', tonight\)/);
  assert.match(main, /startHouseModeNow\(mode\.id, 'tray'\)/);
  assert.match(main, /Test Mode run started\. Nothing will power off\./);
});

test('menu model: idle, running, paused, finishing', () => {
  const idle = M.items({ oneTap: { available: true, hint: 'Sleep in 30 min' } }).map(i => i.id);
  assert.deepEqual(idle, ['house', 'custom', 'proof']);
  assert.deepEqual(M.items({}).map(i => i.id), ['modes', 'custom', 'proof']);
  assert.deepEqual(M.items({ running: true }).map(i => i.id), ['pause', 'cancel', 'proof']);
  assert.deepEqual(M.items({ running: true, paused: true }).map(i => i.id), ['resume', 'cancel', 'proof']);
  const finishing = M.items({ finishing: true });
  assert.deepEqual(finishing.map(i => i.id), ['cancel', 'proof']);
  assert.equal(finishing[0].label, 'Cancel pending action');
});

test('menu status says Test Mode or REAL, never more', () => {
  assert.equal(M.status({ dryRun: true }), 'Idle · Test Mode');
  assert.equal(M.status({ dryRun: false }), 'Idle · Real actions on');
  assert.equal(M.status({ running: true, dryRun: false, remainingSeconds: 1390, actionText: 'Shut down' }), 'Running · 23:10 left · REAL Shut down');
  assert.equal(M.status({ running: true, paused: true, dryRun: true, remainingSeconds: 3725 }), 'Paused · 1:02:05 left · Test Mode');
  assert.equal(M.status({ settingsLoaded: false }), 'Loading…');
  assert.match(M.status({ finishing: true }), /^Finishing · Cancel still works/);
});

test('the wordmark is a button that only presses the app\'s own controls', () => {
  const html = read('index.html');
  const src = read('renderer-logo.js');
  assert.match(html, /<button type="button" class="brand-button" id="brand-button" aria-haspopup="menu" aria-expanded="false" aria-controls="brand-menu"/);
  assert.ok(html.indexOf('id="brand-button"') < html.indexOf('id="brand-wordmark"'));
  assert.match(html, /<div class="brand-menu" id="brand-menu" role="menu"[^>]*hidden>/);
  assert.match(html, /href="logo\.css"/);
  assert.ok(html.indexOf('src="renderer-logo.js"') > html.indexOf('src="renderer-one-tap.js"'));
  // No IPC of its own: it presses buttons and navigates.
  assert.doesNotMatch(src, /\bapi\.[a-zA-Z]+\(/);
  for (const id of ['one-tap-btn', 'btn-pause', 'btn-stop']) assert.match(src, new RegExp(`'${id}'`));
  assert.doesNotMatch(src, /innerHTML/);
  const pkg = JSON.parse(read('package.json'));
  for (const f of ['renderer-logo.js', 'logo.css', 'liveLogo.js']) assert.ok(pkg.build.files.includes(f), `${f} ships`);
  assert.match(read('eslint.config.js'), /'renderer-logo\.js'/);
});

test('motion: opacity only, off under reduced motion and in a window not in front', () => {
  const css = read('logo.css');
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /body\.brand-focused\.is-running:not\(\.is-paused\) \.brand-button::before \{\s*animation: brandBreath/);
  const frames = css.slice(css.indexOf('@keyframes brandBreath'), css.indexOf('}', css.indexOf('50%')) + 1);
  assert.doesNotMatch(frames, /transform|filter|width|height|left|top/);
  assert.match(css, /-webkit-app-region: no-drag/);
  assert.match(css, /body\[data-theme="dawn"\] \.brand-button::before/);
});

test('the APK icon is the desktop app icon', () => {
  const res = path.join(root, '..', 'companion-android', 'app', 'src', 'main', 'res');
  const icons = require('../scripts/make-android-icons.js');
  for (const name of Object.keys(icons.DENSITIES)) {
    for (const layer of ['foreground', 'background']) {
      const file = path.join(res, `mipmap-${name}`, `ic_launcher_${layer}.png`);
      assert.ok(fs.existsSync(file), `${file} exists`);
      assert.equal(fs.readFileSync(file).readUInt32BE(16), Math.round(108 * icons.DENSITIES[name]), `${name} ${layer} is 108dp`);
    }
  }
  for (const xml of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    const src = fs.readFileSync(path.join(res, 'mipmap-anydpi-v26', xml), 'utf8');
    assert.match(src, /<foreground android:drawable="@mipmap\/ic_launcher_foreground" \/>/);
    assert.match(src, /<background android:drawable="@mipmap\/ic_launcher_background" \/>/);
    assert.match(src, /<monochrome android:drawable="@drawable\/ic_launcher_monochrome" \/>/);
  }
  // Drawn from the same master as the Windows icon, badge taken out.
  const fg = icons.foregroundSvg();
  assert.doesNotMatch(fg, /rx="41"/, 'the tile is the background layer, not the foreground');
  assert.match(fg, /fill="url\(#sun\)"/, 'the foreground is the Signal Set mark');
});

test('11.9: the lights go out one by one when a run ends, then rest on the horizon', () => {
  const shown = [];
  const timers = [];
  const logo = L.createLiveLogo({
    nativeImage: { createFromBuffer: buf => ({ buf, addRepresentation() {} }) },
    onFrame: image => shown.push(image),
    schedule: fn => { timers.push(fn); return timers.length; },
    cancel: () => {}
  });
  logo.update({ running: true, totalSeconds: 10, remainingSeconds: 1 });
  const first = logo.update({ completing: true });
  assert.ok(first, 'the first frame is returned at once');
  while (timers.length) timers.shift()();
  const frames = L.fadeLooks(L.describe({ completing: true }), 16);
  assert.equal(shown.length, frames.length, 'every later frame, then the resting image');
  // Not again while it stays completing.
  assert.equal(logo.update({ completing: true }), null);
  // Fade frames light fewer parts each time.
  assert.deepEqual(frames.map(f => f.fade), [2, 1]);
  assert.deepEqual(L.fadeLooks(L.describe({ completing: true }), 32).map(f => f.fade), [3, 2, 1]);
});
