'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildDiagnostics, NEW_ISSUE_URL, token } = require('../diagnostics');

const NOW = new Date('2026-12-08T03:00:00Z');

test('diagnostics list versions, Test Mode and which features are on', () => {
  const text = buildDiagnostics({
    appVersion: '11.7.0', versions: { electron: '43.9.1', chrome: '146.0.0.0', node: '24.1.0' },
    platform: 'win32', osRelease: '10.0.26100', arch: 'x64', locale: 'en-US', packaged: true, now: NOW,
    settings: { app: { dryRun: true, action: 'sleep' }, smartLights: { enabled: true, provider: 'wiz' }, wifiGuard: { enabled: false } },
    lastRun: { outcome: 'dry_run_completed', action: 'sleep', testMode: true, endedAt: '2026-12-08T02:59:00.000Z' }
  });
  assert.match(text, /App: v11\.7\.0 \(packaged\)/);
  assert.match(text, /Electron: 43\.9\.1/);
  assert.match(text, /OS: win32 10\.0\.26100 x64/);
  assert.match(text, /Test Mode: on/);
  assert.match(text, /Smart lights: on \(provider wiz\)/);
  assert.match(text, /Wi-Fi Guard: off/);
  assert.match(text, /Last run: dry_run_completed · ending sleep · Test Mode/);
  assert.match(text, /nothing was sent/);
});

test('diagnostics never carry addresses, keys, logins, codes, names or paths', () => {
  const secrets = ['192.168.0.40', 'aa:bb:cc:dd:ee:ff', 'HUEKEY123secret', 'https://hooks.example/abc', 'routerpass', 'PAIR-7781', 'C:\\Users\\christian', 'Living room lamp', 'chrome,discord'];
  const text = buildDiagnostics({
    appVersion: '11.7.0', now: NOW, locale: 'C:\\Users\\christian',
    settings: {
      app: { dryRun: false, action: 'shutdown', focusBlocklist: ['chrome', 'discord'], bedtime: '22:00' },
      smartLights: { enabled: true, provider: 'hue', hueBridgeIp: '192.168.0.40', hueUsername: 'HUEKEY123secret', httpUrl: 'https://hooks.example/abc', wizTargets: [{ ip: '192.168.0.40', name: 'Living room lamp' }] },
      wifiGuard: { enabled: true, provider: 'tplink', routerIp: '192.168.0.1', routerPassword: 'routerpass', deviceMacs: ['aa:bb:cc:dd:ee:ff'] },
      remoteControl: { enabled: true, mode: 'wifi', token: 'PAIR-7781' }
    },
    lastRun: { outcome: 'blocked', action: 'shutdown', code: 'C:\\Users\\christian\\x', endedAt: 'x' }
  });
  for (const secret of secrets) assert.ok(!text.includes(secret), `leaked ${secret}`);
  assert.match(text, /code redacted/);
  assert.match(text, /Locale: redacted/);
});

test('diagnostics survive missing or odd input', () => {
  const text = buildDiagnostics({ settings: null, lastRun: null, now: NOW });
  assert.match(text, /App: vunknown \(source\)/);
  assert.match(text, /Last run: none recorded/);
  assert.equal(token('ok_1.2'), 'ok_1.2');
  assert.equal(token('has space'), 'redacted');
  assert.equal(token(undefined), 'unknown');
});

test('the bug form URL is fixed and carries no data', () => {
  assert.equal(NEW_ISSUE_URL, 'https://github.com/lazelife420-spec/Lights-out/issues/new?template=bug_report.yml');
});

test('Settings › App & Pro offers Copy diagnostics and the bug form, wired through preload', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(html, /id="btn-copy-diagnostics"/);
  assert.match(html, /id="btn-open-bug-report"/);
  assert.match(preload, /copyDiagnostics: \(\) => ipcRenderer\.invoke\('copy-diagnostics'\)/);
  assert.match(main, /ipcMain\.handle\('copy-diagnostics'/);
  assert.match(main, /ipcMain\.on\('open-bug-report'/);
});

test('first run explains the story, counts steps, recommends Test Mode and lets a new user skip safely', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'renderer-onboarding-updater.js'), 'utf8');
  assert.match(html, /id="onboard-step-count"/);
  assert.match(html, /id="onboard-skip"[^>]*>Skip, start in Test Mode</);
  assert.match(html, /Recommended for the first night/);
  assert.match(js, /const ONBOARD_STEPS = 3;/);
  // Skip never chooses Real: it falls back to Test Mode.
  assert.match(js, /if \(!onboardData\.runMode\) onboardData\.runMode = 'test';/);
});
