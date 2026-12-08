'use strict';

// Clock Studio on the Android phone app (companion-android assets/phone).
// The phone bundles the desktop face model byte-for-byte, starts from the
// same starter faces, and its page wires every control its script uses.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const clockFaces = require('../clockFaces');

const phoneDir = path.join(__dirname, '../../companion-android/app/src/main/assets/phone');
const read = file => fs.readFileSync(path.join(phoneDir, file), 'utf8');

function arrayLiteral(source, name) {
  const start = source.indexOf(`const ${name} = [`);
  assert.ok(start >= 0, `${name} not found`);
  const open = source.indexOf('[', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '[') depth++;
    else if (source[i] === ']' && --depth === 0) return vm.runInNewContext(`(${source.slice(open, i + 1)})`);
  }
  throw new Error(`${name} is not closed`);
}

test('the phone bundles the desktop face model byte-for-byte', () => {
  assert.deepEqual(fs.readFileSync(path.join(__dirname, '../clockFaces.js')), fs.readFileSync(path.join(phoneDir, 'clock-faces.js')));
});

test('the face model loads as a browser global with no Node APIs', () => {
  const sandbox = { TextEncoder };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('clock-faces.js'), sandbox);
  const CF = sandbox.ClockFaces;
  assert.equal(typeof CF.parseFaceText, 'function');
  const ok = CF.parseFaceText(JSON.stringify({ lightsOutFace: 1, name: 'Shared', style: 'neon' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.face.style, 'neon');
  assert.equal(CF.parseFaceText('x'.repeat(8 * 1024 + 1)).error, 'TOO_LARGE');
  // Multi-byte text is measured in UTF-8 bytes, as Buffer.byteLength did.
  assert.equal(CF.parseFaceText('é'.repeat(4097)).error, 'TOO_LARGE');
});

test('phone starters are the desktop starters and are all valid faces', () => {
  const desktop = arrayLiteral(fs.readFileSync(path.join(__dirname, '../renderer-clock-studio.js'), 'utf8'), 'CLOCK_STUDIO_STARTERS');
  const phone = JSON.parse(JSON.stringify(arrayLiteral(read('clock-studio.js'), 'STARTERS')));
  assert.deepEqual(JSON.parse(JSON.stringify(phone)), JSON.parse(JSON.stringify(desktop)));
  for (const starter of phone) {
    const result = clockFaces.validateFace({ lightsOutFace: 1, name: starter.name, ...starter.face });
    assert.equal(result.ok, true, starter.name);
    assert.deepEqual(result.ignored, [], starter.name);
  }
});

test('the phone page has every element Clock Studio uses, and loads the model first', () => {
  const html = read('index.html');
  const script = read('clock-studio.js');
  const ids = new Set([...script.matchAll(/\$\('([a-z0-9-]+)'\)/g)].map(m => m[1]));
  for (const part of ['hour', 'minute', 'second', 'dial', 'markers']) ids.add(`cs-color-${part}`);
  for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), `index.html is missing #${id}`);
  for (const part of ['hour', 'minute', 'second', 'dial', 'markers']) assert.match(html, new RegExp(`class="cs-color-reset" data-part="${part}"`));
  assert.ok(html.indexOf('src="clock-faces.js"') < html.indexOf('src="clock-studio.js"'));
  assert.ok(html.indexOf('src="home.js"') < html.indexOf('src="clock-studio.js"'), 'home.js provides phoneTransferRequest');
  assert.match(html, /<section class="clock-studio" id="clock-studio" role="dialog" aria-modal="true"[^>]*hidden>/);
});

test('phone faces stay appearance only: no network, eval or native timer actions', () => {
  const script = read('clock-studio.js');
  assert.doesNotMatch(script, /\b(fetch|XMLHttpRequest|WebSocket|eval|Function\(|innerHTML)\b/);
  const actions = [...script.matchAll(/(?:native|request)\('([A-Za-z]+)'/g)].map(m => m[1]).sort();
  assert.deepEqual([...new Set(actions)], ['faceCopy', 'faceFileOpen', 'faceFileSave', 'faceShare', 'studioOpen']);
  // Saved faces are re-validated whenever they are read back.
  assert.match(script, /CF\.validateFaceLibrary\(readJson\(KEY_LIBRARY\)\)/);
});
