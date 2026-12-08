'use strict';

// Schedule (calendar) proof in the real Electron app: main process, preload,
// IPC, the settings file and the Schedule page. Not the browser preview.
//
// Safety: a throwaway profile (--user-data-dir), the QA power lock, tray
// suppressed, no LAN features (companion, family, Wi-Fi Guard, content
// blocker off), no lights set up (two light rules exist; with no lights they
// can change nothing). Every countdown is cancelled minutes before its end,
// and the QA power lock refuses any power action anyway. Real minutes: about
// 14 minutes in all.
//
// The imported calendar is an iCal feed served by this script on loopback
// (https only, like a real feed) with a throwaway certificate made here by
// openssl. Only the proof's own app process trusts it (NODE_EXTRA_CA_CERTS);
// nothing is added to Windows' certificate store.
//
// What it proves, with rules made in the Schedule editor and Auto-start
// turned on there:
//   1. a real rule starts its countdown at its minute: its action, a length
//      that ends at the rule's end, origin calendar, real (not Test Mode),
//      recorded as running in Recent routine outcomes; a second rule at the
//      same minute is recorded as skipped (a timer was running), and the open
//      page lists it without being reopened;
//   2. "Always use Test Mode for this rule" starts a Test Mode run, and a
//      disabled rule at the same minute never starts;
//   3. a rule with a saved routine runs as that routine (its name, its Test
//      Mode);
//   4. a rule that comes due while a manual timer runs is recorded as skipped
//      and leaves that timer alone;
//   5. global Test Mode makes a rule's run a Test Mode run;
//   6. light rules show on the month planner, marked as light rules;
//   7. an imported calendar's bedtime event starts a Test Mode countdown by
//      default with Test Mode off, ending in the calendar's chosen ending
//      (chosen on the page); the list and its pills say so; set to "Only
//      list them" on the page, its next bedtime event starts nothing;
//   8. a timer rule and a light rule that come due while Lights Out is closed
//      are recorded as missed ("Lights Out was not running at that time") at
//      the next launch, and nothing starts or changes; they are told once
//      (bell and toast) and noted on the Schedule page until Dismiss;
//   9. after a restart, the rules and Auto-start are kept and no occurrence
//      is started again.
//
// Usage: node scripts/calendar-electron-proof.js [--source] [--out <dir>]

const assert = require('node:assert/strict');
const fs = require('node:fs');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const WebSocket = require('ws');

const source = process.argv.includes('--source');
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex > 0 ? path.resolve(process.argv[outIndex + 1]) : null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const ROOT = path.resolve(__dirname, '..');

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

// A loopback https iCal feed. The certificate is made here, for 127.0.0.1,
// valid one day, and handed only to the app this proof starts.
function openssl() {
  const candidates = ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe'];
  const found = candidates.find(cmd => spawnSync(cmd, ['version'], { windowsHide: true }).status === 0);
  if (!found) throw new Error('openssl is needed to serve the loopback https calendar feed (Git for Windows includes one)');
  return found;
}
const icsTime = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
async function loopbackFeed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-calendar-feed-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  const made = spawnSync(openssl(), ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { windowsHide: true });
  if (made.status !== 0) throw new Error(`openssl could not make the feed certificate: ${made.stderr}`);
  let events = [];
  let requests = 0;
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (request, response) => {
    requests++;
    const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lights Out proof//EN',
      ...events.flatMap(e => ['BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${icsTime(new Date())}`, `DTSTART:${icsTime(e.start)}`, `DTEND:${icsTime(e.end)}`, `SUMMARY:${e.summary}`, 'END:VEVENT']),
      'END:VCALENDAR', ''].join('\r\n');
    response.writeHead(200, { 'Content-Type': 'text/calendar' });
    response.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `https://127.0.0.1:${server.address().port}/proof.ics`,
    ca: cert,
    requests: () => requests,
    setEvents: list => { events = list; },
    close: async () => { await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }); }
  };
}
let feedCa = null;

async function launch(userData) {
  const port = await freePort();
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--no-auto-start', '--disable-features=CalculateNativeWinOcclusion'];
  if (source) args.unshift(ROOT);
  const env = { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1', LIGHTS_OUT_QA_POWER_LOCK: '1' };
  if (feedCa) env.NODE_EXTRA_CA_CERTS = feedCa;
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
  await until(() => evaluate(`typeof api !== 'undefined' && state.settingsLoaded === true && typeof openRuleForm === 'function'`), 'Settings did not load');
  const close = async () => {
    try { await Promise.race([send('Browser.close'), wait(2000)]); } catch {}
    try { ws.close(); } catch {}
    await wait(1500);
    if (child.exitCode === null) {
      await new Promise(resolve => {
        const killer = spawn('taskkill.exe', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', resolve); killer.once('exit', resolve);
      });
    }
  };
  return { send, evaluate, close };
}

const hhmm = date => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-calendar-'));
  const settingsFile = path.join(userData, 'settings.json');
  const feed = await loopbackFeed();
  feedCa = feed.ca;
  fs.writeFileSync(settingsFile, JSON.stringify({
    app: { dryRun: false, onboarded: true, sound: 'Off' },
    // The imported calendar: this proof's own loopback feed.
    calendar: { ical: { url: feed.url } },
    companion: { enabled: false }, family: { enabled: false }, remoteControl: { enabled: false, mode: 'off' },
    wifiGuard: { enabled: false }, contentBlocker: { enabled: false }
  }, null, 2));
  const results = { executable: executable(), source, userData, checks: [], scope: 'Real Electron app, isolated profile, QA power lock, no LAN features and no lights; the imported calendar is a loopback https iCal feed whose throwaway certificate only the proof’s app process trusts. Every countdown was cancelled long before its end.' };
  const pass = name => { results.checks.push(name); console.log(`  PASS  ${name}`); };
  const shot = async (app, name) => {
    if (!outDir) return;
    fs.mkdirSync(outDir, { recursive: true });
    await wait(500);
    const { data } = await app.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, `${name}-${source ? 'source' : 'packaged'}.png`), Buffer.from(data, 'base64'));
  };
  const readSettings = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));

  let app = null;
  try {
    app = await launch(userData);
    const { evaluate } = app;
    const receipts = () => evaluate('api.listReceipts(50)');
    const outcomes = () => evaluate('api.getCalendarSettings().then(c => c.routineOutcomes || [])');
    const seen = new Set((await receipts() || []).map(r => r.id));
    // The next receipt this proof has not seen yet.
    const nextReceipt = async (message, timeout) => {
      let found = null;
      await until(async () => {
        found = ((await receipts()) || []).find(r => !seen.has(r.id)) || null;
        return Boolean(found);
      }, message, timeout);
      seen.add(found.id);
      return found;
    };
    const cancelRun = async receiptId => {
      await evaluate('api.cancelTimer()');
      await until(async () => ((await receipts()) || []).find(r => r.id === receiptId)?.result === 'cancelled', 'The run was not cancelled');
      await until(() => evaluate('state.running !== true && state.paused !== true'), 'The page still shows a run');
    };
    const expectLength = (receipt, minutes, at) => {
      // main: max(300 s, rule end - now), counted when the check fires.
      const late = Math.max(0, (Date.parse(receipt.startedAt) - at.getTime()) / 1000);
      const expected = Math.max(300, minutes * 60 - late);
      assert.ok(Math.abs(receipt.durationSeconds - expected) <= 3, `length ${receipt.durationSeconds} s, expected about ${Math.round(expected)} s`);
    };

    // The page's own warnings, for a clear failure message.
    await evaluate(`(() => { window.__proofNotes = []; const original = notify; notify = (message, type) => { window.__proofNotes.push(String(message)); return original(message, type); }; })()`);
    // 0. A saved routine (Test Mode on) and the Schedule page.
    const routine = await evaluate(`api.createProfile({ name: 'Proof routine', action: 'none', seconds: 1200, dryRun: true })`);
    const routineId = routine?.id || routine?.profile?.id;
    assert.ok(routineId, 'the saved routine was not created');
    await evaluate(`(async () => { state.profiles = await api.getAllProfiles(); handleSidebarNavigation('sch'); })()`);
    await until(() => evaluate(`Boolean(document.getElementById('btn-add-schedule-rule'))`), 'The Schedule page did not open');

    // Rules at consecutive minutes, the first at least 120 s away (time to make them).
    const t0 = new Date(Math.ceil((Date.now() + 120000) / 60000) * 60000);
    const at = k => new Date(t0.getTime() + k * 60000);
    // The imported calendar's two bedtime events (step 7).
    const plus12 = date => new Date(date.getTime() + 12 * 60000);
    feed.setEvents([
      { uid: 'proof-a@lightsout', summary: 'Bedtime proof A', start: at(5), end: plus12(at(5)) },
      { uid: 'proof-b@lightsout', summary: 'Bedtime proof B', start: at(6), end: plus12(at(6)) }]);
    const addRule = async ({ label, time, minutes, action, testMode = false, profileId = '', repeat = 'weekly', date = '' }) => {
      const before = await evaluate('scheduleRules.length');
      await evaluate(`document.getElementById('btn-add-schedule-rule').click()`);
      await until(() => evaluate(`document.getElementById('schedule-rule-form').style.display !== 'none'`), 'The rule editor did not open');
      await evaluate(`(() => {
        const set = (id, value, type = 'input') => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event(type, { bubbles: true })); };
        // A routine fills the label, length and action, which can then be adjusted.
        set('rule-profile', ${JSON.stringify(profileId)}, 'change');
        set('rule-label', ${JSON.stringify(label)});
        set('rule-repeat', ${JSON.stringify(repeat)}, 'change');
        if (${JSON.stringify(date)}) set('rule-date', ${JSON.stringify(date)}, 'change');
        set('rule-time', ${JSON.stringify(time)});
        set('rule-duration', ${JSON.stringify(String(minutes))});
        set('rule-action', ${JSON.stringify(action)}, 'change');
        const test = document.getElementById('rule-test-mode');
        if (test.checked !== ${testMode}) test.click();
        document.getElementById('btn-save-rule').click();
      })()`);
      try {
        await until(() => evaluate(`scheduleRules.length === ${before + 1} && document.getElementById('schedule-rule-form').style.display === 'none'`), 'not saved');
      } catch {
        const why = await evaluate(`JSON.stringify({ notes: window.__proofNotes || [], profile: document.getElementById('rule-profile').value,
          options: [...document.querySelectorAll('#rule-profile option')].map(o => o.value), profiles: (state.profiles || []).map(p => p.id) })`);
        throw new Error(`The rule "${label}" was not saved: ${why}`);
      }
      return evaluate(`scheduleRules.find(r => r.label === ${JSON.stringify(label)})`);
    };

    // A fresh profile already has the default Lights out rule (22:30).
    const startingRules = await evaluate('scheduleRules.length');
    const r1 = await addRule({ label: 'Proof real sleep', time: hhmm(at(0)), minutes: 10, action: 'sleep' });
    // Same minute, saved second: it finds r1's run going.
    const twin = await addRule({ label: 'Proof twin', time: hhmm(at(0)), minutes: 7, action: 'shutdown' });
    const r2 = await addRule({ label: 'Proof rule test', time: hhmm(at(1)), minutes: 5, action: 'shutdown', testMode: true });
    const off = await addRule({ label: 'Proof disabled', time: hhmm(at(1)), minutes: 7, action: 'hibernate', repeat: 'once', date: dateKey(at(1)) });
    const r3 = await addRule({ label: 'Proof routine rule', time: hhmm(at(2)), minutes: 8, action: 'none', profileId: routineId });
    const r4 = await addRule({ label: 'Proof busy', time: hhmm(at(3)), minutes: 6, action: 'shutdown' });
    const r5 = await addRule({ label: 'Proof global test', time: hhmm(at(4)), minutes: 9, action: 'shutdown' });
    // Due while the app is closed (step 8).
    const closed = await addRule({ label: 'Proof while closed', time: hhmm(at(8)), minutes: 5, action: 'shutdown', repeat: 'once', date: dateKey(at(8)) });
    await evaluate(`document.querySelector('.rule-enabled-toggle[data-rule-id="${off.id}"]').click()`);
    await until(() => readSettings().calendar?.builtin?.rules?.find(r => r.id === off.id)?.enabled === false, 'The disabled rule was not saved off');
    const stored = readSettings().calendar.builtin.rules;
    assert.equal(stored.length, startingRules + 8);
    assert.deepEqual(stored.find(r => r.id === r3.id).profileId, routineId);
    assert.equal(stored.find(r => r.id === r2.id).testMode, true);
    assert.equal(readSettings().calendar.autoStartFromEvents, false, 'saving rules turned Auto-start on');
    // 6. Light rules on the month planner: one due while the app is closed
    // (step 8), one at 00:01 every day (first on each day, so it shows).
    const lightRules = [
      { id: 'light-proof-lamp', label: 'Proof lamp', repeat: 'once', date: dateKey(at(8)), time: hhmm(at(8)), enabled: true,
        change: { mode: 'on', level: 60, lights: { scope: 'all' } } },
      { id: 'light-proof-night', label: 'Proof night lamp', repeat: 'weekly', time: '00:01', days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], enabled: true,
        change: { mode: 'off', lights: { scope: 'all' } } }];
    const savedLights = await evaluate(`api.saveLightRules(${JSON.stringify(lightRules)})`);
    assert.equal(savedLights && savedLights.success, true, `the light rules were not saved: ${JSON.stringify(savedLights)}`);
    assert.equal((await evaluate('api.setRunLightRules(true)'))?.success, true, 'Run light rules did not turn on');
    await evaluate('window.refreshLightRules()');
    const today = dateKey(new Date());
    await until(() => evaluate(`(document.querySelector('.planner-day[data-date="${today}"] .planner-rule') || {}).textContent === 'Proof night lamp'`),
      'The planner does not show the light rule first on today', 10000);
    const planner = await evaluate(`(() => { const day = document.querySelector('.planner-day[data-date="${dateKey(at(8))}"]');
      const chip = document.querySelector('.planner-day[data-date="${today}"] .planner-rule');
      return { label: day.getAttribute('aria-label'), chipClass: chip.className, chipTitle: chip.title }; })()`);
    assert.equal(planner.chipClass, 'planner-rule planner-light-rule');
    assert.equal(planner.chipTitle, 'Light rule · Proof night lamp');
    assert.match(planner.label, /light rule Proof lamp/);
    assert.match(planner.label, /Proof while closed/);
    await evaluate(`document.getElementById('month-planner-title').scrollIntoView({ block: 'start' })`);
    await shot(app, 'schedule-planner');
    pass(`the month planner shows light rules as marked chips in time order with timer rules ("${planner.label}")`);

    assert.ok(Date.now() < at(0).getTime() - 10000, 'the setup ran too close to the first rule');
    // Auto-start, the way a user turns it on.
    await evaluate(`document.getElementById('cal-auto-start').click()`);
    await until(() => readSettings().calendar.autoStartFromEvents === true, 'Auto-start did not reach the settings file');
    await until(() => evaluate(`/\\bReal\\b/i.test(document.getElementById('sch-next').textContent) && /Sleep/.test(document.getElementById('sch-next').textContent)`), 'The hero does not say the next run is a real Sleep', 10000);
    const hero = (await evaluate(`document.getElementById('sch-next').innerText`)).replace(/\s+/g, ' ').trim();
    pass(`the Schedule editor saved eight rules (two at one minute, one off, one with a saved routine, one in Test Mode) and Auto-start is on; the hero reads "${hero}"`);
    await shot(app, 'schedule-rules');

    // 7 (set-up). The imported calendar's events, listed with what will
    // happen: a Test Mode countdown by default, though Test Mode is off.
    const eventRow = summary => `[...document.querySelectorAll('#calendar-events .calendar-event')].find(row => row.querySelector('.sch-ev-name').textContent === ${JSON.stringify(summary)})`;
    const rowText = summary => evaluate(`(() => { const row = ${eventRow(summary)}; return row ? { pill: row.querySelector('.sch-pill').textContent, tone: row.querySelector('.sch-pill').dataset.tone, meta: row.querySelector('.sch-ev-meta').textContent } : null; })()`);
    await evaluate('fetchAndRenderEvents()');
    await until(async () => (await rowText('Bedtime proof A'))?.pill === 'Will auto-start · Test Mode', 'The imported event is not listed as a Test Mode auto-start', 20000);
    const listedA = await rowText('Bedtime proof A');
    assert.equal(listedA.tone, 'test');
    assert.match(listedA.meta, /→ Test ends /, 'a Test Mode run names no real action');
    assert.equal(readSettings().app.dryRun, false, 'Test Mode is off');
    // The Auto-start row names the exceptions (a rule in Test Mode, a routine
    // in Test Mode, the calendar), and the routine rule reaches the page with
    // its routine, so the hero's manual Start would run as that routine.
    const armLine = await evaluate(`document.getElementById('sch-arm-mode').textContent`);
    assert.equal(armLine, 'Real power action at the end of each run, except rules and calendars set to Test Mode.');
    const routineEvent = await evaluate(`(calEvents.find(e => e.summary === 'Proof routine rule') || {})`);
    assert.equal(routineEvent.profileId, routineId, 'the rule’s routine did not reach the page');
    assert.equal(routineEvent.testMode, true, 'the routine’s Test Mode did not reach the page');
    // The calendar's ending, chosen on the page.
    await evaluate(`(() => { const s = document.getElementById('cal-ending-ical'); s.value = 'hibernate'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await until(() => JSON.stringify(readSettings().calendar.importedEvents?.ical) === JSON.stringify({ mode: 'test', action: 'hibernate' }), 'The ending choice did not reach the settings file');
    await until(() => evaluate(`/simulates hibernate\\. Nothing powers off\\./.test(document.getElementById('cal-import-help-ical').textContent)`), 'The help line does not say Test Mode Hibernate');
    await evaluate(`document.getElementById('cal-cfg-ical').scrollIntoView({ block: 'center' })`);
    await shot(app, 'schedule-import-choice');
    pass(`the imported calendar's bedtime events are listed "${listedA.pill}" ("${listedA.meta}") with Test Mode off, and its ending set to Hibernate on the page was saved as { mode: test, action: hibernate }; the Auto-start row reads "${armLine}", and the routine rule reaches the page with its routine`);

    // 1. A real rule.
    console.log(`  ...   waiting for ${hhmm(at(0))} and the next one-minute check`);
    const run1 = await nextReceipt('The real rule did not start', at(0).getTime() - Date.now() + 75000);
    assert.equal(run1.origin, 'calendar');
    assert.equal(run1.action, 'sleep');
    assert.equal(run1.dryRun, false, 'the real rule ran in Test Mode');
    assert.equal(run1.result, 'running');
    assert.ok(Date.parse(run1.startedAt) >= at(0).getTime(), 'it started before its time');
    assert.match(run1.routineOccurrenceKey || '', new RegExp(`${r1.id}`));
    expectLength(run1, 10, at(0));
    await until(async () => (await outcomes()).some(o => o.name === 'Proof real sleep' && o.status === 'running'), 'Recent routine outcomes did not show it running');
    await until(() => evaluate(`state.running === true`), 'The page did not show the run');
    await shot(app, 'schedule-run');
    // The twin at the same minute: handled in the same check, recorded skipped.
    await until(async () => (await outcomes()).some(o => o.name === 'Proof twin' && o.status === 'skipped'), 'The rule at the same minute was not recorded');
    const twinOutcome = (await outcomes()).find(o => o.name === 'Proof twin');
    assert.equal(twinOutcome.reason, 'timer-active');
    assert.match(twinOutcome.occurrenceKey || '', new RegExp(`${twin.id}`));
    assert.ok(!(await receipts()).some(r => r.action === 'shutdown' && !seen.has(r.id)), 'the twin started a run');
    await until(() => evaluate(`document.getElementById('routine-outcomes').textContent.includes('Proof twin · Skipped · A timer was already running')`),
      'The open page did not list the twin', 10000);
    await cancelRun(run1.id);
    pass(`"Proof real sleep" started ${Math.round((Date.parse(run1.startedAt) - at(0).getTime()) / 1000)} s after ${hhmm(at(0))}: real Sleep, ${run1.durationSeconds} s (to the rule's end), origin calendar, outcome running; cancelled. "Proof twin" at the same minute was recorded skipped (a timer was running), and the open page listed it`);

    // 2. Rule Test Mode; the disabled rule at the same minute never starts.
    const run2 = await nextReceipt('The Test Mode rule did not start', at(1).getTime() - Date.now() + 75000);
    assert.match(run2.routineOccurrenceKey || '', new RegExp(`${r2.id}`), `the wrong rule started: ${run2.routineOccurrenceKey}`);
    assert.equal(run2.action, 'shutdown');
    assert.equal(run2.dryRun, true, 'the rule’s Test Mode was not used');
    expectLength(run2, 5, at(1));
    await cancelRun(run2.id);
    assert.ok(!(await receipts()).some(r => r.action === 'hibernate'), 'the disabled rule started');
    pass(`"Proof rule test" started a Test Mode Shutdown of ${run2.durationSeconds} s (the 5-minute floor); the disabled Hibernate rule at the same minute did not start`);

    // 3. A rule with a saved routine.
    const run3 = await nextReceipt('The routine rule did not start', at(2).getTime() - Date.now() + 75000);
    assert.match(run3.routineOccurrenceKey || '', new RegExp(`${r3.id}`));
    assert.equal(run3.profileId, routineId);
    assert.equal(run3.profileName, 'Proof routine');
    assert.equal(run3.dryRun, true, 'the routine’s Test Mode was not used');
    assert.equal(run3.action, 'none');
    expectLength(run3, 8, at(2));
    await cancelRun(run3.id);
    pass(`"Proof routine rule" ran as "Proof routine" (its Test Mode), No PC action, ${run3.durationSeconds} s`);

    // 4. Due while a manual timer runs: skipped, the manual timer untouched.
    const manual = await evaluate(`api.startTimer({ durationSeconds: 1800, action: 'none', dryRun: true })`);
    assert.ok(manual && manual.success !== false, 'the manual timer did not start');
    const manualRun = await nextReceipt('The manual run has no receipt');
    assert.notEqual(manualRun.origin, 'calendar');
    console.log(`  ...   a manual timer runs; waiting for ${hhmm(at(3))}`);
    await until(async () => (await outcomes()).some(o => o.name === 'Proof busy' && o.status === 'skipped'), 'The busy rule was not recorded as skipped', at(3).getTime() - Date.now() + 75000);
    const busy = (await outcomes()).find(o => o.name === 'Proof busy');
    assert.equal(busy.reason, 'timer-active');
    assert.match(busy.occurrenceKey || '', new RegExp(`${r4.id}`), 'the skipped outcome is not the busy rule');
    const afterBusy = (await receipts()).find(r => r.id === manualRun.id);
    assert.equal(afterBusy.result, 'running', 'the manual timer was disturbed');
    assert.ok(!(await receipts()).some(r => !seen.has(r.id)), 'the busy rule started a run');
    await until(async () => evaluate(`document.getElementById('routine-outcomes').textContent.includes('Proof busy · Skipped · A timer was already running')`), 'Recent routine outcomes did not list it', 10000);
    await evaluate(`document.querySelector('#sch-rules details.routine-history') && (document.querySelector('#sch-rules details.routine-history').open = true)`);
    await shot(app, 'schedule-outcomes');
    await cancelRun(manualRun.id);
    pass(`"Proof busy" came due while a manual timer ran: recorded skipped (timer-active), no second run, the manual timer kept running`);

    // 5. Global Test Mode.
    await evaluate(`api.saveAppSettings({ app: { dryRun: true } })`);
    await until(() => readSettings().app.dryRun === true, 'Test Mode did not reach the settings file');
    const run5 = await nextReceipt('The rule under global Test Mode did not start', at(4).getTime() - Date.now() + 75000);
    assert.match(run5.routineOccurrenceKey || '', new RegExp(`${r5.id}`));
    assert.equal(run5.dryRun, true, 'global Test Mode was not used');
    assert.equal(run5.action, 'shutdown');
    expectLength(run5, 9, at(4));
    await cancelRun(run5.id);
    pass(`"Proof global test" under global Test Mode started a Test Mode Shutdown of ${run5.durationSeconds} s`);

    // 7. The imported calendar, with Test Mode off again.
    await evaluate(`api.saveAppSettings({ app: { dryRun: false } })`);
    await until(() => readSettings().app.dryRun === false, 'Test Mode did not turn off');
    const runA = await nextReceipt('The imported bedtime event did not start', at(5).getTime() - Date.now() + 75000);
    assert.equal(runA.origin, 'calendar');
    assert.equal(runA.dryRun, true, 'an imported calendar started a real run by default');
    assert.equal(runA.action, 'hibernate', 'the calendar’s ending was not used');
    assert.ok(!runA.routineOccurrenceKey, 'an imported event is not a rule');
    assert.ok(Date.parse(runA.startedAt) >= at(5).getTime(), 'it started before its time');
    expectLength(runA, 12, at(5));
    await cancelRun(runA.id);
    pass(`"Bedtime proof A" from the iCal feed started a Test Mode Hibernate countdown of ${runA.durationSeconds} s with Test Mode off (the calendar's default); cancelled`);

    // "Only list them", chosen on the page: the next event starts nothing.
    await evaluate(`(() => { const s = document.getElementById('cal-mode-ical'); s.value = 'list'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await until(() => readSettings().calendar.importedEvents?.ical?.mode === 'list', 'List only did not reach the settings file');
    const listSavedAt = Date.now();
    await until(async () => (await rowText('Bedtime proof B'))?.pill === 'Listed only', 'The event is not shown as listed only', 10000);
    const listedB = await rowText('Bedtime proof B');
    assert.doesNotMatch(listedB.meta, /→|Hibernate|Test ends/, 'a listed event names no action');
    assert.equal(await evaluate(`document.getElementById('cal-ending-ical').disabled`), true, 'list only has no ending');
    assert.equal(await evaluate(`document.getElementById('cal-import-help-ical').textContent`), 'Events are listed here and never start a countdown.');
    await shot(app, 'schedule-import-list');
    console.log(`  ...   list only saved ${Math.round((at(6).getTime() - listSavedAt) / 1000)} s before ${hhmm(at(6))}; waiting past it`);
    const feedReads = feed.requests();
    await wait(Math.max(0, at(6).getTime() + 75000 - Date.now()));
    assert.ok(feed.requests() > feedReads, 'the feed was not read again after list only');
    assert.ok(!(await receipts()).some(r => !seen.has(r.id)), 'a calendar set to list only started a run');
    pass(`set to "Only list them" on the page, the calendar's next bedtime event ("Bedtime proof B" at ${hhmm(at(6))}) is listed "${listedB.pill}" ("${listedB.meta}") and started nothing`);

    // 8 and 9. Closed while "Proof while closed" and "Proof lamp" come due;
    // relaunched more than a minute after them.
    const before = (await receipts()).length;
    const watermarkFile = path.join(userData, 'schedule-checked-through.json');
    await until(() => { try { const w = JSON.parse(fs.readFileSync(watermarkFile, 'utf8')); return Number.isFinite(w.timer) && Number.isFinite(w.lights); } catch { return false; } },
      'The checks did not save how far they got', 75000);
    assert.ok(Date.now() < at(8).getTime() - 5000, 'too late to close before the closed-window rules');
    await app.close();
    console.log(`  ...   closed at ${new Date().toTimeString().slice(0, 8)}; relaunching after ${hhmm(new Date(at(8).getTime() + 60000))}`);
    await wait(Math.max(0, at(8).getTime() + 75000 - Date.now()));
    app = await launch(userData);
    const after = await app.evaluate(`(async () => { const c = await api.getCalendarSettings(); return { rules: c.builtin.rules.length, auto: c.autoStartFromEvents, receipts: (await api.listReceipts(50)).length }; })()`);
    assert.deepEqual([after.rules, after.auto], [startingRules + 8, true]);
    await app.evaluate(`handleSidebarNavigation('sch')`);
    console.log('  ...   relaunched; waiting for the first one-minute checks');
    const outcomesAfter = () => app.evaluate('api.getCalendarSettings().then(c => c.routineOutcomes || [])');
    await until(async () => { const list = await outcomesAfter(); return ['Proof while closed', 'Proof lamp'].every(name => list.some(o => o.name === name && o.status === 'missed')); },
      'The rules due while the app was closed were not recorded as missed', 80000);
    const missedList = await outcomesAfter();
    const closedOutcome = missedList.find(o => o.name === 'Proof while closed');
    const lampOutcome = missedList.find(o => o.name === 'Proof lamp');
    assert.equal(closedOutcome.reason, 'missed-not-running');
    assert.match(closedOutcome.occurrenceKey || '', new RegExp(`${closed.id}`));
    assert.equal(lampOutcome.reason, 'Lights Out was not running at that time');
    await until(() => app.evaluate(`['Proof while closed · Missed · Lights Out was not running at that time', 'Proof lamp · Missed · Lights Out was not running at that time']
      .every(text => document.getElementById('routine-outcomes').textContent.includes(text))`), 'The open page did not list the missed rules', 10000);
    await app.evaluate(`(() => { const d = document.querySelector('#sch-rules details.routine-history'); if (d) { d.open = true; d.scrollIntoView({ block: 'center' }); } })()`);
    await shot(app, 'schedule-missed');
    pass('a timer rule and a light rule due while Lights Out was closed were recorded missed at the next launch ("Lights Out was not running at that time"); nothing started');

    // Told once (bell and toast), noted on the Schedule page until Dismiss.
    await until(() => app.evaluate(`(() => { const t = document.getElementById('sch-missed-text').textContent;
      return !document.getElementById('sch-missed-note').hidden && t.includes('Proof while closed') && t.includes('Proof lamp'); })()`), 'The missed note does not name both rules', 10000);
    const noteText = await app.evaluate(`document.getElementById('sch-missed-text').textContent`);
    assert.match(noteText, /^2 rules were missed: .+\. Missed rules never run late\.$/);
    const told = () => app.evaluate(`['Proof while closed', 'Proof lamp'].map(name => notificationFeed.filter(n => n.type === 'warning' && n.message.includes(name)).length)`);
    assert.deepEqual(await told(), [1, 1], 'each missed rule is told once in the bell');
    await app.evaluate(`document.getElementById('sch-missed-note').scrollIntoView({ block: 'start' })`);
    await shot(app, 'schedule-missed-note');
    await app.evaluate(`document.getElementById('btn-sch-missed-dismiss').click()`);
    await until(() => app.evaluate(`document.getElementById('sch-missed-note').hidden === true`), 'Dismiss did not hide the note');
    await app.evaluate('loadCalendarConfig()');
    await wait(500);
    assert.equal(await app.evaluate(`document.getElementById('sch-missed-note').hidden`), true, 'a dismissed note came back');
    assert.deepEqual(await told(), [1, 1], 'a re-read told them again');
    pass(`the missed rules were told once in the bell and noted on the Schedule page ("${noteText}"); Dismiss hid the note and a re-read kept it hidden`);

    await wait(15000);
    const later = await app.evaluate(`(async () => ({ receipts: await api.listReceipts(50), running: state.running === true }))()`);
    assert.equal(later.receipts.length, before, 'an occurrence was started after the restart');
    assert.equal(later.running, false);
    pass('after a restart all rules and Auto-start are kept, and the first check, which looks back to where the last run got, starts nothing');

    // No power action was ever asked for.
    assert.ok(later.receipts.every(r => r.result === 'cancelled'), `a receipt did not end cancelled: ${JSON.stringify(later.receipts.map(r => r.result))}`);
    assert.ok(later.receipts.every(r => !r.powerCommand), 'a power command was recorded');
    pass(`all ${later.receipts.length} runs ended cancelled; no power command was recorded`);
  } finally {
    if (app) await app.close();
    try { await feed.close(); } catch {}
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
  results.finishedAt = new Date().toISOString();
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `calendar-${source ? 'source' : 'packaged'}.json`), JSON.stringify(results, null, 2));
  }
  console.log(`Calendar Electron proof: ${results.checks.length} checks passed (${source ? 'source' : 'packaged'})`);
}

main().catch(error => {
  console.error(`  FAIL  ${error && error.stack || error}`);
  process.exitCode = 1;
});
