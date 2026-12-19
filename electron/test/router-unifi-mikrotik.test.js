'use strict';

// UniFi and MikroTik drivers against fake routers on loopback, and the watch
// for a new private address during a block. Never a real router or network.

const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');

const drivers = require('../routerDrivers');
const { httpPostWithMeta: post } = require('../wifiGuard');
const slip = require('../wifiSlipWatch');

const PHONE = 'AA:BB:CC:DD:EE:01';

function listen(t, handler) {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => handler(req, res, body));
    });
    t.after(() => server.close());
    server.listen(0, '127.0.0.1', () => resolve({ ip: '127.0.0.1', port: server.address().port, http: true }));
  });
}

function fakeUnifi({ ignore = false, refuse = false, headerToken = true } = {}) {
  const state = { blocked: new Set(), writes: 0, noToken: 0 };
  const jwt = `x.${Buffer.from(JSON.stringify({ csrfToken: 'tok' })).toString('base64url')}.y`;
  const handler = (req, res, body) => {
    const json = (code, data, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(data)); };
    if (req.url === '/api/auth/login') {
      if (refuse || JSON.parse(body).password !== 'pw') return json(401, {});
      return json(200, {}, { 'Set-Cookie': `TOKEN=${jwt}; Path=/; HttpOnly`, ...(headerToken ? { 'X-CSRF-Token': 'tok' } : {}) });
    }
    if (!String(req.headers.cookie).includes(jwt)) return json(401, {});
    if (req.url === '/proxy/network/api/s/default/cmd/stamgr') {
      if (req.headers['x-csrf-token'] !== 'tok') { state.noToken++; return json(403, {}); }
      state.writes++;
      const { cmd, mac } = JSON.parse(body);
      if (!ignore) state.blocked[cmd === 'block-sta' ? 'add' : 'delete'](mac);
      return json(200, { meta: { rc: 'ok' }, data: [{ mac }] });
    }
    const user = /\/stat\/user\/(.+)$/.exec(req.url);
    if (user) return json(200, { meta: { rc: 'ok' }, data: [{ mac: user[1], blocked: state.blocked.has(user[1]) }] });
    return json(404, {});
  };
  return { state, handler };
}

test('UniFi: blocks, confirms from the console, and gives Wi-Fi back', async t => {
  for (const headerToken of [true, false]) {
    const fake = fakeUnifi({ headerToken });
    const target = await listen(t, fake.handler);
    const unifi = drivers.createUnifi({ post });
    const on = await unifi.block(target, 'admin', 'pw', [PHONE]);
    assert.equal(on.success, true);
    assert.equal(on.confirmed, true);
    assert.deepEqual([...fake.state.blocked], [PHONE.toLowerCase()]);
    const back = await unifi.unblock(target, 'admin', 'pw', [PHONE]);
    assert.equal(back.confirmed, true);
    assert.equal(fake.state.blocked.size, 0);
    assert.equal(fake.state.noToken, 0);
  }
});

test('UniFi: never says blocked when the console disagrees, and a refused sign-in changes nothing', async t => {
  const liar = fakeUnifi({ ignore: true });
  const unifi = drivers.createUnifi({ post });
  const bad = await unifi.block(await listen(t, liar.handler), 'admin', 'pw', [PHONE]);
  assert.equal(bad.success, false);
  assert.equal(bad.mutationAttempted, true);
  const closed = fakeUnifi();
  const denied = await unifi.block(await listen(t, closed.handler), 'admin', 'secret-word', [PHONE]);
  assert.equal(denied.code, 'ROUTER_LOGIN_FAILED');
  assert.equal(denied.mutationAttempted, false);
  assert.equal(closed.state.writes, 0);
  assert.doesNotMatch(JSON.stringify(denied), /secret-word/);
});

function fakeMikrotik({ atEnd = false, missing = false } = {}) {
  const state = { next: 10, rules: [
    { '.id': '*1', chain: 'input', action: 'accept' },
    { '.id': '*0', chain: 'forward', action: 'passthrough', dynamic: 'true' },
    { '.id': '*2', chain: 'forward', action: 'fasttrack-connection', disabled: 'false' },
    { '.id': '*3', chain: 'forward', action: 'drop', 'src-mac-address': PHONE, comment: 'mine' }
  ] };
  const handler = (req, res, body) => {
    const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (missing) return json(404, {});
    if (req.headers.authorization !== `Basic ${Buffer.from('admin:pw').toString('base64')}`) return json(401, {});
    const data = JSON.parse(body);
    if (req.url.endsWith('/print')) return json(200, state.rules);
    if (req.url.endsWith('/remove')) { state.rules = state.rules.filter(r => r['.id'] !== data['.id']); return json(200, []); }
    if (req.url.endsWith('/add')) {
      const { 'place-before': before, ...rule } = data;
      const made = { '.id': `*${state.next++}`, disabled: 'false', ...rule };
      const at = atEnd || !before ? state.rules.length : state.rules.findIndex(r => r['.id'] === before);
      state.rules.splice(at, 0, made);
      return json(200, { ret: made['.id'] });
    }
    return json(404, {});
  };
  return { state, handler };
}

test('MikroTik: one rule ahead of everything, read back, and only its own rule removed', async t => {
  const fake = fakeMikrotik();
  const target = await listen(t, fake.handler);
  const mikrotik = drivers.createMikrotik({ post });
  const on = await mikrotik.block(target, 'admin', 'pw', [PHONE, 'AA:BB:CC:DD:EE:02']);
  assert.equal(on.confirmed, true);
  assert.equal(fake.state.rules.filter(r => r.comment === 'Lights Out').length, 2);
  await mikrotik.block(target, 'admin', 'pw', [PHONE]);
  assert.equal(fake.state.rules.filter(r => r.comment === 'Lights Out').length, 2, 'a second block adds nothing');
  const back = await mikrotik.unblock(target, 'admin', 'pw', [PHONE, 'AA:BB:CC:DD:EE:02']);
  assert.equal(back.confirmed, true);
  assert.deepEqual(fake.state.rules.map(r => r['.id']), ['*1', '*0', '*2', '*3']);
});

test('MikroTik: a rule that landed behind others is not called blocked; old firmware and bad passwords change nothing', async t => {
  const mikrotik = drivers.createMikrotik({ post });
  const late = await mikrotik.block(await listen(t, fakeMikrotik({ atEnd: true }).handler), 'admin', 'pw', [PHONE]);
  assert.equal(late.success, false);
  assert.equal(late.mutationAttempted, true);
  const old = await mikrotik.block(await listen(t, fakeMikrotik({ missing: true }).handler), 'admin', 'pw', [PHONE]);
  assert.equal(old.code, 'ROUTER_UNSUPPORTED');
  const closed = fakeMikrotik();
  const denied = await mikrotik.block(await listen(t, closed.handler), 'admin', 'nope', [PHONE]);
  assert.equal(denied.code, 'ROUTER_LOGIN_FAILED');
  assert.equal(closed.state.rules.length, 4);
});

const entry = (ip, mac, type = 'dynamic') => ({ ip, mac, type });
const NEW = entry('192.168.1.40', 'da:a1:19:00:00:07');

test('a new private address during a block is named once, and nothing is said after Wi-Fi is back', async () => {
  let arp = [entry('192.168.1.1', '00:11:22:33:44:55'), entry('192.168.1.9', 'e6:00:00:00:00:01')];
  const said = [];
  const watch = slip.createSlipWatch({
    read: () => ({ arp, gateways: [{ iface: '192.168.1.5' }] }), notify: text => said.push(text),
    sweepNetwork: async () => {}, wait: async () => {}, setTimer: () => 1, clearTimer: () => {}
  });
  const config = { provider: 'netgear', deviceMacs: [PHONE], deviceNames: { [PHONE.toLowerCase()]: 'Sam\'s phone' } };
  await watch.blocked(config);
  assert.deepEqual(await watch.check(), [], 'a private address that was already here is not news');
  arp = [...arp, entry('192.168.1.30', '00:aa:bb:cc:dd:ee'), NEW];
  await watch.check();
  await watch.check();
  assert.equal(said.length, 1);
  assert.match(said[0], /could be Sam's phone/);
  assert.match(said[0], /or just a visitor/);
  watch.restored(config);
  assert.equal(watch.active(), false);
  arp = [...arp, entry('192.168.1.41', 'da:a1:19:00:00:08')];
  await watch.check();
  assert.equal(said.length, 1);
});

test('the watch runs only for router and webhook blocks, and only looks at a home network', async () => {
  const watch = slip.createSlipWatch({ read: () => ({ arp: [], gateways: [] }), notify: () => {}, sweepNetwork: async () => {}, wait: async () => {} });
  await watch.blocked({ provider: 'adapter', deviceMacs: [PHONE] });
  assert.equal(watch.active(), false);
  assert.equal(slip.sweepTargets('192.168.1.5').length, 253);
  assert.deepEqual(slip.sweepTargets('8.8.8.8'), []);
  assert.deepEqual(slip.sweepTargets(undefined), []);
});
