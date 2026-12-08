// Update discovery and verified download.
// Release authority is Proof Foundry machine truth, not GitHub Releases.
// Lights Out never executes or overwrites itself from this module. A copy
// Setup installed (installKind.js) is offered the installer EXE; every other
// copy, the portable ZIP. The verified file is saved to Downloads and the user
// completes the update: runs the installer, or extracts the ZIP.

const { app, net } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const policy = require('./updaterPolicy');
const installKind = require('./installKind');
const currentVersion = require('./package.json').version;

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const TRUTH_TIMEOUT_MS = 15 * 1000;
// The download is bounded by progress, not by a total deadline. The portable
// ZIP is about 150 MB, and a request signal also cuts off a body that is still
// arriving, so the old 120-second total limit failed every update on a
// connection slower than about 10 Mbit/s. Now it stops only when no data
// arrives for stallMs (waiting for the response included), or at maxMs, which
// only a hung transfer reaches.
const DOWNLOAD_TIMING = Object.freeze({ stallMs: 60 * 1000, maxMs: 2 * 60 * 60 * 1000 });
const MAX_REDIRECT_HOPS = 5;

// Which OS's download to look for. Tests that cover the Windows paths pin it
// with setHostPlatform so they mean the same thing on any host.
const host = { platform: process.platform, arch: process.arch };
function setHostPlatform(platform, arch = 'x64') { host.platform = platform; host.arch = arch; }

let lastCheckResult = null;
let intervalId = null;
let downloadInFlight = false;

const DISTRIBUTIONS = Object.freeze({
  'portable-zip': Object.freeze({
    label: 'Portable ZIP',
    noun: 'ZIP',
    userAgent: 'LightsOut-PortableUpdate',
    savedCode: 'VERIFIED_PORTABLE_ZIP_SAVED',
    instructions: 'Close Lights Out, extract the ZIP to its own folder, then run Lights Out.exe from that folder.'
  }),
  'installer-exe': Object.freeze({
    label: 'Installer',
    noun: 'installer',
    userAgent: 'LightsOut-InstallerUpdate',
    savedCode: 'VERIFIED_INSTALLER_SAVED',
    instructions: 'Quit Lights Out, then run the saved installer to upgrade this installed copy in place.'
  }),
  'mac-dmg': Object.freeze({
    label: 'Mac disk image',
    noun: 'disk image',
    userAgent: 'LightsOut-MacUpdate',
    savedCode: 'VERIFIED_MAC_DMG_SAVED',
    instructions: 'Quit Lights Out, open the saved disk image and drag Lights Out to Applications, replacing the old copy.'
  })
});

// Answers 'installed' only on proof; any failure keeps the portable path.
// Worked out once per launch, not on every 4-hourly check, so installed
// copies start PowerShell once. An answer installKind.shouldRetry marks (a
// failed or unreadable registry read) is not kept, and the next check tries
// again.
let installKindPromise = null;

function currentInstallKind() {
  if (!installKindPromise) {
    installKindPromise = Promise.resolve()
      .then(() => installKind.detectInstallKind({ isPackaged: app.isPackaged }))
      .then(result => {
        if (installKind.shouldRetry(result)) installKindPromise = null;
        return result?.kind === 'installed' ? 'installed' : 'portable';
      })
      .catch(() => {
        installKindPromise = null;
        return 'portable';
      });
  }
  return installKindPromise;
}

async function fetchValidatedHttps(initialUrl, validateUrl, { headers, timeoutMs, signal, untrustedCode, untrustedMessage }) {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (!validateUrl(currentUrl)) {
      const err = new Error(untrustedMessage);
      err.code = untrustedCode;
      throw err;
    }
    const response = await net.fetch(currentUrl, {
      headers,
      redirect: 'manual',
      signal: signal || AbortSignal.timeout(timeoutMs)
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        const err = new Error('Redirect response missing Location header');
        err.code = untrustedCode;
        throw err;
      }
      currentUrl = new URL(location, currentUrl).href;
      continue;
    }
    if (response.url && !validateUrl(response.url)) {
      const err = new Error(untrustedMessage);
      err.code = untrustedCode;
      throw err;
    }
    return response;
  }
  const err = new Error('Too many redirects');
  err.code = untrustedCode;
  throw err;
}

async function checkForUpdate() {
  // Detection reads only this exe's folder and the registry; it runs while
  // the record is fetched.
  const kindPromise = currentInstallKind();
  try {
    const response = await fetchValidatedHttps(policy.TRUTH_URL, policy.isValidTruthUrl, {
      headers: { 'User-Agent': 'LightsOut-UpdateCheck' },
      timeoutMs: TRUTH_TIMEOUT_MS,
      untrustedCode: 'UNTRUSTED_TRUTH_HOST',
      untrustedMessage: 'Release truth redirected to an untrusted host'
    });
    if (!response.ok) {
      lastCheckResult = policy.truthDiscoveryHttpError(response.status);
      return lastCheckResult;
    }
    let data;
    try {
      data = await response.json();
    } catch {
      lastCheckResult = { available: false, error: 'Proof Foundry returned malformed release truth', code: 'INVALID_RELEASE_METADATA' };
      return lastCheckResult;
    }
    lastCheckResult = policy.resolveTruth(data, currentVersion, { installKind: await kindPromise, platform: host.platform, arch: host.arch });
    return lastCheckResult;
  } catch (error) {
    lastCheckResult = {
      available: false,
      error: error.message,
      code: error.code === 'UNTRUSTED_TRUTH_HOST' ? 'UNTRUSTED_TRUTH_HOST' : 'RELEASE_DISCOVERY_FAILED'
    };
    return lastCheckResult;
  }
}

async function uniqueDestination(directory, assetName) {
  const parsed = path.parse(assetName);
  for (let index = 0; index < 1000; index++) {
    const suffix = index === 0 ? '' : ` (${index})`;
    const candidate = path.join(directory, `${parsed.name}${suffix}${parsed.ext}`);
    try {
      await fs.access(candidate);
    } catch {
      return candidate;
    }
  }
  throw new Error('Could not choose a non-overwriting download filename');
}

// Downloads the artifact the last check resolved: the installer EXE or the
// portable ZIP, held to the same host, size, SHA-256 and time limits. The file
// is only saved; nothing here or in main.js opens or runs it.
// `timing` exists for tests; main.js passes only the destination.
async function downloadVerifiedUpdate(destinationDirectory = app.getPath('downloads'), timing = DOWNLOAD_TIMING) {
  if (downloadInFlight) {
    return { success: false, code: 'UPDATE_DOWNLOAD_IN_PROGRESS', error: 'An update download is already in progress' };
  }
  const release = lastCheckResult;
  const kind = release ? DISTRIBUTIONS[release.distribution] : null;
  if (!release?.available || !kind || !release.downloadUrl || !release.assetDigest || !release.assetName) {
    return { success: false, code: 'NO_VERIFIED_UPDATE', error: 'No verified update is ready to download' };
  }

  downloadInFlight = true;
  let temporary = null;
  let handle = null;
  const controller = new AbortController();
  let abortCode = null;
  const abortWith = code => {
    if (abortCode) return;
    abortCode = code;
    controller.abort();
  };
  const overallTimer = setTimeout(() => abortWith('UPDATE_DOWNLOAD_TIMEOUT'), timing.maxMs);
  let stallTimer = null;
  const stopStallTimer = () => { clearTimeout(stallTimer); stallTimer = null; };
  const armStallTimer = () => {
    stopStallTimer();
    stallTimer = setTimeout(() => abortWith('UPDATE_DOWNLOAD_STALLED'), timing.stallMs);
  };
  armStallTimer();
  try {
    const response = await fetchValidatedHttps(release.downloadUrl, policy.isValidDownloadUrl, {
      headers: { 'User-Agent': kind.userAgent },
      signal: controller.signal,
      untrustedCode: 'UPDATE_UNTRUSTED_REDIRECT',
      untrustedMessage: 'Download redirected to an untrusted host'
    });
    armStallTimer();
    if (!response.ok) {
      return { success: false, code: 'UPDATE_DOWNLOAD_HTTP_ERROR', error: `${kind.label} download returned HTTP ${response.status}`, httpStatus: response.status };
    }
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > policy.MAX_ARTIFACT_BYTES ||
        (release.assetBytes && contentLength > 0 && contentLength !== release.assetBytes)) {
      return { success: false, code: 'UPDATE_SIZE_MISMATCH', error: 'Download size does not match the release truth' };
    }

    await fs.mkdir(destinationDirectory, { recursive: true });
    const destination = await uniqueDestination(destinationDirectory, release.assetName);
    temporary = `${destination}.partial-${crypto.randomUUID()}`;
    handle = await fs.open(temporary, 'wx');

    // Stream chunks directly to disk while computing SHA-256 so an oversized or
    // chunked payload can never exhaust RAM.
    const hasher = crypto.createHash('sha256');
    const maxBytes = release.assetBytes ? Math.min(policy.MAX_ARTIFACT_BYTES, release.assetBytes) : policy.MAX_ARTIFACT_BYTES;
    let totalBytes = 0;

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        armStallTimer();
        const chunk = Buffer.from(value);
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { success: false, code: 'UPDATE_SIZE_MISMATCH', error: 'Download size does not match the release truth' };
        }
        hasher.update(chunk);
        await handle.write(chunk);
      }
    } else {
      // A buffered body reports no progress; only the overall limit applies.
      stopStallTimer();
      const buffer = Buffer.from(await response.arrayBuffer());
      totalBytes = buffer.length;
      if (totalBytes > maxBytes) {
        return { success: false, code: 'UPDATE_SIZE_MISMATCH', error: 'Download size does not match the release truth' };
      }
      hasher.update(buffer);
      await handle.write(buffer);
    }
    stopStallTimer();
    clearTimeout(overallTimer);

    await handle.sync().catch(() => {});
    await handle.close();
    handle = null;

    if (totalBytes > policy.MAX_ARTIFACT_BYTES || (release.assetBytes && totalBytes !== release.assetBytes)) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      return { success: false, code: 'UPDATE_SIZE_MISMATCH', error: 'Download size does not match the release truth' };
    }

    const actualDigest = hasher.digest('hex').toUpperCase();
    const expectedDigest = String(release.assetDigest || '').toUpperCase();
    if (actualDigest !== expectedDigest) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      return {
        success: false,
        code: 'UPDATE_DIGEST_MISMATCH',
        error: `Downloaded ${kind.noun} failed SHA-256 verification`,
        ok: false,
        expectedDigest,
        actualDigest
      };
    }

    await fs.rename(temporary, destination);
    temporary = null;
    return {
      success: true,
      code: kind.savedCode,
      distribution: release.distribution,
      filePath: destination,
      fileName: path.basename(destination),
      assetName: release.assetName,
      sha256: actualDigest,
      manualInstall: true,
      instructions: kind.instructions
    };
  } catch (error) {
    if (abortCode === 'UPDATE_DOWNLOAD_STALLED') {
      return { success: false, code: abortCode, error: `No data arrived for ${Math.round(timing.stallMs / 1000)} seconds` };
    }
    if (abortCode === 'UPDATE_DOWNLOAD_TIMEOUT') {
      return { success: false, code: abortCode, error: 'The download did not finish within the time allowed' };
    }
    return {
      success: false,
      code: error.code === 'UPDATE_UNTRUSTED_REDIRECT' ? 'UPDATE_UNTRUSTED_REDIRECT' : 'UPDATE_DOWNLOAD_FAILED',
      error: error.message
    };
  } finally {
    stopStallTimer();
    clearTimeout(overallTimer);
    if (handle) await handle.close().catch(() => {});
    if (temporary) await fs.rm(temporary, { force: true }).catch(() => {});
    downloadInFlight = false;
  }
}

function startPeriodicCheck(callback) {
  // Check once on start.
  checkForUpdate().then(result => {
    if (result.available && callback) callback(result);
  });

  // Then periodically.
  if (intervalId) clearInterval(intervalId);
  intervalId = setInterval(async () => {
    const result = await checkForUpdate();
    if (result.available && callback) callback(result);
  }, CHECK_INTERVAL_MS);
}

function stopPeriodicCheck() {
  if (intervalId) { clearInterval(intervalId); intervalId = null; }
}

function getLastCheckResult() {
  return lastCheckResult;
}

module.exports = {
  setHostPlatform,
  checkForUpdate,
  downloadVerifiedUpdate,
  startPeriodicCheck,
  stopPeriodicCheck,
  getLastCheckResult,
  DOWNLOAD_TIMING,
  currentVersion,
  resolveTruth: policy.resolveTruth,
  compareVersions: policy.compareVersions
};
