'use strict';

// Clock Studio v1, step 4: the Studio dialog, its starter faces, the saved
// face library, and the second-hand centring fix found while building it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const faces = require('../clockFaces');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const studioSrc = read('renderer-clock-studio.js');
const htmlSrc = read('index.html');
const cssSrc = read('styles.css');
const pkg = JSON.parse(read('package.json'));

function extract(source, name) {
  const header = source.match(new RegExp(`function ${name}\\s*\\(`));
  if (!header) throw new Error(`function ${name} not found`);
  let i = source.indexOf('{', header.index + header[0].length);
  let depth = 1;
  i++;
  while (depth > 0 && i < source.length) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    i++;
  }
  return source.slice(header.index, i);
}

function extractConst(source, name) {
  const start = source.indexOf(`const ${name} =`);
  if (start < 0) throw new Error(`const ${name} not found`);
  let i = source.indexOf('=', start) + 1;
  let depth = 0;
  for (; i < source.length; i++) {
    const c = source[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ';' && depth === 0) break;
  }
  return source.slice(start, i + 1);
}

function loadStudio() {
  const code = [
    extractConst(studioSrc, 'STUDIO_DEFAULT_FACE'),
    extractConst(studioSrc, 'CLOCK_STUDIO_STARTERS'),
    extract(studioSrc, 'studioClone'),
    extract(studioSrc, 'studioMergeFace'),
    extract(studioSrc, 'studioLegacyFromFace'),
    extract(studioSrc, 'studioSlug'),
    'globalThis.api = { STUDIO_DEFAULT_FACE, CLOCK_STUDIO_STARTERS, studioMergeFace, studioLegacyFromFace, studioSlug };'
  ].join('\n');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.api;
}

const studio = loadStudio();

test('the Studio default face is the validator default', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(studio.STUDIO_DEFAULT_FACE)), JSON.parse(JSON.stringify(faces.DEFAULT_FACE)));
});

test('the renderer and main map a face to the clock keys identically', () => {
  let seed = 11;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const pick = list => list[rnd(list.length)];
  const color = () => pick(['', '#000000', '#ffffff', '#9b93d6', '#64fff0', '#123abc']);
  for (let i = 0; i < 300; i++) {
    const face = faces.validateFace({
      lightsOutFace: 1,
      style: pick(faces.STYLES),
      dial: pick(faces.DIALS),
      colors: { hour: color(), minute: color(), second: color(), dial: color(), markers: color() },
      secondHand: { show: rnd(2) === 1, motion: pick(faces.SECOND_MOTIONS), shape: pick(faces.SECOND_SHAPES) },
      showDate: rnd(2) === 1,
      scale: 0.8 + rnd(12) * 0.05
    }).face;
    assert.deepEqual(JSON.parse(JSON.stringify(studio.studioLegacyFromFace(face))), faces.legacySettingsFromFace(face));
  }
});

test('every starter is a valid face with nothing ignored and a distinct name', () => {
  const names = new Set();
  assert.ok(studio.CLOCK_STUDIO_STARTERS.length >= 5);
  for (const starter of studio.CLOCK_STUDIO_STARTERS) {
    const face = studio.studioMergeFace({ ...starter.face, name: starter.name });
    const result = faces.validateFace(JSON.parse(JSON.stringify(face)));
    assert.equal(result.ok, true, starter.name);
    assert.deepEqual(result.ignored, [], starter.name);
    assert.ok(!names.has(starter.name));
    names.add(starter.name);
  }
});

test('saved-face ids are valid library ids, whatever the name', () => {
  for (const name of ['Night Owl', '', '   ', 'Ünïcödé 🌙', '<script>', 'x'.repeat(200), '---']) {
    const id = studio.studioSlug(name);
    assert.match(id, faces.FACE_ID_PATTERN, `${name} -> ${id}`);
  }
});

test('face library: validated entries only, unique ids, at most 24', () => {
  const good = faces.validateFace({ lightsOutFace: 1, name: 'A' }).face;
  const lib = faces.validateFaceLibrary([
    { id: 'a-1', face: good },
    { id: 'a-1', face: good },
    { id: 'BAD ID', face: good },
    { id: '-lead', face: good },
    { id: 'b', face: { name: 'no marker' } },
    { id: 'c', face: { lightsOutFace: 1, name: 'C', script: 'x' } },
    null, 'face', [], { id: '__proto__', face: good }
  ]);
  assert.deepEqual(lib.map(e => e.id), ['a-1', 'c']);
  assert.ok(!('script' in lib[1].face));
  assert.deepEqual(faces.validateFaceLibrary('nope'), []);
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `f-${i}`, face: good }));
  assert.equal(faces.validateFaceLibrary(many).length, faces.MAX_LIBRARY_FACES);
});

test('the dialog is wired, ships, and never builds HTML from a face', () => {
  assert.match(htmlSrc, /<div class="modal clock-studio-modal" id="clock-studio" role="dialog" aria-modal="true" aria-labelledby="clock-studio-title">/);
  assert.match(htmlSrc, /id="btn-open-clock-studio"/);
  assert.match(htmlSrc, /<script src="renderer-settings\.js"><\/script>\s*<script src="renderer-clock-studio\.js"><\/script>/);
  assert.ok(pkg.build.files.includes('renderer-clock-studio.js'));
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function/.test(studioSrc), 'names go in with textContent only');
  assert.match(studioSrc, /open\.textContent = entry\.face\.name;/);
  // Escape closes Studio before the Settings panel underneath it.
  const renderer = read('renderer.js');
  const esc = renderer.indexOf("if (event.key === 'Escape') {\n      // Close the topmost");
  assert.ok(esc > 0);
  assert.ok(renderer.indexOf('isClockStudioOpen()', esc) < renderer.indexOf('state.fullscreenClock', esc));
  // The preview is drawn by the idle clock's own code.
  assert.match(studioSrc, /applyFaceLook\(svg, studioLookFromFace\(face\), studioPreviewGroups\(svg\)\);/);
});

test('the second hand turns about the centre once (no CSS origin on top of rotate(deg 50 50))', () => {
  const rule = cssSrc.match(/\n\.analog-hand\.second \{[^}]*\}/)[0];
  assert.doesNotMatch(rule, /transform-origin|transform-box/, 'a CSS origin doubles the attribute\'s centre offset');
  assert.match(read('renderer.js'), /els\.clockSecond\.setAttribute\('transform', `rotate\(\$\{secDeg\} 50 50\)`\)/);
});
