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
// CRLF-safe: the Windows CI checkout converts line endings, and these
// tests match source text across lines.
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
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

test('step 5: night dim runs from its start time until 6:00 AM, appearance only', () => {
  const settingsSrc = read('renderer-settings.js');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(`${extractConst(settingsSrc, 'NIGHT_DIM_END_MINUTES')}\n${extract(settingsSrc, 'nightDimActive')}\nglobalThis.f = nightDimActive;`, sandbox);
  const active = (after, hh, mm, enabled = true) => sandbox.f({ enabled, after, level: 0.4 }, new Date(2026, 10, 28, hh, mm));
  assert.equal(active('22:00', 21, 59), false);
  assert.equal(active('22:00', 22, 0), true);
  assert.equal(active('22:00', 23, 59), true);
  assert.equal(active('22:00', 0, 0), true, 'carries past midnight');
  assert.equal(active('22:00', 5, 59), true);
  assert.equal(active('22:00', 6, 0), false, 'ends at 6:00');
  assert.equal(active('22:00', 12, 0), false);
  assert.equal(active('01:30', 1, 29), false, 'an after-midnight start runs to 6:00 the same morning');
  assert.equal(active('01:30', 3, 0), true);
  assert.equal(active('01:30', 23, 0), false);
  assert.equal(active('06:00', 6, 0), false, 'a 6:00 start is an empty window');
  assert.equal(active('22:00', 23, 0, false), false, 'off when disabled');
  for (const bad of ['', '7:00', '24:00', null, 2200]) assert.equal(active(bad, 23, 0), false);
  assert.equal(sandbox.f(null, new Date()), false);
  // Only the face's opacity changes.
  assert.match(cssSrc, /\.analog-clock\.is-night-dimmed \{ opacity: var\(--clock-dim-level, 0\.45\); \}/);
  assert.doesNotMatch(settingsSrc.slice(settingsSrc.indexOf('function applyNightDim'), settingsSrc.indexOf('function idleClockLook')), /api\.|brightness|setBrightness/);
});

test('step 6: faces cross into main only through validating handlers', () => {
  const main = read('main.js');
  const preload = read('preload.js');
  const block = main.slice(main.indexOf("ipcMain.handle('clock-face-parse'"), main.indexOf("ipcMain.handle('get-companion-status'"));
  assert.match(block, /ipcMain\.handle\('clock-face-parse', \(event, text\) => \{\n {2}if \(typeof text !== 'string'\) return \{ ok: false, error: 'NOT_TEXT' \};\n {2}return clockFaces\.parseFaceText\(text\);/);
  // open: size checked from stat before any read, again on the bytes, strict UTF-8.
  const open = block.slice(block.indexOf("'clock-face-open'"), block.indexOf("'clock-face-export'"));
  assert.ok(open.indexOf('info.size > clockFaces.MAX_IMPORT_BYTES') < open.indexOf('fs.readFileSync'), 'size check before reading');
  assert.match(open, /bytes\.length > clockFaces\.MAX_IMPORT_BYTES/);
  assert.match(open, /new TextDecoder\('utf-8', \{ fatal: true \}\)/);
  assert.match(open, /return clockFaces\.parseFaceText\(text\);/);
  // export: validated first, written only to the path the user chose.
  const exp = block.slice(block.indexOf("'clock-face-export'"));
  assert.ok(exp.indexOf('clockFaces.validateFace(face)') < exp.indexOf('showSaveDialog'));
  assert.match(exp, /writeTmpVerifyRename\(result\.filePath, JSON\.stringify\(checked\.face, null, 2\)\)/);
  // No handler touches timers, power, lights or settings.
  assert.doesNotMatch(block, /startTimer|dispatchPowerAction|settingsStore|smartLights|wizLights/);
  for (const name of ['clockFaceParse', 'clockFaceOpen', 'clockFaceExport']) assert.match(preload, new RegExp(`${name}: `));
});

test('step 6: an opened or pasted face is only a draft until Use this face', () => {
  const adopt = extract(studioSrc, 'studioAdoptOpened');
  assert.match(adopt, /clockStudio\.draft = studioMergeFace\(result\.face\);/);
  assert.doesNotMatch(adopt, /saveAppSettings|studioUse|state\./, 'opening never saves or changes the clock in use');
  assert.match(htmlSrc, /<textarea id="cs-paste-text" rows="3" maxlength="8192" spellcheck="false"><\/textarea>/);
  // Paste uses a text box, not clipboard-read (which the app's permission handler denies).
  assert.doesNotMatch(studioSrc, /clipboard\.readText|clipboard\.read\(/);
});

test('step 6: a face survives export -> parse unchanged (round trip through main)', () => {
  const face = studio.studioMergeFace({ ...studio.CLOCK_STUDIO_STARTERS[4].face, name: 'Round trip', dim: { enabled: true, after: '23:15', level: 0.3 } });
  const checked = faces.validateFace(JSON.parse(JSON.stringify(face)));
  const text = JSON.stringify(checked.face, null, 2);
  const back = faces.parseFaceText(text);
  assert.equal(back.ok, true);
  assert.deepEqual(back.ignored, []);
  assert.deepEqual(back.face, checked.face);
});

test('step 7: the Night Mode -> face map is validated', () => {
  const map = faces.validateFaceByMode({ 'quick-sleep': 'neon-1', 'Bad Key': 'x', 'full-shutdown': 'BAD ID', __proto__: 'x', 'lights-down': 7, constructor: 'ok-id' });
  assert.deepEqual({ ...map }, { 'quick-sleep': 'neon-1', constructor: 'ok-id' });
  assert.equal(Object.getPrototypeOf(map), Object.prototype);
  assert.deepEqual(faces.validateFaceByMode(['x']), {});
  assert.deepEqual(faces.validateFaceByMode(null), {});
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`m-${i}`, 'f']));
  assert.equal(Object.keys(faces.validateFaceByMode(many)).length, faces.MAX_MODE_FACES);
});

test('step 7: the armed Night Mode shows its saved face, else the face in use', () => {
  const sandbox = { state: {} };
  vm.createContext(sandbox);
  vm.runInContext([
    extractConst(studioSrc, 'STUDIO_DEFAULT_FACE'),
    extract(studioSrc, 'studioClone'),
    extract(studioSrc, 'studioMergeFace'),
    extract(studioSrc, 'modeFaceOverride'),
    'globalThis.f = modeFaceOverride;'
  ].join('\n'), sandbox);
  const neon = faces.validateFace({ lightsOutFace: 1, name: 'Neon', style: 'neon' }).face;
  sandbox.state.clockFaceLibrary = [{ id: 'neon-1', face: neon }];
  sandbox.state.clockFaceByMode = { 'quick-sleep': 'neon-1', 'lights-down': 'gone-1' };
  sandbox.state.armedNightMode = null;
  assert.equal(sandbox.f(), null, 'no armed mode');
  sandbox.state.armedNightMode = { nightModeId: 'quick-sleep' };
  assert.equal(sandbox.f().style, 'neon');
  sandbox.state.armedNightMode = { nightModeId: 'lights-down' };
  assert.equal(sandbox.f(), null, 'a deleted face falls back silently');
  sandbox.state.armedNightMode = { nightModeId: 'toString' };
  assert.equal(sandbox.f(), null, 'inherited keys are not links');
  // The idle clock reads the override for its look and dim, and re-applies
  // the look whenever the armed mode changes.
  const renderer = read('renderer.js');
  assert.match(read('renderer-settings.js'), /const modeFace = typeof modeFaceOverride === 'function' \? modeFaceOverride\(\) : null;\n {2}if \(modeFace\) return studioLookFromFace\(modeFace\);/);
  assert.match(renderer, /function idleClockDim\(\) \{\n {2}const modeFace = typeof modeFaceOverride === 'function' \? modeFaceOverride\(\) : null;/);
  assert.match(renderer, /function clearArmedNightMode\(\) \{\n {2}state\.armedNightMode = null;\n[^\n]*\n {2}if \(typeof applyClockStyle === 'function'\) applyClockStyle\(\);/);
  assert.match(extract(renderer, 'armNightMode'), /applyClockStyle\(\)/);
  // Deleting a saved face also drops the Night Mode links to it.
  assert.match(extract(studioSrc, 'studioDelete'), /studioSaveApp\(\{ clockFaceLibrary: library, clockFaceByMode: map \}\)/);
});

test('concentric idle clock syncs dial fill tone and night-dim level to timerDisplay', () => {
  const settingsSrc = read('renderer-settings.js');
  const makeEl = () => {
    const props = new Map();
    const classes = new Set();
    return {
      dataset: {},
      classList: {
        toggle: (k, on) => (on ? classes.add(k) : classes.delete(k)),
        add: (...k) => k.forEach(x => classes.add(x)),
        remove: (...k) => k.forEach(x => classes.delete(x)),
        has: k => classes.has(k)
      },
      style: {
        setProperty: (k, v) => props.set(k, v),
        removeProperty: k => props.delete(k),
        getPropertyValue: k => props.get(k) || ''
      }
    };
  };
  const analogClock = makeEl();
  const timerDisplay = makeEl();
  const bodyEl = makeEl();
  const sandbox = {
    els: { analogClock, timerDisplay },
    state: { clockStyle: 'modern', clockDial: 'bars', clockDialColor: '#f4efe6', clockScale: 1, clockSeconds: true },
    document: { body: bodyEl, getElementById: () => null },
    clamp: (n, lo, hi) => Math.min(hi, Math.max(lo, n)),
    resolveClockDial: () => sandbox.state.clockDial,
    buildAnalogTicks: () => {},
    buildAnalogNumerals: () => {},
    buildAnalogArabic: () => {},
    modeFaceOverride: () => null,
    CLOCK_STYLES: ['modern', 'classic', 'bold', 'minimal', 'neon'],
    CLOCK_SECOND_SHAPES: ['needle', 'lollipop', 'counterweight', 'none'],
    CLOCK_PART_COLORS: [
      { key: 'clockHourColor', lookKey: 'hourColor', cssVar: '--clock-hour-color', className: 'has-hour-color', input: 'x', reset: 'y', hint: 'z', setText: '', unsetText: '' },
      { key: 'clockDialColor', lookKey: 'dialColor', cssVar: '--clock-dial-color', className: 'has-dial-color', input: 'x', reset: 'y', hint: 'z', setText: '', unsetText: '' },
      { key: 'clockMarkerColor', lookKey: 'markerColor', cssVar: '--clock-marker-color', className: 'has-marker-color', input: 'x', reset: 'y', hint: 'z', setText: '', unsetText: '' }
    ]
  };
  vm.createContext(sandbox);
  vm.runInContext([
    extractConst(settingsSrc, 'NIGHT_DIM_END_MINUTES'),
    extract(settingsSrc, 'normalizeHexColor'),
    extract(settingsSrc, 'hexContrast'),
    extract(settingsSrc, 'effectiveClockHandColor'),
    extract(settingsSrc, 'sanitizeClockSecondColor'),
    extract(settingsSrc, 'sanitizeClockSecondShape'),
    extract(settingsSrc, 'applyFaceLook'),
    extract(settingsSrc, 'nightDimActive'),
    extract(settingsSrc, 'applyNightDim'),
    extract(settingsSrc, 'idleClockLook'),
    extract(settingsSrc, 'applyClockStyle'),
    'globalThis.runStyle = applyClockStyle; globalThis.runDim = applyNightDim;'
  ].join('\n'), sandbox);

  sandbox.runStyle();
  assert.equal(timerDisplay.style.getPropertyValue('--clock-dial-color'), '#f4efe6');
  assert.equal(timerDisplay.dataset.dialTone, 'light');

  sandbox.state.clockDialColor = '#14110d';
  sandbox.runStyle();
  assert.equal(timerDisplay.style.getPropertyValue('--clock-dial-color'), '#14110d');
  assert.equal(timerDisplay.dataset.dialTone, 'dark');

  sandbox.state.clockDialColor = '';
  sandbox.runStyle();
  assert.equal(timerDisplay.style.getPropertyValue('--clock-dial-color'), '');
  assert.equal('dialTone' in timerDisplay.dataset, false);

  sandbox.runDim(analogClock, { enabled: true, after: '22:00', level: 0.35 }, new Date(2026, 10, 28, 23, 0));
  assert.equal(analogClock.style.getPropertyValue('--clock-dim-level'), '0.35');
  assert.equal(timerDisplay.style.getPropertyValue('--clock-dim-level'), '0.35');

  sandbox.runDim(analogClock, { enabled: false, after: '22:00', level: 0.35 }, new Date(2026, 10, 28, 23, 0));
  assert.equal(timerDisplay.style.getPropertyValue('--clock-dim-level'), '');
});

// -- Production pass (2026-12-08) -------------------------------------------

test('Open Clock Studio is reachable while the countdown ring is the clock face', () => {
  const group = htmlSrc.indexOf('<div id="clock-style-group">');
  const button = htmlSrc.indexOf('id="btn-open-clock-studio"');
  assert.ok(group > 0 && button > 0);
  assert.ok(button < group, 'the Studio button sits outside the analog-only group, which is hidden for the ring');
  // Using a face switches the Timer page to the style picked under Show as
  // (v11.8: Analog or Hybrid), so the face always shows.
  const use = extract(studioSrc, 'studioUse');
  assert.match(use, /const target = clockStudio\.showAs === 'hybrid' \? 'hybrid' : 'analog';/);
  assert.match(use, /const switchToAnalog = state\.clockFace !== target;/);
  assert.match(use, /switchToAnalog \? \{ clockFace: target, clockHybrid: target === 'hybrid' \} : \{\}/);
  assert.match(use, /state\.clockFace = target;/);
});

test('the preview stays in view: the two columns scroll on their own', () => {
  assert.match(cssSrc, /\.clock-studio \.cs-body \{[^}]*grid-template-rows: minmax\(0, 1fr\);[^}]*overflow: hidden;/);
  assert.match(cssSrc, /\.clock-studio \.cs-stage,\n\.clock-studio \.cs-controls \{ min-height: 0; overflow-y: auto;/);
});

test('colour reset buttons share one label and say what they reset to', () => {
  const resets = htmlSrc.match(/<button[^>]*class="btn-secondary btn-sm cs-color-reset"[^>]*>[^<]*<\/button>/g) || [];
  assert.equal(resets.length, 5);
  for (const button of resets) {
    assert.match(button, />Reset<\/button>$/);
    assert.match(button, /aria-label="Reset the [a-z ]+ colour to [a-z ]+"/);
  }
});

function loadStudioSession(library) {
  const nodes = {};
  const footer = { classes: new Set(), classList: { add: c => footer.classes.add(c), remove: c => footer.classes.delete(c) } };
  const el = id => {
    if (!nodes[id]) {
      const classes = new Set();
      nodes[id] = {
        id, hidden: id === 'cs-discard', focused: 0,
        classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
        focus() { this.focused++; },
        closest: () => footer
      };
    }
    return nodes[id];
  };
  const code = [
    extractConst(studioSrc, 'STUDIO_DEFAULT_FACE'),
    extract(studioSrc, 'studioClone'),
    extract(studioSrc, 'studioMergeFace'),
    extract(studioSrc, 'studioFaceKey'),
    extract(studioSrc, 'studioMarkClean'),
    extract(studioSrc, 'studioIsDirty'),
    extract(studioSrc, 'studioEditingEntry'),
    extract(studioSrc, 'studioShowDiscard'),
    extract(studioSrc, 'studioHideDiscard'),
    extract(studioSrc, 'closeClockStudio'),
    'globalThis.api = { closeClockStudio, studioMarkClean, studioIsDirty, studioEditingEntry };'
  ].join('\n');
  const clockStudio = { draft: null, tick: null, opener: null, deleteArmed: '', editingId: '', baseline: '' };
  const sandbox = { studioEl: el, clockStudio, state: { clockFaceLibrary: library }, clearInterval: () => {}, document: {} };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  el('clock-studio').classList.add('active');
  return { api: sandbox.api, clockStudio, el, footer };
}

test('closing with unsaved edits asks first; Keep editing and Discard both work', () => {
  const s = loadStudioSession([]);
  s.clockStudio.draft = { name: 'My face' };
  s.api.studioMarkClean();
  assert.equal(s.api.studioIsDirty(), false);
  // No edits: closes at once.
  assert.equal(s.api.closeClockStudio(), true);
  assert.equal(s.el('clock-studio').classList.contains('active'), false);

  s.el('clock-studio').classList.add('active');
  s.clockStudio.draft.style = 'bold';
  assert.equal(s.api.studioIsDirty(), true);
  assert.equal(s.api.closeClockStudio(), false, 'asks instead of closing');
  assert.equal(s.el('cs-discard').hidden, false);
  assert.ok(s.footer.classes.has('is-confirming'));
  assert.equal(s.el('clock-studio').classList.contains('active'), true);
  // A second Escape/× means keep editing.
  assert.equal(s.api.closeClockStudio(), false);
  assert.equal(s.el('cs-discard').hidden, true);
  assert.equal(s.el('clock-studio').classList.contains('active'), true);
  // Close without saving.
  assert.equal(s.api.closeClockStudio({ discard: true }), true);
  assert.equal(s.el('clock-studio').classList.contains('active'), false);
  assert.equal(s.el('cs-discard').hidden, true);
});

test('Save changes targets the saved face the draft was opened from, and only while it exists', () => {
  const library = [{ id: 'calm-ab12', face: { name: 'Calm' } }];
  const s = loadStudioSession(library);
  assert.equal(s.api.studioEditingEntry(), null);
  s.clockStudio.editingId = 'calm-ab12';
  assert.equal(s.api.studioEditingEntry().face.name, 'Calm');
  s.clockStudio.editingId = 'gone-0000';
  assert.equal(s.api.studioEditingEntry(), null);
  const save = extract(studioSrc, 'studioSaveChanges');
  assert.match(save, /item && item\.id === entry\.id \? \{ id: entry\.id, face \} : item/);
  assert.match(htmlSrc, /<button type="button" class="btn-secondary" id="cs-save" hidden>Save changes<\/button>/);
  // Starters, opened files and Revert leave nothing to save over.
  assert.match(studioSrc, /clockStudio\.draft = studioMergeFace\(\{ \.\.\.starter\.face, name: starter\.name \}\);\n\s+clockStudio\.editingId = '';/);
  assert.match(studioSrc, /clockStudio\.draft = studioMergeFace\(result\.face\);\n\s+clockStudio\.editingId = '';/);
});
