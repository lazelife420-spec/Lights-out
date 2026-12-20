'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../renderer-wifi.js');
const wifiGuard = require('../wifiGuard.js');

const ready = { chosen: true, provider: 'asus', routerIp: '192.168.1.1', routerPass: 'x', deviceMacs: ['AA-BB-CC-00-00-01', 'AA-BB-CC-00-00-02'], deviceIps: [] };

test('steps: each one waits for the one before, and the saved default is not a choice', () => {
  assert.equal(M.steps({ chosen: false, provider: 'webhook' }).next, 1);
  assert.equal(M.steps({ chosen: true, provider: 'asus', routerIp: '' }).next, 2);
  assert.equal(M.steps({ ...ready, routerPass: '' }).next, 2);
  assert.equal(M.steps({ chosen: true, provider: 'webhook', webhookUrl: 'homeassistant' }).next, 2);
  assert.equal(M.steps({ ...ready, deviceMacs: [] }).next, 3);
  assert.deepEqual([M.steps(ready).ready, M.steps(ready).next, M.steps(ready).count], [true, 0, 2]);
  assert.equal(M.steps({ chosen: true, provider: 'adapter' }).ready, true);
});

test('the one button always does the next thing', () => {
  const act = o => { const v = M.view({ config: ready, ...o }); return [v.state, v.button, v.act]; };
  assert.deepEqual(act({ config: { provider: 'webhook' } }), ['setup', 'Set it up', 'setup']);
  assert.deepEqual(act({}), ['ready', 'Turn it off now', 'block']);
  assert.deepEqual(act({ blocked: true }), ['off', 'Turn it back on', 'restore']);
  assert.deepEqual(act({ busy: 'off' }), ['off', 'One moment…', '']);
  // Giving the internet back never waits for a finished setup.
  assert.equal(M.view({ config: {}, asked: true }).act, 'restore');
  // This PC's own Wi-Fi asks first.
  const pc = { chosen: true, provider: 'adapter' };
  assert.equal(M.view({ config: pc }).act, 'confirm');
  assert.equal(M.view({ config: pc, confirming: true }).act, 'block');
});

test('"off" is said only when it was confirmed', () => {
  assert.doesNotMatch(M.view({ config: ready, asked: true }).title, /is off/);
  assert.match(M.view({ config: ready, asked: true }).sub, /did not confirm/);
  const held = [{ label: 'School nights', devices: 1, endsAt: '7:00 AM' }];
  assert.equal(M.view({ config: ready, held }).sub, 'School nights: 1 device, back on at 7:00 AM.');
  assert.equal(M.view({ config: ready, held: [{ ...held[0], restoreFailed: true }] }).state, 'warn');
});

test('finding devices keeps one row per real device and marks the router', () => {
  const rows = wifiGuard.cleanNeighbors([
    { IPAddress: '192.168.1.20', LinkLayerAddress: 'aa-bb-cc-00-00-01', InterfaceAlias: 'Wi-Fi' },
    { IPAddress: '192.168.1.1', LinkLayerAddress: 'AA-BB-CC-00-00-FE' },
    { IPAddress: '192.168.1.255', LinkLayerAddress: 'FF-FF-FF-FF-FF-FF' },
    { IPAddress: '224.0.0.22', LinkLayerAddress: '01-00-5E-00-00-16' },
    { IPAddress: '192.168.1.77', LinkLayerAddress: '00-00-00-00-00-00' },
    { IPAddress: '8.8.8.8', LinkLayerAddress: 'AA-BB-CC-00-00-09' },
    { IPAddress: '192.168.1.21', LinkLayerAddress: 'AA-BB-CC-00-00-01' }
  ], '192.168.1.1');
  assert.deepEqual(rows.map(r => [r.ip, r.mac, r.router]), [['192.168.1.1', 'AA-BB-CC-00-00-FE', true], ['192.168.1.20', 'AA-BB-CC-00-00-01', false]]);
});

test('a QA launch sends nothing while looking for devices', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /scanDevices\(\{ wake: !\(QA_POWER_LOCK \|\| INSTALLER_QA_MODE\) \}\)/);
});

test('every Wi-Fi control is on the Wi-Fi page, once', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const page = html.slice(html.indexOf('id="ns-panel-wifi"'), html.indexOf('id="ns-panel-lights"'));
  for (const id of ['btn-wifi-main', 'chk-wifi-block-dim', 'sel-wifi-provider', 'wifi-router-ip', 'wifi-router-pass', 'btn-wifi-find-router', 'btn-wifi-scan', 'wifi-device-list', 'sch-wifi-timers', 'btn-wifi-unblock-test', 'chk-wifi-unblock-cancel']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
});
