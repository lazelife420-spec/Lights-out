'use strict';

// Lights Out 11.9.0 Pro night guards: what woke the PC, Stay asleep tonight,
// the Windows Update restart guard, sleep when media ends, and the Wi-Fi
// Guard coverage check. Pure parsers on recorded Windows output, the
// Stay-asleep journal with a fake powercfg, and the Pro gates in main.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const wake = require('../wakeReport');
const { createStayAsleep, firstLightGuard, parseActiveScheme, parseRtcWake } = require('../stayAsleep');
const guard = require('../updateGuard');
const cov = require('../wifiCoverage');
const { parseEventsXml } = require('../windowsOutcome');
const { FEATURES, USE_KEYS } = require('../proAccess');

const ev = (fields, at = '2026-12-09T16:18:43.79Z') => `<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='Microsoft-Windows-Power-Troubleshooter'/><EventID>1</EventID><TimeCreated SystemTime='${at}'/><EventRecordID>141467</EventRecordID></System><EventData>${Object.entries(fields).map(([k, v]) => `<Data Name='${k}'>${v}</Data>`).join('')}</EventData></Event>`;

test('wake events: power button, a wake timer and a device are named from field values, not message text', () => {
  const xml = ev({ SleepTime: '2026-12-09T05:00:00Z', WakeTime: '2026-12-09T13:05:00Z', WakeSourceType: 1, WakeSourceText: '', WakeTimerOwner: '' })
    + ev({ SleepTime: '2026-12-10T05:00:00Z', WakeTime: '2026-12-10T10:00:00Z', WakeSourceType: 5, WakeSourceText: '', WakeTimerOwner: 'NT TASK\\Microsoft\\Windows\\UpdateOrchestrator\\Reboot_AC' }, '2026-12-10T10:00:01Z')
    + ev({ SleepTime: '2026-12-11T05:00:00Z', WakeTime: '2026-12-11T07:30:00Z', WakeSourceType: 4, WakeSourceText: 'HID-compliant mouse', WakeTimerOwner: '' }, '2026-12-11T07:30:01Z');
  const wakes = wake.wakesFromEvents(parseEventsXml(xml));
  assert.deepEqual(wakes.map(w => w.kind), ['power-button', 'timer', 'device']);
  assert.equal(wakes[1].label, 'a wake timer set by Windows Update (Reboot_AC)');
  assert.equal(wakes[2].label, 'HID-compliant mouse');
  const time = () => '3:00 AM';
  assert.equal(wake.wakeSentence(wakes[0], { time }), 'Stayed asleep until 3:00 AM, when the power button woke it.');
  assert.equal(wake.wakeSentence(wakes[1], { time }), 'Woke at 3:00 AM: a wake timer set by Windows Update (Reboot_AC).');
  assert.equal(wake.wakeSentence(wakes[2], { time }), 'Woke at 3:00 AM: HID-compliant mouse woke it.');
});

test('the free line says when the PC woke, never what woke it, and points to Pro only when Windows recorded a cause', () => {
  const time = () => '3:12 AM';
  const of = (kind, label) => wake.freeWakeView({ wokeAt: 1, kind, label }, { time });
  assert.deepEqual(of('timer', 'a wake timer set by Windows Update (Reboot)'), { sentence: 'Your PC woke at 3:12 AM. Pro shows what woke it.', proHasCause: true });
  assert.deepEqual(of('device', 'HID-compliant mouse'), { sentence: 'Your PC woke at 3:12 AM. Pro shows what woke it.', proHasCause: true });
  assert.deepEqual(of('power-button', 'the power button'), { sentence: 'Stayed asleep until 3:12 AM.', proHasCause: false });
  assert.deepEqual(of('unknown', 'Windows only named USB Root Hub'), { sentence: 'Your PC woke at 3:12 AM. Windows did not say what woke it.', proHasCause: false });
  assert.deepEqual(wake.freeWakeView(null), { sentence: '', proHasCause: false });
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /proQuietRefusal\('wakeReport'\), passive: true, free: await freeWakeView\(\) \};/, 'the refusal carries the free line only');
});

test('the wake that ended a run is the first one after its request, only for Sleep and Hibernate', () => {
  const wakes = [
    { wokeAt: Date.parse('2026-12-10T01:00:00Z'), sleptAt: Date.parse('2026-12-09T23:00:00Z'), kind: 'device', label: 'old' },
    { wokeAt: Date.parse('2026-12-10T10:00:00Z'), sleptAt: Date.parse('2026-12-10T05:00:30Z'), kind: 'timer', label: 'a' },
    { wokeAt: Date.parse('2026-12-10T13:00:00Z'), sleptAt: Date.parse('2026-12-10T10:30:00Z'), kind: 'power-button', label: 'b' }
  ];
  const w = wake.wakeForRun({ action: 'sleep', requestedAt: '2026-12-10T05:00:00Z' }, wakes);
  assert.equal(w.label, 'a');
  assert.equal(w.laterWakes, 1);
  assert.equal(wake.wakeForRun({ action: 'shutdown', requestedAt: '2026-12-10T05:00:00Z' }, wakes), null);
  assert.equal(wake.wakeSentence(null), '');
});

test('powercfg wake timers and wake-armed devices parse; NONE means none', () => {
  const timers = wake.parseWakeTimers([
    'Timer set by [SERVICE] \\Device\\HarddiskVolume3\\Windows\\System32\\svchost.exe (SystemEventsBroker) expires at 3:00:00 AM on 12/18/2026.',
    "  Reason: Windows will execute 'NT TASK\\Microsoft\\Windows\\UpdateOrchestrator\\Reboot' scheduled task that requested waking the computer.",
    ''
  ].join('\r\n'));
  assert.equal(timers.length, 1);
  assert.equal(timers[0].label, 'Windows Update (Reboot)');
  assert.equal(timers[0].expires, '3:00:00 AM on 12/18/2026');
  assert.deepEqual(wake.parseWakeTimers('There are no active wake timers in the system.'), []);
  assert.deepEqual(wake.parseArmedDevices('HID Keyboard Device\r\nHID-compliant mouse (002)\r\n'), ['HID Keyboard Device', 'HID-compliant mouse (002)']);
  assert.deepEqual(wake.parseArmedDevices('NONE\r\n'), []);
});

function fakePowercfg({ ac = 1, dc = 1, deviceAdmin = false } = {}) {
  const state = { ac, dc, active: '13fde961-2f3d-42d3-ae20-4f12b2635e29', disabled: new Set(), calls: [] };
  const run = (cmd, args) => {
    state.calls.push(args.join(' '));
    const [verb] = args;
    if (verb === '/getactivescheme') return `Power Scheme GUID: ${state.active}  (Ultimate Performance)`;
    if (verb === '/query') return `    Current AC Power Setting Index: 0x0000000${state.ac}\r\n    Current DC Power Setting Index: 0x0000000${state.dc}\r\n`;
    if (verb === '/setacvalueindex') { state.ac = Number(args[4]); return ''; }
    if (verb === '/setdcvalueindex') { state.dc = Number(args[4]); return ''; }
    if (verb === '/setactive') return '';
    if (verb === '/devicedisablewake') { if (!deviceAdmin) throw Object.assign(new Error('access denied'), { status: 1 }); state.disabled.add(args[1]); return ''; }
    if (verb === '/deviceenablewake') { state.disabled.delete(args[1]); return ''; }
    throw new Error('unexpected ' + verb);
  };
  return { state, run };
}

test('Stay asleep: journals first, holds wake timers, and puts back the exact earlier values', () => {
  const { state, run } = fakePowercfg({ ac: 2, dc: 1, deviceAdmin: true });
  let journal = null;
  const writes = [];
  const s = createStayAsleep({ run, readJournal: () => journal, writeJournal: j => { writes.push(j && { ...j }); journal = j ? JSON.parse(JSON.stringify(j)) : null; } });
  const held = s.hold({ armedDevices: ['HID-compliant mouse', 'HID-compliant mouse'] });
  assert.equal(held.success, true);
  assert.equal(writes[0].timersHeld, false, 'the journal is written before anything changes');
  assert.equal(state.ac, 0);
  assert.equal(state.dc, 0);
  assert.deepEqual([...state.disabled], ['HID-compliant mouse']);
  assert.equal(s.hold({}).already, true, 'a second hold changes nothing');
  const back = s.release();
  assert.equal(back.released, true);
  assert.equal(state.ac, 2);
  assert.equal(state.dc, 1);
  assert.equal(state.disabled.size, 0);
  assert.equal(journal, null);
  assert.equal(s.release().released, false, 'release is safe to repeat');
});

test('Stay asleep without admin: timers held, devices listed honestly as not held', () => {
  const { state, run } = fakePowercfg();
  let journal = null;
  const s = createStayAsleep({ run, readJournal: () => journal, writeJournal: j => { journal = j; } });
  const held = s.hold({ armedDevices: ['HID Keyboard Device'] });
  assert.equal(held.success, true);
  assert.equal(held.timersHeld, true);
  assert.deepEqual(held.devicesHeld, []);
  assert.deepEqual(held.devicesNotHeld, ['HID Keyboard Device']);
  assert.equal(state.ac, 0);
  s.release();
  assert.equal(state.ac, 1);
});

test('Stay asleep changes nothing when Windows will not report the setting', () => {
  const calls = [];
  const s = createStayAsleep({ run: (c, a) => { calls.push(a[0]); return a[0] === '/getactivescheme' ? 'garbage' : ''; }, readJournal: () => null, writeJournal: () => { throw new Error('must not write'); } });
  const r = s.hold({});
  assert.equal(r.success, false);
  assert.deepEqual(calls, ['/getactivescheme']);
  assert.equal(parseActiveScheme('Power Scheme GUID: 381B4222-F694-41F0-9685-FF5BB260DF2E  (Balanced)'), '381b4222-f694-41f0-9685-ff5bb260df2e');
  assert.equal(parseRtcWake('Current AC Power Setting Index: 0x00000009\nCurrent DC Power Setting Index: 0x00000001'), null);
});

test('Windows Update guard names a pending restart and update wake timers, and says it plainly when none', () => {
  const timers = [{ owner: 'NT TASK\\Microsoft\\Windows\\UpdateOrchestrator\\Reboot', label: 'Windows Update (Reboot)', expires: '3:00:00 AM on 12/18/2026' }, { owner: 'C:\\x\\backup.exe', label: 'backup.exe', expires: '4:00' }];
  const s = guard.guardStatus({ readKey: k => /RebootRequired/.test(k), timers });
  assert.equal(s.restartPending, true);
  assert.equal(s.updateTimers.length, 1);
  assert.match(s.lines[0], /A restart is waiting: Windows Update installed updates/);
  assert.match(s.lines[1], /Windows Update \(Reboot\) is set to wake this PC at 3:00:00 AM/);
  assert.match(guard.nightLine(s, 'shutdown'), /let it finish inside the Lights Out window/);
  assert.match(guard.nightLine(s, 'sleep', { held: true }), /held until morning/);
  const none = guard.guardStatus({ readKey: () => false, timers: [] });
  assert.deepEqual(none.lines, ['No Windows Update restart is waiting, and no update is set to wake this PC.']);
  const unreadable = guard.guardStatus({ readKey: () => { throw new Error('x'); }, timers: [] });
  assert.equal(unreadable.checked, false);
  assert.deepEqual(unreadable.lines, []);
});

test('wake timers Windows will not show are never reported as none', async () => {
  const reporter = answer => wake.createWakeReporter({ platform: 'win32', run: async (cmd, args) => { if (args[0] === '/waketimers') return answer(); return 'HID-compliant mouse'; } });
  const refused = await reporter(() => { throw Object.assign(new Error('refused'), { status: 1 }); }).tonight();
  assert.equal(refused.timers, null);
  assert.deepEqual(refused.armedDevices, ['HID-compliant mouse']);
  assert.equal(wake.wakeTimersUnread(refused), 'Could not check wake timers (needs admin).');
  const timedOut = await reporter(() => { throw new Error('ETIMEDOUT'); }).tonight();
  assert.equal(wake.wakeTimersUnread(timedOut), 'Could not check wake timers.');
  const none = await reporter(() => 'There are no active wake timers in the system.').tonight();
  assert.deepEqual(none.timers, []);
  assert.equal(wake.wakeTimersUnread(none), '');
  // Another Windows language that names a program is not an empty list.
  assert.equal((await reporter(() => 'Timer, festgelegt von [PROCESS] \\Device\\HarddiskVolume3\\x.exe, l\u00e4uft ab').tonight()).timers, null);
  assert.equal((await reporter(() => '').tonight()).timers, null);
  // Nor is a refusal printed as a normal answer.
  assert.equal((await reporter(() => 'This command requires administrator privileges and must be executed from an elevated command prompt.').tonight()).timers, null);

  const s = guard.guardStatus({ readKey: () => false, timers: null, unread: wake.wakeTimersUnread(refused) });
  assert.deepEqual(s.lines, ['No Windows Update restart is waiting.', 'Could not check wake timers (needs admin). An update could still wake this PC.']);
  assert.ok(!guard.guardStatus({ readKey: () => false }).lines.join(' ').includes('no update is set'), 'left out means not read');
  const half = guard.guardStatus({ readKey: k => { if (/RebootPending/.test(k)) throw new Error('x'); return false; }, timers: [] });
  assert.deepEqual(half.lines, [], 'one unread key is not an all-clear');
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-night-guards.js'), 'utf8');
  assert.match(src, /else if \(w\.timers\) out\.push\('No wake timers are set right now\.'\);/);
  // Unread is always said: by the restart guard's line above, or here.
  assert.match(src, /else if \(!\(u && u\.success && \(u\.lines \|\| \[\]\)\.includes\(w\.timersUnread\)\)\) out\.push\(w\.timersUnread/);
});

test('Wi-Fi coverage: the router must be this PC\'s gateway; seen devices and private addresses are counted', () => {
  const arp = cov.parseArp('Interface: 192.168.0.16 --- 0xc\r\n  Internet Address      Physical Address      Type\r\n  192.168.0.1           a8-4e-3f-6d-75-42     dynamic\r\n  192.168.0.18          a8-bb-50-a7-71-15     dynamic\r\n  192.168.0.255         ff-ff-ff-ff-ff-ff     static\r\n  224.0.0.22            01-00-5e-00-00-16     static\r\n');
  assert.equal(arp.length, 2);
  const gateways = cov.parseGateways('          0.0.0.0          0.0.0.0      192.168.0.1     192.168.0.16     25\r\n');
  assert.equal(gateways[0].gateway, '192.168.0.1');
  const ok = cov.coverage({ settings: { provider: 'hitron', routerIp: '192.168.0.1', deviceMacs: ['A8:BB:50:A7:71:15', 'aa:11:22:33:44:55'] }, arp, gateways });
  assert.equal(ok.router.state, 'ok');
  assert.equal(ok.seenCount, 1);
  assert.equal(ok.privateCount, 1, 'aa:… has the locally administered bit');
  assert.match(ok.privateWarning, /1 device uses a private Wi-Fi address/);
  const bad = cov.coverage({ settings: { provider: 'webhook', webhookUrl: 'http://192.168.77.1/wifi', deviceMacs: [] }, arp, gateways });
  assert.equal(bad.router.state, 'mismatch');
  assert.match(bad.router.text, /may never reach your devices/);
  assert.equal(cov.coverage({ settings: {}, arp, gateways }).router.state, 'unknown');
});

test('the five night guards are Pro features the trial covers; the signed trial record is unchanged', () => {
  for (const k of ['wakeReport', 'stayAsleep', 'updateGuard', 'afterMedia', 'wifiCoverage']) assert.ok(FEATURES[k], k);
  assert.deepEqual([...USE_KEYS], ['houseModes', 'wifiBlocks', 'sunsetRules', 'proofExports'], 'adding uses would break every existing trial signature');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /ipcMain\.handle\('arm-after-media'[\s\S]{0,300}if \(!proOn\(\)\) return proRefusal\('afterMedia'\);/);
  assert.match(main, /ipcMain\.handle\('wifi-coverage-check', async \(\) => \{\s*if \(!proOn\(\)\) return proRefusal\('wifiCoverage'\);/);
  assert.match(main, /ipcMain\.handle\('night-wake-report', async \(\) => \{\s*if \(!proOn\(\)\)/);
  assert.match(main, /ipcMain\.handle\('night-update-guard', async \(\) => \{\s*if \(!proOn\(\)\)/);
  assert.match(main, /if \(Object\.values\(next\)\.some\(v => v === true\) && !proOn\(\)\) return proRefusal/);
  // Stay asleep acts only after the QA lock and only for a real suspend, and is put back on start and resume.
  const qa = main.indexOf('if (QA_POWER_LOCK) {', main.indexOf('async function executePowerAction'));
  const hold = main.indexOf("if (typeof holdStayAsleepBeforeSuspend === 'function') await holdStayAsleepBeforeSuspend(action);");
  assert.ok(qa > 0 && hold > qa, 'the hold comes after the QA power lock');
  assert.match(main, /if \(!\(g\.stayAsleep \|\| g\.updateGuard\) \|\| !proOn\(\)\) return null;/);
  assert.match(main, /releaseStayAsleep\('start'\);/);
  assert.match(main, /powerMonitor\.on\('resume', \(\) => releaseStayAsleep\('resume'\)\)/);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  for (const f of ['wakeReport.js', 'stayAsleep.js', 'updateGuard.js', 'wifiCoverage.js', 'renderer-night-guards.js']) assert.ok(pkg.build.files.includes(f), f);
});

test('night guard refusals read as one plain sentence', () => {
  const { createProAccess } = require('../proAccess');
  const a = createProAccess({ now: () => Date.parse('2026-12-18T00:00:00Z'), readRecord: () => null, writeRecord: () => true, getSecret: () => Buffer.alloc(32, 1), readMarker: () => null, writeMarker: () => {} });
  assert.match(a.refusal('stayAsleep').message, /^Stay asleep tonight is part of Lights Out Pro\. Start the free 14-day trial/);
  assert.match(a.refusal('afterMedia').message, /^Sleeping or shutting down when your video ends is part of Lights Out Pro\./);
  assert.match(a.refusal('houseModes').message, /Lights Out Pro/);
});

test('reads the window makes on its own never pop the Pro offer; clicks do', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /'night-wake-report'[\s\S]{0,80}proQuietRefusal\('wakeReport'\)/);
  assert.match(main, /'night-update-guard'[\s\S]{0,80}proQuietRefusal\('updateGuard'\)/);
  const quiet = main.slice(main.indexOf('function proQuietRefusal'), main.indexOf('function proRefusal'));
  assert.doesNotMatch(quiet, /pro-required/);
});

test('First Light always wakes the PC: an alarm, or any doubt about one, leaves wake timers on', () => {
  const keep = s => firstLightGuard(s).keepTimers;
  assert.equal(keep({ active: true, nextRunTime: '2026-12-19T14:00:00.000Z' }), true);
  for (const code of ['NOT_SCHEDULED', 'TARGET_MISSING', 'NO_FUTURE_RUN']) assert.equal(keep({ active: false, code }), false, code);
  for (const s of [null, undefined, {}, { active: false, code: 'STATUS_UNAVAILABLE' }, { active: false, code: 'ALARM_TIMEOUT' }, { active: false, code: 'INVALID_ACTION' }]) assert.equal(keep(s), true, JSON.stringify(s));

  const { state, run } = fakePowercfg({ ac: 1, dc: 1, deviceAdmin: true });
  let journal = null;
  const s = createStayAsleep({ run, readJournal: () => journal, writeJournal: j => { journal = j; } });
  const held = s.hold({ armedDevices: ['Mouse'], keepTimers: true });
  assert.equal(held.timersKept, true);
  assert.equal(held.timersHeld, false);
  assert.deepEqual(held.devicesHeld, ['Mouse']);
  assert.deepEqual([state.ac, state.dc], [1, 1]);
  assert.ok(!state.calls.some(c => /valueindex/.test(c)), 'no wake timer setting is written');
  s.release();
  assert.equal(state.disabled.size, 0);
  const none = s.hold({ keepTimers: true });
  assert.deepEqual([none.success, none.held, journal], [true, false, null]);
});

test('the alarm is read before every hold, and a sleep that never happens puts the settings back', async () => {
  const vm = require('node:vm');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const cut = (name, from = main.indexOf(`async function ${name}(`)) => main.slice(from, main.indexOf('\n}\n', from) + 3);
  const run = async (guards, status, action = 'sleep') => {
    const holds = [];
    const box = { process: { platform: 'win32' }, nightGuards: () => guards, proOn: () => true, writeStartupLog() {}, wakeReporter: { tonight: () => ({ armedDevices: ['Mouse'] }) },
      stayAsleepModule: { firstLightGuard }, alarm: { getWakeAlarmStatus: async () => { if (status instanceof Error) throw status; return status; } }, stayAsleep: () => ({ hold: o => { holds.push({ ...o }); return { success: true }; } }) };
    vm.runInNewContext(cut('holdStayAsleepBeforeSuspend'), box);
    await box.holdStayAsleepBeforeSuspend(action);
    return holds;
  };
  const on = { active: true };
  const off = { active: false, code: 'NOT_SCHEDULED' };
  assert.equal((await run({ stayAsleep: true }, on))[0].keepTimers, true);
  assert.equal((await run({ updateGuard: true }, on))[0].keepTimers, true, 'the update guard spares it too');
  assert.equal((await run({ stayAsleep: true }, off))[0].keepTimers, false);
  assert.equal((await run({ stayAsleep: true }, new Error('x')))[0].keepTimers, true);
  assert.deepEqual(await run({}, on), []);
  assert.deepEqual(await run({ stayAsleep: true }, on, 'shutdown'), []);

  for (const [result, released] of [[{ success: false }, 1], [{ success: true }, 0], [new Error('spawn'), 1]]) {
    const log = [];
    const box = { powerRequested: false, DESKTOP_UX_PROOF: false, QA_POWER_LOCK: false, activeReceiptId: null, completionGuardController: null, refreshShellSurfaces() {}, globalThis: { AbortController }, writeStartupLog() {},
      holdStayAsleepBeforeSuspend: async () => { log.push('hold'); }, releaseStayAsleep: r => log.push(r), dispatchPowerAction: async () => { log.push('sleep'); if (result instanceof Error) throw result; return result; } };
    vm.runInNewContext(cut('executePowerAction'), box);
    await box.executePowerAction({ action: 'sleep' }).catch(() => {});
    assert.deepEqual(log, ['hold', 'sleep', ...(released ? ['no-suspend'] : [])]);
  }
  const set = main.indexOf("ipcMain.handle('schedule-wake-alarm'");
  assert.match(main.slice(set, set + 500), /releaseStayAsleep\('alarm-set'\);\s*return alarm\.scheduleWakeAlarm/);
});

test('a crash at any point, in holding or in putting back, ends with Windows exactly as it was', () => {
  const start = { ac: 2, dc: 1 };
  const died = new Error('power cut');
  // One simulated PC. `dieAt` cuts the power at the nth write or command,
  // before or after it takes effect; nothing runs again until "restart".
  const pc = () => {
    const cfg = fakePowercfg({ ...start, deviceAdmin: true });
    const disk = { journal: null };
    let step = 0;
    let cut = null;
    const guarded = effect => {
      if (cut && cut.dead) throw died;
      step += 1;
      if (cut && step === cut.at && !cut.after) { cut.dead = true; throw died; }
      const out = effect();
      if (cut && step === cut.at) { cut.dead = true; throw died; }
      return out;
    };
    return {
      cfg, disk, steps: () => step,
      boot: next => { cut = next; step = 0; return createStayAsleep({ run: (c, a) => guarded(() => cfg.run(c, a)), readJournal: () => (disk.journal ? JSON.parse(disk.journal) : null), writeJournal: j => guarded(() => { disk.journal = j ? JSON.stringify(j) : null; }) }); }
    };
  };
  const armed = ['Mouse', 'Network card'];
  const clean = (p, why) => {
    assert.deepEqual([p.cfg.state.ac, p.cfg.state.dc, p.cfg.state.disabled.size, p.disk.journal], [start.ac, start.dc, 0, null], why);
  };
  const full = pc();
  full.boot(null).hold({ armedDevices: armed });
  const holdSteps = full.steps();
  full.boot(null).release();
  const releaseSteps = full.steps();
  assert.ok(holdSteps > 8 && releaseSteps > 5);
  clean(full, 'no crash');
  let cases = 0;
  for (let at = 1; at <= holdSteps; at++) for (const after of [false, true]) {
    const p = pc();
    try { p.boot({ at, after }).hold({ armedDevices: armed }); } catch (e) { assert.equal(e, died); }
    p.boot(null).release();
    clean(p, `hold cut at ${at} ${after ? 'after' : 'before'}`);
    cases += 1;
  }
  for (let at = 1; at <= releaseSteps; at++) for (const after of [false, true]) {
    const p = pc();
    p.boot(null).hold({ armedDevices: armed });
    try { p.boot({ at, after }).release(); } catch (e) { assert.equal(e, died); }
    p.boot(null).release();
    clean(p, `release cut at ${at} ${after ? 'after' : 'before'}`);
    cases += 1;
  }
  assert.ok(cases > 30);
});

test('a half-finished change is undone at once, an unconfirmed restore is kept, and neither is called done', () => {
  const { state, run } = fakePowercfg({ ac: 1, dc: 1 });
  let journal = null;
  let refuse = '/setdcvalueindex';
  const s = createStayAsleep({ run: (c, a) => { if (a[0] === refuse && a[4] === '0') throw new Error('denied'); return run(c, a); }, readJournal: () => journal, writeJournal: j => { journal = j && JSON.parse(JSON.stringify(j)); } });
  const half = s.hold({});
  assert.equal(half.success, false);
  assert.deepEqual([state.ac, state.dc, journal], [1, 1, null]);
  // Windows accepts the command but does not change the value.
  refuse = null;
  s.hold({});
  assert.equal(state.ac, 0);
  const deaf = createStayAsleep({ run: (c, a) => (/^\/set/.test(a[0]) ? '' : run(c, a)), readJournal: () => journal, writeJournal: j => { journal = j && JSON.parse(JSON.stringify(j)); } });
  for (let i = 1; i < 5; i++) assert.equal(deaf.release().code, 'RESTORE_INCOMPLETE');
  assert.equal(journal.ac, 1, 'the earlier value is still known');
  assert.equal(deaf.release().code, 'RESTORE_GAVE_UP');
  assert.equal(journal, null);
  // A journal that cannot be read: hold nothing more, and say so.
  let wiped = false;
  const lost = createStayAsleep({ run: () => { throw new Error('must not run'); }, readJournal: () => { throw new SyntaxError('cut short'); }, writeJournal: () => { wiped = true; } });
  assert.equal(lost.hold({}).already, true);
  assert.equal(lost.release().code, 'JOURNAL_LOST');
  assert.equal(wiped, true);
});

test('an unclear wake is called Unknown, never pinned on a hub, a port or an empty name', () => {
  const at = '2026-12-12T10:00:00Z';
  const of = fields => wake.wakesFromEvents(parseEventsXml(ev({ SleepTime: '2026-12-12T05:00:00Z', WakeTime: at, ...fields }, at)))[0];
  const time = () => '3:00 AM';
  for (const f of [{ WakeSourceType: 0, WakeSourceText: '', WakeTimerOwner: '' }, { WakeSourceType: 0, WakeSourceText: 'Unknown', WakeTimerOwner: '' }, { WakeSourceType: 4, WakeSourceText: 'USB Root Hub (USB 3.0)', WakeTimerOwner: '' }, { WakeSourceType: 4, WakeSourceText: 'Intel(R) USB 3.1 eXtensible Host Controller', WakeTimerOwner: '' }, { WakeSourceType: 4, WakeSourceText: 'PCI Express Root Port', WakeTimerOwner: '' }]) {
    const w = of(f);
    assert.equal(w.kind, 'unknown', f.WakeSourceText);
    assert.match(wake.wakeSentence(w, { time }), /^Woke at 3:00 AM\. Cause: Unknown\. Windows /);
  }
  assert.match(wake.wakeSentence(of({ WakeSourceType: 4, WakeSourceText: 'USB Root Hub', WakeTimerOwner: '' }), { time }), /only named USB Root Hub/);
  for (const name of ['HID-compliant mouse', 'Intel(R) Ethernet Connection I219-V', 'Realtek PCIe GbE Family Controller']) assert.equal(of({ WakeSourceType: 4, WakeSourceText: name, WakeTimerOwner: '' }).kind, 'device', name);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'), /run && wakes === null \? 'What woke this PC: Unknown\./);
});

test('Cancel after Windows has been asked says too late on every surface, never cancelled', async () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const cut = name => { const i = main.search(new RegExp(`(async )?function ${name}\\(`)); return main.slice(i, main.indexOf('\n}\n', i) + 3); };
  const box = { powerRequested: false, completionGuardController: null, activeReceiptId: 'r', timerState: { running: false, paused: false, dryRun: true }, isCompletionInFlight: () => true,
    clearTimerInterval() {}, setTaskbarProgress() {}, smartLights: { getConfig: () => ({}), resetSmartLightState() {} }, persistActiveTimer() {}, restoreAfterTimer() {}, emitTimerUpdate() {}, refreshShellSurfaces() {}, sendAccountability() {}, runReceipts: { updateRunReceipt() {} } };
  require('node:vm').runInNewContext(['hasCancellableRun', 'cancelSentence', 'cancelTimer'].map(cut).join('\n'), box);
  const say = () => box.cancelSentence(box.cancelTimer());
  assert.equal(say(), 'Timer cancelled', 'the last cancellable moment still cancels');
  box.powerRequested = true;
  assert.match(say(), /^Cancel came too late/);
  box.powerRequested = false;
  box.isCompletionInFlight = () => false;
  assert.equal(say(), 'Nothing to cancel: no timer is running.');
  assert.match(cut('executePowerAction'), /if \(event\.state === 'action_requested'\) powerRequested = true;[\s\S]*finally \{\s*powerRequested = false;/);
  assert.equal((main.match(/'Timer cancelled'/g) || []).length, 1, 'only cancelSentence may say it');
});

test('a sleep hours after a run that never slept is not that run\'s wake', () => {
  const run = { action: 'sleep', requestedAt: '2026-12-10T05:00:00Z' };
  const slept = iso => [{ wokeAt: Date.parse('2026-12-10T15:00:00Z'), sleptAt: Date.parse(iso), kind: 'device', label: 'mouse' }];
  assert.equal(wake.wakeForRun(run, slept('2026-12-10T09:00:00Z')), null, 'slept by hand four hours later');
  assert.ok(wake.wakeForRun(run, slept('2026-12-10T05:03:00Z')));
  assert.equal(wake.wakeForRun({ ...run, outcome: 'did_not_happen' }, slept('2026-12-10T05:03:00Z')), null);
});

test('reading the wake settings never blocks the app, and two askers share one read', async () => {
  let runs = 0;
  const r = wake.createWakeReporter({ platform: 'win32', run: async (cmd, args) => { runs++; return args[0] === '/waketimers' ? 'There are no active wake timers in the system.' : 'NONE'; } });
  const [a, b] = await Promise.all([r.tonight(), r.tonight()]);
  assert.equal(a, b);
  assert.equal(runs, 2, 'one read of the timers, one of the devices');
  await r.tonight();
  assert.equal(runs, 4, 'asked again later, read again');
  for (const f of ['wakeReport.js', 'updateGuard.js', 'wifiCoverage.js', 'windowsOutcome.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /execFileSync|spawnSync|execSync/, f);
  }
  const keys = await guard.readPendingKeys({ run: async (cmd, args) => { throw Object.assign(new Error('x'), { status: /RebootRequired/.test(args[1]) ? 1 : undefined }); } });
  assert.equal(keys(guard.PENDING_KEYS[0].key), false);
  assert.throws(() => keys(guard.PENDING_KEYS[1].key));
});
