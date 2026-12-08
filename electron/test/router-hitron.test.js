'use strict';

// Wi-Fi Guard's Hitron driver against fake gateways on loopback: the web
// admin of ISP builds (CGNM-2250 style: GoAhead, /goform/login, data/*.asp
// reads found from the admin's own scripts) and the CODA app API. The driver
// must say "blocked" only when the fake gateway's own Device Filter shows it,
// never touch the owner's own rules, and put back what it read if a write
// does not take. Never a real router.

const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const { URLSearchParams } = require('node:url');

const drivers = require('../routerDrivers');
const wifiGuard = require('../wifiGuard');

const post = wifiGuard.httpPostWithMeta;
const PHONE = 'aa:bb:cc:dd:ee:01';
const TABLET = 'AA-BB-CC-DD-EE-02';
const OWNER_DEVICE = '11:22:33:44:55:66';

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

const json = (res, value, headers = {}) => { res.writeHead(200, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(value)); };
const redirect = (res, to, headers = {}) => { res.writeHead(302, { Location: to, ...headers }); res.end(); };

// login: 'cgnm' (CGNM-2250 login.htm: user/pwd/rememberMe/pwdCookieFlag,
// reply "index.htm"), 'cgnm-nocookie' (same, session by address only) or
// 'legacy' (usr/pwd/forcelogoff/preSession, userid cookie).
function fakeWebGateway({ password = 'pw', rules = [], type = 'Allow All', ignoreWrite = false, loginRedirects = false, hideFilter = false, login = 'cgnm' } = {}) {
  const state = { type, rules: rules.map(rule => ({ ...rule })), writes: 0, posts: [], logouts: 0, bodies: [], logins: 0, session: false };
  const signedIn = req => (login === 'cgnm-nocookie' ? state.session : /(^|;\s*)userid=u42/.test(String(req.headers.cookie || '')));
  const handler = (req, res, body) => {
    state.bodies.push(body);
    const path = req.url.split('?')[0];
    if (req.method === 'POST') state.posts.push(path);
    if (path === '/1/Device/Users/Login') return json(res, { errCode: '998', errMsg: 'App feature is not enabled!' });
    if (path === '/login.htm') {
      res.writeHead(200, login === 'legacy' ? { 'Set-Cookie': 'preSession=p7; Path=/' } : {});
      res.end('<html>login</html>');
      return;
    }
    if (path === '/goform/login') {
      state.logins += 1;
      const form = new URLSearchParams(body);
      if (login === 'legacy') {
        if (!form.get('usr')) { res.writeHead(200); res.end('Username or password must not be empty'); return; }
        const ok = form.get('usr') === 'cusadmin' && form.get('pwd') === password && form.get('preSession') === 'p7' && /preSession=p7/.test(String(req.headers.cookie || ''));
        if (!ok) { res.writeHead(200); res.end('Username or password is wrong'); return; }
        if (loginRedirects) return redirect(res, '/index.htm', { 'Set-Cookie': 'userid=u42; Path=/' });
        res.writeHead(200, { 'Set-Cookie': 'userid=u42; Path=/' }); res.end('success'); return;
      }
      if (!form.get('user') || !form.get('pwd')) { res.writeHead(200); res.end('Username or password must not be empty'); return; }
      const ok = form.get('user') === 'cusadmin' && form.get('pwd') === password && form.get('rememberMe') === '0' && form.get('pwdCookieFlag') === '0';
      if (!ok) { res.writeHead(200); res.end('Wrong Password'); return; }
      state.session = true;
      res.writeHead(200, login === 'cgnm-nocookie' ? {} : { 'Set-Cookie': 'userid=u42; Path=/' });
      res.end('index.htm');
      return;
    }
    if (!signedIn(req)) return redirect(res, '/login.htm');
    if (path === '/index.htm') { res.writeHead(200); res.end('<html><script src="lib/thirdparty/jquery-1.8.3.js"></script><script src="js/menu.js"></script><a href="security.htm">Security</a></html>'); return; }
    if (path === '/js/menu.js') { res.writeHead(200); res.end("function out(){ $.get('goform/logout'); } var conn = 'data/getConnectInfo.asp';"); return; }
    if (path === '/security.htm') {
      res.writeHead(200);
      res.end(hideFilter ? '<html>Firewall</html>'
        : "<html><script>$.getJSON('data/getDeviceFilter.asp'); $.post('goform/DeviceFilter', {model: x});</script></html>");
      return;
    }
    if (path === '/goform/logout') { state.logouts += 1; res.writeHead(200); res.end('bye'); return; }
    if (path === '/data/getDeviceFilter.asp') return json(res, { Type: state.type, Rules_List: state.rules });
    if (path === '/goform/DeviceFilter') {
      state.writes += 1;
      if (ignoreWrite) { res.writeHead(200); res.end('OK'); return; }
      const model = JSON.parse(new URLSearchParams(body).get('model'));
      state.type = model.Type;
      state.rules = model.Rules_List;
      return json(res, { errCode: '000', errMsg: '' });
    }
    res.writeHead(404); res.end();
  };
  return { state, handler };
}

function fakeCoda({ password = 'pw' } = {}) {
  const state = { type: 'Allow All', rules: [], puts: [] };
  const handler = (req, res, body) => {
    const path = req.url.split('?')[0];
    const form = new URLSearchParams(body);
    if (path === '/1/Device/Users/Login') {
      const model = JSON.parse(form.get('model') || '{}');
      if (model.username !== 'cusadmin' || model.password !== password) return json(res, { result: 'fail', errCode: '001' });
      return json(res, { result: 'success' }, { 'Set-Cookie': 'session=c1; Path=/' });
    }
    if (String(req.headers.cookie || '') !== 'session=c1') return json(res, { errCode: '003', errMsg: 'not logged in' });
    if (path === '/1/Device/Users/CSRF') return json(res, { CSRF: 'tok9', errCode: '000' });
    if (path === '/1/Device/Users/Logout') return json(res, { errCode: '000' });
    if (path === '/1/Device/Firewall/DeviceFilter') {
      if (req.method === 'GET') return json(res, { Type: state.type, Rules_List: state.rules, errCode: '000', errMsg: '' });
      state.puts.push({ method: form.get('_method'), csrf: form.get('csrf') });
      if (form.get('csrf') !== 'tok9' || form.get('_method') !== 'PUT') return json(res, { errCode: '005', errMsg: 'csrf' });
      const model = JSON.parse(form.get('model'));
      state.type = model.Type; state.rules = model.Rules_List;
      return json(res, { errCode: '000', errMsg: '' });
    }
    res.writeHead(404); res.end();
  };
  return { state, handler };
}

async function withGateway(fake, fn) {
  const server = await listen(fake.handler);
  try { return await fn({ ip: '127.0.0.1', port: server.address().port }); } finally { server.close(); }
}

test('web admin: finds Device Filter itself, blocks with its own rule, confirms, then gives Wi-Fi back', async () => {
  for (const options of [{ login: 'cgnm' }, { login: 'cgnm-nocookie' }, { login: 'legacy' }, { login: 'legacy', loginRedirects: true }]) {
    const fake = fakeWebGateway(options);
    const hitron = drivers.createHitron({ post });
    await withGateway(fake, async target => {
      const blocked = await hitron.block(target, 'cusadmin', 'pw', [PHONE, TABLET]);
      assert.equal(blocked.success, true, blocked.error);
      assert.equal(blocked.confirmed, true);
      assert.deepEqual(blocked.devices.map(d => d.state), ['blocked', 'blocked']);
      assert.equal(fake.state.type, 'Block Listed');
      assert.deepEqual(fake.state.rules.map(r => [r.hostName, r.macAddr, r.managed, r.blockAllTime]),
        [['LightsOutEE01', 'AA:BB:CC:DD:EE:01', 'YES', 'YES'], ['LightsOutEE02', 'AA:BB:CC:DD:EE:02', 'YES', 'YES']]);
      const back = await hitron.unblock(target, 'cusadmin', 'pw', [PHONE, TABLET]);
      assert.equal(back.success, true, back.error);
      assert.deepEqual(back.devices.map(d => d.state), ['allowed', 'allowed']);
      assert.equal(fake.state.type, 'Allow All');
      assert.deepEqual(fake.state.rules, []);
      assert.equal(fake.state.logouts, 2, 'signs out of the admin page each time');
    });
  }
});

test('the owner\'s own Device Filter rules are never touched', async () => {
  const fake = fakeWebGateway({ rules: [{ hostName: 'Kids iPad', macAddr: OWNER_DEVICE, managed: 'YES', blockAllTime: 'NO' }] });
  await withGateway(fake, async target => {
    const result = await drivers.createHitron({ post }).block(target, 'cusadmin', 'pw', [PHONE]);
    assert.equal(result.success, false);
    assert.equal(result.code, 'ROUTER_UNSUPPORTED');
    assert.equal(result.mutationAttempted, false);
    assert.match(result.error, /your own managed devices/);
    assert.equal(fake.state.writes, 0);
    assert.equal(fake.state.type, 'Allow All');
  });
  const listed = fakeWebGateway({ type: 'Allow Listed' });
  await withGateway(listed, async target => {
    const result = await drivers.createHitron({ post }).block(target, 'cusadmin', 'pw', [PHONE]);
    assert.equal(result.code, 'ROUTER_UNSUPPORTED');
    assert.equal(listed.state.writes, 0);
  });
});

test('a write the gateway does not take is reported failed and the previous settings go back', async () => {
  const fake = fakeWebGateway({ ignoreWrite: true });
  await withGateway(fake, async target => {
    const result = await drivers.createHitron({ post }).block(target, 'cusadmin', 'pw', [PHONE]);
    assert.equal(result.success, false);
    assert.equal(result.code, 'NOT_CONFIRMED');
    assert.equal(result.devices[0].state, 'failed');
    assert.equal(fake.state.writes, 2, 'the block, then the previous settings written back');
    assert.equal(fake.state.type, 'Allow All');
  });
});

test('a wrong password or a missing Device Filter changes nothing', async () => {
  const fake = fakeWebGateway();
  await withGateway(fake, async target => {
    const result = await drivers.createHitron({ post }).block(target, 'cusadmin', 'wrong', [PHONE]);
    assert.equal(result.code, 'ROUTER_LOGIN_FAILED');
    assert.equal(result.mutationAttempted, false);
    assert.equal(result.routerSaid, 'Wrong Password', 'the router\'s own reply is shown');
    assert.match(result.error, /it said: "Wrong Password"/);
    assert.doesNotMatch(result.error, /wrong"|pwd=/, 'never the request');
    assert.equal(fake.state.logins, 1, 'a password is tried once');
    assert.equal(fake.state.writes, 0);
  });
  const hidden = fakeWebGateway({ hideFilter: true });
  await withGateway(hidden, async target => {
    const result = await drivers.createHitron({ post }).block(target, 'cusadmin', 'pw', [PHONE]);
    assert.equal(result.code, 'ROUTER_UNSUPPORTED');
    assert.match(result.error, /could not find/);
    assert.deepEqual(hidden.state.posts.filter(p => p !== '/goform/login' && p !== '/1/Device/Users/Login'), []);
  });
  const closed = await drivers.createHitron({ post }).block({ ip: '127.0.0.1', port: 1 }, 'cusadmin', 'pw', [PHONE]);
  assert.equal(closed.code, 'ROUTER_UNREACHABLE');
});

test('Check router signs in and reads, changes nothing, and reports no MAC or password', async () => {
  const fake = fakeWebGateway({ rules: [] });
  await withGateway(fake, async target => {
    const report = await drivers.createHitron({ post }).probe(target, 'cusadmin', 'pw');
    assert.equal(report.success, true);
    assert.equal(report.changed, false);
    assert.equal(report.ready, true);
    assert.equal(report.api, 'web');
    assert.equal(report.endpoints.read, '/data/getDeviceFilter.asp');
    assert.equal(report.endpoints.write, '/goform/DeviceFilter');
    assert.equal(report.filter.type, 'Allow All');
    assert.equal(fake.state.writes, 0);
    const text = JSON.stringify(report);
    assert.doesNotMatch(text, /pw"|cusadmin|u42|p7/);
    assert.equal(fake.state.logins, 1);
  });
  const owned = fakeWebGateway({ rules: [{ hostName: 'Kids iPad', macAddr: OWNER_DEVICE, managed: 'YES' }] });
  await withGateway(owned, async target => {
    const report = await drivers.createHitron({ post }).probe(target, 'cusadmin', 'pw');
    assert.equal(report.ready, false);
    assert.doesNotMatch(JSON.stringify(report), /11:22:33/);
  });
});

test('CODA app API: signs in, sends the CSRF token with PUT, confirms and restores', async () => {
  const fake = fakeCoda();
  await withGateway(fake, async target => {
    const hitron = drivers.createHitron({ post });
    const blocked = await hitron.block(target, 'cusadmin', 'pw', [PHONE]);
    assert.equal(blocked.success, true, blocked.error);
    assert.equal(blocked.confirmed, true);
    assert.equal(fake.state.type, 'Block Listed');
    assert.deepEqual(fake.state.puts[0], { method: 'PUT', csrf: 'tok9' });
    const back = await hitron.unblock(target, 'cusadmin', 'pw', [PHONE]);
    assert.equal(back.success, true);
    assert.equal(fake.state.type, 'Allow All');
    assert.deepEqual(fake.state.rules, []);
  });
});

test('Device Filter replies are read whatever their exact field names', () => {
  const parsed = drivers.parseHitronFilter('{"blockRule":"Block Listed","list":[{"name":"LightsOutEE01","mac":"aa-bb-cc-dd-ee-01","enable":"1"}]}');
  assert.equal(parsed.type, 'Block Listed');
  assert.equal(parsed.rules[0].mac, 'AA:BB:CC:DD:EE:01');
  assert.equal(parsed.rules[0].managed, true);
  assert.equal(drivers.parseHitronFilter('{"Type":"3","Rules_List":[]}'), null, 'an unknown mode is not guessed');
  assert.equal(drivers.parseHitronFilter('<html>login</html>'), null);
  assert.equal(drivers.hitronRuleName('aa:bb:cc:dd:ee:0f'), 'LightsOutEE0F');
  const found = drivers.findHitronEndpoints(["$.get('data/getDeviceFilter.asp'); post('/goform/DeviceFilter'); x='data/getConnectInfo.asp'; y='goform/logout'"]);
  assert.deepEqual(found.read, ['/data/getDeviceFilter.asp']);
  assert.deepEqual(found.write, ['/goform/DeviceFilter']);
  assert.deepEqual(found.devices, ['/data/getConnectInfo.asp']);
  assert.deepEqual(found.logout, ['/goform/logout']);
});

test('Wi-Fi Guard sends Hitron credentials only to a private router address', async () => {
  const refused = await wifiGuard.blockInternet({ provider: 'hitron', routerIp: '8.8.8.8', routerUser: 'cusadmin', routerPass: 'pw', deviceMacs: [PHONE] });
  assert.equal(refused.success, false);
  assert.match(refused.error, /private\/local/);
  const probe = await wifiGuard.probeRouter({ provider: 'netgear', routerIp: '192.168.0.1' });
  assert.match(probe.error, /Hitron/);
});

test('a GoAhead reply with bare-LF header lines and a dropped connection still reads (Hitron only)', async () => {
  const net = require('node:net');
  const server = net.createServer(socket => {
    socket.once('data', () => {
      socket.end('HTTP/1.0 200 OK\nServer: GoAhead-Webs\nContent-Type: text/html\nSet-Cookie: userid=u42; path=/\n\n{"errCode":"998","errMsg":"App feature is not enabled!"}');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/1/Device/Users/Login`;
  try {
    await assert.rejects(post(url, 'x=1', {}), 'the strict parser is still the default');
    const reply = await post(url, 'x=1', {}, { lenient: true });
    assert.match(reply.body, /998/);
    assert.equal(reply.cookieHeader, 'userid=u42');
  } finally { server.close(); }
});

test('an empty user name or password is refused before anything reaches the gateway', async () => {
  const fake = fakeWebGateway();
  await withGateway(fake, async target => {
    const hitron = drivers.createHitron({ post });
    const noPass = await hitron.probe(target, 'cusadmin', '');
    assert.equal(noPass.code, 'ROUTER_LOGIN_MISSING');
    assert.match(noPass.error, /Enter the router password/);
    const noUser = await hitron.block(target, ' ', 'pw', [PHONE]);
    assert.match(noUser.error, /user name \(usually cusadmin\)/);
    assert.equal(noUser.mutationAttempted, false);
    assert.equal(fake.state.bodies.length, 0, 'no request at all');
  });
});
