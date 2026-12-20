'use strict';

// Wi-Fi timers proof (docs/WIFI_TIMERS_V1.md, step 3) in the real Electron
// app: main process, preload, IPC, the settings file, the recovery record and
// the Schedule page. Not the browser preview.
//
// Safety: a throwaway profile (--user-data-dir), the QA power lock, Test Mode
// seeded on, tray suppressed, no LAN features. Wi-Fi Guard's own switch stays
// off, so no run blocks anything. The only Wi-Fi provider reached is a
// simulated webhook on loopback (127.0.0.1); a QA launch refuses any other
// webhook or router anyway. No timer is started. No real router, device or
// network is touched.
//
// What it proves:
//   5. (11.9) closed through a start, the next launch blocks for the rest of
//      that window only, logged "started late on wake".
//   1. a QA launch with a LAN webhook records the window as blocked and calls
//      nothing;
//   2. a Wi-Fi timer made in the Schedule editor, with Run Wi-Fi timers
//      switched on, blocks only its chosen device at its start, records the
//      window before the request, lives in wifiGuard.timers and starts no
//      timer;
//   3. a restart inside the window keeps the block and sends nothing again;
//   4. the relaunched app gives Wi-Fi back at the end, records "Wi-Fi given
//      back" and clears the recovery record.
//
// Usage: node scripts/wifi-timers-electron-proof.js [--source] [--out <dir>]
// On Linux, run it inside a session with an unlocked keyring and a display:
//   dbus-run-session -- sh -c 'printf proof | gnome-keyring-daemon --unlock \
//     --components=secrets >/dev/null; xvfb-run -a node scripts/wifi-timers-electron-proof.js --source'
// About 9 minutes: the window is the shortest allowed (5 minutes), and the
// app checks once a minute.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const source = process.argv.includes('--source');
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex > 0 ? path.resolve(process.argv[outIndex + 1]) : null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const ROOT = path.resolve(__dirname, '..');
const TABLET = 'AA:BB:CC:DD:EE:01';
const LAPTOP = 'AA:BB:CC:DD:EE:02';

function executable() {
  if (source) return require('electron');
  return require('./packaged-artifact-resolver').requirePackagedArtifact().executable;
}

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function until(check, message, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await check()) return; await wait(250); }
  throw new Error(message);
}

const hhmm = date => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
// The next whole minute at least `leadMs` away.
const nextMinute = (leadMs = 25000) => new Date(Math.ceil((Date.now() + leadMs) / 60000) * 60000);

// ── Simulated webhook on loopback ──────────────────────────────────────────
async function fakeWebhook() {
  const hook = { requests: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      let parsed = null;
      try { parsed = JSON.parse(body); } catch { parsed = { raw: body }; }
      hook.requests.push({ ...parsed, at: Date.now() });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  hook.url = `http://127.0.0.1:${server.address().port}/wifi`;
  hook.close = () => new Promise(resolve => server.close(resolve));
  return hook;
}

// ── One app launch, driven over CDP ────────────────────────────────────────
async function launch(userData) {
  const port = await freePort();
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--no-auto-start', '--disable-features=CalculateNativeWinOcclusion'];
  // Linux runs (a cloud box, not the shipped platform) need a running
  // gnome-keyring for the encrypted webhook URL; see the usage note above.
  // Windows uses DPAPI as shipped.
  if (process.platform !== 'win32') args.push('--no-sandbox', '--password-store=gnome-libsecret');
  if (source) args.unshift(ROOT);
  const env = { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1', LIGHTS_OUT_QA_POWER_LOCK: '1' };
  if (env.LIGHTS_OUT_QA_POWER_LOCK !== '1') throw new Error('refusing to run without the QA power lock');
  const child = spawn(executable(), args, { windowsHide: true, stdio: 'ignore', env });
  let page;
  await until(async () => {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item => item.type === 'page'); return Boolean(page); }
    catch { return false; }
  }, 'Lights Out page did not become ready', 30000);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let id = 0;
  const pending = new Map();
  ws.on('message', data => {
    const message = JSON.parse(data);
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    clearTimeout(item.timer);
    if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`CDP timeout: ${method}`)); }, 20000);
    pending.set(requestId, { resolve, reject, timer });
    ws.send(JSON.stringify({ id: requestId, method, params }));
  });
  const evaluate = async expression => {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result?.value;
  };
  await send('Runtime.enable');
  await send('Input.setIgnoreInputEvents', { ignore: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 860, deviceScaleFactor: 1, mobile: false });
  await until(() => evaluate(`typeof api !== 'undefined' && state.settingsLoaded === true && typeof window.refreshWifiTimers === 'function'`), 'Settings did not load');
  // 11.9: a release build ignores LIGHTS_OUT_QA_POWER_LOCK and would really
  // reach the network. Stop before anything is saved unless the app itself
  // says this is a QA launch (use --source, or a QA build: npm run build:qa).
  if ((await evaluate('api.getWifiTimers().then(v => v && v.qaLaunch)')) !== true) {
    try { child.kill(); } catch {}
    throw new Error('refusing to run: this build is not in QA mode (use --source or npm run build:qa)');
  }
  const close = async () => {
    try { await Promise.race([send('Browser.close'), wait(2000)]); } catch {}
    try { ws.close(); } catch {}
    await wait(1500);
    if (child.exitCode === null) {
      if (process.platform === 'win32') {
        await new Promise(resolve => {
          const killer = spawn('taskkill.exe', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
          killer.once('error', resolve); killer.once('exit', resolve);
        });
      } else {
        child.kill('SIGKILL');
        await wait(500);
      }
    }
  };
  return { send, evaluate, close };
}

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-wifi-timers-'));
  const settingsFile = path.join(userData, 'settings.json');
  const recordFile = path.join(userData, 'wifi-timer-recovery.json');
  fs.writeFileSync(settingsFile, JSON.stringify({
    app: { dryRun: true, onboarded: true, sound: 'Off' },
    companion: { enabled: false }, family: { enabled: false }, remoteControl: { enabled: false, mode: 'off' },
    wifiGuard: { enabled: false }, contentBlocker: { enabled: false }
  }, null, 2));
  const results = { executable: executable(), source, userData, checks: [], scope: 'Real Electron app, isolated profile, QA power lock, a simulated webhook on loopback. No router, LAN device or real network was used.' };
  const pass = name => { results.checks.push(name); console.log(`  PASS  ${name}`); };
  const shot = async (app, name) => {
    if (!outDir) return;
    fs.mkdirSync(outDir, { recursive: true });
    await wait(500);
    const { data } = await app.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, `${name}-${source ? 'source' : 'packaged'}.png`), Buffer.from(data, 'base64'));
  };
  const record = () => { try { return JSON.parse(fs.readFileSync(recordFile, 'utf8')).windows; } catch { return []; } };
  const outcomes = async (app, name) => ((await app.evaluate('api.getCalendarSettings()')).routineOutcomes || []).filter(e => e.name === name);

  const hook = await fakeWebhook();
  let app = null;
  try {
    app = await launch(userData);

    // 1. A QA launch never reaches a LAN webhook.
    const lan = await app.evaluate(`api.saveWifiGuardSettings({ provider: 'webhook', webhookUrl: 'http://192.168.77.1/wifi', deviceMacs: ['${TABLET}', '${LAPTOP}'], enabled: false })`);
    assert.equal(lan.saved, true);
    assert.equal(lan.settings.enabled, false, 'Wi-Fi Guard switched itself on');
    const qaStart = nextMinute();
    const qaEnd = new Date(qaStart.getTime() + 5 * 60000);
    // Wi-Fi off-times are Pro: on a free profile this exact save is refused
    // and nothing is kept; the free 14-day trial, started as a user would,
    // opens them.
    const qaTimer = `[{ id: 'wifi-proof-qa', label: 'Proof QA', repeat: 'once', date: '${qaStart.getFullYear()}-${String(qaStart.getMonth() + 1).padStart(2, '0')}-${String(qaStart.getDate()).padStart(2, '0')}',
      start: '${hhmm(qaStart)}', end: '${hhmm(qaEnd)}', devices: ['${TABLET}'] }]`;
    const refused = await app.evaluate(`api.saveWifiTimers(${qaTimer})`);
    assert.equal(refused.code, 'PRO_REQUIRED', refused.message);
    const trial = await app.evaluate('api.startProTrial()');
    assert.equal(trial.success, true, trial.message);
    const qaSaved = await app.evaluate(`api.saveWifiTimers(${qaTimer})`);
    assert.equal(qaSaved.success, true, qaSaved.message);
    assert.equal(qaSaved.runTimers, false, 'saving a timer turned Run Wi-Fi timers on');
    const on = await app.evaluate('api.setRunWifiTimers(true)');
    assert.equal(on.runTimers, true);
    console.log(`  ...   waiting for ${hhmm(qaStart)} and the next one-minute check (up to 150 s)`);
    await until(async () => (await outcomes(app, 'Proof QA')).some(e => e.status === 'blocked'), 'The QA window was not recorded as blocked', 150000);
    assert.equal((await outcomes(app, 'Proof QA'))[0].reason, 'qa-launch');
    assert.deepEqual(hook.requests, []);
    assert.deepEqual(record(), [], 'a refused window was recorded as held');
    pass(`a QA launch with a LAN webhook records the ${hhmm(qaStart)} window as blocked and sends nothing`);
    await app.evaluate('api.saveWifiTimers([])');

    // 2. The loopback webhook, and a timer made in the Wi-Fi page's editor.
    const loop = await app.evaluate(`api.saveWifiGuardSettings({ provider: 'webhook', webhookUrl: '${hook.url}', deviceMacs: ['${TABLET}', '${LAPTOP}'], enabled: false })`);
    assert.equal(loop.saved, true);
    await app.evaluate(`handleSidebarNavigation('wifi')`);
    await app.evaluate('window.refreshWifiTimers()');
    await until(() => app.evaluate(`!document.getElementById('btn-add-wifi-timer').disabled`), 'Add Wi-Fi timer did not become available');
    const start = nextMinute();
    const end = new Date(start.getTime() + 5 * 60000);
    await app.evaluate(`document.getElementById('btn-add-wifi-timer').click()`);
    await until(() => app.evaluate(`!document.getElementById('wt-form').hidden && document.querySelectorAll('#wt-device-list input').length === 2`), 'The editor did not open with the two devices');
    await app.evaluate(`(() => {
      const set = (id, value, type = 'input') => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event(type, { bubbles: true })); };
      set('wt-name', 'Proof window');
      set('wt-start', ${JSON.stringify(hhmm(start))});
      set('wt-end', ${JSON.stringify(hhmm(end))});
      // Every day, so the window starts today whatever the date.
      document.querySelectorAll('#wt-days .lr-toggle').forEach(b => { if (b.getAttribute('aria-pressed') !== 'true') b.click(); });
      document.querySelector('#wt-device-list input[value="${TABLET.toLowerCase()}"]').click();
      document.getElementById('btn-wt-save').click();
    })()`);
    await until(() => app.evaluate(`document.getElementById('wt-form').hidden && document.querySelectorAll('#wt-list .lr-card').length === 1`), 'The Wi-Fi timer was not saved');
    const stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    assert.equal(stored.wifiGuard.timers.length, 1);
    assert.deepEqual(stored.wifiGuard.timers[0].devices, [TABLET.toLowerCase()]);
    assert.equal(stored.wifiGuard.runTimers, true);
    assert.ok(!(stored.calendar?.builtin?.rules || []).some(r => /^wifi-/.test(r.id || '') || r.label === 'Proof window'), 'a Wi-Fi timer appeared among timer rules');
    assert.ok(!JSON.stringify(stored.calendar || {}).includes('Proof window'), 'a Wi-Fi timer reached the calendar section');
    pass(`the Wi-Fi page's editor saves "Proof window" ${hhmm(start)} to ${hhmm(end)} for one device in wifiGuard.timers, never among timer rules`);
    await app.evaluate(`document.getElementById('sch-wifi-timers').scrollIntoView({ block: 'start' })`);
    await shot(app, 'schedule-wifi-timers');

    console.log(`  ...   waiting for ${hhmm(start)} and the next one-minute check (up to 150 s)`);
    await until(() => hook.requests.some(r => r.action === 'block'), 'The Wi-Fi timer did not block', 150000);
    const blockedAt = Date.now();
    assert.ok(blockedAt >= start.getTime(), 'blocked before its start');
    assert.ok(blockedAt - start.getTime() < 5 * 60000, 'blocked more than 5 minutes late');
    assert.deepEqual(hook.requests.map(r => ({ action: r.action, macs: r.macs })), [{ action: 'block', macs: [TABLET.toLowerCase()] }]);
    await until(() => record().length === 1, 'The recovery record did not hold the window');
    const held = record()[0];
    assert.deepEqual(held.macs, [TABLET.toLowerCase()]);
    assert.equal(Date.parse(held.endsAt), end.getTime());
    assert.doesNotMatch(fs.readFileSync(recordFile, 'utf8'), /127\.0\.0\.1|webhookUrl|routerPass/, 'the recovery record holds an address or credential');
    await until(async () => (await outcomes(app, 'Proof window')).some(e => e.status === 'wifi_blocked'), 'The outcome was not recorded as Wi-Fi blocked');
    assert.equal(await app.evaluate('state.running === true || state.paused === true'), false, 'a timer started');
    await app.evaluate('window.refreshWifiTimers()');
    await until(() => app.evaluate(`/Blocking now/.test(document.getElementById('wt-list').textContent)`), 'The card did not say it is blocking', 10000);
    pass(`the window blocked only the chosen device ${Math.round((blockedAt - start.getTime()) / 1000)} s after ${hhmm(start)}, recorded it (no address or credential) and started no timer`);
    await shot(app, 'schedule-wifi-blocking');

    // 3. A restart inside the window.
    await app.close(); app = null;
    const beforeRestart = hook.requests.length;
    app = await launch(userData);
    await wait(5000);
    assert.equal(hook.requests.length, beforeRestart, 'the relaunch sent a request inside the window');
    const view = await app.evaluate('api.getWifiTimers()');
    assert.equal(view.held.length, 1);
    assert.equal(view.runTimers, true);
    pass('after a restart inside the window the block is still owned and nothing is sent again');

    // 4. Wi-Fi comes back at the end, from the relaunched app.
    console.log(`  ...   waiting for ${hhmm(end)} and the next one-minute check (up to ${Math.round((end.getTime() - Date.now()) / 1000) + 90} s)`);
    await until(() => hook.requests.some(r => r.action === 'unblock'), 'Wi-Fi was not given back', end.getTime() - Date.now() + 90000);
    const restoredAt = Date.now();
    assert.ok(restoredAt >= end.getTime(), 'Wi-Fi came back before the end');
    assert.deepEqual(hook.requests.map(r => ({ action: r.action, macs: r.macs })),
      [{ action: 'block', macs: [TABLET.toLowerCase()] }, { action: 'unblock', macs: [TABLET.toLowerCase()] }]);
    await until(() => record().length === 0, 'The recovery record was not cleared');
    await until(async () => (await outcomes(app, 'Proof window')).some(e => e.status === 'wifi_restored'), 'The outcome was not recorded as given back');
    assert.equal((await outcomes(app, 'Proof window')).length, 1, 'one window, one ledger entry');
    await app.evaluate(`handleSidebarNavigation('sch')`);
    await until(() => app.evaluate(`/Proof window · Wi-Fi given back/.test(document.getElementById('routine-outcomes').textContent)`), 'Recent routine outcomes did not show the result', 15000);
    assert.equal(await app.evaluate('state.running === true || state.paused === true'), false, 'a timer started');
    pass(`the relaunched app gave Wi-Fi back ${Math.round((restoredAt - end.getTime()) / 1000)} s after ${hhmm(end)}, cleared the record and showed "Wi-Fi given back"`);
    await shot(app, 'schedule-wifi-restored');

    // 5. Late on wake (11.9): Lights Out closed through a start blocks at the
    //    next launch for the rest of that window only, and says so.
    const lateStart = nextMinute(45000);
    const lateEnd = new Date(lateStart.getTime() + 10 * 60000);
    const lateDay = `${lateStart.getFullYear()}-${String(lateStart.getMonth() + 1).padStart(2, '0')}-${String(lateStart.getDate()).padStart(2, '0')}`;
    const lateSaved = await app.evaluate(`api.saveWifiTimers([{ id: 'wifi-proof-late', label: 'Proof late', repeat: 'once', date: '${lateDay}',
      start: '${hhmm(lateStart)}', end: '${hhmm(lateEnd)}', devices: ['${LAPTOP}'] }])`);
    assert.equal(lateSaved.success, true, lateSaved.message);
    await app.close(); app = null;
    const beforeLate = hook.requests.length;
    console.log(`  ...   Lights Out closed through ${hhmm(lateStart)}; relaunching after it (about ${Math.round((lateStart.getTime() + 75000 - Date.now()) / 1000)} s)`);
    await wait(Math.max(0, lateStart.getTime() + 75000 - Date.now()));
    assert.equal(hook.requests.length, beforeLate, 'a closed app sent a request');
    app = await launch(userData);
    await until(() => hook.requests.length > beforeLate, 'The missed window did not block at launch', 30000);
    const lateBlockedAt = Date.now();
    assert.ok(lateBlockedAt < lateEnd.getTime(), 'blocked after the window ended');
    assert.deepEqual(hook.requests.slice(beforeLate).map(r => ({ action: r.action, macs: r.macs })), [{ action: 'block', macs: [LAPTOP.toLowerCase()] }]);
    await until(() => record().length === 1 && Date.parse(record()[0].endsAt) === lateEnd.getTime(), 'The late block was not held to the window end');
    await until(async () => (await outcomes(app, 'Proof late')).some(e => e.status === 'wifi_blocked' && e.reason === 'started-late-on-wake'), 'The outcome did not say started late on wake');
    await app.evaluate(`handleSidebarNavigation('sch')`);
    await until(() => app.evaluate(`/Started late, when the PC woke/.test(document.getElementById('routine-outcomes').textContent)`), 'Recent routine outcomes did not say started late', 15000);
    await shot(app, 'schedule-wifi-late-start');
    const off = await app.evaluate('api.setRunWifiTimers(false)');
    assert.equal(off.runTimers, false);
    await until(() => hook.requests.some((r, i) => i >= beforeLate && r.action === 'unblock'), 'Turning Run Wi-Fi timers off did not give Wi-Fi back', 20000);
    await until(() => record().length === 0, 'The late record was not cleared');
    pass(`closed through ${hhmm(lateStart)}, the relaunch blocked only the chosen device ${Math.round((lateBlockedAt - lateStart.getTime()) / 1000)} s late, held it to ${hhmm(lateEnd)} only, logged "started late on wake", and gave Wi-Fi back when switched off`);
    results.ok = true;
  } finally {
    if (app) await app.close();
    await hook.close();
    if (outDir) fs.mkdirSync(outDir, { recursive: true });
    if (outDir) fs.writeFileSync(path.join(outDir, `wifi-timers-${source ? 'source' : 'packaged'}.json`), JSON.stringify({ ...results, webhookRequests: hook.requests }, null, 2));
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
  console.log(`Wi-Fi timers Electron proof: ${results.checks.length} checks passed (${source ? 'source' : 'packaged'})`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
