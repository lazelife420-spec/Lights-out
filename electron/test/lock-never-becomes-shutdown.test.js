'use strict';
// Permanent regression guard: Lock must never turn into Shutdown.
//
// The bug (fixed in 11.5.0, CP-0337 finding): choosing Lock on Tonight and
// then saving Settings stored an empty ending, because the Settings select
// did not list Lock; main turns an empty ending into 'shutdown'. These tests
// pin every link of that chain so it cannot come back:
//   1. every ending chip on Tonight has an option in the Settings select;
//   2. saving Settings never writes an ending the select does not hold;
//   3. the settings store keeps 'lock' (and every other ending) as saved;
//   4. main passes an explicit 'lock' through unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
const mainSource = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

const ENDINGS = ['shutdown', 'restart', 'sleep', 'hibernate', 'lock', 'logout', 'none'];

function extractFunction(source, name) {
  const header = source.match(new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`));
  if (!header) throw new Error(`function ${name} not found`);
  let i = source.indexOf('{', header.index + header[0].length);
  let depth = 1; i++;
  while (depth > 0 && i < source.length) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    i++;
  }
  return source.slice(header.index, i);
}

function settingsSelectOptions() {
  const at = html.indexOf('id="sel-action"');
  assert.ok(at > 0, 'the Settings ending select (#sel-action) exists');
  const block = html.slice(at, html.indexOf('</select>', at));
  return [...block.matchAll(/<option value="([^"]+)"/g)].map(m => m[1]);
}

test('every ending chip on Tonight is an option in the Settings select', () => {
  const chips = [...new Set([...html.matchAll(/class="action-chip"[^>]*data-action="([a-z]+)"/g)].map(m => m[1]))];
  assert.ok(chips.includes('lock'), 'Tonight offers Lock');
  const options = settingsSelectOptions();
  for (const chip of chips) assert.ok(options.includes(chip), `Settings lists the Tonight ending "${chip}"`);
  for (const ending of ENDINGS) assert.ok(options.includes(ending), `Settings lists "${ending}"`);
});

test('saving Settings never writes an ending the select does not hold (Lock stays Lock)', () => {
  const save = extractFunction(renderer, 'saveSettingsPanel');
  // The guard is the first statement of saveSettingsPanel: run just that line
  // against the cases that broke 11.4.0.
  const guard = save.split('\n').find(line => /state\.action\s*=\s*els\.selAction\.value/.test(line));
  assert.ok(guard, 'saveSettingsPanel reads the ending only through the guard');
  assert.match(guard, /^\s*if \(/, 'the ending is read only when the select holds a listed value');
  const run = (selected, before) => {
    const ctx = vm.createContext({ els: { selAction: { value: selected } }, state: { action: before } });
    vm.runInContext(guard, ctx);
    return ctx.state.action;
  };
  assert.equal(run('', 'lock'), 'lock', 'an empty select value leaves Lock alone (the 11.4.0 bug)');
  assert.equal(run(undefined, 'lock'), 'lock');
  assert.equal(run('bogus', 'lock'), 'lock');
  for (const ending of ENDINGS) assert.equal(run(ending, 'shutdown'), ending, `a listed "${ending}" is saved as itself`);
  assert.doesNotMatch(save, /state\.action\s*=\s*els\.selAction\.value\s*\|\|/, 'no fallback to a default ending on save');
});

test('the settings store keeps Lock (and every ending) exactly as saved, across a reload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-lock-regression-'));
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: { getPath: () => dir, isPackaged: false }, safeStorage: { isEncryptionAvailable: () => false } };
    return original.call(this, request, parent, isMain);
  };
  try {
    for (const ending of ENDINGS) {
      delete require.cache[require.resolve('../settings')];
      let settings = require('../settings');
      settings.load();
      settings.updateSection('app', { action: ending });
      settings.save();
      delete require.cache[require.resolve('../settings')];
      settings = require('../settings');
      settings.load();
      assert.equal(settings.getSection('app').action, ending, `"${ending}" survives save and reload`);
    }
  } finally {
    Module._load = original;
    delete require.cache[require.resolve('../settings')];
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('main passes an explicit Lock through; only a missing ending falls back', () => {
  const ctx = vm.createContext({ settingsStore: { getSection: () => ({ dryRun: true }) } });
  vm.runInContext(`${extractFunction(mainSource, 'normalizeTimerOptions')}\nthis.normalize = normalizeTimerOptions;`, ctx);
  assert.equal(ctx.normalize({ durationSeconds: 60, action: 'lock' }).action, 'lock');
  assert.equal(ctx.normalize({ durationSeconds: 60, action: 'none' }).action, 'none');
  // Documented: an omitted ending still means Shutdown in main, which is why
  // the renderer must never send an empty one (the tests above).
  assert.equal(ctx.normalize({ durationSeconds: 60, action: '' }).action, 'shutdown');
});
