'use strict';
// A copy Setup installed downloads the installer EXE through the same verified
// path as the ZIP: trusted host, exact size, SHA-256, stall and overall limits,
// a non-overwriting name in Downloads. Lights Out only saves it; nothing in the
// updater or its IPC handler opens or runs a downloaded file.
// These run the real updater.js with Electron's net.fetch and the install
// detection replaced by fakes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const policy = require('../updaterPolicy');
const realInstallKind = require('../installKind');

const VERSION = '99.0.0';
const EXE = crypto.randomBytes(48 * 1024);
const ZIP = crypto.randomBytes(32 * 1024);
const hex = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const EXE_NAME = `Lights-Out-Setup-v${VERSION}.exe`;
const ZIP_NAME = `Lights-Out-Portable-v${VERSION}-win-x64.zip`;
const EXE_URL = `https://${policy.DOWNLOAD_HOST}/lights-out/v${VERSION}/${EXE_NAME}`;
const ZIP_URL = `https://${policy.DOWNLOAD_HOST}/lights-out/v${VERSION}/${ZIP_NAME}`;

function record({ installer = true, installerSha = hex(EXE), installerSize = EXE.length } = {}) {
  const artifacts = [{ filename: ZIP_NAME, platform: 'Windows', distType: 'Portable ZIP (unsigned)', downloadUrl: ZIP_URL, sha256: hex(ZIP), sizeBytes: ZIP.length }];
  if (installer) artifacts.push({ filename: EXE_NAME, platform: 'Windows', distType: 'Windows installer EXE (unsigned)', downloadUrl: EXE_URL, sha256: installerSha, sizeBytes: installerSize });
  return { schemaVersion: 1, id: 'lights-out', release: { publicVersion: VERSION }, download: { available: true, url: ZIP_URL, sha256: hex(ZIP) }, artifacts };
}

function body(buffer, { contentLength = buffer.length } = {}) {
  return new Response(buffer, { status: 200, headers: { 'content-length': String(contentLength) } });
}

function loadUpdater({ truth = record(), detect = async () => ({ kind: 'installed', reason: 'registered-install' }), serve = {} } = {}) {
  const requests = [];
  const fakeNet = {
    fetch: async (url, init = {}) => {
      requests.push({ url, userAgent: init.headers?.['User-Agent'] });
      if (url === policy.TRUTH_URL) return new Response(JSON.stringify(truth), { status: 200 });
      if (serve[url]) return serve[url](init.signal);
      if (url === EXE_URL) return body(EXE);
      if (url === ZIP_URL) return body(ZIP);
      throw new Error(`unexpected URL ${url}`);
    }
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: { getPath: () => os.tmpdir(), isPackaged: true }, net: fakeNet };
    if (request === './installKind' && parent && /updater\.js$/.test(parent.filename)) return { ...realInstallKind, detectInstallKind: detect };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve('../updater')];
    const updater = require('../updater');
    // These cases cover the Windows downloads, whatever OS runs the tests.
    updater.setHostPlatform('win32', 'x64');
    return { updater, requests };
  } finally {
    Module._load = originalLoad;
  }
}

function tempDownloads(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-updater-installer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('an installed copy saves the verified installer, exactly, and says how to finish', async t => {
  const { updater, requests } = loadUpdater();
  const offer = await updater.checkForUpdate();
  assert.equal(offer.distribution, 'installer-exe', JSON.stringify(offer));
  assert.equal(offer.installKind, 'installed');
  const dir = tempDownloads(t);
  const result = await updater.downloadVerifiedUpdate(dir);
  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(result.code, 'VERIFIED_INSTALLER_SAVED');
  assert.equal(result.distribution, 'installer-exe');
  assert.equal(result.fileName, EXE_NAME);
  assert.equal(result.filePath, path.join(dir, EXE_NAME));
  assert.equal(result.sha256, hex(EXE).toUpperCase());
  assert.equal(result.manualInstall, true);
  assert.match(result.instructions, /Quit Lights Out, then run the saved installer/);
  assert.deepEqual(fs.readdirSync(dir), [EXE_NAME], 'only the installer, no partial file');
  assert.ok(fs.readFileSync(result.filePath).equals(EXE));
  const download = requests.find(r => r.url === EXE_URL);
  assert.equal(download.userAgent, 'LightsOut-InstallerUpdate');
  assert.equal(requests.some(r => r.url === ZIP_URL), false, 'the ZIP is not fetched');
});

test('an installer already in Downloads is never overwritten', async t => {
  const { updater } = loadUpdater();
  await updater.checkForUpdate();
  const dir = tempDownloads(t);
  fs.writeFileSync(path.join(dir, EXE_NAME), 'an older file the user kept');
  const result = await updater.downloadVerifiedUpdate(dir);
  assert.equal(result.success, true);
  assert.equal(result.fileName, `Lights-Out-Setup-v${VERSION} (1).exe`);
  assert.equal(fs.readFileSync(path.join(dir, EXE_NAME), 'utf8'), 'an older file the user kept');
  assert.ok(fs.readFileSync(result.filePath).equals(EXE));
});

test('an installer whose bytes do not match the record is deleted, not kept', async t => {
  const { updater } = loadUpdater({ truth: record({ installerSha: 'C'.repeat(64) }) });
  await updater.checkForUpdate();
  const dir = tempDownloads(t);
  const result = await updater.downloadVerifiedUpdate(dir);
  assert.equal(result.success, false);
  assert.equal(result.code, 'UPDATE_DIGEST_MISMATCH');
  assert.equal(result.error, 'Downloaded installer failed SHA-256 verification');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('an installer of the wrong size is refused, declared or streamed', async t => {
  const declared = loadUpdater({ serve: { [EXE_URL]: () => body(EXE, { contentLength: EXE.length + 1 }) } });
  await declared.updater.checkForUpdate();
  const dirA = tempDownloads(t);
  assert.equal((await declared.updater.downloadVerifiedUpdate(dirA)).code, 'UPDATE_SIZE_MISMATCH');
  assert.deepEqual(fs.readdirSync(dirA), []);

  // A server that sends more than the record declares, without a length header.
  const longer = Buffer.concat([EXE, Buffer.from('extra')]);
  const streamed = loadUpdater({ serve: { [EXE_URL]: () => new Response(longer, { status: 200 }) } });
  await streamed.updater.checkForUpdate();
  const dirB = tempDownloads(t);
  assert.equal((await streamed.updater.downloadVerifiedUpdate(dirB)).code, 'UPDATE_SIZE_MISMATCH');
  assert.deepEqual(fs.readdirSync(dirB), []);
});

test('the installer download keeps the stall limit', async t => {
  const hangs = signal => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted', 'AbortError')), { once: true });
  });
  const { updater } = loadUpdater({ serve: { [EXE_URL]: hangs } });
  await updater.checkForUpdate();
  const dir = tempDownloads(t);
  const result = await updater.downloadVerifiedUpdate(dir, { stallMs: 150, maxMs: 10000 });
  assert.equal(result.code, 'UPDATE_DOWNLOAD_STALLED');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('an installer redirect off the trusted host is refused', async t => {
  const redirect = () => new Response(null, { status: 302, headers: { location: 'https://evil.example.com/Lights-Out-Setup.exe' } });
  const { updater } = loadUpdater({ serve: { [EXE_URL]: redirect } });
  await updater.checkForUpdate();
  const dir = tempDownloads(t);
  const result = await updater.downloadVerifiedUpdate(dir);
  assert.equal(result.code, 'UPDATE_UNTRUSTED_REDIRECT');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('an installed copy with no installer listed saves the ZIP and is told it stays old', async t => {
  const { updater } = loadUpdater({ truth: record({ installer: false }) });
  const offer = await updater.checkForUpdate();
  assert.equal(offer.distribution, 'portable-zip');
  assert.equal(offer.installerMissing, true);
  const dir = tempDownloads(t);
  const result = await updater.downloadVerifiedUpdate(dir);
  assert.equal(result.code, 'VERIFIED_PORTABLE_ZIP_SAVED');
  assert.deepEqual(fs.readdirSync(dir), [ZIP_NAME]);
});

test('a portable copy, or a detection that fails, still gets the ZIP', async t => {
  for (const detect of [async () => ({ kind: 'portable', reason: 'no-uninstaller' }), async () => { throw new Error('boom'); }, async () => undefined]) {
    const { updater, requests } = loadUpdater({ detect });
    const offer = await updater.checkForUpdate();
    assert.equal(offer.installKind, 'portable');
    assert.equal(offer.distribution, 'portable-zip');
    assert.equal(offer.installerMissing, undefined);
    const dir = tempDownloads(t);
    const result = await updater.downloadVerifiedUpdate(dir);
    assert.equal(result.code, 'VERIFIED_PORTABLE_ZIP_SAVED');
    assert.equal(requests.find(r => r.url === ZIP_URL).userAgent, 'LightsOut-PortableUpdate');
    assert.equal(requests.some(r => r.url === EXE_URL), false);
  }
});

test('the install kind is worked out once per launch, not at every check', async () => {
  let calls = 0;
  const { updater } = loadUpdater({ detect: async () => { calls++; return { kind: 'installed', reason: 'registered-install' }; } });
  for (let check = 0; check < 3; check++) {
    assert.equal((await updater.checkForUpdate()).distribution, 'installer-exe');
  }
  assert.equal(calls, 1);
});

test('a failed or thrown detection is tried again at the next check', async () => {
  for (const failure of [
    async () => ({ kind: 'portable', reason: 'registry-unreadable' }),
    async () => ({ kind: 'portable', reason: 'registry-answer-unreadable' }),
    async () => { throw new Error('boom'); }
  ]) {
    let calls = 0;
    const detect = () => (calls++ === 0 ? failure() : Promise.resolve({ kind: 'installed', reason: 'registered-install' }));
    const { updater } = loadUpdater({ detect });
    assert.equal((await updater.checkForUpdate()).distribution, 'portable-zip');
    assert.equal((await updater.checkForUpdate()).distribution, 'installer-exe');
    assert.equal((await updater.checkForUpdate()).distribution, 'installer-exe');
    assert.equal(calls, 2);
  }
});

test('nothing downloads before a check has resolved an offer', async t => {
  const { updater } = loadUpdater();
  const result = await updater.downloadVerifiedUpdate(tempDownloads(t));
  assert.equal(result.code, 'NO_VERIFIED_UPDATE');
});

test('Lights Out never opens or runs what it downloads', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const updaterSrc = read('updater.js');
  assert.doesNotMatch(updaterSrc, /child_process|\bshell\b|\bspawn\b|\bexec(File)?(Sync)?\b|openPath|openExternal/, 'updater.js launches nothing');
  const main = read('main.js');
  const start = main.indexOf("ipcMain.handle('download-verified-update'");
  assert.ok(start > 0, 'download IPC handler exists');
  const handler = main.slice(start, main.indexOf('});', start) + 3);
  assert.match(handler, /shell\.showItemInFolder\(result\.filePath\)/, 'the saved file is only selected in Explorer');
  assert.doesNotMatch(handler, /openPath|openExternal|spawn|exec|fork|relaunch|quit/i);
  assert.doesNotMatch(main, /download-portable-update/, 'no stale channel');
  const preload = read('preload.js');
  assert.match(preload, /downloadVerifiedUpdate: \(\) => ipcRenderer\.invoke\('download-verified-update'\)/);
  // installKind.js is the only new process launch, and it runs a fixed registry read.
  const detectSrc = read('installKind.js');
  assert.doesNotMatch(detectSrc, /filePath|Downloads|downloads/, 'install detection never touches a download');
});
