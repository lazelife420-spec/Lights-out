'use strict';
// compare-builds.js: two builds of one commit reproduce only if every artifact and
// every packaged runtime file has the same SHA-256.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { compare, readManifest } = require('../scripts/compare-builds');

const manifest = (overrides = {}) => ({
  schema: 'lights-out.windows-release/v1', version: '11.6.0', sourceCommit: 'a'.repeat(40), trackedSourceDirty: false,
  electronVersion: '43.8.4', packageLockSha256: 'b'.repeat(64),
  artifacts: [{ name: 'Lights-Out-Setup-v11.6.0.exe', bytes: 10, sha256: '1'.repeat(64) }, { name: 'Lights-Out-Portable-v11.6.0-win-x64.zip', bytes: 20, sha256: '2'.repeat(64) }],
  runtime: [{ path: 'Lights Out.exe', bytes: 5, sha256: '3'.repeat(64) }, { path: 'resources/app/native/WindowsSuspend.exe', bytes: 6, sha256: '4'.repeat(64) }],
  ...overrides
});

test('identical manifests reproduce', () => {
  const report = compare(manifest(), manifest());
  assert.equal(report.reproducible, true);
  assert.equal(report.runtimeFilesCompared, 2);
});

test('the report names exactly which runtime files and artifacts differ', () => {
  const b = manifest();
  b.runtime[1] = { ...b.runtime[1], sha256: '5'.repeat(64) };
  b.runtime.push({ path: 'extra.dll', bytes: 1, sha256: '6'.repeat(64) });
  b.artifacts[0] = { ...b.artifacts[0], sha256: '7'.repeat(64) };
  const report = compare(manifest(), b);
  assert.equal(report.reproducible, false);
  assert.deepEqual(report.runtimeFilesDiffer.map(d => [d.path, d.change]), [['extra.dll', 'only-in-b'], ['resources/app/native/WindowsSuspend.exe', 'content']]);
  assert.deepEqual(report.artifactsDiffer.map(d => d.path), ['Lights-Out-Setup-v11.6.0.exe']);
});

test('builds of different commits, lockfiles or a dirty tree never count as reproduced', () => {
  assert.equal(compare(manifest(), manifest({ sourceCommit: 'c'.repeat(40) })).reproducible, false);
  assert.equal(compare(manifest(), manifest({ packageLockSha256: 'd'.repeat(64) })).reproducible, false);
  assert.equal(compare(manifest({ trackedSourceDirty: true }), manifest({ trackedSourceDirty: true })).reproducible, false);
});

test('the command exits 0 when reproducible, 1 when not, and writes a JSON report', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-repro-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [dir, m] of [['a', manifest()], ['b', manifest()], ['c', manifest({ runtime: [] })]]) {
    fs.mkdirSync(path.join(root, dir));
    fs.writeFileSync(path.join(root, dir, 'BUILD-MANIFEST.json'), '\uFEFF' + JSON.stringify(m));
  }
  const script = path.join(__dirname, '..', 'scripts', 'compare-builds.js');
  const same = spawnSync(process.execPath, [script, path.join(root, 'a'), path.join(root, 'b'), '--json', path.join(root, 'r.json')], { encoding: 'utf8' });
  assert.equal(same.status, 0, same.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'r.json'), 'utf8')).reproducible, true);
  const differ = spawnSync(process.execPath, [script, path.join(root, 'a'), path.join(root, 'c')], { encoding: 'utf8' });
  assert.equal(differ.status, 1);
  assert.match(differ.stdout, /only-in-a: Lights Out\.exe/);
  assert.equal(readManifest(path.join(root, 'a', 'BUILD-MANIFEST.json')).version, '11.6.0');
});
