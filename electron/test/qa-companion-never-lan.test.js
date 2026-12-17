'use strict';
// 11.8.0 made QA runs (power lock or installer QA) fall back from Same Wi-Fi
// to This PC only. The window state must describe that real listener: it used
// to report the saved "wifi" mode, so a QA run showed "Firewall action
// required" and a LAN pairing link for a listener that was never opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function extractFunction(name) {
  const header = mainSource.match(new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`));
  if (!header) throw new Error(`function ${name} not found`);
  let i = mainSource.indexOf('{', header.index + header[0].length) + 1;
  let depth = 1;
  while (depth > 0 && i < mainSource.length) {
    if (mainSource[i] === '{') depth++;
    else if (mainSource[i] === '}') depth--;
    i++;
  }
  return mainSource.slice(header.index, i);
}

function modeFor(rc, { powerLock = false, installerQa = false } = {}) {
  const ctx = vm.createContext({ QA_POWER_LOCK: powerLock, INSTALLER_QA_MODE: installerQa, process: { env: {} } });
  vm.runInContext(`${extractFunction('effectiveCompanionMode')}\nthis.f = effectiveCompanionMode;`, ctx);
  return ctx.f(rc);
}

test('a QA run turns a saved Same Wi-Fi into This PC only; nothing else changes', () => {
  assert.equal(modeFor({ mode: 'wifi' }, { powerLock: true }), 'local');
  assert.equal(modeFor({ enabled: true }, { installerQa: true }), 'local');
  assert.equal(modeFor({ mode: 'local' }, { powerLock: true }), 'local');
  assert.equal(modeFor({ mode: 'off' }, { powerLock: true }), 'off');
  assert.equal(modeFor({ mode: 'wifi' }), 'wifi', 'a normal run keeps Same Wi-Fi');
  assert.equal(modeFor({}), 'off');
});

test('the listener, the window state and the network monitor all use the same mode', () => {
  for (const name of ['startRemoteControl', 'getRemoteControlState', 'startCompanionNetworkMonitor']) {
    const body = extractFunction(name);
    assert.match(body, /effectiveCompanionMode\(rc\)/, `${name} reads the effective mode`);
    assert.doesNotMatch(body, /rc\.mode \|\| \(rc\.enabled/, `${name} never reads the saved mode directly`);
  }
});
