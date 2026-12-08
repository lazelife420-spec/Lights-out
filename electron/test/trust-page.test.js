'use strict';

// The trust page ("What Lights Out does to your network and power") makes
// concrete claims. These checks tie each one to the code, so the page fails CI
// when the code moves and the page does not.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const trust = read('docs/TRUST.md');

test('docs/trust.html is built from docs/TRUST.md', () => {
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-trust-page.js'), '--check'], { stdio: 'pipe' });
});

test('trust page names the real update hosts, interval and user agent', () => {
  const policy = read('electron/updaterPolicy.js');
  const updater = read('electron/updater.js');
  assert.match(policy, /TRUTH_URL = 'https:\/\/theprooffoundry\.com\/truth\/products\/lights-out\.json'/);
  assert.match(policy, /DOWNLOAD_HOST = 'downloads\.theprooffoundry\.com'/);
  assert.match(updater, /CHECK_INTERVAL_MS = 4 \* 60 \* 60 \* 1000/);
  assert.match(updater, /'User-Agent': 'LightsOut-UpdateCheck'/);
  assert.ok(trust.includes('https://theprooffoundry.com/truth/products/lights-out.json'));
  assert.ok(trust.includes('downloads.theprooffoundry.com'));
  assert.ok(trust.includes('every 4 hours'));
  assert.ok(trust.includes('LightsOut-UpdateCheck'));
});

test('trust page ports match the code', () => {
  assert.match(read('electron/wizLights.js'), /const PORT = 38899;/);
  assert.match(read('electron/companion.js'), /const PWA_PORT = 58732;/);
  assert.match(read('electron/family.js'), /const DISCOVERY_PORT = 58733;/);
  assert.match(read('electron/family.js'), /const COMMAND_PORT = 58734;/);
  for (const port of ['38899', '58732', '58733', '58734']) assert.ok(trust.includes(port), port);
});

test('every https host in main-process code is named on the trust page', () => {
  const dir = path.join(root, 'electron');
  const hosts = new Set();
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    for (const m of fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) hosts.add(m[1].toLowerCase());
  }
  const named = {
    'theprooffoundry.com': 'theprooffoundry.com',
    'downloads.theprooffoundry.com': 'downloads.theprooffoundry.com',
    'discovery.meethue.com': 'discovery.meethue.com',
    'www.googleapis.com': 'Google Calendar',
    'graph.microsoft.com': 'Microsoft Graph',
    'accounts.google.com': 'accounts.google.com',
    'oauth2.googleapis.com': 'oauth2.googleapis.com',
    'login.microsoftonline.com': 'login.microsoftonline.com',
    'api.calendly.com': 'Calendly',
    'discord.com': 'Discord',
    'github.com': 'GitHub',
    'raw.githubusercontent.com': 'raw.githubusercontent.com'
  };
  for (const host of hosts) {
    assert.ok(named[host], `new outbound host ${host}: add it to docs/TRUST.md and this list`);
    assert.ok(trust.includes(named[host]), `${host} is not described on the trust page`);
  }
});

test('power actions on the trust page match the dispatcher', () => {
  const dispatcher = read('electron/powerActionDispatcher.js');
  assert.match(dispatcher, /'\/s', '\/t', '0'/);
  assert.match(dispatcher, /user32\.dll,LockWorkStation/);
  assert.ok(trust.includes('shutdown.exe /s'));
  assert.ok(trust.includes('LockWorkStation'));
  assert.ok(trust.includes('LightsOut-AutopilotWatchdog'));
  assert.match(read('electron/watchdog.js'), /LightsOut-AutopilotWatchdog/);
});
