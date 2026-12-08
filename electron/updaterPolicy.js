'use strict';

// Pure validation policy for Proof Foundry machine-truth update discovery.
// No Electron, no network — every rule is unit-testable.
//
// Authority model: the public release record is Proof Foundry machine truth
// (/truth/products/lights-out.json), not GitHub Releases. The record declares
// the public version and checksum-bound artifacts on an allowlisted download
// host. Anything that disagrees with that record is rejected, never guessed.
//
// Which artifact is offered depends on how this copy was installed, which the
// caller proves (installKind.js) and passes in. A copy Setup installed is
// offered the installer EXE, so running it upgrades that install in place
// (shortcuts, Run at login and Add/Remove Programs included). Every other copy
// is offered the portable ZIP, as before. Lights Out only ever saves the file;
// the user runs or extracts it.

const crypto = require('node:crypto');

const TRUTH_URL = 'https://theprooffoundry.com/truth/products/lights-out.json';
const TRUTH_HOST = 'theprooffoundry.com';
const DOWNLOAD_HOST = 'downloads.theprooffoundry.com';
const TRUTH_PAGE_URL = `https://${TRUTH_HOST}/lights-out/`;

const PRODUCT_ID = 'lights-out';
const SUPPORTED_SCHEMA_VERSION = 1;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
// The verified public Windows artifact is the portable ZIP.
const PORTABLE_NAME_RE = /^Lights-Out-Portable-v\d+\.\d+\.\d+-win-x64\.zip$/;
// A copy installed with Setup is offered the matching installer EXE.
const INSTALLER_NAME_RE = /^Lights-Out-Setup-v\d+\.\d+\.\d+\.exe$/;
// A Mac is offered the disk image for its own CPU (arm64 or x64).
const MAC_DMG_NAME_RE = /^Lights-Out-v\d+\.\d+\.\d+-mac-(arm64|x64)\.dmg$/;
// Hard bound on any single artifact download, regardless of declared size.
const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;

function parseVersion(v) {
  const raw = String(v || '').replace(/^v/i, '').trim();
  const [core, prerelease = ''] = raw.split('-', 2);
  const parts = core.split('.').map(n => Number.parseInt(n, 10) || 0);
  return { parts: [parts[0] || 0, parts[1] || 0, parts[2] || 0], prerelease };
}

function comparePrerelease(a, b) {
  const ia = a.split('.');
  const ib = b.split('.');
  const len = Math.max(ia.length, ib.length);
  for (let i = 0; i < len; i++) {
    if (i >= ia.length) return -1;
    if (i >= ib.length) return 1;
    const sa = ia[i];
    const sb = ib[i];
    if (sa === sb) continue;
    const na = /^\d+$/.test(sa);
    const nb = /^\d+$/.test(sb);
    if (na && nb) {
      const diff = Number(sa) - Number(sb);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (na !== nb) {
      return na ? -1 : 1; // SemVer 2.0 §11.4.3: numeric < non-numeric
    } else {
      return sa > sb ? 1 : -1;
    }
  }
  return 0;
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (pa.parts[i] > pb.parts[i]) return 1;
    if (pa.parts[i] < pb.parts[i]) return -1;
  }
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease !== pb.prerelease) return comparePrerelease(pa.prerelease, pb.prerelease);
  return 0;
}

function isValidDownloadUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:'
      && parsed.hostname === DOWNLOAD_HOST
      && parsed.port === ''
      && !parsed.username
      && !parsed.password;
  } catch {
    return false;
  }
}

function isValidTruthUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:'
      && parsed.hostname === TRUTH_HOST
      && parsed.port === ''
      && !parsed.username
      && !parsed.password;
  } catch {
    return false;
  }
}

function portableNameFor(version) {
  return `Lights-Out-Portable-v${version}-win-x64.zip`;
}

function installerNameFor(version) {
  return `Lights-Out-Setup-v${version}.exe`;
}

// Locate the Windows portable artifact in the machine record. Explicit
// metadata first (artifacts[] entries), then the top-level download block as
// the documented single-artifact fallback. Filename must still match the
// derived portable name — artifact selection is never fuzzy guessing.
function selectPortableArtifact(truth, version) {
  const expectedName = portableNameFor(version);
  const artifacts = Array.isArray(truth?.artifacts) ? truth.artifacts : [];
  const artifact = artifacts.find(candidate =>
    candidate && candidate.filename === expectedName &&
    candidate.platform === 'Windows' &&
    typeof candidate.distType === 'string' && /portable\s*zip/i.test(candidate.distType));
  if (artifact) {
    return {
      filename: artifact.filename,
      downloadUrl: artifact.downloadUrl,
      sha256: artifact.sha256,
      sizeBytes: artifact.sizeBytes
    };
  }
  const download = truth?.download;
  if (download && download.available === true && typeof download.url === 'string') {
    const leaf = download.url.split('/').pop() || '';
    if (leaf === expectedName && PORTABLE_NAME_RE.test(leaf)) {
      return {
        filename: leaf,
        downloadUrl: download.url,
        sha256: download.sha256,
        sizeBytes: null
      };
    }
  }
  return null;
}

// Locate the Windows installer in the machine record. Only an explicit
// artifacts[] entry qualifies (the top-level download block names the ZIP):
// the exact derived filename, Windows, an installer EXE distType. Two entries
// that both qualify are ambiguous, and an ambiguous record is never resolved
// by picking one.
function selectInstallerArtifact(truth, version) {
  const expectedName = installerNameFor(version);
  if (!INSTALLER_NAME_RE.test(expectedName)) return null;
  const artifacts = Array.isArray(truth?.artifacts) ? truth.artifacts : [];
  const matches = artifacts.filter(candidate =>
    candidate && candidate.filename === expectedName &&
    candidate.platform === 'Windows' &&
    typeof candidate.distType === 'string' && /installer\s*exe/i.test(candidate.distType));
  if (matches.length === 0) return null;
  if (matches.length > 1) return { ambiguous: true, filename: expectedName };
  const [artifact] = matches;
  return {
    filename: artifact.filename,
    downloadUrl: artifact.downloadUrl,
    sha256: artifact.sha256,
    sizeBytes: artifact.sizeBytes
  };
}

// Host, digest and size checks shared by both artifacts. The installer must
// declare its size, so its download is held to an exact byte count.
function artifactProblem(artifact, { requireSize = false } = {}) {
  if (typeof artifact.downloadUrl !== 'string' || !isValidDownloadUrl(artifact.downloadUrl)) {
    return { error: 'Artifact download URL is outside the trusted download host', code: 'UNTRUSTED_DOWNLOAD_HOST' };
  }
  if (typeof artifact.sha256 !== 'string' || !SHA256_HEX_RE.test(artifact.sha256)) {
    return { error: 'Required SHA-256 artifact digest is missing', code: 'MISSING_ASSET_DIGEST' };
  }
  if ((requireSize || artifact.sizeBytes != null) &&
      (!Number.isSafeInteger(artifact.sizeBytes) || artifact.sizeBytes <= 0 || artifact.sizeBytes > MAX_ARTIFACT_BYTES)) {
    return { error: 'Artifact size is outside the allowed bound', code: 'INVALID_ARTIFACT_SIZE' };
  }
  return null;
}

function offerFor(artifact, distribution) {
  return {
    available: true,
    distribution,
    assetName: artifact.filename,
    assetBytes: artifact.sizeBytes ?? null,
    assetDigest: artifact.sha256.toUpperCase(),
    downloadUrl: artifact.downloadUrl,
    manualInstall: true
  };
}

function resolvePortable(truth, base) {
  const artifact = selectPortableArtifact(truth, base.latestVersion);
  if (!artifact) {
    return { ...base, available: false, error: `Required portable ZIP is missing: ${portableNameFor(base.latestVersion)}`, code: 'MISSING_PORTABLE_ZIP' };
  }
  const problem = artifactProblem(artifact);
  if (problem) return { ...base, available: false, ...problem };
  return { ...base, ...offerFor(artifact, 'portable-zip') };
}

function macDmgNameFor(version, arch) {
  return `Lights-Out-v${version}-mac-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`;
}

// Locate this Mac's disk image: only an explicit artifacts[] entry with the
// exact derived filename, platform macOS and a DMG distType. Never the Windows
// ZIP or installer, and never one of two matching entries.
function selectMacDmgArtifact(truth, version, arch) {
  const expectedName = macDmgNameFor(version, arch);
  if (!MAC_DMG_NAME_RE.test(expectedName)) return null;
  const artifacts = Array.isArray(truth?.artifacts) ? truth.artifacts : [];
  const matches = artifacts.filter(candidate =>
    candidate && candidate.filename === expectedName &&
    candidate.platform === 'macOS' &&
    typeof candidate.distType === 'string' && /\bdmg\b/i.test(candidate.distType));
  if (matches.length === 0) return null;
  if (matches.length > 1) return { ambiguous: true, filename: expectedName };
  const [artifact] = matches;
  return { filename: artifact.filename, downloadUrl: artifact.downloadUrl, sha256: artifact.sha256, sizeBytes: artifact.sizeBytes };
}

function resolveMac(truth, base, arch) {
  const dmg = selectMacDmgArtifact(truth, base.latestVersion, arch);
  const name = macDmgNameFor(base.latestVersion, arch);
  if (dmg?.ambiguous) return { ...base, available: false, error: `Release truth lists more than one ${name}`, code: 'AMBIGUOUS_MAC_DMG' };
  if (!dmg) return { ...base, available: false, error: `No Mac download is published for v${base.latestVersion} yet (${name})`, code: 'MISSING_MAC_DMG' };
  const problem = artifactProblem(dmg, { requireSize: true });
  if (problem) return { ...base, available: false, ...problem };
  return { ...base, ...offerFor(dmg, 'mac-dmg') };
}

// installKind: 'installed' only when the caller proved this copy is the one
// Setup installed; anything else, including a missing or unknown value, keeps
// the portable ZIP path unchanged.
function resolveTruth(truth, currentVersion, { installKind = 'portable', platform = 'win32', arch = 'x64' } = {}) {
  if (!truth || typeof truth !== 'object' || Array.isArray(truth)) {
    return { available: false, error: 'Invalid release truth metadata', code: 'INVALID_RELEASE_METADATA' };
  }
  if (truth.schemaVersion !== SUPPORTED_SCHEMA_VERSION || truth.id !== PRODUCT_ID) {
    return { available: false, error: 'Unexpected release truth record', code: 'INVALID_RELEASE_METADATA' };
  }
  const publicVersion = truth.release?.publicVersion;
  if (typeof publicVersion !== 'string' || !SEMVER_RE.test(publicVersion)) {
    return { available: false, error: 'Release truth has no valid semantic public version', code: 'INVALID_RELEASE_VERSION' };
  }

  const installed = installKind === 'installed';
  const base = {
    available: compareVersions(publicVersion, currentVersion) > 0,
    currentVersion,
    latestVersion: publicVersion,
    releaseUrl: TRUTH_PAGE_URL,
    installKind: platform === 'darwin' ? 'mac' : (installed ? 'installed' : 'portable')
  };
  if (!base.available) return base;

  if (truth.download?.available !== true) {
    return { ...base, available: false, error: 'Release truth marks download unavailable', code: 'DOWNLOAD_UNAVAILABLE' };
  }

  if (platform === 'darwin') return resolveMac(truth, base, arch);
  if (!installed) return resolvePortable(truth, base);

  const installer = selectInstallerArtifact(truth, publicVersion);
  if (installer?.ambiguous) {
    return { ...base, available: false, error: `Release truth lists more than one ${installer.filename}`, code: 'AMBIGUOUS_INSTALLER_EXE' };
  }
  if (installer) {
    // A listed installer that fails a check is a broken record: fail closed,
    // as the ZIP does, rather than quietly offering something else.
    const problem = artifactProblem(installer, { requireSize: true });
    if (problem) return { ...base, available: false, ...problem };
    return { ...base, ...offerFor(installer, 'installer-exe') };
  }
  // No installer for this version: offer the verified ZIP, and say that the
  // installed copy (shortcuts, Run at login, Add/Remove Programs) stays on
  // the current version until a new version is installed over it.
  const fallback = resolvePortable(truth, base);
  return fallback.available ? { ...fallback, installerMissing: true } : fallback;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

function verifyDownloadBuffer(buffer, expectedDigest) {
  const actualDigest = sha256(buffer);
  return {
    ok: actualDigest === String(expectedDigest || '').toUpperCase(),
    expectedDigest: String(expectedDigest || '').toUpperCase(),
    actualDigest
  };
}

function truthDiscoveryHttpError(status) {
  return {
    available: false,
    error: `Proof Foundry release truth returned HTTP ${status}`,
    code: 'RELEASE_DISCOVERY_HTTP_ERROR',
    httpStatus: status
  };
}

module.exports = {
  TRUTH_URL,
  TRUTH_HOST,
  DOWNLOAD_HOST,
  TRUTH_PAGE_URL,
  PORTABLE_NAME_RE,
  INSTALLER_NAME_RE,
  MAC_DMG_NAME_RE,
  MAX_ARTIFACT_BYTES,
  macDmgNameFor,
  selectMacDmgArtifact,
  compareVersions,
  portableNameFor,
  installerNameFor,
  isValidDownloadUrl,
  isValidTruthUrl,
  selectPortableArtifact,
  selectInstallerArtifact,
  resolveTruth,
  sha256,
  verifyDownloadBuffer,
  truthDiscoveryHttpError
};
