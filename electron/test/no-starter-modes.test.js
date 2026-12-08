'use strict';
// Screen map follow-up 1: a new install has no starter My Modes (they
// repeated the whole-house Modes), and an existing list is left alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const Module = require('module');
function load(t, dir) {
  const file = path.join(__dirname, '..', 'profiles.js');
  const original = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return { app: { getPath: () => dir } };
    return original.call(this, request, ...rest);
  };
  t.after(() => { Module._load = original; delete require.cache[file]; });
  delete require.cache[file];
  return require(file);
}

test('a fresh profile folder starts with no My Modes', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-nostarter-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profiles = load(t, dir);
  assert.equal(profiles.initialize(), 0);
  assert.deepEqual(profiles.getAll(), []);
});

test('an upgrader keeps the starters already on disk', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-nostarter-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'profiles.json'), JSON.stringify([{ id: 'a1', name: 'Movie Night', action: 'sleep', seconds: 7200 }]));
  const profiles = load(t, dir);
  assert.equal(profiles.initialize(), 1);
  assert.equal(profiles.getAll()[0].name, 'Movie Night');
});
