'use strict';
// Opening Google Watch Face Format files (watchFaceImport.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const F = require('../faceCanvas');
const { openWatchFace, parseXml } = require('../watchFaceImport');

const XML = fs.readFileSync(path.join(__dirname, 'fixtures/watchface/res/raw/watchface.xml'));
function png(w = 8, h = 8) {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b);
  b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
const encode = b => `data:image/png;base64,${b.toString('base64')}`;
function zip(files) {
  const parts = [], heads = []; let at = 0;
  for (const [name, body, stored] of files) {
    const n = Buffer.from(name), data = stored ? body : zlib.deflateRawSync(body), method = stored ? 0 : 8;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(n.length, 26);
    const head = Buffer.alloc(46); head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(method, 10); head.writeUInt32LE(data.length, 20); head.writeUInt32LE(body.length, 24); head.writeUInt16LE(n.length, 28); head.writeUInt32LE(at, 42);
    parts.push(local, n, data); heads.push(head, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(heads), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
function save(t, name, bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-wff-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes);
  return f;
}
const PICTURES = ['dial', 'hour', 'minute', 'second'].map(n => [`base/res/drawable-nodpi/${n}.png`, png()]);

test('a package opens as a face with its hands, words and shapes', t => {
  const r = openWatchFace(save(t, 'my_face.aab', zip([['base/res/raw/watchface.xml', XML], ...PICTURES])), encode);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.face.name, 'my face');
  assert.equal(r.face.background, '#101820');
  assert.deepEqual(F.validateFace(r.face).ignored, [], 'the result is already a clean face');
  const hands = r.face.layers.filter(l => l.type === 'image' && l.turn !== 'none');
  assert.deepEqual(hands.map(h => h.turn), ['hour', 'minute', 'second']);
  for (const h of hands) assert.ok(Math.abs(h.px - 50) < 0.06 && Math.abs(h.py - 50) < 0.06, `${h.turn} turns on the centre`);
  const texts = r.face.layers.filter(l => l.type === 'text');
  assert.deepEqual(texts.map(l => l.text), ['{wd} {day}', '{hh}:{mm}', '{plan}']);
  assert.equal(texts[0].color, '#20c0a0', 'the maker\'s default colour');
  assert.equal(texts[0].weight, '800');
  const arc = r.face.layers.find(l => l.type === 'arc');
  assert.deepEqual([arc.color, arc.start, arc.sweep, arc.width, arc.x], ['#ffaa44', 0, 90, 2, 50]);
  assert.equal(r.face.layers.find(l => l.type === 'circle').opacity, 0.5);
  assert.ok(!r.face.layers.some(l => l.type === 'rect'), 'the option that is off stays off');
  assert.equal(Object.keys(r.face.images).length, 4, 'the always-on picture is not used');
  assert.ok(r.notes.some(n => /watch data/.test(n)) && r.notes.some(n => /tonight/.test(n)));
});

test('watchface.xml on its own finds the pictures beside it', t => {
  const f = save(t, 'res/raw/watchface.xml', XML), dir = path.join(path.dirname(f), '..', 'drawable');
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'hour.png'), png());
  const r = openWatchFace(f, encode);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.face.layers.filter(l => l.type === 'image').map(l => l.turn), ['hour']);
  assert.ok(r.notes.includes('A picture is missing or could not be read.'));
});

test('a file that is no watch face is refused in words, never thrown', t => {
  const open = (name, bytes) => openWatchFace(save(t, name, bytes), encode).error;
  assert.equal(open('a.xml', Buffer.from('<svg></svg>')), 'NOT_A_WATCH_FACE');
  assert.equal(open('a.xml', Buffer.from('<WatchFace width="1" height="1"><Scene>')), 'BAD_XML');
  assert.equal(open('a.xml', Buffer.from('<WatchFace width="450" height="450"><Scene/></WatchFace>')), 'NOTHING_TO_SHOW');
  assert.equal(open('a.zip', zip([['x.txt', Buffer.from('hi')]])), 'NOT_A_WATCH_FACE');
  assert.equal(open('a.zip', Buffer.from([0x50, 0x4b, 3, 4, 0, 0])), 'NOT_A_PACKAGE');
  assert.equal(openWatchFace(path.join(os.tmpdir(), 'lo-no-such-face.xml'), encode).error, 'NOT_A_WATCH_FACE');
  const bomb = zip([['res/raw/watchface.xml', Buffer.alloc(30 * 1024 * 1024, 32)]]);
  assert.equal(open('bomb.zip', bomb), 'NOT_A_WATCH_FACE', 'a small file that unpacks huge is not unpacked');
  assert.equal(open('deep.xml', Buffer.from('<a>'.repeat(5000))), 'TOO_LARGE');
});

test('no entity, path or web address in the file is followed', t => {
  const doc = parseXml('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///c:/secret">]><a b="&x;&amp;">&x;</a>');
  assert.equal(doc.attrs.b, '&x;&');
  const asked = [];
  const sneaky = XML.toString().replace('resource="dial"', 'resource="../../secret"').replace('resource="hour"', 'resource="https://example.com/a"');
  const r = openWatchFace(save(t, 'res/raw/watchface.xml', Buffer.from(sneaky)), b => { asked.push(b); return encode(b); });
  assert.equal(r.ok, true); assert.equal(asked.length, 0);
});

test('it ships and its button is in Clock Studio', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.ok(JSON.parse(read('package.json')).build.files.includes('watchFaceImport.js'));
  assert.match(read('renderer-store.js'), /Open a watch face file/);
  assert.match(read('preload.js'), /studio-watchface-open/);
});
