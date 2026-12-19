'use strict';

// Studio Store v1 (docs/STORE_V1.md): custom faces (faceCanvas.js), timer
// presets (timerPresets.js), signed shares and catalogs (storeShare.js) and
// the main-process service (storeService.js). Hostile input is refused or
// reduced to defaults; a timer preset can never start or force anything.

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const F = require('../faceCanvas');
const T = require('../timerPresets');
const S = require('../storeShare');
const { createStoreService, cleanUrl } = require('../storeService');

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// -- custom faces ---------------------------------------------------------------
test('custom face: starters validate with nothing ignored', () => {
  assert.ok(F.STARTERS.length >= 7);
  for (const s of F.STARTERS) {
    const r = F.validateFace(s.face);
    assert.equal(r.ok, true, s.name);
    assert.deepEqual(r.ignored, [], s.name);
  }
  assert.ok(F.STARTERS.some(s => s.face.for === 'timer'));
});

test('custom face: unknown fields, types and values are dropped and reported', () => {
  const r = F.validateFace({
    lightsOutCustomFace: 1, name: '<b>x</b>', script: 'alert(1)', for: 'phone',
    layers: [
      { type: 'html', html: '<img onerror=alert(1)>' },
      { type: 'circle', r: 999, fill: 'url(javascript:1)', onclick: 'x' },
      { type: 'text', text: 'a‮b {hh}', font: 'url(evil.woff)', size: 'big' }
    ]
  });
  assert.equal(r.ok, true);
  assert.equal(r.face.name, '<b>x</b>'); // plain text; drawn with textContent
  assert.equal(r.face.for, 'clock');
  assert.equal(r.face.layers.length, 2);
  assert.equal(r.face.layers[0].r, 90);
  assert.equal(r.face.layers[0].fill, '#141a24');
  assert.equal(r.face.layers[1].font, 'system');
  assert.equal(r.face.layers[1].text.includes('‮'), false);
  const paths = r.ignored.map(i => i.path);
  for (const p of ['script', 'for', 'layers[0].type', 'layers[1].onclick', 'layers[1].fill', 'layers[2].font', 'layers[2].size']) assert.ok(paths.includes(p), p);
});

test('custom face: prototype keys never reach the result', () => {
  const r = F.parseFaceText('{"lightsOutCustomFace":1,"__proto__":{"polluted":1},"layers":[{"type":"circle","constructor":{"x":1}}]}');
  assert.equal(r.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(r.face), Object.prototype);
});

test('custom face: pictures must be real PNG, JPEG or WebP bytes, size-capped', () => {
  const ok = F.validateFace({ lightsOutCustomFace: 1, images: { p: `data:image/png;base64,${PNG_1x1}` }, layers: [{ type: 'image', image: 'p' }] });
  assert.equal(ok.face.layers.length, 1);
  assert.ok(ok.face.images.p);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>').toString('base64');
  for (const bad of [
    `data:image/svg+xml;base64,${svg}`,
    `data:image/png;base64,${svg}`,
    `data:image/jpeg;base64,${PNG_1x1}`,
    'https://example.com/a.png',
    `data:image/png;base64,${Buffer.concat([Buffer.from(PNG_1x1, 'base64'), Buffer.alloc(F.MAX_IMAGE_BYTES)]).toString('base64')}`
  ]) {
    const r = F.validateFace({ lightsOutCustomFace: 1, images: { p: bad }, layers: [{ type: 'image', image: 'p' }] });
    assert.deepEqual(r.face.images, {}, bad.slice(0, 30));
    assert.equal(r.face.layers.length, 0);
  }
  const many = {};
  for (let i = 0; i < F.MAX_IMAGES + 2; i++) many[`p${i}`] = `data:image/png;base64,${PNG_1x1}`;
  const capped = F.validateFace({ lightsOutCustomFace: 1, images: many, layers: Object.keys(many).map(id => ({ type: 'image', image: id })) });
  assert.equal(Object.keys(capped.face.images).length, F.MAX_IMAGES);
});

test('custom face: pictures no layer uses are dropped; layer count is capped', () => {
  const r = F.validateFace({ lightsOutCustomFace: 1, images: { p: `data:image/png;base64,${PNG_1x1}` }, layers: Array.from({ length: 80 }, () => ({ type: 'circle' })) });
  assert.deepEqual(r.face.images, {});
  assert.equal(r.face.layers.length, F.MAX_LAYERS);
  assert.equal(new Set(r.face.layers.map(l => l.id)).size, F.MAX_LAYERS);
});

test('custom face: gradients need 2 to 4 valid stops', () => {
  const r = F.validateFace({ lightsOutCustomFace: 1, background: { type: 'linear', angle: 999, stops: [{ at: 2, color: '#FFFFFF' }, { at: -1, color: '#000000' }, { at: 0.5, color: 'red' }] } });
  assert.deepEqual(r.face.background, { type: 'linear', angle: 360, stops: [{ at: 0, color: '#000000' }, { at: 1, color: '#ffffff' }] });
  const one = F.validateFace({ lightsOutCustomFace: 1, background: { type: 'radial', stops: [{ at: 0, color: '#000000' }] } });
  assert.equal(one.face.background, F.DEFAULT_FACE.background);
});

test('custom face: text tokens resolve to live data, unknown ones stay', () => {
  const now = new Date(2026, 11, 8, 22, 7, 5);
  const text = F.resolveText('{hh}:{mm}:{ss} {ampm} {left} {ending} {nope}', { now, hour12: true, data: { left: '38:12', ending: 'Sleep' } });
  assert.equal(text, '10:07:05 PM 38:12 Sleep {nope}');
  assert.equal(F.resolveText('{hh}', { now, hour12: false }), '22');
});

test('custom face: drawing never parses markup', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'faceCanvas.js'), 'utf8');
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|DOMParser|eval\(|new Function/.test(src), false);
  const ui = fs.readFileSync(path.join(__dirname, '..', 'renderer-store.js'), 'utf8');
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML/.test(ui), false);
});

// -- timer presets ----------------------------------------------------------------
test('timer preset: installs as a Mode that can never auto-start, force or mute', () => {
  const profile = T.toProfile({ lightsOutTimer: 1, name: 'Evil', ending: 'shutdown', autoStart: true, forceShutdown: true, muteSystem: true, dryRun: false, length: { mode: 'duration', minutes: 0 } });
  assert.equal(profile.autoStart, false);
  assert.equal(profile.forceShutdown, false);
  assert.equal(profile.muteSystem, false);
  assert.equal(profile.action, 'shutdown');
  assert.equal(profile.seconds, 60);
  const r = T.validateTimer({ lightsOutTimer: 1, ending: 'format-c', color: '#123456', ring: 'x', sound: 'scream', warningMinutes: 99 });
  assert.equal(r.timer.ending, 'none');
  assert.equal(r.timer.color, '#5b8cff');
  assert.equal(r.timer.ring, '');
  assert.equal(r.timer.sound, '');
  assert.equal(r.timer.warningMinutes, 15);
});

test('timer preset: a Mode turns back into the same preset', () => {
  const profiles = require('../profiles');
  const preset = { lightsOutTimer: 1, name: 'Rain', icon: '🌧', color: '#22d3ee', length: { mode: 'duration', minutes: 45, at: '23:30' }, ending: 'sleep', warningMinutes: 3, ring: 'neon', sound: 'rain' };
  const profile = profiles.normalize(T.toProfile(preset));
  assert.equal(profile.ringStyle, 'neon');
  assert.equal(profile.soundscape, 'rain');
  const back = T.fromProfile(profile);
  for (const key of ['name', 'icon', 'color', 'ending', 'warningMinutes', 'ring', 'sound']) assert.deepEqual(back[key], preset[key], key);
  assert.equal(back.length.minutes, 45);
});

// -- signed shares -------------------------------------------------------------------
const maker = S.generateKeyPair();

test('share: signs, verifies and names its maker by fingerprint', () => {
  const share = S.signShare({ kind: 'custom', item: F.STARTERS[0].face, privateKeyPem: maker.privateKeyPem, name: 'Sam' });
  const r = S.parseShareText(JSON.stringify(share));
  assert.equal(r.ok, true);
  assert.equal(r.signed, true);
  assert.equal(r.signer.name, 'Sam');
  assert.match(r.signer.fingerprint, /^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
  assert.equal(r.signer.fingerprint, S.fingerprint(maker.publicKey));
});

test('share: any change after signing is refused', () => {
  const share = S.signShare({ kind: 'mode', item: { lightsOutTimer: 1, name: 'Nap', ending: 'none' }, privateKeyPem: maker.privateKeyPem });
  const tamper = [
    s => { s.item.ending = 'shutdown'; },
    s => { s.item.name = 'Nap!'; },
    s => { s.signer.name = 'Someone else'; },
    s => { s.signedAt = new Date(0).toISOString(); },
    s => { s.signer.publicKey = S.generateKeyPair().publicKey; },
    s => { s.kind = 'set'; },
    s => { s.extra = 1; }
  ];
  for (const change of tamper) {
    const copy = JSON.parse(JSON.stringify(share));
    change(copy);
    assert.equal(S.verifyShareObject(copy).ok, false, change.toString());
  }
});

test('share: plain face and preset files open unsigned; sets bundle all three', () => {
  const plain = S.parseShareValue(F.STARTERS[1].face);
  assert.equal(plain.ok, true);
  assert.equal(plain.signed, false);
  assert.equal(plain.kind, 'custom');
  assert.equal(S.parseShareValue({ lightsOutFace: 1, name: 'Classic' }).kind, 'face');
  assert.equal(S.parseShareValue({ lightsOutTimer: 1 }).kind, 'mode');
  const set = S.signShare({ kind: 'set', item: { lightsOutSet: 1, name: 'Pair', clock: F.STARTERS[0].face, timer: F.STARTERS[4].face, preset: { lightsOutTimer: 1, name: 'x' } }, privateKeyPem: maker.privateKeyPem });
  const r = S.verifyShareObject(set);
  assert.equal(r.ok, true);
  assert.ok(r.item.clock && r.item.timer && r.item.preset);
  // A timer face in the clock slot is not accepted as a clock.
  const wrong = S.validateSet({ lightsOutSet: 1, clock: F.STARTERS[4].face });
  assert.equal(wrong.ok, false);
});

test('share: size limits and nesting depth are checked before trusting anything', () => {
  assert.equal(S.parseShareText('x'.repeat(S.MAX_SHARE_BYTES + 1)).error, 'TOO_LARGE');
  let deep = {};
  const top = deep;
  for (let i = 0; i < 50; i++) { deep.a = {}; deep = deep.a; }
  assert.equal(S.parseShareValue({ lightsOutFace: 1, ...top }).ok, false);
  assert.equal(S.parseShareText(JSON.stringify({ lightsOutFace: 1, name: 'x'.repeat(9000) })).error, 'TOO_LARGE');
});

test('catalog: online catalogs keep only signed items; duplicates and junk are skipped', () => {
  const signed = S.signShare({ kind: 'custom', item: F.STARTERS[2].face, privateKeyPem: maker.privateKeyPem });
  const text = JSON.stringify(S.buildCatalog('Test', [signed, signed, F.STARTERS[3].face, { nope: 1 }]));
  const online = S.parseCatalogText(text, { requireSigned: true });
  assert.equal(online.items.length, 1);
  assert.equal(online.skipped, 3);
  const local = S.parseCatalogText(text, { requireSigned: false });
  assert.equal(local.items.length, 2);
  assert.equal(S.parseCatalogText('{"items":[]}').error, 'NOT_A_CATALOG');
});

test('catalog: the built-in catalog is current, valid and has at least 20 items', () => {
  const starters = require('../scripts/build-store-starters');
  const file = path.join(__dirname, '..', 'store', 'catalog.json');
  // A Windows checkout may turn LF into CRLF; the content is what counts.
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(text, starters.build(), 'run node scripts/build-store-starters.js');
  const parsed = S.parseCatalogText(text);
  assert.equal(parsed.skipped, 0);
  assert.ok(parsed.items.length >= 20);
  for (const kind of ['custom', 'mode', 'set']) assert.ok(parsed.items.some(i => i.kind === kind), kind);
  assert.ok(parsed.items.some(i => i.kind === 'custom' && i.item.for === 'timer'));
});

test('catalog: every community item is signed and the catalog is current', () => {
  const { build } = require('../scripts/build-store-catalog');
  const result = build();
  assert.deepEqual(result.errors, []);
  assert.equal(fs.readFileSync(path.join(__dirname, '..', '..', 'store', 'catalog.json'), 'utf8').replace(/\r\n/g, '\n'), result.text);
});

// -- service (main process) ---------------------------------------------------------
function makeService(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-store-'));
  const saved = [];
  const appSection = { clockFaceLibrary: [] };
  const service = createStoreService({
    getUserDataPath: () => dir,
    nativeImage: null,
    safeStorage: null,
    profiles: {
      getAll: () => saved.concat([{ name: 'Nap' }]),
      getById: id => saved.find(p => p.id === id) || null,
      create: p => { const profile = { ...p, id: `p${saved.length}` }; saved.push(profile); return { success: true, profile }; }
    },
    settingsStore: {
      getSection: () => appSection,
      updateSection: (section, patch) => Object.assign(appSection, patch)
    },
    ...overrides
  });
  return { service, dir, saved, appSection };
}

test('service: installing a preset makes an inert Mode and never overwrites one', () => {
  const { service, saved } = makeService();
  const share = S.signShare({ kind: 'mode', item: { lightsOutTimer: 1, name: 'Nap', ending: 'sleep' }, privateKeyPem: maker.privateKeyPem });
  const r = service.install(share);
  assert.equal(r.ok, true);
  assert.equal(saved[0].name, 'Nap (2)');
  assert.equal(saved[0].autoStart, false);
  assert.equal(saved[0].forceShutdown, false);
  const tampered = JSON.parse(JSON.stringify(share));
  tampered.item.ending = 'shutdown';
  assert.equal(service.install(tampered).ok, false);
  assert.equal(saved.length, 1);
});

test('service: custom faces save, install, go in use and delete cleanly', () => {
  const { service } = makeService();
  const saved = service.saveCustomFace(F.STARTERS[0].face);
  assert.equal(saved.ok, true);
  assert.equal(service.useCustomFace('timer', saved.id).ok, false, 'a clock face cannot be the timer face');
  assert.equal(service.useCustomFace('clock', saved.id).state.clockId, saved.id);
  const set = service.install({ lightsOutSet: 1, name: 'Pair', clock: F.STARTERS[2].face, timer: F.STARTERS[5].face });
  assert.equal(set.ok, true);
  assert.equal(set.installed.length, 2);
  assert.equal(service.loadCustom().items.length, 3);
  const del = service.deleteCustomFace(saved.id);
  assert.equal(del.state.clockId, '');
});

test('service: the maker key is made once, kept, and never silently replaced', () => {
  const { service, dir } = makeService();
  assert.equal(service.makerInfo().exists, false);
  const first = service.publish('custom', F.STARTERS[0].face, 'Me');
  assert.equal(first.ok, true);
  const second = service.publish('mode', { lightsOutTimer: 1, name: 'x' }, '');
  assert.equal(second.fingerprint, first.fingerprint);
  const keyFile = path.join(dir, 'studio', 'maker-key.json');
  const record = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  record.key = S.generateKeyPair().privateKeyPem; // another key under this public key
  fs.writeFileSync(keyFile, JSON.stringify(record));
  const third = service.publish('custom', F.STARTERS[0].face, '');
  assert.equal(third.ok, false);
  assert.equal(third.error, 'KEY_MISMATCH');
  assert.equal(JSON.parse(fs.readFileSync(keyFile, 'utf8')).publicKey, record.publicKey);
});

test('service: catalog refresh is https only, size-capped, and keeps signed items only', async () => {
  assert.equal(cleanUrl('http://example.com/c.json'), null);
  assert.equal(cleanUrl('https://user:pw@example.com/c.json'), null);
  assert.equal(cleanUrl('file:///etc/passwd'), null);
  const fresh = { ...F.STARTERS[1].face, name: 'Only online' };
  const signed = S.signShare({ kind: 'custom', item: fresh, privateKeyPem: maker.privateKeyPem });
  const body = JSON.stringify(S.buildCatalog('Remote', [signed, F.STARTERS[2].face]));
  const calls = [];
  const fetchOk = async (url) => { calls.push(url); return new Response(body, { status: 200 }); };
  const { service } = makeService({ fetch: fetchOk });
  assert.equal((await service.refreshCatalog('http://insecure.example/c.json')).error, 'BAD_URL');
  assert.equal(calls.length, 0);
  const r = await service.refreshCatalog('https://example.com/c.json');
  assert.equal(r.ok, true);
  assert.equal(r.count, 1);
  assert.equal(r.skipped, 1);
  const cat = service.getCatalog();
  assert.ok(cat.items.some(i => i.source === 'online' && i.signed));
  assert.ok(cat.items.filter(i => i.source === 'built-in').length >= 20);
  const huge = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(S.MAX_CATALOG_BYTES + 10)); c.close(); } }));
  const big = makeService({ fetch: huge });
  assert.equal((await big.service.refreshCatalog('https://example.com/c.json')).error, 'TOO_LARGE');
});

test('service: installs are recorded by content hash', () => {
  const { service } = makeService();
  const before = service.getCatalog().items.find(i => i.kind === 'custom');
  assert.equal(before.installed, false);
  service.install(before.share);
  const after = service.getCatalog().items.find(i => i.hash === before.hash);
  assert.equal(after.installed, true);
  assert.equal(crypto.createHash('sha256').update('x').digest('hex').length, 64);
});

// -- picture safety (production audit 11.7.0) ------------------------------------
function pngHeader(width, height) {
  const b = Buffer.from(PNG_1x1, 'base64');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
function jpegHeader(width, height) {
  // SOI, an APP0 segment, then SOF0 with the declared size.
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}
function webpVp8xHeader(width, height) {
  const b = Buffer.alloc(30);
  b.write('RIFF', 0); b.writeUInt32LE(22, 4); b.write('WEBP', 8); b.write('VP8X', 12); b.writeUInt32LE(10, 16);
  b.writeUIntLE(width - 1, 24, 3); b.writeUIntLE(height - 1, 27, 3);
  return b;
}
const asUrl = (kind, buf) => `data:image/${kind};base64,${buf.toString('base64')}`;

test('pictures: the declared size is read from the header and capped before any decode', () => {
  assert.deepEqual(F.pictureHeader(pngHeader(300, 200)), { kind: 'png', width: 300, height: 200 });
  assert.deepEqual(F.pictureHeader(jpegHeader(640, 480)), { kind: 'jpeg', width: 640, height: 480 });
  assert.deepEqual(F.pictureHeader(webpVp8xHeader(800, 600)), { kind: 'webp', width: 800, height: 600 });
  assert.equal(F.checkImage(asUrl('png', pngHeader(512, 512))).ok, true);
  assert.equal(F.checkImage(asUrl('jpeg', jpegHeader(1024, 768))).ok, true);
  for (const [kind, buf] of [
    ['png', pngHeader(100000, 100000)],
    ['png', pngHeader(F.MAX_IMAGE_SIDE + 1, 10)],
    ['png', pngHeader(0, 10)],
    ['jpeg', jpegHeader(30000, 30000)],
    ['webp', webpVp8xHeader(16000, 16000)],
    ['jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0])] // no frame header at all
  ]) {
    const r = F.checkImage(asUrl(kind, buf));
    assert.equal(r.ok, false, `${kind} ${buf.length}`);
    const face = F.validateFace({ lightsOutCustomFace: 1, images: { p: asUrl(kind, buf) }, layers: [{ type: 'image', image: 'p' }] });
    assert.deepEqual(face.face.images, {});
  }
});

function fakeNativeImage(reencoded) {
  const calls = [];
  const img = { isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }), resize: () => img, toPNG: () => Buffer.from(reencoded, 'base64'), toJPEG: () => Buffer.from(reencoded, 'base64') };
  return {
    calls,
    createFromDataURL: url => { calls.push(['dataUrl', url.length]); return img; },
    createFromBuffer: buf => { calls.push(['buffer', buf.length]); return img; },
    createFromPath: p => { calls.push(['path', p]); return img; }
  };
}

test('pictures: a picture that fails its check after re-encoding is dropped, never saved as it came', () => {
  // The decoder "re-encodes" into bytes that are not a picture at all.
  const nativeImage = fakeNativeImage(Buffer.from('not a picture at all').toString('base64'));
  const { service } = makeService({ nativeImage });
  const face = { lightsOutCustomFace: 1, name: 'Pic', images: { p: `data:image/png;base64,${PNG_1x1}` }, layers: [{ type: 'circle' }, { type: 'image', image: 'p' }] };
  const r = service.saveCustomFace(face);
  assert.equal(r.ok, true);
  assert.deepEqual(r.face.images, {}, 'the original picture is not kept');
  assert.equal(r.face.layers.some(l => l.type === 'image'), false);
  assert.equal(JSON.stringify(service.loadCustom()).includes(PNG_1x1), false);
});

test('pictures: without a decoder no picture is saved; with one, an oversized picture never reaches it', () => {
  const plain = makeService();
  const face = { lightsOutCustomFace: 1, name: 'Pic', images: { p: `data:image/png;base64,${PNG_1x1}` }, layers: [{ type: 'image', image: 'p' }] };
  assert.deepEqual(plain.service.saveCustomFace(face).face.images, {});

  const nativeImage = fakeNativeImage(PNG_1x1);
  const { service, dir } = makeService({ nativeImage });
  const good = service.saveCustomFace(face);
  assert.ok(good.face.images.p, 'a valid picture is re-encoded and kept');
  const bomb = { ...face, images: { p: asUrl('png', pngHeader(60000, 60000)) } };
  const before = nativeImage.calls.length;
  assert.deepEqual(service.saveCustomFace(bomb).face.images, {});
  assert.equal(nativeImage.calls.length, before, 'the decoder is not called for an oversized picture');

  const bombFile = path.join(dir, 'bomb.png');
  fs.writeFileSync(bombFile, pngHeader(60000, 60000));
  assert.deepEqual(service.pickPicture(bombFile), { ok: false, error: 'PICTURE_TOO_LARGE' });
  const junk = path.join(dir, 'junk.png');
  fs.writeFileSync(junk, 'hello');
  assert.deepEqual(service.pickPicture(junk), { ok: false, error: 'NOT_A_PICTURE' });
  assert.equal(nativeImage.calls.length, before, 'pick checks the header before decoding');
  const okFile = path.join(dir, 'ok.png');
  fs.writeFileSync(okFile, Buffer.from(PNG_1x1, 'base64'));
  assert.equal(service.pickPicture(okFile).ok, true);
  assert.equal(nativeImage.calls.at(-1)[0], 'buffer');
});

// -- self-contained shares (competitor research item 10) -------------------------
// A share must never make the app fetch anything. Only free text (names, text
// layers) may mention a web address, and that is drawn with textContent as
// plain words, never followed. Every other field must be URL-free.
function urlsOutsideFreeText(value, key = '') {
  const FREE_TEXT = new Set(['name', 'text', 'author', 'license', 'description', 'credit']);
  if (typeof value === 'string') return !FREE_TEXT.has(key) && /https?:\/\/|url\(|\/\//i.test(value.replace(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, '')) ? [`${key}: ${value.slice(0, 60)}`] : [];
  if (Array.isArray(value)) return value.flatMap(v => urlsOutsideFreeText(v, key));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => urlsOutsideFreeText(v, k));
  return [];
}

test('shares are self-contained: no valid item carries a URL outside plain text', () => {
  const builtIn = S.parseCatalogText(fs.readFileSync(path.join(__dirname, '..', 'store', 'catalog.json'), 'utf8'), { requireSigned: false, source: 'builtin' });
  assert.equal(builtIn.items.length, 42); // 11.9: + Moonrise and Seasons
  for (const entry of builtIn.items) {
    assert.deepEqual(urlsOutsideFreeText(entry.item), [], entry.item.name);
    assert.equal(/https?:\/\//i.test(JSON.stringify(entry.item)), false, `${entry.item.name} has no web address at all`);
  }
  const hostile = {
    lightsOutCustomFace: 1, name: 'x', href: 'https://a.example', background: 'url(https://a.example/x.png)',
    images: { p: 'https://a.example/p.png', q: 'data:image/svg+xml;base64,PHN2Zy8+' },
    layers: [
      { type: 'image', image: 'https://a.example/q.png' },
      { type: 'text', text: 'hi', font: 'url(https://a.example/f.woff)', href: 'https://a.example' },
      { type: 'circle', fill: 'url(https://a.example)', stroke: '//a.example/s' }
    ]
  };
  const v = S.validateItem('custom', hostile);
  assert.equal(v.ok, true);
  assert.equal(/https?:\/\/|url\(|\/\/a\.example/i.test(JSON.stringify(v.item)), false, JSON.stringify(v.item));
  const preset = S.validateItem('mode', { lightsOutTimer: 1, name: 'n', sound: 'https://a.example/s.mp3', icon: 'https://a.example/i.png', ringStyle: 'url(https://a.example)' });
  assert.equal(preset.ok, true);
  assert.deepEqual(urlsOutsideFreeText(preset.item), []);
});

// -- Face maker (v11.8): new-face templates and the night dim end time ---------
test('face maker: Digital, Analog, Hybrid, Timer ring and Blank templates are valid faces', () => {
  const keys = F.TEMPLATES.map(t => t.key);
  assert.deepEqual(keys, ['digital', 'analog', 'hybrid', 'ring', 'blank']);
  for (const t of F.TEMPLATES) {
    const again = F.validateFace(JSON.parse(JSON.stringify(t.face)));
    assert.ok(again.ok, t.key);
    assert.deepEqual(again.ignored, [], t.key);
  }
  assert.equal(F.TEMPLATES.find(t => t.key === 'ring').face.for, 'timer');
  assert.ok(F.TEMPLATES.find(t => t.key === 'ring').face.layers.some(l => l.type === 'arc' && l.bind === 'left'));
  assert.equal(F.TEMPLATES.find(t => t.key === 'blank').face.layers.length, 0);
  const hybrid = F.TEMPLATES.find(t => t.key === 'hybrid').face.layers;
  assert.ok(hybrid.some(l => l.type === 'hand') && hybrid.some(l => l.type === 'text' && l.text.includes('{hh}')));
});

test('face maker: night dim runs from after until the chosen end, 06:00 for older faces', () => {
  const at = (h, m) => new Date(2026, 11, 8, h, m);
  const old = F.validateFace({ lightsOutCustomFace: 1, name: 'Old', dim: { enabled: true, after: '22:00', level: 0.4 } }).face;
  assert.equal(old.dim.until, undefined);
  assert.equal(F.dimLevel(old, at(5, 59)), 0.4);
  assert.equal(F.dimLevel(old, at(6, 0)), 1);
  const late = F.validateFace({ lightsOutCustomFace: 1, name: 'Late', dim: { enabled: true, after: '23:30', until: '08:15', level: 0.3 } }).face;
  assert.equal(late.dim.until, '08:15');
  assert.equal(F.dimLevel(late, at(8, 0)), 0.3);
  assert.equal(F.dimLevel(late, at(8, 15)), 1);
  assert.equal(F.dimLevel(late, at(23, 0)), 1);
  const day = F.validateFace({ lightsOutCustomFace: 1, name: 'Nap', dim: { enabled: true, after: '13:00', until: '15:00', level: 0.5 } }).face;
  assert.equal(F.dimLevel(day, at(14, 0)), 0.5);
  assert.equal(F.dimLevel(day, at(16, 0)), 1);
  const bad = F.validateFace({ lightsOutCustomFace: 1, name: 'Bad', dim: { enabled: true, after: '22:00', until: '25:00' } }).face;
  assert.equal(bad.dim.until, undefined);
});

test('face maker: Studio opens on My faces with no system dialogs in the editor', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-store.js'), 'utf8');
  assert.equal(/window\.confirm|window\.alert|window\.prompt/.test(src), false);
  assert.match(src, /tab: 'custom'/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /data-studio-tab="custom" aria-selected="true">My faces</);
  assert.match(html, /id="clock-face-mine"/);
});

// -- Light looks (v11.8) -------------------------------------------------------------
const LL = require('../lightLooks');
const scenes = require('../lightScenes');

test('light looks: validated like faces; no light address can ride along', () => {
  const r = LL.validateLook({ lightsOutLightLook: 1, name: '  Dusk‮ ', spread: 'spread', colors: [
    { color: '#FF8800', level: 400 }, { white: 9000, level: 1 }, { light: '192.168.1.5', color: '#00ff00' }, { level: 50 }
  ], lights: [{ light: '192.168.1.9' }], onclick: 'x' });
  assert.equal(r.ok, true);
  assert.equal(r.look.name, 'Dusk');
  assert.deepEqual(r.look.colors, [{ color: '#ff8800', level: 100 }, { white: 6500, level: 10 }, { color: '#00ff00', level: 60 }]);
  assert.equal(JSON.stringify(r.look).includes('192.168'), false);
  assert.ok(r.ignored.some(i => i.path === 'lights') && r.ignored.some(i => i.path === 'onclick'));
  assert.equal(LL.validateLook({ lightsOutLightLook: 1, colors: [] }).ok, false);
  const many = LL.validateLook({ lightsOutLightLook: 1, colors: Array.from({ length: 9 }, () => ({ white: 2700, level: 40 })) });
  assert.equal(many.look.colors.length, LL.MAX_COLORS);
  for (const look of LL.STARTERS) assert.equal(LL.validateLook(look).ok, true, look.name);
});

test('light looks: a look becomes a scene for your own lights, colours spread or the same', () => {
  const ids = ['192.168.1.5', '192.168.1.6', '192.168.1.7'];
  const look = LL.validateLook({ lightsOutLightLook: 1, name: 'Two tone', spread: 'spread', onlyLightsAlreadyOn: true, colors: [{ color: '#ff0000', level: 40 }, { white: 2700, level: 20 }] }).look;
  const made = LL.sceneFromLook({ look, provider: 'wiz', ids, library: [], scenes });
  assert.equal(made.ok, true);
  assert.equal(made.scene.onlyLightsAlreadyOn, true);
  assert.deepEqual(made.scene.lights.map(l => l.color || l.white), ['#ff0000', 2700, '#ff0000']);
  const same = LL.sceneFromLook({ look: { ...look, spread: 'same', name: 'One' }, provider: 'wiz', ids, library: [], scenes });
  assert.deepEqual(same.scene.lights.map(l => l.color), ['#ff0000', '#ff0000', '#ff0000']);
  assert.equal(LL.sceneFromLook({ look, provider: 'http', ids: ['webhook'], library: [], scenes }).error, 'UNSUPPORTED');
  assert.equal(LL.sceneFromLook({ look, provider: 'wiz', ids: [], library: [], scenes }).error, 'NO_LIGHTS');
  assert.equal(LL.sceneFromLook({ look, provider: 'wiz', ids, library: made.library, scenes }).error, 'NAME_TAKEN');
});

test('light looks: the night check flags bright, cool and blue light and passes warm low looks', () => {
  assert.equal(LL.nightCheck(LL.STARTERS.find(l => l.name === 'Candlelight')).friendly, true);
  assert.equal(LL.nightCheck(LL.STARTERS.find(l => l.name === 'Ocean')).friendly, false);
  assert.equal(LL.nightCheck(LL.STARTERS.find(l => l.name === 'Reading')).friendly, false);
});

test('light looks: signed share, remix credit inside the signature, set with a look, install', () => {
  const look = { ...LL.STARTERS[1], remixOf: 'Sunset porch by Lights Out', author: 'Sam' };
  const share = S.signShare({ kind: 'light', item: look, privateKeyPem: maker.privateKeyPem, name: 'Sam' });
  const r = S.parseShareText(JSON.stringify(share));
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'light');
  assert.equal(r.item.remixOf, 'Sunset porch by Lights Out');
  const tampered = JSON.parse(JSON.stringify(share));
  tampered.item.remixOf = 'Someone else';
  assert.equal(S.parseShareText(JSON.stringify(tampered)).ok, false);
  const set = S.signShare({ kind: 'set', item: { lightsOutSet: 1, name: 'Movie night', light: LL.STARTERS[2], clock: F.STARTERS[0].face }, privateKeyPem: maker.privateKeyPem });
  const { service } = makeService();
  const done = service.install(set);
  assert.equal(done.ok, true);
  assert.deepEqual(done.installed.map(i => i.kind).sort(), ['custom', 'light']);
  assert.equal(service.loadLooks().items[0].look.name, 'Movie night');
  const again = service.install(share);
  assert.equal(again.ok, true);
  assert.equal(service.loadLooks().items.length, 2);
  const saved = service.saveLook({ ...service.loadLooks().items[0].look, name: 'Renamed' }, service.loadLooks().items[0].id);
  assert.equal(saved.ok, true);
  assert.equal(service.loadLooks().items[0].look.name, 'Renamed');
  assert.equal(service.deleteLook(saved.id).state.items.length, 1);
});

test('face maker: remix credit is kept on a face only when present', () => {
  const plain = F.validateFace(F.STARTERS[0].face).face;
  assert.equal('remixOf' in plain, false);
  const remix = F.validateFace({ ...F.STARTERS[0].face, remixOf: 'Orbit by Lights Out' }).face;
  assert.equal(remix.remixOf, 'Orbit by Lights Out');
});

test('light faces stay light: on battery a clock face redraws once a minute, a running timer face once a second', () => {
  const vm = require('node:vm');
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-store.js'), 'utf8');
  const start = src.indexOf('const storeDisplay');
  const end = src.indexOf('function storeActiveFace');
  const ctx = { FaceCanvas: F, setInterval: () => 1, setTimeout: () => 2, clearInterval() {}, clearTimeout() {}, document: { hidden: false }, Date };
  vm.createContext(ctx);
  vm.runInContext(`${src.slice(start, end)}; this.d = storeDisplay; this.period = storeFacePeriod; this.animated = storeFaceAnimated;`, ctx);
  const smooth = F.STARTERS.find(s => s.name === 'Railway').face;
  const still = F.validateFace({ lightsOutCustomFace: 1, name: 'Still', layers: [{ type: 'text', id: 't', text: '{hh}:{mm}' }] }).face;
  assert.equal(ctx.period(smooth, false), 100);
  assert.equal(ctx.period(still, false), 500);
  ctx.d.onBattery = true;
  assert.equal(ctx.period(smooth, false), 'minute');
  assert.equal(ctx.period(smooth, true), 1000);
  assert.equal(ctx.animated(smooth), true);
  assert.equal(ctx.animated(still), false);
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /'studio-power-state'/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8'), /studio-power-changed/);
});
