'use strict';

// Clock Studio v1, step 2: today's app.clock* settings and one saved face
// (app.clockStudioFace) stay in step. The clock* keys are still what the
// renderer reads; the face is the whole look as one validated object.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const Module = require('module');
const faces = require('../clockFaces');

const settingsPath = path.resolve(path.join(__dirname, '..', 'settings.js'));
const origLoad = Module._load;
let tmpDir;
let settings;

function load() {
  delete require.cache[settingsPath];
  Module._load = function (request) {
    if (request === 'electron') {
      return {
        app: { getPath: () => tmpDir },
        safeStorage: { isEncryptionAvailable: () => false, encryptString: t => Buffer.from(t), decryptString: d => d.toString() }
      };
    }
    return origLoad.apply(this, arguments);
  };
  settings = require(settingsPath);
}

function withFile(content, fn) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-face-'));
  try {
    if (content !== undefined) fs.writeFileSync(path.join(tmpDir, 'settings.json'), JSON.stringify(content), 'utf8');
    load();
    fn();
  } finally {
    Module._load = origLoad;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

const fileJson = () => JSON.parse(fs.readFileSync(path.join(tmpDir, 'settings.json'), 'utf8'));

test('a new install has a face built from the default clock settings', () => {
  withFile(undefined, () => {
    const app = settings.getSection('app');
    assert.deepEqual(app.clockStudioFace, faces.faceFromLegacySettings(settings.DEFAULTS.app));
    assert.equal(app.clockStudioFace.style, 'modern');
    assert.equal(app.clockStudioFace.colors.minute, '#9b93d6');
    assert.ok(!('clockStudioFace' in settings.DEFAULTS.app), 'derived, never a fixed default');
  });
});

test('an earlier build\'s file gets a face in memory; loading alone never writes', () => {
  const legacy = { app: { clockStyle: 'neon', clockDial: 'roman', clockHandColor: '#76c9ff', clockSweep: false, clockScale: 1.2, clockShowDate: true } };
  withFile(legacy, () => {
    const face = settings.getSection('app').clockStudioFace;
    assert.equal(face.style, 'neon');
    assert.equal(face.dial, 'roman');
    assert.equal(face.colors.minute, '#9b93d6', 'the old blue default shows as violet');
    assert.equal(face.secondHand.motion, 'tick');
    assert.equal(face.scale, 1.2);
    assert.equal(face.showDate, true);
    assert.deepEqual(fileJson(), legacy, 'file untouched by load');
    assert.equal(settings.getSection('app').clockHandColor, '#76c9ff', 'the stored legacy value is kept as stored');
  });
});

test('a change to a clock setting updates the face and keeps its Studio-only fields', () => {
  const studio = { ...faces.faceFromLegacySettings({}), name: 'Night Owl', license: 'CC0', colors: { hour: '#f2f7f8', minute: '#9b93d6', second: '', dial: '#0b0f14', markers: '#8a96a3' }, dim: { enabled: true, after: '22:30', level: 0.4 } };
  withFile({ app: { clockStudioFace: studio } }, () => {
    settings.updateSection('app', { clockStyle: 'bold', clockHandColor: '#ff8800', clockSecondColor: '#00ff00' });
    const face = settings.getSection('app').clockStudioFace;
    assert.equal(face.style, 'bold');
    assert.equal(face.colors.minute, '#ff8800');
    assert.equal(face.colors.second, '#00ff00');
    assert.equal(face.name, 'Night Owl');
    assert.equal(face.license, 'CC0');
    assert.equal(face.colors.hour, '#f2f7f8');
    assert.equal(face.colors.dial, '#0b0f14');
    assert.deepEqual(face.dim, { enabled: true, after: '22:30', level: 0.4 });
    assert.deepEqual(fileJson().app.clockStudioFace, face, 'saved with the change');
  });
});

test('an unrelated change leaves a saved face exactly as it was', () => {
  const studio = { ...faces.faceFromLegacySettings({ clockStyle: 'minimal' }), name: 'Quiet' };
  withFile({ app: { clockStyle: 'minimal', clockStudioFace: studio } }, () => {
    settings.updateSection('app', { widgetVisible: true });
    assert.deepEqual(settings.getSection('app').clockStudioFace, studio);
    assert.deepEqual(fileJson().app.clockStudioFace, studio);
  });
});

test('if an older build changed the clock keys after a face was saved, the clock keys win', () => {
  // Downgrade, change the style, upgrade: the older build only knew clock*.
  const studio = { ...faces.faceFromLegacySettings({ clockStyle: 'minimal' }), name: 'Quiet' };
  withFile({ app: { clockStyle: 'neon', clockStudioFace: studio } }, () => {
    const face = settings.getSection('app').clockStudioFace;
    assert.equal(face.style, 'neon');
    assert.equal(face.name, 'Quiet', 'face-only fields kept');
  });
});

test('saving a face sets the clock keys the renderer reads', () => {
  withFile(undefined, () => {
    const face = { ...faces.faceFromLegacySettings({}), style: 'classic', dial: 'arabic', colors: { hour: '', minute: '#123456', second: '#abcdef', dial: '', markers: '' }, secondHand: { show: false, motion: 'tick', shape: 'needle' }, showDate: true, scale: 0.9 };
    settings.updateSection('app', { clockStudioFace: face, clockStyle: 'neon' });
    const app = settings.getSection('app');
    assert.deepEqual(app.clockStudioFace, faces.validateFace(face).face);
    assert.equal(app.clockStyle, 'classic', 'the face wins over a clock key in the same patch');
    assert.equal(app.clockDial, 'arabic');
    assert.equal(app.clockHandColor, '#123456');
    assert.equal(app.clockSecondColor, '#abcdef');
    assert.equal(app.clockSeconds, false);
    assert.equal(app.clockSweep, false);
    assert.equal(app.clockShowDate, true);
    assert.equal(app.clockScale, 0.9);
    assert.equal(app.clockFace, settings.DEFAULTS.app.clockFace, 'the ring/analog choice is not part of a face');
  });
});

test('an invalid face in a patch is dropped; the saved face and the other keys stay', () => {
  withFile(undefined, () => {
    const before = settings.getSection('app').clockStudioFace;
    settings.updateSection('app', { clockStudioFace: { name: 'no marker' }, widgetVisible: true });
    const app = settings.getSection('app');
    assert.deepEqual(app.clockStudioFace, before);
    assert.equal(app.widgetVisible, true);
    settings.updateSection('app', { clockStudioFace: 'shutdown' });
    assert.deepEqual(settings.getSection('app').clockStudioFace, before);
  });
});

test('a face is cleaned on the way in: unknown fields never reach the file', () => {
  withFile(undefined, () => {
    settings.updateSection('app', { clockStudioFace: { lightsOutFace: 1, name: 'x', script: 'evil', action: 'shutdown', colors: { hour: 'url(x)' } } });
    const saved = fileJson().app.clockStudioFace;
    assert.deepEqual(Object.keys(saved), Object.keys(faces.DEFAULT_FACE));
    assert.ok(!JSON.stringify(saved).includes('evil'));
    assert.equal(saved.colors.hour, '');
  });
});

test('a corrupt saved face is rebuilt from the clock keys on load', () => {
  withFile({ app: { clockStyle: 'bold', clockStudioFace: { broken: true } } }, () => {
    const face = settings.getSection('app').clockStudioFace;
    assert.equal(face.lightsOutFace, 1);
    assert.equal(face.style, 'bold');
  });
});

test('import: a backup face is validated, an older backup gets one derived', () => {
  withFile(undefined, () => {
    const imported = settings.importableSection('app', { clockStyle: 'minimal', clockStudioFace: { lightsOutFace: 1, name: 'From backup', style: 'neon' } });
    settings.updateSection('app', imported);
    let app = settings.getSection('app');
    assert.equal(app.clockStudioFace.name, 'From backup');
    assert.equal(app.clockStyle, 'neon', 'the face wins over the backup\'s clock key');
    settings.updateSection('app', settings.importableSection('app', { clockStyle: 'classic' }));
    app = settings.getSection('app');
    assert.equal(app.clockStudioFace.style, 'classic');
    assert.equal(app.clockStudioFace.name, 'From backup', 'face-only fields survive an older backup');
  });
});

test('export carries the face (it holds nothing secret)', () => {
  withFile(undefined, () => {
    const { settings: tree } = settings.exportSnapshot();
    assert.deepEqual(tree.app.clockStudioFace, settings.getSection('app').clockStudioFace);
  });
});

test('every local module a shipped file requires is shipped too', () => {
  const root = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const shipped = new Set(pkg.build.files);
  const missing = [];
  for (const file of pkg.build.files) {
    if (!file.endsWith('.js') || file.includes('*')) continue; // package.json always ships (app-source-files.js)
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    const local = [...src.matchAll(/require\(\s*'\.\/([^']+)'\s*\)/g)].map(m => m[1]);
    // settings.js loads clockFaces by absolute path (see its comment).
    for (const m of src.matchAll(/require\(path\.join\(__dirname, '([^']+)'\)\)/g)) local.push(m[1]);
    for (const name of local) {
      const target = name.endsWith('.js') || name.endsWith('.json') ? name : `${name}.js`;
      if (target !== 'package.json' && !shipped.has(target) && ![...shipped].some(p => p.endsWith('/**') && target.startsWith(p.slice(0, -2)))) missing.push(`${file} -> ${target}`);
    }
  }
  assert.deepEqual(missing, [], 'add these to package.json build.files');
});

test('step 3 keys: a file saved before they existed keeps the face\'s colours and shape', () => {
  // A step-2 file: the face holds an hour colour and a shape, but the file has
  // no clockHourColor / clockSecondShape keys yet (defaults fill them on load).
  const face = { ...faces.faceFromLegacySettings({}), colors: { hour: '#f2f7f8', minute: '#9b93d6', second: '', dial: '#0b0f14', markers: '#8a96a3' }, secondHand: { show: true, motion: 'sweep', shape: 'needle' } };
  withFile({ app: { clockStyle: 'modern', clockStudioFace: face } }, () => {
    const app = settings.getSection('app');
    assert.deepEqual(app.clockStudioFace.colors, face.colors);
    assert.equal(app.clockStudioFace.secondHand.shape, 'needle');
    assert.equal(app.clockHourColor, '#f2f7f8', 'the renderer key is filled from the face');
    assert.equal(app.clockDialColor, '#0b0f14');
    assert.equal(app.clockMarkerColor, '#8a96a3');
    assert.equal(app.clockSecondShape, 'needle');
  });
});

test('step 3 keys round-trip through a clock-key change', () => {
  withFile(undefined, () => {
    settings.updateSection('app', { clockHourColor: '#ABCDEF', clockDialColor: '#000000', clockMarkerColor: 'oops', clockSecondShape: 'counterweight' });
    const app = settings.getSection('app');
    assert.equal(app.clockStudioFace.colors.hour, '#abcdef');
    assert.equal(app.clockStudioFace.colors.dial, '#000000');
    assert.equal(app.clockStudioFace.colors.markers, '', 'an invalid colour leaves the face value');
    assert.equal(app.clockStudioFace.secondHand.shape, 'counterweight');
    settings.updateSection('app', { clockSecondShape: 'arrow' });
    assert.equal(settings.getSection('app').clockStudioFace.secondHand.shape, 'counterweight', 'an unknown shape leaves the face value');
  });
});

test('step 4: the saved-face library is validated on save and on load', () => {
  const good = faces.validateFace({ lightsOutFace: 1, name: 'Saved' }).face;
  withFile({ app: { clockFaceLibrary: [{ id: 'ok-1', face: good }, { id: 'Bad Id', face: good }, 'junk'] } }, () => {
    assert.deepEqual(settings.getSection('app').clockFaceLibrary.map(e => e.id), ['ok-1'], 'cleaned on load');
    settings.updateSection('app', { clockFaceLibrary: [{ id: 'two', face: { ...good, name: 'Two', evil: 1 } }, { id: 'two', face: good }] });
    const lib = settings.getSection('app').clockFaceLibrary;
    assert.deepEqual(lib.map(e => e.id), ['two'], 'the array replaces the library; duplicates dropped');
    assert.ok(!('evil' in lib[0].face));
    assert.deepEqual(fileJson().app.clockFaceLibrary, lib);
    settings.updateSection('app', { clockFaceLibrary: 'not a list' });
    assert.deepEqual(settings.getSection('app').clockFaceLibrary, lib, 'a non-list never wipes the saved faces');
    settings.updateSection('app', { clockFaceLibrary: [] });
    assert.deepEqual(settings.getSection('app').clockFaceLibrary, [], 'an empty list deletes them all');
  });
});

test('step 7: the per-mode map replaces whole and is cleaned on load', () => {
  withFile({ app: { clockFaceByMode: { 'quick-sleep': 'a-1', 'Bad Key': 'x' } } }, () => {
    assert.deepEqual(settings.getSection('app').clockFaceByMode, { 'quick-sleep': 'a-1' });
    settings.updateSection('app', { clockFaceByMode: { 'lights-down': 'b-2' } });
    assert.deepEqual(settings.getSection('app').clockFaceByMode, { 'lights-down': 'b-2' }, 'a removed mode does not linger');
    settings.updateSection('app', { clockFaceByMode: 'nope' });
    assert.deepEqual(settings.getSection('app').clockFaceByMode, { 'lights-down': 'b-2' }, 'a malformed value is ignored');
    settings.updateSection('app', { clockFaceByMode: {} });
    assert.deepEqual(settings.getSection('app').clockFaceByMode, {});
  });
});
