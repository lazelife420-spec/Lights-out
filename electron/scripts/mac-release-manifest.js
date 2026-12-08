'use strict';
// Hashes and a build manifest for the macOS build (package-native-macos.sh).
// The disk image hash proves the download; the app tree hash proves the
// installed app: hash every file in "Lights Out.app" (sorted relative paths,
// symlinks by their target text) so anyone can recompute it from
// /Applications/Lights Out.app with `node scripts/mac-release-manifest.js --tree <app>`.
// No claim here depends on Apple: the signature is ad-hoc and nothing is notarized.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const sha256File = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// One line per entry: "<sha256>  <relative path>" (or "link -> target"), then
// the hash of those lines. Extended attributes (such as the quarantine flag a
// download gets) are not file contents, so copying the app out of the disk
// image leaves the tree hash unchanged.
function appTreeLines(appPath) {
  const lines = [];
  const walk = dir => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const rel = path.relative(appPath, full).split(path.sep).join('/');
      const info = fs.lstatSync(full);
      if (info.isSymbolicLink()) lines.push(`link  ${rel} -> ${fs.readlinkSync(full)}`);
      else if (info.isDirectory()) walk(full);
      else if (info.isFile()) lines.push(`${sha256File(full)}  ${rel}`);
    }
  };
  walk(appPath);
  return lines;
}

// The tree is hashed as shipped, ad-hoc signature included. Re-signing the
// app on your own Mac changes it, so check before you do that.
function appTreeSha256(appPath) {
  return crypto.createHash('sha256').update(appTreeLines(appPath).join('\n') + '\n').digest('hex');
}

function git(...args) {
  try { return execFileSync('git', args, { cwd: path.join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
}

function writeManifest(outputRoot, version, arch) {
  const app = path.join(outputRoot, `mac-${arch}`, 'Lights Out.app');
  if (!fs.existsSync(app)) throw new Error(`App bundle missing: ${app}`);
  const files = fs.readdirSync(outputRoot).filter(name => /^Lights-Out-v\d+\.\d+\.\d+-mac-(arm64|x64)\.dmg$/.test(name)).sort();
  const artifacts = files.map(name => {
    const full = path.join(outputRoot, name);
    return { filename: name, sha256: sha256File(full), sizeBytes: fs.statSync(full).size, platform: 'macOS', distType: 'macOS DMG (ad-hoc signed, not notarized)' };
  });
  const tree = appTreeSha256(app);
  const electronVersion = require('../node_modules/electron/package.json').version;
  const manifest = {
    schema: 'lights-out.mac-build/v1',
    product: 'Lights Out',
    version,
    arch,
    sourceCommit: git('rev-parse', 'HEAD'),
    sourceTreeClean: git('status', '--porcelain', '--', '.') === '',
    electronVersion,
    signing: { kind: 'ad-hoc', developerId: null, notarized: false,
      note: 'No Apple Developer ID. Gatekeeper warns on first open; verify the SHA-256 below instead.' },
    appTreeSha256: tree,
    artifacts
  };
  fs.writeFileSync(path.join(outputRoot, 'BUILD-MANIFEST-mac.json'), JSON.stringify(manifest, null, 2) + '\n');
  // shasum -a 256 -c SHA256SUMS-mac.txt checks the disk images; the app tree
  // hash has its own file because it is not the hash of a single file.
  fs.writeFileSync(path.join(outputRoot, 'SHA256SUMS-mac.txt'), artifacts.map(a => `${a.sha256}  ${a.filename}\n`).join(''));
  fs.writeFileSync(path.join(outputRoot, 'APP-TREE-SHA256-mac.txt'), `${tree}  Lights Out.app (${version}, ${arch})\n`);
  return manifest;
}

if (require.main === module) {
  const [first, second, third] = process.argv.slice(2);
  if (first === '--tree' && second) console.log(appTreeSha256(path.resolve(second)));
  else if (first && second && third) writeManifest(path.resolve(first), second, third);
  else {
    console.error('Usage: node scripts/mac-release-manifest.js <outputRoot> <version> <arm64|x64>\n       node scripts/mac-release-manifest.js --tree "/Applications/Lights Out.app"');
    process.exit(1);
  }
}

module.exports = { appTreeLines, appTreeSha256, writeManifest };
