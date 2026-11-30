'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const vm = require('vm');

function withMockUserData(dir, fn) {
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: { getPath: () => dir, isPackaged: false },
        safeStorage: { isEncryptionAvailable: () => false }
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    return fn();
  } finally {
    Module._load = origLoad;
  }
}

const MAIN_PATH = path.join(__dirname, '..', 'main.js');
const mainSource = fs.readFileSync(MAIN_PATH, 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `expected function ${name} in main.js`);
  let depth = 0;
  let inBody = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') { depth++; inBody = true; }
    else if (ch === '}') {
      depth--;
      if (inBody && depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

function makeNormalize(appSettings = { dryRun: true }) {
  const fnSource = extractFunction(mainSource, 'normalizeTimerOptions');
  const ctx = {
    settingsStore: { getSection: () => appSettings },
    Number,
    Math,
    Boolean
  };
  vm.runInNewContext(`${fnSource}; this.normalize = normalizeTimerOptions;`, ctx);
  return ctx.normalize;
}

test('M9: First Light QA guard protects IPC handlers and post-sunrise cleanup', () => {
  assert.match(mainSource, /ipcMain\.handle\('schedule-wake-alarm'[\s\S]*?if \(firstLightHostIsolated\(\)\) return \{ \.\.\.FIRST_LIGHT_QA_REFUSAL \}/);
  assert.match(mainSource, /ipcMain\.handle\('remove-wake-alarm'[\s\S]*?if \(firstLightHostIsolated\(\)\) return \{ \.\.\.FIRST_LIGHT_QA_REFUSAL \}/);
  assert.match(mainSource, /if \(!firstLightHostIsolated\(\)\) alarm\.removeWakeAlarm\(requestId\)\.catch\(\(\) => \{\}\);/);
});

test('Timer inputs: numeric legacy input and gracePeriod are bounded safely', () => {
  const normalize = makeNormalize({ dryRun: true });
  assert.equal(normalize(NaN).durationSeconds, 60, 'NaN defaults to 60s');
  assert.equal(normalize(Infinity).durationSeconds, 60, 'Infinity defaults to 60s');
  assert.equal(normalize(-5).durationSeconds, 1, 'negative clamps to 1s');
  assert.equal(normalize(100000).durationSeconds, 24 * 60 * 60, 'huge numeric input clamps to 24h');
  assert.equal(normalize(15).durationSeconds, 900, 'normal 15m numeric input stays 900s');

  assert.equal(normalize({ durationSeconds: 600, gracePeriod: -3 }).gracePeriod, 0);
  assert.equal(normalize({ durationSeconds: 600, gracePeriod: 999 }).gracePeriod, 60);
  assert.equal(normalize({ durationSeconds: 600, gracePeriod: 0 }).gracePeriod, 0);
  assert.equal(normalize({ durationSeconds: 600, gracePeriod: 7 }).gracePeriod, 7);
});

test('Quarantine: durableJsonStore preserves corrupt primary and backup bytes before recovery/fallback', () => {
  const durableJsonStore = require('../durableJsonStore');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-quarantine-djs-'));
  try {
    const file = path.join(dir, 'state.json');
    fs.writeFileSync(file, '{corrupt-primary', 'utf8');
    fs.writeFileSync(file + '.bak', JSON.stringify({ ok: true }), 'utf8');

    const recovered = durableJsonStore.safeLoadJson(file);
    assert.equal(recovered.recovered, true);
    assert.deepEqual(recovered.data, { ok: true });
    const quarantined1 = fs.readdirSync(dir).filter(name => name.startsWith('state.json.corrupt-'));
    assert.equal(quarantined1.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, quarantined1[0]), 'utf8'), '{corrupt-primary');

    fs.writeFileSync(file + '.bak', '{corrupt-backup', 'utf8');
    const failed = durableJsonStore.safeLoadJson(file);
    assert.equal(failed.data, null);
    const quarantinedBak = fs.readdirSync(dir).filter(name => name.startsWith('state.json.bak.corrupt-'));
    assert.equal(quarantinedBak.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, quarantinedBak[0]), 'utf8'), '{corrupt-backup');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Quarantine: settings.load preserves corrupt primary settings.json before backup recovery', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-quarantine-settings-'));
  const settingsPath = path.join(dir, 'settings.json');
  try {
    withMockUserData(dir, () => {
      delete require.cache[require.resolve('../settings')];
      const settings = require('../settings');
      settings.save();
      fs.writeFileSync(settingsPath + '.bak', fs.readFileSync(settingsPath, 'utf8'), 'utf8');
      fs.writeFileSync(settingsPath, '{corrupt-settings', 'utf8');

      const loaded = settings.load();
      assert.ok(loaded && loaded.app, 'recovered valid settings from backup');
      const quarantined = fs.readdirSync(dir).filter(name => name.startsWith('settings.json.corrupt-'));
      assert.equal(quarantined.length, 1);
      assert.equal(fs.readFileSync(path.join(dir, quarantined[0]), 'utf8'), '{corrupt-settings');
    });
  } finally {
    delete require.cache[require.resolve('../settings')];
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M7: profiles.import merges existing profiles when merge:true and surfaces write failures', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-import-merge-'));
  try {
    withMockUserData(dir, () => {
      delete require.cache[require.resolve('../profiles')];
      const profiles = require('../profiles');
      profiles.initialize();
      const created = profiles.create({ name: 'Existing Night', action: 'sleep', mode: 'duration', seconds: 1800 });
      assert.equal(created.success, true);

      const incoming = [
        { id: 'imported-1', name: 'Imported Night', action: 'shutdown', mode: 'duration', seconds: 3600 }
      ];
      const merged = profiles.import(JSON.stringify(incoming), { merge: true });
      assert.equal(merged.success, true);
      const all = profiles.getAll();
      assert.ok(all.some(p => p.name === 'Existing Night'), 'existing PC profile is preserved on merge');
      assert.ok(all.some(p => p.name === 'Imported Night'), 'imported profile is added on merge');

      // Simulate write failure by replacing profiles.json with a directory.
      const profilesFile = path.join(dir, 'profiles.json');
      fs.rmSync(profilesFile, { force: true });
      fs.mkdirSync(profilesFile);
      const failed = profiles.import(JSON.stringify(incoming), { merge: true });
      assert.equal(failed.success, false);
      assert.match(failed.error, /Failed to save imported profiles/);
    });
  } finally {
    delete require.cache[require.resolve('../profiles')];
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M7: main import-all-data checks settings, profiles, and streaks write failures', () => {
  const block = mainSource.slice(
    mainSource.indexOf("ipcMain.handle('import-all-data'"),
    mainSource.indexOf("ipcMain.handle('import-all-data'") + 3200
  );
  assert.match(block, /profiles\.import\(JSON\.stringify\(parsed\.profiles\)\)/);
  assert.match(block, /Failed to save imported settings/);
  assert.match(block, /Failed to save imported streaks/);
});
