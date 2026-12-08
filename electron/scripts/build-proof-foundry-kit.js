'use strict';

// Build the Proof Foundry upload kit for one Lights Out release.
//
//   node scripts/build-proof-foundry-kit.js [--release-dir <dir>] [--out <dir>]
//        [--download-base github|<https://downloads.theprooffoundry.com/...>/]
//        [--published-at YYYY-MM-DD] [--with-binaries]
//        [--receipt <exported Reality Gate receipt.json>] [--receipt-id <uuid>]
//
// --release-dir holds BUILD-MANIFEST.json and SHA256SUMS.txt (and, for
// --with-binaries, the installer and portable ZIP). Default: ../dist-native.
// When it also holds SHA256SUMS.txt.sig (release-signing/README.md), the
// signature must verify against the pinned owner key; it and the public key go
// into the kit.
// --receipt is a Reality Gate receipt for this release, exported as JSON. It
// must name this release's source commit and both artifact SHA-256 values; it
// is published unchanged under site/truth/receipts/ and linked from the record.
// For the public kit, use the files attached to the published GitHub release
// (CI builds them; a local build of the same commit has different hashes).
//
// Output (default ../dist-proof-foundry/lights-out-v<version>/):
//   site/lights-out/...                 -> https://theprooffoundry.com/lights-out/
//   site/truth/products/lights-out.json -> https://theprooffoundry.com/truth/products/lights-out.json
//   downloads/...                       -> the download host (only with --with-binaries)
//   UPLOAD.md, KIT-MANIFEST.json, and Lights-Out-ProofFoundry-site-v<version>.zip
//
// The kit is a folder to upload by hand. This script never uploads anything.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const policy = require('../updaterPolicy');
const { VARIANT_WIDTHS, variantName } = require('./product-image-variants');
const releaseSignature = require('./release-signature');

const ROOT = path.resolve(__dirname, '..', '..');
const DOCS = path.join(ROOT, 'docs');
const REPO_URL = 'https://github.com/lazelife420-spec/Lights-out';
// Everything under docs/assets the page uses (og:image is an absolute URL, so the
// social card is listed explicitly; src/href assets are also checked below).
const SITE_ASSETS = ['icon-512.png', 'brand/lights-out-wordmark.svg', 'brand/lights-out-icon.svg', 'brand/lights-out-social-card.png'];
const PRODUCT_SHOTS = ['tonight', 'running', 'lights', 'light-rules', 'night-modes', 'schedule', 'proof'];

function arg(name, fallback = null) {
  const at = process.argv.indexOf(name);
  return at > 0 && process.argv[at + 1] && !process.argv[at + 1].startsWith('--') ? process.argv[at + 1] : fallback;
}

// Every relative assets/ path in src, href and each srcset candidate.
function referencedAssets(page) {
  const refs = [];
  for (const m of page.matchAll(/\b(src|href|srcset)="([^"]+)"/g)) {
    const urls = m[1] === 'srcset' ? m[2].split(',').map(part => part.trim().split(/\s+/)[0]) : [m[2]];
    refs.push(...urls.filter(url => url.startsWith('assets/')));
  }
  return [...new Set(refs)];
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function readRelease(releaseDir, version) {
  const manifestPath = path.join(releaseDir, 'BUILD-MANIFEST.json');
  const sumsPath = path.join(releaseDir, 'SHA256SUMS.txt');
  if (!fs.existsSync(manifestPath) || !fs.existsSync(sumsPath)) throw new Error(`BUILD-MANIFEST.json and SHA256SUMS.txt are required in ${releaseDir}`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.version !== version) throw new Error(`Release is v${manifest.version} but package.json is v${version}`);
  const sums = new Map(fs.readFileSync(sumsPath, 'utf8').split(/\r?\n/).filter(Boolean).map(line => {
    const [hash, name] = line.trim().split(/\s+\*?/);
    return [name, hash.toLowerCase()];
  }));
  const setupName = `Lights-Out-Setup-v${version}.exe`;
  const portableName = policy.portableNameFor(version);
  const artifact = name => {
    const entry = (manifest.artifacts || []).find(a => a.name === name);
    if (!entry) throw new Error(`BUILD-MANIFEST.json has no ${name}`);
    if (sums.get(name) !== String(entry.sha256).toLowerCase()) throw new Error(`SHA256SUMS.txt disagrees with BUILD-MANIFEST.json for ${name}`);
    return { name, sha256: entry.sha256.toLowerCase(), bytes: entry.bytes };
  };
  return { manifest, setup: artifact(setupName), portable: artifact(portableName), sumsPath, manifestPath };
}

function downloadBase(option, version) {
  if (!option || option === 'github') return `${REPO_URL}/releases/download/v${version}/`;
  const base = option.endsWith('/') ? option : option + '/';
  if (!policy.isValidDownloadUrl(base + 'x')) throw new Error(`--download-base must be https://${policy.DOWNLOAD_HOST}/... (got ${option})`);
  return base;
}

function fillPage(html, release, base, version) {
  const fills = {
    'version-label': `v${version}`,
    'setup-name': release.setup.name,
    'portable-name': release.portable.name,
    'sha256-setup': release.setup.sha256,
    'sha256-portable': release.portable.sha256
  };
  const hrefs = {
    setup: base + release.setup.name,
    portable: base + release.portable.name,
    release: `${REPO_URL}/releases/tag/v${version}`,
    changelog: `${REPO_URL}/blob/v${version}/CHANGELOG.md`
  };
  // Content only a source candidate shows (data-candidate) has no place on
  // the page of a published release.
  let out = html.replace(/[ \t]*<(script|div)\b[^>]*\bdata-candidate\b[^>]*>[\s\S]*?<\/\1>[ \t]*\r?\n?/g, '');
  out = out.replace(/(<([a-z0-9]+)\b[^>]*\bdata-fill="([a-z0-9-]+)"[^>]*>)([\s\S]*?)(<\/\2>)/g, (whole, open, tag, key, inner, close) => {
    if (!(key in fills)) throw new Error(`Unknown data-fill "${key}"`);
    return open + escapeHtml(fills[key]) + close;
  });
  // data-href and href may come in either order in the tag.
  out = out.replace(/<a\b[^>]*\bdata-href="[^"]*"[^>]*>/g, tag => {
    const key = tag.match(/\bdata-href="([a-z-]+)"/)?.[1];
    if (!key || !(key in hrefs)) throw new Error(`Unknown data-href "${key}"`);
    if (!/\shref="[^"]*"/.test(tag)) throw new Error(`data-href "${key}" has no href`);
    return tag.replace(/(\shref=")[^"]*(")/, `$1${escapeHtml(hrefs[key])}$2`);
  });
  out = out.replace(/("softwareVersion": ")[^"]*(")/, `$1${version}$2`);
  out = out.replace(/("downloadUrl": ")[^"]*(")/, `$1${base + release.portable.name}$2`);
  if (out.includes('Listed in SHA256SUMS.txt on the release page')) throw new Error('A checksum placeholder was not filled');
  if (/\bdata-candidate\b/.test(out.replace(/<!--[\s\S]*?-->/g, ''))) throw new Error('Candidate-only content was left on the page');
  const stale = [...out.matchAll(/Lights-Out-(?:Setup|Portable)-v(\d+\.\d+\.\d+)/g)].map(m => m[1]).filter(v => v !== version);
  if (stale.length) throw new Error(`The page still names another release's files (v${[...new Set(stale)].join(', v')})`);
  return out;
}

function truthRecord(release, base, version, { publishedAt, verification }) {
  const sumsUrl = base + 'SHA256SUMS.txt';
  const artifact = (a, distType) => ({
    filename: a.name, sizeBytes: a.bytes, sha256: a.sha256, downloadUrl: base + a.name, sha256Url: sumsUrl,
    signingStatus: 'UNSIGNED', platform: 'Windows', distType
  });
  return {
    schemaVersion: 1,
    id: 'lights-out',
    name: 'Lights Out',
    state: 'available',
    status: 'PUBLIC_RELEASE',
    version,
    platforms: ['Windows'],
    packageId: null,
    pageUrl: '/lights-out/',
    truthUrl: '/truth/products/lights-out.json',
    release: {
      releaseStatus: 'PUBLIC_RELEASE',
      publicVersion: version,
      candidateVersion: null,
      publishedAt,
      sourceCommit: release.manifest.sourceCommit,
      withdrawnVersion: null,
      withdrawalReason: null
    },
    download: {
      available: true,
      url: base + release.portable.name,
      sha256: release.portable.sha256,
      sha256Url: sumsUrl,
      label: `Download Lights Out v${version}`
    },
    artifacts: [
      artifact(release.portable, 'Portable ZIP (unsigned)'),
      artifact(release.setup, 'Windows installer EXE (unsigned)')
    ],
    verification,
    evidence: [
      { label: `v${version} release notes`, url: `${REPO_URL}/releases/tag/v${version}` },
      { label: `v${version} changelog`, url: `${REPO_URL}/blob/v${version}/CHANGELOG.md` },
      { label: `v${version} qualification evidence and limits`, url: `${REPO_URL}/blob/v${version}/docs/RELEASE_QUALIFICATION_${version}.md` }
    ]
  };
}

const RECEIPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A receipt binds to this release only if it names the exact source commit and
// both artifact hashes. The check reads the receipt as text so it holds for any
// receipt layout; the receipt's own signature is checked by Reality Gate
// (rg_receipt_verify), not here.
function readReceipt(file, release, idOption) {
  const text = fs.readFileSync(file, 'utf8');
  let parsed;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error(`Receipt ${file} is not JSON`); }
  const id = String(idOption || parsed.receipt_id || parsed.receiptId || (parsed.evidence && parsed.evidence.receipt_id) || '').toLowerCase();
  if (!RECEIPT_ID.test(id)) throw new Error('Receipt id not found; pass --receipt-id <uuid>');
  const lower = text.toLowerCase();
  const missing = [['source commit', release.manifest.sourceCommit], [release.setup.name, release.setup.sha256], [release.portable.name, release.portable.sha256]]
    .filter(([, value]) => !lower.includes(String(value).toLowerCase())).map(([label]) => label);
  if (missing.length) throw new Error(`Receipt ${id} does not bind this release: it does not name the ${missing.join(', ')}`);
  return { id, text };
}

// The pinned owner key, or null while allowed_signers holds only comments.
function pinnedSigners(file = releaseSignature.DEFAULT_SIGNERS) {
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  return releaseSignature.parseAllowedSigners(text).length ? text : null;
}

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  }).sort();
}

function build({ releaseDir, outRoot, downloadOption, publishedAt, withBinaries, zip = true, receiptPath = null, receiptId = null, signersPath = releaseSignature.DEFAULT_SIGNERS }) {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const version = pkg.version;
  const release = readRelease(releaseDir, version);
  const base = downloadBase(downloadOption, version);
  const kit = path.join(outRoot, `lights-out-v${version}`);
  fs.rmSync(kit, { recursive: true, force: true });

  // 1. Product page and its assets.
  const page = fillPage(fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8'), release, base, version);
  fs.mkdirSync(path.join(kit, 'site', 'lights-out'), { recursive: true });
  fs.writeFileSync(path.join(kit, 'site', 'lights-out', 'index.html'), page);
  for (const asset of SITE_ASSETS) copy(path.join(DOCS, 'assets', asset), path.join(kit, 'site', 'lights-out', 'assets', asset));
  for (const shot of PRODUCT_SHOTS) {
    const files = [`${shot}.webp`, `${shot}.png`, ...VARIANT_WIDTHS.map(width => variantName(shot, width))];
    for (const file of files) copy(path.join(DOCS, 'assets', 'product', file), path.join(kit, 'site', 'lights-out', 'assets', 'product', file));
  }
  const missing = referencedAssets(page).filter(rel => !fs.existsSync(path.join(kit, 'site', 'lights-out', rel)));
  if (missing.length) throw new Error(`Page references missing assets: ${missing.join(', ')}`);

  // 2. Binaries for the download host (optional).
  const verifiedLocally = [];
  if (withBinaries) {
    for (const a of [release.setup, release.portable]) {
      const from = path.join(releaseDir, a.name);
      if (!fs.existsSync(from)) throw new Error(`--with-binaries needs ${a.name} in ${releaseDir}`);
      if (sha256File(from) !== a.sha256) throw new Error(`${a.name} does not match its published SHA-256`);
      copy(from, path.join(kit, 'downloads', a.name));
      verifiedLocally.push(a.name);
    }
    copy(release.sumsPath, path.join(kit, 'downloads', 'SHA256SUMS.txt'));
  }

  // 2b. Owner signature over SHA256SUMS.txt, when the release has one.
  const signed = releaseSignature.verifyDirectory(releaseDir, { signers: signersPath });
  const signers = pinnedSigners(signersPath);
  if (signed.status === 'verified') {
    if (withBinaries) copy(path.join(releaseDir, releaseSignature.SIG), path.join(kit, 'downloads', releaseSignature.SIG));
  }
  if (signers) {
    fs.mkdirSync(path.join(kit, 'site', 'lights-out'), { recursive: true });
    fs.writeFileSync(path.join(kit, 'site', 'lights-out', 'allowed_signers'), signers);
  }

  // 2c. Reality Gate receipt for this release, published unchanged.
  const receipt = receiptPath ? readReceipt(receiptPath, release, receiptId) : null;
  const receiptRel = receipt ? `truth/receipts/lights-out/v${version}/${receipt.id}.json` : null;
  if (receipt) {
    fs.mkdirSync(path.dirname(path.join(kit, 'site', receiptRel)), { recursive: true });
    fs.writeFileSync(path.join(kit, 'site', receiptRel), receipt.text);
  }

  // 3. Machine truth record the in-app updater reads.
  const today = new Date().toISOString().slice(0, 10);
  const truth = truthRecord(release, base, version, {
    publishedAt: publishedAt || today,
    verification: {
      status: verifiedLocally.length ? 'VERIFIED' : 'HASHES_FROM_RELEASE_MANIFEST',
      checkedAt: today,
      verificationType: ['ARTIFACT_HASH_PUBLISHED', ...(verifiedLocally.length ? ['ARTIFACT_HASH_VERIFIED'] : []), ...(receipt ? ['REALITY_GATE'] : [])],
      receiptId: receipt ? receipt.id : null,
      receiptUrl: receipt ? `https://theprooffoundry.com/${receiptRel}` : null,
      // Who published the checksums, proved by the owner's own key; not Authenticode.
      checksumSignature: signed.status === 'verified'
        ? { status: 'OWNER_SIGNED', fingerprint: signed.fingerprint, signatureUrl: base + releaseSignature.SIG, publicKeyUrl: 'https://theprooffoundry.com/lights-out/allowed_signers' }
        : { status: 'NOT_SIGNED' }
    }
  });
  fs.mkdirSync(path.join(kit, 'site', 'truth', 'products'), { recursive: true });
  fs.writeFileSync(path.join(kit, 'site', 'truth', 'products', 'lights-out.json'), JSON.stringify(truth, null, 2) + '\n');

  // What a client one release older would conclude from this record.
  const previous = `${version.split('.')[0]}.${Math.max(0, Number(version.split('.')[1]) - 1)}.0`;
  const updaterView = policy.resolveTruth(truth, previous);
  const sameVersionView = policy.resolveTruth(truth, version);
  if (sameVersionView.available) throw new Error('The record would offer this version to itself');

  // 4. Upload instructions.
  const hostedOnPf = base.startsWith(`https://${policy.DOWNLOAD_HOST}/`);
  const steps = [
    `# Proof Foundry upload kit — Lights Out v${version}`,
    '',
    `Source commit: \`${release.manifest.sourceCommit}\` · built from \`${path.basename(releaseDir)}\``,
    '',
    '## What goes where',
    '',
    '| Upload this folder | To | Live URL |',
    '| --- | --- | --- |',
    '| `site/lights-out/` | the site root, as `lights-out/` | https://theprooffoundry.com/lights-out/ |',
    '| `site/truth/products/lights-out.json` | `truth/products/lights-out.json` | https://theprooffoundry.com/truth/products/lights-out.json |',
    ...(withBinaries ? [`| \`downloads/\` (installer, portable ZIP, SHA256SUMS.txt) | the folder behind \`${base}\` | ${base} |`] : []),
    ...(signers ? ['| `site/lights-out/allowed_signers` (the public release key) | the site root, as `lights-out/allowed_signers` | https://theprooffoundry.com/lights-out/allowed_signers |'] : []),
    ...(receipt ? [`| \`site/${receiptRel}\` (Reality Gate receipt) | the site root, as \`${receiptRel}\` | https://theprooffoundry.com/${receiptRel} |`] : []),
    '',
    `Or upload \`Lights-Out-ProofFoundry-site-v${version}.zip\`, which contains \`site/\` exactly as above.`,
    '',
    '## Order',
    '',
    hostedOnPf
      ? `1. Upload \`downloads/\` first and open ${base}${release.portable.name} to confirm it downloads.`
      : `1. Make sure the GitHub release v${version} is published (CI does this when the v${version} tag is pushed) — the page and record link to its files.`,
    '2. Upload `site/lights-out/` (page and images).',
    '3. Upload `site/truth/products/lights-out.json` last: it is what tells installed apps a new version exists.',
    '4. Open https://theprooffoundry.com/lights-out/ and check the version, both buttons and both SHA-256 values.',
    '',
    '## Checksums',
    '',
    `- ${release.setup.name}: \`${release.setup.sha256}\``,
    `- ${release.portable.name}: \`${release.portable.sha256}\``,
    '',
    signed.status === 'verified'
      ? `SHA256SUMS.txt is signed by the owner key ${signed.fingerprint}. Upload SHA256SUMS.txt.sig next to SHA256SUMS.txt (GitHub release and download host).`
      : 'SHA256SUMS.txt is not signed yet. To sign it with the owner key, see electron/release-signing/README.md, then rebuild this kit.',
    receipt ? `Reality Gate receipt ${receipt.id} binds this release (source commit and both hashes).` : 'No Reality Gate receipt is attached (pass --receipt to attach one).',
    '',
    '## In-app updates',
    '',
    hostedOnPf
      ? `Installed v11.3+ apps will see this release: the record points at ${policy.DOWNLOAD_HOST}, the only host the in-app updater trusts.`
      : `This record points at GitHub Releases, like the live record. Installed v11.3+ apps only download updates from https://${policy.DOWNLOAD_HOST}/, so with this record their in-app check reports ${updaterView.code || 'no update'} and does not offer the download (users still get it from the product page). To make in-app updates download directly, upload the binaries to the download host and rebuild with \`--with-binaries --download-base https://${policy.DOWNLOAD_HOST}/lights-out/v${version}/\`.`,
    ''
  ];
  fs.writeFileSync(path.join(kit, 'UPLOAD.md'), steps.join('\n'));

  // 5. Zip the site and record every file's hash.
  const zipName = `Lights-Out-ProofFoundry-site-v${version}.zip`;
  const zipped = zip && process.platform === 'win32' && spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `Compress-Archive -Path '${path.join(kit, 'site').replace(/'/g, "''")}' -DestinationPath '${path.join(kit, zipName).replace(/'/g, "''")}' -Force`], { stdio: 'inherit' }).status === 0;
  const files = listFiles(kit).filter(f => f !== 'KIT-MANIFEST.json');
  fs.writeFileSync(path.join(kit, 'KIT-MANIFEST.json'), JSON.stringify({
    schema: 'lights-out.proof-foundry-kit/v1', version, sourceCommit: release.manifest.sourceCommit,
    downloadBase: base, files: files.map(f => ({ path: f, bytes: fs.statSync(path.join(kit, f)).size, sha256: sha256File(path.join(kit, f)) }))
  }, null, 2) + '\n');
  return { kit, version, base, updaterView, zipped, files: files.length };
}

if (require.main === module) {
  try {
    const result = build({
      releaseDir: path.resolve(arg('--release-dir', path.join(ROOT, 'dist-native'))),
      outRoot: path.resolve(arg('--out', path.join(ROOT, 'dist-proof-foundry'))),
      downloadOption: arg('--download-base', 'github'),
      publishedAt: arg('--published-at'),
      withBinaries: process.argv.includes('--with-binaries'),
      receiptPath: arg('--receipt') ? path.resolve(arg('--receipt')) : null,
      receiptId: arg('--receipt-id')
    });
    console.log(`Proof Foundry kit for v${result.version}: ${result.kit}`);
    console.log(`  ${result.files} files${result.zipped ? ' + site ZIP' : ''}; downloads from ${result.base}`);
    if (!result.updaterView.available) console.log(`  Note: installed apps will report "${result.updaterView.code}" for this record (see UPLOAD.md).`);
  } catch (error) {
    console.error(`Kit not built: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { build, fillPage, truthRecord, readRelease, downloadBase, referencedAssets, readReceipt };
