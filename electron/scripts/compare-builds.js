'use strict';
// Reproducibility check: compares two independent builds of the same commit.
//
//   node scripts/compare-builds.js <build A dir> <build B dir> [--json <report>]
//
// Each directory holds a BUILD-MANIFEST.json written by release-artifacts.js
// (the files themselves are not needed). The builds reproduce when they name
// the same source commit and lockfile and every artifact and every packaged
// runtime file has the same SHA-256. Anyone can rebuild a tagged commit and
// compare their manifest with the one attached to the GitHub release.

const fs = require('node:fs');
const path = require('node:path');

function readManifest(dir) {
  const file = fs.statSync(dir).isDirectory() ? path.join(dir, 'BUILD-MANIFEST.json') : dir;
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(manifest.artifacts) || !Array.isArray(manifest.runtime)) throw new Error(`${file} is not a Lights Out build manifest`);
  return manifest;
}

function diffEntries(a, b, key, hash = 'sha256') {
  const left = new Map(a.map(entry => [entry[key], entry]));
  const right = new Map(b.map(entry => [entry[key], entry]));
  const differs = [];
  for (const name of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const x = left.get(name);
    const y = right.get(name);
    if (!x) differs.push({ path: name, change: 'only-in-b' });
    else if (!y) differs.push({ path: name, change: 'only-in-a' });
    else if (x[hash] !== y[hash]) differs.push({ path: name, change: 'content', a: x[hash], b: y[hash], bytesA: x.bytes, bytesB: y.bytes });
  }
  return differs;
}

function compare(a, b) {
  const inputs = [];
  for (const field of ['version', 'sourceCommit', 'electronVersion', 'packageLockSha256']) {
    if (a[field] !== b[field]) inputs.push({ field, a: a[field], b: b[field] });
  }
  if (a.trackedSourceDirty || b.trackedSourceDirty) inputs.push({ field: 'trackedSourceDirty', a: a.trackedSourceDirty, b: b.trackedSourceDirty });
  const artifacts = diffEntries(a.artifacts, b.artifacts, 'name');
  const runtime = diffEntries(a.runtime, b.runtime, 'path');
  return {
    schema: 'lights-out.reproducibility/v1',
    reproducible: inputs.length === 0 && artifacts.length === 0 && runtime.length === 0,
    version: a.version, sourceCommit: a.sourceCommit,
    inputsDiffer: inputs, artifactsDiffer: artifacts, runtimeFilesDiffer: runtime,
    runtimeFilesCompared: new Set([...a.runtime, ...b.runtime].map(entry => entry.path)).size
  };
}

if (require.main === module) {
  const [dirA, dirB] = process.argv.slice(2);
  try {
    if (!dirA || !dirB) throw new Error('Usage: compare-builds.js BUILD_A BUILD_B [--json REPORT]');
    const report = compare(readManifest(path.resolve(dirA)), readManifest(path.resolve(dirB)));
    const at = process.argv.indexOf('--json');
    if (at > 0 && process.argv[at + 1]) fs.writeFileSync(path.resolve(process.argv[at + 1]), JSON.stringify(report, null, 2) + '\n');
    for (const item of report.inputsDiffer) console.log(`input differs: ${item.field} (${item.a} vs ${item.b})`);
    for (const item of [...report.artifactsDiffer, ...report.runtimeFilesDiffer]) console.log(`${item.change}: ${item.path}`);
    console.log(report.reproducible
      ? `Reproducible: v${report.version} at ${report.sourceCommit}, ${report.runtimeFilesCompared} runtime files and both artifacts identical.`
      : `Not reproducible: ${report.inputsDiffer.length} input, ${report.artifactsDiffer.length} artifact and ${report.runtimeFilesDiffer.length} runtime file difference(s).`);
    process.exit(report.reproducible ? 0 : 1);
  } catch (error) {
    console.error(`Build comparison failed: ${error.message}`);
    process.exit(2);
  }
}

module.exports = { compare, readManifest };
