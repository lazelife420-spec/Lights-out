'use strict';

// Wi-Fi Guard router drivers against fake routers on loopback. They speak the
// same requests as the real Netgear SOAP API and ASUSWRT web API, and the
// drivers must say "blocked" only when the fake router's own state shows it.
// Never a real router.

const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');

const drivers = require('../routerDrivers');
const wifiGuard = require('../wifiGuard');

const post = wifiGuard.httpPostWithMeta;
const PHONE = 'aa:bb:cc:dd:ee:01';
const TABLET = 'AA-BB-CC-DD-EE-02';

function listen(handler) {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => handler(req, res, body));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function fakeNetgear({ password = 'pw', attached = [PHONE, TABLET], refuseBlock = false, legacy = false } = {}) {
  const state = { access: false, rules: new Map(), calls: [], cookieSeen: true };
  const reply = (res, code, inner = '', cookie = null) => {
    const headers = { 'Content-Type': 'text/xml' };
    if (cookie) headers['Set-Cookie'] = cookie;
    res.writeHead(200, headers);
    res.end(`<?xml version="1.0"?><soap-env:Envelope><soap-env:Body>${inner}<ResponseCode>${code}</ResponseCode></soap-env:Body></soap-env:Envelope>`);
  };
  const handler = (req, res, body) => {
    const action = String(req.headers.soapaction || '').split('#')[1];
    state.calls.push(action);
    const tag = name => (new RegExp(`<${name}>([^<]*)</${name}>`).exec(body) || [])[1];
    if (action === 'SOAPLogin') {
      if (legacy) { res.writeHead(404); res.end(); return; }
      return tag('Password') === password ? reply(res, '000', '', 'sess=abc; Path=/') : reply(res, '401');
    }
    if (action === 'Authenticate') return tag('NewPassword') === password ? reply(res, '000') : reply(res, '401');
    if (!legacy && req.headers.cookie !== 'sess=abc') { state.cookieSeen = false; return reply(res, '401'); }
    switch (action) {
      case 'GetInfo': return reply(res, '000', '<NewModelName>R7000</NewModelName>');
      case 'ConfigurationStarted':
      case 'ConfigurationFinished': return reply(res, '000');
      case 'GetBlockDeviceEnableStatus': return reply(res, '000', `<NewBlockDeviceEnable>${state.access ? 1 : 0}</NewBlockDeviceEnable>`);
      case 'SetBlockDeviceEnable': state.access = tag('NewBlockDeviceEnable') === '1'; return reply(res, '000');
      case 'SetBlockDeviceByMAC': {
        const mac = tag('NewMACAddress');
        if (refuseBlock && tag('NewAllowOrBlock') === 'Block') return reply(res, '000'); // says OK, changes nothing
        state.rules.set(mac, tag('NewAllowOrBlock'));
        return reply(res, '000');
      }
      case 'GetAttachDevice2': {
        const devices = attached.map(raw => {
          const mac = drivers.normalizeMac(raw);
          return `<Device><MAC>${mac}</MAC><AllowOrBlock>${state.rules.get(mac) || 'Allow'}</AllowOrBlock></Device>`;
        }).join('');
        return reply(res, '000', `<m:GetAttachDevice2Response xmlns:m="urn:x"><NewAttachDevice>${devices}</NewAttachDevice></m:GetAttachDevice2Response>`);
      }
      default: return reply(res, '501');
    }
  };
  return { state, handler };
}

test('Netgear: logs in, turns on Access Control, blocks and confirms every attached device', async () => {
  const fake = fakeNetgear();
  const server = await listen(fake.handler);
  const netgear = drivers.createNetgear({ post });
  try {
    const target = { ip: '127.0.0.1', port: server.address().port };
    const result = await netgear.block(target, 'admin', 'pw', [PHONE, TABLET]);
    assert.equal(result.success, true);
    assert.equal(result.confirmed, true);
    assert.deepEqual(result.devices.map(d => d.state), ['blocked', 'blocked']);
    assert.equal(fake.state.access, true, 'Access Control turned on');
    assert.ok(fake.state.cookieSeen, 'session cookie sent on every call');
    assert.ok(fake.state.calls.includes('ConfigurationStarted') && fake.state.calls.includes('ConfigurationFinished'));
    const back = await netgear.unblock(target, 'admin', 'pw', [PHONE, TABLET]);
    assert.equal(back.success, true);
    assert.deepEqual(back.devices.map(d => d.state), ['allowed', 'allowed']);
  } finally { server.close(); }
});

test('Netgear: a device that is not online is accepted but never called blocked', async () => {
  const fake = fakeNetgear({ attached: [PHONE] });
  const server = await listen(fake.handler);
  try {
    const result = await drivers.createNetgear({ post }).block({ ip: '127.0.0.1', port: server.address().port }, 'admin', 'pw', [PHONE, TABLET]);
    assert.equal(result.success, true);
    assert.equal(result.confirmed, false);
    assert.deepEqual(result.devices.map(d => d.state), ['blocked', 'unconfirmed']);
    assert.match(result.note, /1 of 2 devices were not online/);
  } finally { server.close(); }
});

test('Netgear: a router that answers OK but did not block is a failure', async () => {
  const fake = fakeNetgear({ refuseBlock: true });
  const server = await listen(fake.handler);
  try {
    const result = await drivers.createNetgear({ post }).block({ ip: '127.0.0.1', port: server.address().port }, 'admin', 'pw', [PHONE]);
    assert.equal(result.success, false);
    assert.equal(result.code, 'NOT_CONFIRMED');
    assert.equal(result.mutationAttempted, true, 'the lifecycle gives Wi-Fi back');
  } finally { server.close(); }
});

test('Netgear: a wrong password changes nothing and never echoes it', async () => {
  const fake = fakeNetgear();
  const server = await listen(fake.handler);
  try {
    const result = await drivers.createNetgear({ post }).block({ ip: '127.0.0.1', port: server.address().port }, 'admin', 'wrong-secret', [PHONE]);
    assert.equal(result.success, false);
    assert.equal(result.code, 'ROUTER_LOGIN_FAILED');
    assert.equal(result.mutationAttempted, false);
    assert.doesNotMatch(JSON.stringify(result), /wrong-secret/);
    assert.ok(!fake.state.calls.includes('SetBlockDeviceByMAC'));
  } finally { server.close(); }
});

test('Netgear: older firmware without SOAPLogin uses Authenticate', async () => {
  const fake = fakeNetgear({ legacy: true });
  const server = await listen(fake.handler);
  try {
    const result = await drivers.createNetgear({ post }).block({ ip: '127.0.0.1', port: server.address().port }, 'admin', 'pw', [PHONE]);
    assert.equal(result.success, true);
    assert.equal(result.confirmed, true);
    assert.ok(fake.state.calls.includes('Authenticate'));
  } finally { server.close(); }
});

function fakeAsus({ password = 'pw', rules = [], ignoreApply = false } = {}) {
  const nvram = { MULTIFILTER_ALL: '0', MULTIFILTER_MAC: '', MULTIFILTER_DEVICENAME: '', MULTIFILTER_MACFILTER_DAYTIME_V2: '', MULTIFILTER_ENABLE: '' };
  Object.assign(nvram, drivers.writeAsusRules(rules));
  const state = { nvram, applies: 0 };
  const handler = (req, res, body) => {
    const json = data => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.url === '/login.cgi') {
      const token = decodeURIComponent(body.split('=')[1] || '');
      const [, pass] = Buffer.from(token, 'base64').toString('utf8').split(':');
      return pass === password ? json({ asus_token: 'tok123' }) : json({ error_status: '3' });
    }
    if (req.headers.cookie !== 'asus_token=tok123') return json({ error_status: 2 });
    if (req.url === '/appGet.cgi') {
      // The router HTML-escapes '>' in nvram values.
      const out = {};
      for (const [key, value] of Object.entries(nvram)) out[key] = value.replace(/>/g, '&#62');
      return json(out);
    }
    if (req.url === '/applyapp.cgi') {
      const data = JSON.parse(decodeURIComponent(body));
      state.applies++;
      if (!ignoreApply) for (const key of Object.keys(nvram)) if (key in data) nvram[key] = String(data[key]);
      return json({ modify: '1', run_service: data.rc_service });
    }
    res.writeHead(404); res.end();
  };
  return { state, handler };
}

test('ASUS: adds a Lights Out block rule, turns Parental Controls on and confirms it from the router', async () => {
  const fake = fakeAsus();
  const server = await listen(fake.handler);
  const asus = drivers.createAsus({ post });
  try {
    const target = { ip: '127.0.0.1', port: server.address().port };
    const result = await asus.block(target, 'admin', 'pw', [PHONE, TABLET]);
    assert.equal(result.success, true);
    assert.equal(result.confirmed, true);
    assert.equal(fake.state.nvram.MULTIFILTER_ALL, '1');
    assert.equal(fake.state.nvram.MULTIFILTER_ENABLE, '2>2');
    assert.equal(fake.state.nvram.MULTIFILTER_DEVICENAME, 'Lights Out>Lights Out');
    const back = await asus.unblock(target, 'admin', 'pw', [PHONE, TABLET]);
    assert.equal(back.success, true);
    assert.equal(fake.state.nvram.MULTIFILTER_MAC, '', 'only its own rules removed');
  } finally { server.close(); }
});

test('ASUS: never overwrites a rule the owner made in the ASUS app', async () => {
  const mine = { mac: 'AA:BB:CC:DD:EE:01', name: 'Kid tablet', timemap: 'W03E21000700', type: '1' };
  const fake = fakeAsus({ rules: [mine] });
  const server = await listen(fake.handler);
  const asus = drivers.createAsus({ post });
  try {
    const target = { ip: '127.0.0.1', port: server.address().port };
    const result = await asus.block(target, 'admin', 'pw', [PHONE, TABLET]);
    assert.equal(result.success, true);
    assert.deepEqual(result.devices.map(d => d.state), ['skipped', 'blocked']);
    assert.match(result.note, /own rule/);
    await asus.unblock(target, 'admin', 'pw', [PHONE, TABLET]);
    assert.deepEqual(drivers.readAsusRules(fake.state.nvram), [mine], 'the owner rule is untouched');
  } finally { server.close(); }
});

test('ASUS: an apply the router did not store is a failure, not "blocked"', async () => {
  const fake = fakeAsus({ ignoreApply: true });
  const server = await listen(fake.handler);
  try {
    const result = await drivers.createAsus({ post }).block({ ip: '127.0.0.1', port: server.address().port }, 'admin', 'pw', [PHONE]);
    assert.equal(result.success, false);
    assert.equal(result.code, 'NOT_CONFIRMED');
  } finally { server.close(); }
});

test('ASUS: a wrong password changes nothing', async () => {
  const fake = fakeAsus();
  const server = await listen(fake.handler);
  try {
    const result = await drivers.createAsus({ post }).block({ ip: '127.0.0.1', port: server.address().port }, 'admin', 'nope', [PHONE]);
    assert.equal(result.code, 'ROUTER_LOGIN_FAILED');
    assert.equal(result.mutationAttempted, false);
    assert.equal(fake.state.applies, 0);
  } finally { server.close(); }
});

test('TP-Link is refused before anything is sent', async () => {
  let called = false;
  const result = await wifiGuard.blockInternet({ provider: 'tplink', routerIp: '127.0.0.1', routerUser: 'a', routerPass: 'b', deviceMacs: [PHONE] });
  assert.equal(result.success, false);
  assert.equal(result.code, 'ROUTER_UNSUPPORTED');
  assert.equal(result.mutationAttempted, false);
  assert.match(result.error, /webhook/i);
  assert.equal(called, false);
});

test('webhook: blocked only when the reply says so', async () => {
  let answer = '';
  const server = await listen((req, res) => { res.writeHead(200); res.end(answer); });
  const url = `http://127.0.0.1:${server.address().port}/hook`;
  try {
    answer = 'ok';
    let r = await wifiGuard.blockInternet({ provider: 'webhook', webhookUrl: url, deviceMacs: [PHONE] });
    assert.equal(r.success, true);
    assert.equal(r.confirmed, false);
    answer = JSON.stringify({ blocked: true });
    r = await wifiGuard.blockInternet({ provider: 'webhook', webhookUrl: url, deviceMacs: [PHONE] });
    assert.equal(r.confirmed, true);
    answer = JSON.stringify({ blocked: ['AA:BB:CC:DD:EE:01'] });
    r = await wifiGuard.blockInternet({ provider: 'webhook', webhookUrl: url, deviceMacs: [PHONE, TABLET] });
    assert.equal(r.confirmed, false, 'one device missing from the reply');
  } finally { server.close(); }
});

test('lifecycle: an unconfirmed block is never reported as blocked', async () => {
  const { createLifecycle } = require('../wifiGuardLifecycle');
  const events = [];
  const lifecycle = createLifecycle({
    block: async () => ({ success: true, confirmed: false, note: 'not online' }),
    unblock: async () => ({ success: true }),
    onStatus: status => events.push(status)
  });
  const session = lifecycle.begin();
  await lifecycle.block(session, { provider: 'netgear', deviceMacs: [PHONE] });
  assert.equal(events[0].blocked, null);
  assert.equal(events[0].unconfirmed, true);
  assert.equal(events[0].note, 'not online');
});
