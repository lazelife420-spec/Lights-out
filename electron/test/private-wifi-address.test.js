'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../privateWifiAddress');

test('a made-up (locally administered) address is private', () => {
  for (const mac of ['02:11:22:33:44:55', 'DA:A1:19:00:00:01', '6e-00-00-00-00-01', 'aa:bb:cc:dd:ee:ff', 'f2:00:00:00:00:00']) {
    assert.equal(P.isPrivate(mac), true, mac);
  }
});

test('a factory address is not private', () => {
  for (const mac of ['00:1a:2b:3c:4d:5e', 'AC:DE:48:00:11:22', '3c-22-fb-00-00-01', 'f0:18:98:00:00:00']) {
    assert.equal(P.isPrivate(mac), false, mac);
  }
});

test('anything that is not a MAC address is never flagged', () => {
  for (const mac of ['', null, undefined, 42, '192.168.1.5', '02:11:22:33:44', 'zz:11:22:33:44:55']) {
    assert.equal(P.isPrivate(mac), false, String(mac));
  }
});

test('the fix names each platform and says to add the device again', () => {
  assert.match(P.FIX, /iPhone/);
  assert.match(P.FIX, /Android/);
  assert.match(P.FIX, /Windows/);
  assert.match(P.FIX, /add it again/);
  assert.match(P.WHY, /Nothing needs installing/);
  assert.match(P.FIX, /Fixed/);
});

test('both Wi-Fi Guard device lists show the warning, and the file ships', () => {
  const dir = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(dir, 'renderer-family-remote.js'), 'utf8'), /PrivateWifiAddress\.isPrivate\(d\.mac\)/);
  assert.match(fs.readFileSync(path.join(dir, 'renderer-wifi-timers.js'), 'utf8'), /PrivateWifiAddress\.isPrivate\(row\.mac\)/);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.ok(html.indexOf('src="privateWifiAddress.js"') < html.indexOf('src="renderer-family-remote.js"'));
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).build.files.includes('privateWifiAddress.js'));
});
