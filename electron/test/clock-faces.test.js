'use strict';

// Clock Studio v1, step 1: the face file validator (clockFaces.js).
// A face is appearance only. These tests pin what it accepts, what it drops,
// and that hostile files are refused or reduced to plain defaults.

const assert = require('node:assert/strict');
const test = require('node:test');
const faces = require('../clockFaces');

const { validateFace, parseFaceText, serializeFace, DEFAULT_FACE, MAX_IMPORT_BYTES } = faces;

const full = {
  lightsOutFace: 1,
  name: 'Night Owl',
  author: 'Sam',
  license: 'CC0',
  style: 'minimal',
  dial: 'arabic',
  colors: { hour: '#F2F7F8', minute: '#9b93d6', second: '#64fff0', dial: '#0b0f14', markers: '' },
  secondHand: { show: true, motion: 'tick', shape: 'counterweight' },
  showDate: true,
  scale: 1.2,
  dim: { enabled: true, after: '22:30', level: 0.4 }
};

const paths = result => result.ignored.map(i => i.path);

test('a complete valid face round-trips with nothing ignored', () => {
  const r = validateFace(full);
  assert.equal(r.ok, true);
  assert.deepEqual(r.ignored, []);
  assert.equal(r.newerVersion, false);
  assert.equal(r.face.colors.hour, '#f2f7f8', 'colours are lower-cased');
  assert.deepEqual({ ...r.face, colors: { ...r.face.colors, hour: '#F2F7F8' } }, full);
  assert.deepEqual(JSON.parse(serializeFace(full)), r.face);
});

test('the smallest face is just the marker; everything else is the default', () => {
  const r = validateFace({ lightsOutFace: 1 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.face, JSON.parse(JSON.stringify(DEFAULT_FACE)));
  assert.notEqual(r.face.colors, DEFAULT_FACE.colors, 'a fresh object, never the frozen default');
  assert.ok(!Object.isFrozen(r.face));
});

test('things that are not a face are refused, never thrown', () => {
  for (const [input, error] of [
    [null, 'NOT_AN_OBJECT'], [undefined, 'NOT_AN_OBJECT'], [[], 'NOT_AN_OBJECT'], ['face', 'NOT_AN_OBJECT'],
    [42, 'NOT_AN_OBJECT'], [new Date(), 'NOT_AN_OBJECT'], [{}, 'NOT_A_FACE'], [{ name: 'x' }, 'NOT_A_FACE'],
    [{ lightsOutFace: '1' }, 'BAD_VERSION'], [{ lightsOutFace: 0 }, 'BAD_VERSION'], [{ lightsOutFace: 1.5 }, 'BAD_VERSION'],
    [{ lightsOutFace: -1 }, 'BAD_VERSION']
  ]) {
    assert.deepEqual(validateFace(input), { ok: false, error }, String(JSON.stringify(input)));
  }
});

test('a newer face opens with what this version knows and lists the rest', () => {
  const r = validateFace({ lightsOutFace: 2, name: 'Future', glow: 0.8, colors: { hour: '#ffffff', ring: '#000000' } });
  assert.equal(r.ok, true);
  assert.equal(r.newerVersion, true);
  assert.equal(r.face.lightsOutFace, 1, 'saved in this version\'s format');
  assert.equal(r.face.name, 'Future');
  assert.equal(r.face.colors.hour, '#ffffff');
  assert.deepEqual(paths(r), ['glow', 'colors.ring']);
});

test('each bad field falls back to its default and is reported', () => {
  const r = validateFace({
    lightsOutFace: 1,
    name: '',
    author: 7,
    license: 'GPL',
    style: 'MODERN',
    dial: ['bars'],
    colors: { hour: 'red', minute: '#fff', second: '#12345g', dial: null, markers: '#abcdef' },
    secondHand: { show: 'yes', motion: 'spin', shape: 'arrow', speed: 2 },
    showDate: 1,
    scale: '1.2',
    dim: { enabled: 'true', after: '7:00', level: NaN, mode: 'x' }
  });
  assert.equal(r.ok, true);
  const d = DEFAULT_FACE;
  assert.equal(r.face.name, d.name);
  assert.equal(r.face.author, d.author);
  assert.equal(r.face.license, d.license);
  assert.equal(r.face.style, d.style);
  assert.equal(r.face.dial, d.dial);
  assert.deepEqual(r.face.colors, { ...d.colors, markers: '#abcdef' });
  assert.deepEqual(r.face.secondHand, { ...d.secondHand });
  assert.equal(r.face.showDate, d.showDate);
  assert.equal(r.face.scale, d.scale);
  assert.deepEqual(r.face.dim, { ...d.dim });
  assert.deepEqual(paths(r).sort(), [
    'author', 'colors.dial', 'colors.hour', 'colors.minute', 'colors.second', 'dial', 'dim.after', 'dim.enabled',
    'dim.level', 'dim.mode', 'license', 'name', 'scale', 'secondHand.motion', 'secondHand.shape', 'secondHand.show',
    'secondHand.speed', 'showDate', 'style'
  ]);
  assert.ok(r.ignored.every(i => typeof i.reason === 'string' && i.reason.length > 0));
});

test('numbers are clamped into range and the clamp is reported', () => {
  const r = validateFace({ lightsOutFace: 1, scale: 9, dim: { level: 0 } });
  assert.equal(r.face.scale, 1.35);
  assert.equal(r.face.dim.level, 0.2);
  assert.deepEqual(paths(r), ['scale', 'dim.level']);
  for (const bad of [Infinity, -Infinity, NaN]) {
    assert.equal(validateFace({ lightsOutFace: 1, scale: bad }).face.scale, 1);
  }
});

test('dim time is strict 24-hour HH:MM', () => {
  const at = after => validateFace({ lightsOutFace: 1, dim: { after } }).face.dim.after;
  assert.equal(at('00:00'), '00:00');
  assert.equal(at('23:59'), '23:59');
  for (const bad of ['24:00', '7:00', '07:60', '07:00 ', '07:00\n', 'T07:00', 700]) assert.equal(at(bad), '22:00', String(bad));
});

test('names are plain bounded text: no control, zero-width or bidi-override characters', () => {
  const name = r => validateFace({ lightsOutFace: 1, name: r }).face.name;
  assert.equal(name('  Night\n\tOwl  '), 'Night Owl');
  assert.equal(name('Owl\u202eslwo'), 'Owl slwo', 'right-to-left override removed');
  assert.equal(name('A\u200bB\u0000C'), 'A B C');
  assert.equal(Array.from(name('🌙'.repeat(100))).length, 60, 'cut at 60 code points, never mid-emoji');
  // HTML is kept as text (the UI uses textContent); it is not interpreted here.
  assert.equal(name('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>');
  assert.equal(name('\u0000\u200b'), DEFAULT_FACE.name, 'nothing left = the default name');
});

test('prototype keys never reach the face or Object.prototype', () => {
  const text = '{"lightsOutFace":1,"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"colors":{"__proto__":{"hour":"#ffffff"}}}';
  const r = parseFaceText(text);
  assert.equal(r.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(r.face), Object.prototype);
  assert.equal(r.face.colors.hour, DEFAULT_FACE.colors.hour);
  assert.ok(!Object.prototype.hasOwnProperty.call(r.face, '__proto__'));
  assert.ok(!Object.prototype.hasOwnProperty.call(r.face, 'constructor'));
  assert.deepEqual(paths(r).sort(), ['__proto__', 'colors.__proto__', 'constructor']);
});

test('objects with a non-plain prototype or getters are not trusted as nested values', () => {
  class Colors { constructor() { this.hour = '#ffffff'; } }
  const r = validateFace({ lightsOutFace: 1, colors: new Colors() });
  assert.equal(r.face.colors.hour, DEFAULT_FACE.colors.hour);
  assert.deepEqual(paths(r), ['colors']);
});

test('only known keys come out: a face can carry no URL, script, image or path', () => {
  const r = validateFace({
    lightsOutFace: 1,
    background: 'https://example.com/a.png',
    font: 'C:\\Windows\\Fonts\\evil.ttf',
    script: 'require("child_process")',
    onLoad: 'shutdown /s',
    action: 'shutdown',
    durationSeconds: 1
  });
  const out = serializeFace(r.face);
  for (const word of ['https', 'Fonts', 'child_process', 'shutdown', 'durationSeconds']) assert.ok(!out.includes(word), word);
  assert.deepEqual(Object.keys(JSON.parse(out)), Object.keys(DEFAULT_FACE));
});

test('import text: size checked before parsing, BOM tolerated, junk refused', () => {
  assert.deepEqual(parseFaceText(42), { ok: false, error: 'NOT_TEXT' });
  assert.deepEqual(parseFaceText('not json'), { ok: false, error: 'NOT_JSON' });
  assert.deepEqual(parseFaceText(''), { ok: false, error: 'NOT_JSON' });
  assert.deepEqual(parseFaceText('[1,2]'), { ok: false, error: 'NOT_AN_OBJECT' });
  assert.equal(parseFaceText('\ufeff{"lightsOutFace":1}').ok, true);

  const padded = JSON.stringify({ lightsOutFace: 1, name: 'x'.repeat(MAX_IMPORT_BYTES) });
  assert.deepEqual(parseFaceText(padded), { ok: false, error: 'TOO_LARGE' });
  // Bytes, not characters: 3000 three-byte characters is over 8 KB.
  const wide = JSON.stringify({ lightsOutFace: 1, name: '\u2603'.repeat(3000) });
  assert.ok(wide.length < MAX_IMPORT_BYTES);
  assert.deepEqual(parseFaceText(wide), { ok: false, error: 'TOO_LARGE' });
});

test('deep nesting inside the size limit is ignored without recursion', () => {
  const deep = '{"lightsOutFace":1,"x":' + '['.repeat(3000) + ']'.repeat(3000) + '}';
  assert.ok(Buffer.byteLength(deep) <= MAX_IMPORT_BYTES);
  const r = parseFaceText(deep);
  assert.equal(r.ok, true);
  assert.deepEqual(paths(r), ['x']);
});

test('random hostile inputs never throw and always return a known shape', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const atoms = [null, true, false, 0, -1, 1.5, 1e308, '', 'x', '#ffffff', '22:00', 'tick', [], {}, { lightsOutFace: 1 }];
  const keys = ['lightsOutFace', 'name', 'colors', 'secondHand', 'dim', 'scale', 'style', 'hour', 'after', 'level', '__proto__', 'show'];
  const make = depth => {
    if (depth > 3 || rnd() < 0.4) return atoms[Math.floor(rnd() * atoms.length)];
    const o = {};
    for (let i = 0; i < 4; i++) o[keys[Math.floor(rnd() * keys.length)]] = make(depth + 1);
    if (rnd() < 0.7) o.lightsOutFace = 1;
    return o;
  };
  for (let i = 0; i < 2000; i++) {
    const input = make(0);
    const r = validateFace(input);
    assert.equal(typeof r.ok, 'boolean');
    if (r.ok) {
      assert.deepEqual(Object.keys(r.face), Object.keys(DEFAULT_FACE));
      assert.equal(validateFace(r.face).ignored.length, 0, 'a validated face is always valid again');
    } else {
      assert.ok(['NOT_AN_OBJECT', 'NOT_A_FACE', 'BAD_VERSION'].includes(r.error));
    }
    const text = parseFaceText(JSON.stringify(input) ?? 'x');
    assert.equal(typeof text.ok, 'boolean');
  }
});

test('serializeFace refuses non-faces and is stable', () => {
  assert.throws(() => serializeFace({ name: 'x' }), /NOT_A_FACE/);
  const once = serializeFace(full);
  assert.equal(serializeFace(JSON.parse(once)), once);
  assert.ok(Buffer.byteLength(once) < 1024, 'a full face is well under the import limit');
});

test('the module is appearance-only: no Electron, IPC, process, fs or network', () => {
  const src = require('node:fs').readFileSync(require.resolve('../clockFaces'), 'utf8');
  for (const word of ['require(', 'ipcMain', 'child_process', 'spawn', 'fetch(', 'http', 'process.', 'eval(', 'Function(']) {
    assert.ok(!src.includes(word), `clockFaces.js must not use ${word}`);
  }
});
