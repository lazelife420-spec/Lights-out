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

function boot({ known }) {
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
    getUpdateStatus: async () => known
  };
  const box = { els, api, Promise };
  vm.createContext(box);
  vm.runInContext(['writeUpdaterLine', 'renderUpdaterStatus', 'showUpdateAvailable', 'watchForUpdates']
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
