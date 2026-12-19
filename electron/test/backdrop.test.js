'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Backdrop = require('../renderer-backdrop');
const { createStoreService } = require('../storeService');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('every background has its picture and thumbnail, and both ship', () => {
  const shipped = new Set(JSON.parse(read('package.json')).build.files);
  for (const [id] of Backdrop.SCENES) {
    if (id === 'none' || id === 'mine') continue;
    for (const f of [`assets/watchface/scene-${id}.webp`, `assets/watchface/scene-${id}-small.webp`]) {
      assert.ok(fs.existsSync(path.join(root, f)), f);
      assert.ok(shipped.has(f), `${f} ships`);
    }
  }
  for (const dial of ['bars', 'minutes', 'arabic', 'roman']) for (const hour of ['day', 'night']) {
    const f = `assets/watchface/dial-${dial}-${hour}-clear.webp`;
    assert.ok(fs.existsSync(path.join(root, f)) && shipped.has(f), f);
  }
  assert.ok(shipped.has('renderer-backdrop.js'));
});

test('an unknown background or a bad picture falls back to black glass', () => {
  assert.equal(Backdrop.sourceFor('none'), '');
  assert.equal(Backdrop.sourceFor('../../x'), '');
  assert.equal(Backdrop.sourceFor('mine', ''), '');
  assert.equal(Backdrop.sourceFor('mine', 'https://example.com/a.png'), '');
  assert.equal(Backdrop.sourceFor('mine', 'data:image/png;base64,AAAA") , url("x'), '');
  assert.equal(Backdrop.sourceFor('mine', 'data:image/jpeg;base64,AAAA'), 'data:image/jpeg;base64,AAAA');
  assert.equal(Backdrop.sourceFor('moon'), 'assets/watchface/scene-moon.webp');
});

test('the choice is saved with the clock settings and black glass is the default', () => {
  assert.match(read('settings.js'), /clockBackdrop: 'none'/);
  assert.match(read('renderer.js'), /CLOCK_PREF_KEYS = \[[^\]]*'clockBackdrop'/);
});

function service(t, size = { width: 1200, height: 800 }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-backdrop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const image = s => ({
    isEmpty: () => false, getSize: () => s,
    crop: r => { calls.push(['crop', r]); return image({ width: r.width, height: r.height }); },
    resize: r => { calls.push(['resize', r]); return image({ width: r.width, height: r.height }); },
    toJPEG: () => Buffer.from('small picture')
  });
  const s = createStoreService({ getUserDataPath: () => dir, nativeImage: { createFromBuffer: () => image(size) }, profiles: {}, settingsStore: {} });
  return { s, dir, calls };
}
function png(dir, width, height) {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b);
  b.write('IHDR', 12); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
  const f = path.join(dir, 'in.png'); fs.writeFileSync(f, b); return f;
}

test('your own picture is cut square, shrunk, re-encoded and kept', t => {
  const { s, dir, calls } = service(t);
  assert.equal(s.loadBackdrop().dataUrl, '');
  const result = s.setBackdrop(png(dir, 1200, 800));
  assert.equal(result.ok, true);
  assert.deepEqual(calls[0], ['crop', { x: 200, y: 0, width: 800, height: 800 }]);
  assert.equal(Backdrop.pictureUrl(result.dataUrl), result.dataUrl);
  assert.equal(s.loadBackdrop().dataUrl, result.dataUrl);
});

test('a file that is no picture, or a huge one, changes nothing', t => {
  const { s, dir } = service(t);
  const kept = s.setBackdrop(png(dir, 1200, 800)).dataUrl;
  const text = path.join(dir, 'a.png'); fs.writeFileSync(text, 'hello');
  assert.equal(s.setBackdrop(text).error, 'NOT_A_PICTURE');
  assert.equal(s.setBackdrop(png(dir, 20000, 20000)).error, 'PICTURE_TOO_LARGE');
  assert.equal(s.loadBackdrop().dataUrl, kept);
});
