'use strict';
// The launch update check starts as the window opens. On a fast connection it
// finished before renderer.js registered its 'update-available' listener, and
// Electron drops an IPC message nobody listens for, so the footer badge never
// appeared (seen 2026-12-05: v11.5.0 in Windows Sandbox, update known, no
// badge). These run the shipped renderer functions with a fake bridge.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const updaterSource = read('renderer-onboarding-updater.js');

function extractFunction(source, name) {
  const head = source.match(new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`));
  if (!head) throw new Error(`function ${name} not found`);
  let i = head.index + head[0].length;
  for (let depth = 1; depth > 0 && i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')') depth--;
  }
  while (i < source.length && source[i] !== '{') i++;
  i++;
  for (let depth = 1; depth > 0 && i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
  }
  return source.slice(head.index, i);
}

const OFFER = {
  available: true, currentVersion: '11.5.0', latestVersion: '11.5.1', distribution: 'portable-zip',
  downloadUrl: 'https://downloads.theprooffoundry.com/lights-out/v11.5.1/Lights-Out-Portable-v11.5.1-win-x64.zip'
};

function boot({ known, download = async () => ({ success: false, code: 'UNUSED' }) }) {
  let listener = null;
  const els = {
    badgeUpdate: { style: { display: 'none' }, textContent: 'UPDATE' },
    updaterStatus: { dataset: {} },
    updaterStatusText: { textContent: '' },
    setUpdaterStatus: { dataset: {} },
    setUpdaterStatusText: { textContent: '' },
    updaterDownload: { style: { display: 'none' }, textContent: '', onclick: null }
  };
  const api = {
    onUpdateAvailable: cb => { listener = cb; },
    getUpdateStatus: async () => known,
    downloadVerifiedUpdate: download
  };
  const box = { els, api, Promise };
  vm.createContext(box);
  vm.runInContext(['writeUpdaterLine', 'updateDownloadOffer', 'installedStaysNote', 'withdrawnNote', 'renderUpdaterStatus', 'showUpdateAvailable', 'watchForUpdates']
    .map(name => extractFunction(updaterSource, name)).join('\n') + '\nwatchForUpdates();', box);
  return { els, fire: data => listener(data), hasListener: () => typeof listener === 'function' };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('an update the launch check already found shows, even though its message was missed', async () => {
  const app = boot({ known: OFFER });
  await settle();
  assert.equal(app.els.badgeUpdate.style.display, '', 'badge is shown');
  assert.equal(app.els.badgeUpdate.textContent, 'v11.5.1');
  assert.equal(app.els.updaterStatusText.textContent, 'Update available: v11.5.1');
  assert.equal(app.els.updaterDownload.style.display, '', 'About offers the verified download');
});

test('a launch check that finishes later still reaches the badge through the listener', async () => {
  const app = boot({ known: null });
  await settle();
  assert.equal(app.els.badgeUpdate.style.display, 'none', 'nothing known yet');
  assert.ok(app.hasListener(), 'listening before asking');
  app.fire(OFFER);
  assert.equal(app.els.badgeUpdate.style.display, '');
  assert.equal(app.els.badgeUpdate.textContent, 'v11.5.1');
});

test('an up-to-date result never shows the badge', async () => {
  const app = boot({ known: { available: false, currentVersion: '11.5.1', latestVersion: '11.5.1' } });
  await settle();
  assert.equal(app.els.badgeUpdate.style.display, 'none');
});

test('renderer.js uses watchForUpdates and registers no listener of its own', () => {
  const renderer = read('renderer.js');
  assert.match(renderer, /^watchForUpdates\(\);$/m);
  assert.doesNotMatch(renderer, /api\.onUpdateAvailable/);
  const body = extractFunction(updaterSource, 'watchForUpdates');
  assert.ok(body.indexOf('onUpdateAvailable') < body.indexOf('getUpdateStatus'), 'listen first, then read the known result');
});

// Installed copies (Setup) are offered the installer; About names it and says
// how to finish. An installed copy offered only the ZIP is told it stays old.
const INSTALLER_OFFER = {
  available: true, currentVersion: '11.5.0', latestVersion: '11.5.1', installKind: 'installed', distribution: 'installer-exe',
  assetName: 'Lights-Out-Setup-v11.5.1.exe',
  downloadUrl: 'https://downloads.theprooffoundry.com/lights-out/v11.5.1/Lights-Out-Setup-v11.5.1.exe'
};
const click = async el => { await el.onclick({ preventDefault() {} }); };

test('an installed copy is offered the verified installer, and told to quit and run it', async () => {
  let downloads = 0;
  const app = boot({ known: INSTALLER_OFFER, download: async () => { downloads++; return { success: true, code: 'VERIFIED_INSTALLER_SAVED', fileName: 'Lights-Out-Setup-v11.5.1 (1).exe' }; } });
  await settle();
  assert.equal(app.els.updaterDownload.style.display, '');
  assert.equal(app.els.updaterDownload.textContent, 'Download verified installer');
  assert.equal(app.els.updaterStatusText.textContent, 'Update available: v11.5.1');
  assert.equal(app.els.setUpdaterStatusText.textContent, 'Update available: v11.5.1. Download it from About.');
  await click(app.els.updaterDownload);
  assert.equal(downloads, 1);
  assert.equal(app.els.updaterStatusText.textContent,
    'Verified installer saved: Lights-Out-Setup-v11.5.1 (1).exe. Quit Lights Out (tray › Quit, or Ctrl+Q), then run it to upgrade this installed copy in place.');
  assert.equal(app.els.updaterDownload.style.display, 'none');
});

test('a portable copy still sees the ZIP button and the extract instructions', async () => {
  const app = boot({ known: OFFER, download: async () => ({ success: true, code: 'VERIFIED_PORTABLE_ZIP_SAVED', fileName: 'Lights-Out-Portable-v11.5.1-win-x64.zip' }) });
  await settle();
  assert.equal(app.els.updaterDownload.textContent, 'Download verified ZIP');
  await click(app.els.updaterDownload);
  assert.equal(app.els.updaterStatusText.textContent,
    'Verified ZIP saved. Extract it to its own folder, close Lights Out, then run Lights Out.exe from the extracted folder.');
});

test('an installed copy offered only the ZIP is told the install stays on its version', async () => {
  const known = { ...OFFER, installKind: 'installed', installerMissing: true };
  const app = boot({ known, download: async () => ({ success: true, code: 'VERIFIED_PORTABLE_ZIP_SAVED' }) });
  await settle();
  const note = ' No installer is listed for this version, so this installed copy, its shortcuts and Run at login stay on v11.5.0.';
  assert.equal(app.els.updaterDownload.textContent, 'Download verified ZIP');
  assert.equal(app.els.updaterStatusText.textContent, 'Update available: v11.5.1.' + note);
  assert.equal(app.els.setUpdaterStatusText.textContent, 'Update available: v11.5.1. Download it from About.');
  await click(app.els.updaterDownload);
  assert.match(app.els.updaterStatusText.textContent, /^Verified ZIP saved\. .*stay on v11\.5\.0\.$/);
});

test('a failed installer download says so and keeps the button', async () => {
  const app = boot({ known: INSTALLER_OFFER, download: async () => ({ success: false, code: 'UPDATE_DIGEST_MISMATCH' }) });
  await settle();
  await click(app.els.updaterDownload);
  assert.equal(app.els.updaterStatusText.textContent, 'Update download failed (UPDATE_DIGEST_MISMATCH)');
  assert.equal(app.els.updaterDownload.style.display, '');
});

test('a withdrawn version says so in About, and never claims to be the latest', async () => {
  const app = boot({ known: { available: false, currentVersion: '11.9.0', latestVersion: '11.6.0', currentWithdrawn: true, withdrawalReason: 'Timer fault.' } });
  await settle();
  assert.equal(app.els.badgeUpdate.style.display, 'none');
  assert.equal(app.els.updaterDownload.style.display, 'none', 'nothing to download');
  assert.equal(app.els.updaterStatusText.textContent, 'This version (v11.9.0) was withdrawn. Reason: Timer fault. Get the current version from theprooffoundry.com/lights-out.');
  app.fire({ ...OFFER, currentVersion: '11.5.0', currentWithdrawn: true, withdrawalReason: '' });
  assert.equal(app.els.updaterStatusText.textContent, 'This version (v11.5.0) was withdrawn. Update available: v11.5.1');
  assert.equal(app.els.updaterDownload.style.display, '', 'the fixed version can be downloaded');
  app.fire({ available: false, currentVersion: '11.5.0', error: 'The current release is withdrawn', code: 'RELEASE_WITHDRAWN' });
  assert.match(app.els.updaterStatusText.textContent, /latest release was withdrawn.*keep using this version/);
});

test('main.js and the periodic check pass a withdrawal on, with one Windows message', () => {
  const body = extractFunction(read('main.js'), 'onUpdateFound');
  const sent = [], toasts = [];
  const box = { withdrawnNoticeShown: false, showNativeNotification: (t, b) => toasts.push(b), mainWindow: { isDestroyed: () => false, webContents: { send: (c, d) => sent.push(d) } } };
  vm.createContext(box);
  vm.runInContext(body + '\nthis.found = onUpdateFound;', box);
  box.found({ available: false, currentVersion: '11.9.0' });
  assert.deepEqual([sent.length, toasts.length], [0, 0]);
  box.found({ available: false, currentVersion: '11.9.0', currentWithdrawn: true });
  box.found({ available: false, currentVersion: '11.9.0', currentWithdrawn: true });
  assert.equal(sent.length, 2);
  assert.deepEqual(toasts, ['This version (v11.9.0) was withdrawn. Open About to see what to do.']);
  assert.equal((read('updater.js').match(/result\.available \|\| result\.currentWithdrawn/g) || []).length, 2);
});
