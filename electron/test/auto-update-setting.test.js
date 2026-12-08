'use strict';

// Settings › About & updates: "Check for updates automatically". Source-level:
// no network, no Electron. The automatic check (launch + every 4 hours) runs
// only while the setting is on; Check for updates is never gated by it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const mainJs = read('main.js');

function loadApply(appSection) {
  const start = mainJs.indexOf('let autoUpdateCheckRunning = false;');
  const end = mainJs.indexOf("ipcMain.handle('check-for-update'");
  const calls = [];
  const ctx = {
    settingsStore: { getSection: () => appSection },
    updater: { startPeriodicCheck: () => calls.push('start'), stopPeriodicCheck: () => calls.push('stop') },
    onUpdateFound: () => {}
  };
  vm.runInNewContext(mainJs.slice(start, end) + '\nthis.apply = applyAutoUpdateCheck;', ctx);
  return { apply: ctx.apply, calls };
}

test('defaults on; turning it off stops the periodic check, on starts it once', () => {
  const settings = require('../settings.js');
  assert.equal(settings.DEFAULTS?.app?.autoUpdateCheck ?? /autoUpdateCheck: true/.test(read('settings.js')), true);
  const app = { autoUpdateCheck: true };
  const { apply, calls } = loadApply(app);
  apply(); apply();
  assert.deepEqual(calls, ['start'], 'started once');
  app.autoUpdateCheck = false; apply(); apply();
  assert.deepEqual(calls, ['start', 'stop'], 'stopped once');
  app.autoUpdateCheck = true; apply();
  assert.deepEqual(calls, ['start', 'stop', 'start']);
});

test('off from the start: no automatic check at launch', () => {
  const { apply, calls } = loadApply({ autoUpdateCheck: false });
  apply();
  assert.deepEqual(calls, []);
});

test('the manual check is not gated, and saving the setting applies it at once', () => {
  const manual = mainJs.slice(mainJs.indexOf("ipcMain.handle('check-for-update'"), mainJs.indexOf("ipcMain.handle('get-update-status'"));
  assert.doesNotMatch(manual, /autoUpdateCheck/);
  const save = mainJs.slice(mainJs.indexOf("ipcMain.handle('save-app-settings'"), mainJs.indexOf("ipcMain.handle('discard-recoverable-timer'"));
  assert.match(save, /'autoUpdateCheck'\)\) applyAutoUpdateCheck\(\)/);
  const html = read('index.html');
  assert.match(html, /id="chk-auto-update-check"/);
  const rs = read('renderer-settings.js');
  assert.match(rs, /autoUpdateCheck: els\.chkAutoUpdateCheck\.checked/);
  assert.match(rs, /app\.autoUpdateCheck !== false/);
});
