'use strict';

// Lights Out Pro free trial and key (proAccess.js) and the Pro checks in
// main.js, wifiTimers.js and lightRules.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const pro = require('../proAccess');
const { issueLicenseKey, publicKeyEntry, verifyLicenseKey } = require('../license');

const DAY = pro.DAY_MS;
const T0 = Date.parse('2026-12-17T20:00:00Z');

function harness({ now = T0, secret = crypto.randomBytes(32), verifyKey } = {}) {
  const box = { now, record: null, marker: null, secret, writes: 0 };
  const deps = {
    now: () => box.now,
    readRecord: () => (box.record ? JSON.parse(JSON.stringify(box.record)) : null),
    writeRecord: obj => { box.record = JSON.parse(JSON.stringify(obj)); box.writes++; return true; },
    getSecret: () => box.secret,
    readMarker: () => box.marker,
    writeMarker: iso => { box.marker = iso; }
  };
  if (verifyKey) deps.verifyKey = verifyKey;
  box.make = () => pro.createProAccess(deps);
  box.access = box.make();
  return box;
}

test('a fresh install is Free with the 14-day trial available', () => {
  const h = harness();
  const st = h.access.status();
  assert.equal(st.edition, 'free');
  assert.equal(st.pro, false);
  assert.equal(st.trial.state, 'available');
  assert.equal(st.trial.daysLeft, 14);
  assert.equal(st.price, '$19');
  assert.deepEqual(Object.keys(st.features), ['houseModes', 'proofHistory', 'wifiTimers', 'sunsetRules', 'wakeReport', 'stayAsleep', 'updateGuard', 'afterMedia', 'wifiCoverage']);
});

test('one click starts 14 days of every Pro feature, offline, with a days-left count', () => {
  const h = harness();
  const res = h.access.startTrial();
  assert.equal(res.success, true);
  assert.equal(res.status.edition, 'trial');
  assert.equal(res.status.pro, true);
  assert.equal(res.status.trial.daysLeft, 14);
  assert.equal(h.marker, new Date(T0).toISOString());
  h.now = T0 + 3.5 * DAY;
  assert.equal(h.access.status().trial.daysLeft, 11);
  h.now = T0 + 13.9 * DAY;
  assert.equal(h.access.status().trial.daysLeft, 1);
  assert.equal(h.access.isPro(), true);
  h.now = T0 + 14 * DAY;
  const ended = h.access.status();
  assert.equal(ended.edition, 'free');
  assert.equal(ended.trial.state, 'ended');
  assert.equal(ended.recapDue, true);
});

test('the trial runs once per install: not again after it ends, nor after the record is deleted', () => {
  const h = harness();
  h.access.startTrial();
  h.now = T0 + 15 * DAY;
  assert.equal(h.access.startTrial().code, 'TRIAL_USED');
  // Deleting the record file alone: the settings marker still says used.
  h.record = null;
  const again = h.make();
  assert.equal(again.status().trial.state, 'ended');
  assert.equal(again.startTrial().success, false);
  assert.equal(again.isPro(), false);
});

test('an edited trial record is not believed: no Pro, no second trial', () => {
  const h = harness();
  h.access.startTrial();
  h.record.trial.startedAt = new Date(T0 + 30 * DAY).toISOString();
  h.record.trial.seenAt = h.record.trial.startedAt;
  const fresh = h.make();
  h.now = T0 + 20 * DAY;
  const st = fresh.status();
  assert.equal(st.pro, false);
  assert.equal(st.trial.state, 'ended');
  assert.equal(st.trial.tampered, true);
  assert.equal(fresh.startTrial().code, 'TRIAL_USED');
});

test('a record signed with another PC\'s secret is not believed either', () => {
  const a = harness();
  a.access.startTrial();
  const b = harness();
  b.record = a.record;
  assert.equal(b.make().status().pro, false);
});

test('setting the clock back does not give trial days back', () => {
  const h = harness();
  h.access.startTrial();
  h.now = T0 + 10 * DAY;
  assert.equal(h.access.status().trial.daysLeft, 4);
  h.now = T0 + 1 * DAY; // clock moved back 9 days
  const reopened = h.make();
  assert.equal(reopened.status().trial.daysLeft, 4);
  h.now = T0 - 30 * DAY; // before the trial started
  assert.equal(h.make().status().trial.daysLeft, 4);
  h.now = T0 + 14 * DAY;
  assert.equal(h.make().status().trial.state, 'ended');
});

test('a clock jump forward ends the trial early but keeps everything; Pro actions refuse and change nothing', () => {
  const h = harness();
  h.access.startTrial();
  h.access.recordUse('houseModes');
  h.now = T0 + 400 * DAY;
  const st = h.access.status();
  assert.equal(st.trial.state, 'ended');
  const refusal = h.access.refusal('houseModes');
  assert.equal(refusal.success, false);
  assert.equal(refusal.code, 'PRO_REQUIRED');
  assert.match(refusal.message, /Nothing was changed\.$/);
  assert.match(refusal.message, /\$19 once/);
  assert.equal(h.access.recap().uses.houseModes, 1);
});

test('the recap counts only trial use, survives a restart and is shown once', () => {
  const h = harness();
  h.access.recordUse('wifiBlocks'); // before the trial: not counted
  h.access.startTrial();
  h.access.recordUse('houseModes');
  h.access.recordUse('houseModes');
  h.access.recordUse('wifiBlocks');
  h.access.recordUse('proofExports');
  h.access.recordUse('not-a-thing');
  h.now = T0 + 14 * DAY + 1;
  h.access.recordUse('houseModes'); // after: not counted
  const again = h.make();
  const recap = again.recap();
  assert.deepEqual(recap.uses, { houseModes: 2, wifiBlocks: 1, sunsetRules: 0, proofExports: 1 });
  assert.equal(again.status().recapDue, true);
  assert.equal(again.markRecapShown(), true);
  assert.equal(h.make().status().recapDue, false);
});

test('a valid pasted key turns Pro on for good; the trial is not needed', () => {
  const pair = crypto.generateKeyPairSync('ed25519');
  const pub = publicKeyEntry(pair.publicKey);
  const verifyKey = text => verifyLicenseKey(text, { publicKeys: [pub] });
  const h = harness({ verifyKey });
  const key = issueLicenseKey(pair.privateKey, { id: 'a1b2c3d4e5f60718', to: 'Founder 1' });
  const bad = h.access.enterKey(key.slice(0, -4) + 'AAAA');
  assert.equal(bad.success, false);
  assert.match(bad.message, /Nothing was changed/);
  assert.equal(h.access.isPro(), false);
  const ok = h.access.enterKey(' ' + key + '\n');
  assert.equal(ok.success, true);
  assert.equal(ok.status.edition, 'pro');
  assert.deepEqual(ok.status.license, { id: 'a1b2c3d4e5f60718', issued: ok.status.license.issued, to: 'Founder 1' });
  h.now = T0 + 5000 * DAY;
  assert.equal(h.make().status().edition, 'pro');
  assert.equal(h.make().status().recapDue, false);
});

test('this build has no pinned key yet, so a key cannot turn Pro on (says so)', () => {
  const h = harness();
  const res = h.access.enterKey('LO1-abc.def');
  assert.equal(res.success, false);
  if (require('../license').loadPinnedKeys().publicKeys.length === 0) assert.equal(res.reason, 'not-configured');
});

test('the real file store keeps the record and a secret, and reads them back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-pro-'));
  try {
    const store = pro.createFileStore({ dir });
    let marker = null;
    let now = T0;
    const make = () => pro.createProAccess({ now: () => now, ...store, readMarker: () => marker, writeMarker: iso => { marker = iso; } });
    assert.equal(make().startTrial().success, true);
    assert.ok(fs.existsSync(path.join(dir, 'pro-access.json')));
    assert.ok(fs.existsSync(path.join(dir, 'pro-access.secret')));
    now = T0 + 2 * DAY;
    const store2 = pro.createFileStore({ dir });
    const again = pro.createProAccess({ now: () => now, ...store2, readMarker: () => marker, writeMarker: () => {} });
    assert.equal(again.status().edition, 'trial');
    assert.equal(again.status().trial.daysLeft, 12);
    // Losing the secret makes the record unbelievable, never Pro.
    fs.unlinkSync(path.join(dir, 'pro-access.secret'));
    const store3 = pro.createFileStore({ dir });
    const lost = pro.createProAccess({ now: () => now, ...store3, readMarker: () => marker, writeMarker: () => {} });
    assert.equal(lost.status().pro, false);
    assert.equal(lost.startTrial().success, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('without Pro, saved sunset timings and Wi-Fi off-times may stay or go, never be added or changed', () => {
  const saved = { r1: { event: 'sunset', offset: -30 } };
  assert.equal(pro.addsOrChangesSun(saved, saved), false);
  assert.equal(pro.addsOrChangesSun(saved, {}), false);
  assert.equal(pro.addsOrChangesSun(saved, { r1: { offset: -30, event: 'sunset' } }), false);
  assert.equal(pro.addsOrChangesSun(saved, { r1: { event: 'sunset', offset: 0 } }), true);
  assert.equal(pro.addsOrChangesSun(saved, { ...saved, r2: { event: 'sunrise', offset: 0 } }), true);
  assert.equal(pro.addsOrChangesSun(undefined, { r2: { event: 'sunrise', offset: 0 } }), true);
  const timers = [{ id: 'a', start: '21:00', end: '07:00', devices: ['aa'] }, { id: 'b', start: '13:00', end: '14:00', devices: ['bb'] }];
  assert.equal(pro.addsOrChangesTimers(timers, timers), false);
  assert.equal(pro.addsOrChangesTimers(timers, [timers[1]]), false);
  assert.equal(pro.addsOrChangesTimers(timers, []), false);
  assert.equal(pro.addsOrChangesTimers(timers, [{ ...timers[0], end: '08:00' }]), true);
  assert.equal(pro.addsOrChangesTimers(timers, [...timers, { id: 'c', start: '1', end: '2', devices: [] }]), true);
  assert.equal(pro.addsOrChangesTimers(undefined, [timers[0]]), true);
});

test('Wi-Fi timers: without Pro nothing new is blocked, and held blocks still end on time', async () => {
  const wifiTimers = require('../wifiTimers');
  const now = Date.parse('2026-12-17T21:30:00');
  const calls = [];
  let journal = [{ key: 'k1', timerId: 't1', label: 'Tablets', endsAt: new Date(now - 1000).toISOString(),
    startedAt: new Date(now - 3600e3).toISOString(), macs: ['aa:bb:cc:dd:ee:ff'], provider: 'webhook' }];
  const engine = wifiTimers.createEngine({
    now: () => now,
    getWifiGuard: () => ({ provider: 'webhook', runTimers: true, deviceMacs: ['aa:bb:cc:dd:ee:ff'],
      timers: [{ id: 't2', label: 'Now', repeat: 'weekly', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '21:29', end: '23:00', devices: ['aa:bb:cc:dd:ee:ff'], enabled: true }] }),
    ledger: { claimOccurrence: () => { calls.push('claim'); return true; }, update: () => ({}) },
    journal: { read: () => journal, write: next => { journal = next; return true; } },
    block: async () => { calls.push('block'); return { success: true }; },
    unblock: async () => { calls.push('unblock'); return { success: true }; },
    networkAllowed: () => true,
    runHeldMacs: () => new Set(),
    startsAllowed: () => false,
    launchedAt: now - 3600e3
  });
  const result = await engine.check();
  assert.deepEqual(result, { started: 0, missed: 0 });
  assert.ok(!calls.includes('block'), 'nothing new was blocked');
  assert.ok(!calls.includes('claim'), 'no occurrence was claimed (it is not missed either)');
  assert.ok(calls.includes('unblock'), 'the held block still ended on time');
  assert.equal(journal.length, 0);
});

test('main.js puts the Pro checks on each Pro action, and only there', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const lightRulesSrc = fs.readFileSync(path.join(__dirname, '..', 'lightRules.js'), 'utf8');
  // Whole-house Modes: real runs only; Test Mode rehearsal stays free.
  assert.match(main, /if \(!ctx\.dryRun && !proOn\(\)\) return proRefusal\('houseModes'\);/);
  // Nightly proof: list capped at 7 without Pro, export refused; verify untouched.
  assert.match(main, /proofTimeline\.list\(n\)\), proofLimited: proAccessModule\.FREE_PROOF_NIGHTS/);
  assert.match(main, /if \(!proOn\(\)\) return proRefusal\('proofHistory'\);\n {2}const bundle = proofTimeline\.exportBundle\(\);/);
  const verify = main.slice(main.indexOf("ipcMain.handle('proof-timeline-verify'"), main.indexOf("ipcMain.handle('proof-timeline-export'"));
  assert.doesNotMatch(verify, /proOn/);
  // Wi-Fi off-times: save and switch-on gated, switch-off and restore never.
  assert.match(main, /addsOrChangesTimers\(\(settingsStore\.getSection\('wifiGuard'\) \|\| \{\}\)\.timers, checked\.timers\)/);
  assert.match(main, /if \(enabled && !proOn\(\)\) return proRefusal\('wifiTimers'\);/);
  assert.match(main, /startsAllowed: \(\) => proOn\(\),/);
  const restore = main.slice(main.indexOf("ipcMain.handle('wifi-guard-unblock'"), main.indexOf("ipcMain.handle('wifi-guard-check-router'"));
  assert.doesNotMatch(restore, /proOn/);
  // Sunset: save gated on adds/changes; the runner falls back to clock time.
  assert.match(main, /addsOrChangesSun\(\(settingsStore\.getSection\('calendar'\) \|\| \{\}\)\.lightRuleSun, checked\.sun\)/);
  assert.match(main, /sunAllowed: \(\) => proOn\(\),/);
  assert.match(lightRulesSrc, /sun: sunOn \? validateSunMap\(calendar\.lightRuleSun, rules\) : \{\}/);
  // Free features carry no Pro check: timers, scenes, receipts, erase history.
  for (const channel of ['start-timer', 'save-light-scene', 'export-receipts', 'erase-history', 'get-light-rules', 'save-wifi-device-names']) {
    const at = main.indexOf(`ipcMain.handle('${channel}'`);
    if (at < 0) continue;
    const body = main.slice(at, main.indexOf('ipcMain.handle(', at + 10));
    assert.doesNotMatch(body, /proOn|proRefusal/, `${channel} stays free`);
  }
});

test('a refused Pro action offers the trial, Buy and the key field in the window', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('main.js'), /webContents\.send\('pro-required'/);
  assert.match(read('preload.js'), /onProRequired: \(cb\) => ipcRenderer\.on\('pro-required'/);
  const r = read('renderer-pro.js');
  assert.match(r, /proApi\.onProRequired\?\.\(info => showOffer\(info\)\)/);
  assert.match(r, /Start free 14-day trial/);
  assert.match(r, /I have a key/);
});

// ------------------------------------------- reinstalling does not reset it
function withAnchor(h) {
  h.anchor = null;
  h.deps = () => pro.createProAccess({ now: () => h.now,
    readRecord: () => (h.record ? JSON.parse(JSON.stringify(h.record)) : null), writeRecord: o => { h.record = JSON.parse(JSON.stringify(o)); return true; },
    getSecret: () => h.secret, readMarker: () => h.marker, writeMarker: iso => { h.marker = iso; },
    readAnchor: () => h.anchor && JSON.parse(JSON.stringify(h.anchor)), writeAnchor: o => { h.anchor = JSON.parse(JSON.stringify(o)); } });
  // A clean reinstall: the whole data folder is gone, the outside copy is not.
  h.wipe = () => { h.record = null; h.marker = null; h.secret = require('node:crypto').randomBytes(32); };
  return h;
}

test('a reinstall with the data folder cleared carries on with the days that were left', () => {
  const h = withAnchor(harness());
  h.now = T0;
  h.deps().startTrial();
  h.now = T0 + 5 * DAY;
  assert.equal(h.deps().status().trial.daysLeft, 9);
  h.wipe();
  const st = h.deps().status();
  assert.equal(st.edition, 'trial');
  assert.equal(st.trial.daysLeft, 9);
  assert.equal(h.deps().startTrial().code, 'ALREADY_ACTIVE');
  h.now = T0 + 14 * DAY;
  h.wipe();
  assert.equal(h.deps().status().trial.state, 'ended');
  assert.equal(h.deps().startTrial().code, 'TRIAL_USED');
});

test('clearing the folder and turning the clock back gives no days back', () => {
  const h = withAnchor(harness());
  h.now = T0;
  h.deps().startTrial();
  h.now = T0 + 10 * DAY;
  h.deps().status();
  h.wipe();
  h.now = T0 + DAY;
  assert.equal(h.deps().status().trial.daysLeft, 4);
});

test('an edited outside copy never starts a new trial; a running one is not harmed by losing it', () => {
  const h = withAnchor(harness());
  h.now = T0;
  h.deps().startTrial();
  const good = h.anchor;
  h.anchor = { ...good, startedAt: new Date(T0 + 30 * DAY).toISOString() };
  assert.equal(h.deps().status().trial.daysLeft, 14);
  assert.deepEqual(h.anchor, good, 'the running trial puts the true start back');
  h.wipe();
  h.anchor = { ...good, startedAt: new Date(T0 + 30 * DAY).toISOString() };
  assert.equal(h.deps().status().trial.state, 'ended');
  assert.equal(h.deps().startTrial().success, false);
  const g = withAnchor(harness());
  g.now = T0;
  g.deps().startTrial();
  g.anchor = null;
  g.now = T0 + 2 * DAY;
  assert.equal(g.deps().status().trial.daysLeft, 12);
  assert.ok(g.anchor, 'the outside copy is written again');
});

test('a trial started before this version gets its outside copy on the next launch', () => {
  const h = withAnchor(harness());
  h.now = T0;
  h.access.startTrial(); // no outside copy in that build
  h.now = T0 + 3 * DAY;
  assert.equal(h.deps().status().trial.daysLeft, 11);
  assert.equal(h.anchor.startedAt, new Date(T0).toISOString());
});

test('deleting any one copy, or all but one, never starts the trial again', () => {
  const reg = { value: null };
  const run = args => {
    if (args[0] === 'add') { reg.value = args[args.indexOf('/d') + 1]; return ''; }
    if (!reg.value) throw Object.assign(new Error('not there'), { status: 1 });
    return `\r\nHKEY_CURRENT_USER\\Software\\Lights Out\r\n    ProTrial    REG_SZ    ${reg.value}\r\n\r\n`;
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-copies-'));
  const file = path.join(dir, 'pro-trial.json');
  const h = withAnchor(harness());
  const make = () => pro.createProAccess({ ...pro.joinAnchorStores([pro.createAnchorFile(file), pro.createAnchorRegistry(run)]), now: () => h.now,
    readRecord: () => h.record, writeRecord: o => { h.record = JSON.parse(JSON.stringify(o)); return true; }, getSecret: () => h.secret, readMarker: () => h.marker, writeMarker: iso => { h.marker = iso; } });
  h.now = T0;
  make().startTrial();
  h.now = T0 + 4 * DAY;
  make().status();
  const lose = { folder: () => h.wipe(), file: () => fs.rmSync(file, { force: true }), registry: () => { reg.value = null; } };
  for (const gone of [['folder'], ['file'], ['registry'], ['folder', 'file'], ['folder', 'registry'], ['file', 'registry']]) {
    for (const g of gone) lose[g]();
    h.now = T0 + DAY; // and the clock turned back
    const st = make().status();
    assert.equal(st.trial.daysLeft, 10, gone.join(' + '));
    assert.equal(make().startTrial().code, 'ALREADY_ACTIVE', gone.join(' + '));
    // Every copy is back for the next round.
    assert.ok(h.record && fs.existsSync(file) && reg.value, gone.join(' + '));
  }
  // One edited copy is ignored while the other is sound.
  h.wipe();
  fs.writeFileSync(file, '{"v":1}');
  assert.equal(make().status().trial.daysLeft, 10);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a saved key still works when the outside copy is damaged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-anchor-'));
  const file = path.join(dir, 'deep', 'pro-trial.json');
  const anchor = pro.createAnchorFile(file);
  assert.equal(anchor.readAnchor(), null);
  anchor.writeAnchor(pro.sealAnchor({ id: 'x', startedAt: new Date(T0).toISOString(), seenAt: new Date(T0).toISOString() }));
  assert.equal(pro.openAnchor(anchor.readAnchor()).id, 'x');
  fs.writeFileSync(file, '{broken');
  const access = pro.createProAccess({ ...anchor, now: () => T0, readRecord: () => ({ v: 1, licenseKey: 'K' }), writeRecord: () => true,
    getSecret: () => Buffer.alloc(32), readMarker: () => null, writeMarker: () => {}, verifyKey: () => ({ ok: true, id: 'abc', issued: 'x', to: '' }) });
  assert.equal(access.status().edition, 'pro');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('QA launches and --user-data-dir launches keep the outside copy in their own folder', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /if \(!ownFolder && process\.platform === 'win32'\) \{\s*const \{ execFileSync \}/);
  assert.match(main, /const ownFolder = QA_POWER_LOCK \|\| INSTALLER_QA_MODE \|\| app\.commandLine\.hasSwitch\('user-data-dir'\)/);
  // The uninstaller leaves it alone, so reinstalling does not start it again.
  const nsi = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'windows-installer.nsi'), 'utf8');
  assert.doesNotMatch(nsi, /pro-trial/);
});

// ---- a clock set ahead (same three rules as Cache Vault) ----
const NOW = Date.parse('2026-12-18T20:00:00Z');
function aheadTrial(start = Date.parse('2031-05-01T00:00:00Z')) {
  const h = withAnchor(harness());
  h.now = start;
  h.deps().startTrial();
  return h;
}

test('a trial started with the clock years ahead restarts once, full length, when the clock is right', () => {
  const h = aheadTrial();
  h.now = NOW;
  let st = h.deps().status();
  assert.equal(st.trial.daysLeft, 14);
  assert.equal(st.trial.startedAt, new Date(NOW).toISOString());
  assert.ok(h.record.trial.moved);
  assert.ok(h.anchor.moved, 'the outside copy carries the second count');
  assert.equal(h.record.trial.startedAt, h.anchor.startedAt, 'the first count is left as it was');
  h.now = NOW + 5 * DAY;
  assert.equal(h.deps().status().trial.daysLeft, 9, 'and from then on it counts');
  h.now = NOW + 14 * DAY;
  assert.equal(h.deps().status().trial.state, 'ended');
  // Once: a second jump back earns nothing.
  const g = aheadTrial();
  g.now = NOW; g.deps().status();
  g.now = NOW + 10 * DAY; g.deps().status();
  g.now = NOW - 5 * DAY;
  assert.equal(g.deps().status().trial.daysLeft, 4);
  g.now = NOW - 3 * DAY; // and the count goes on from there
  assert.equal(g.deps().status().trial.daysLeft, 2);
  g.now = NOW - DAY;
  assert.equal(g.deps().status().trial.state, 'ended');
  // The same for an honest start: every later set-back goes on counting.
  const S = Date.parse('2028-12-18T20:00:00Z');
  const f = aheadTrial(S);
  f.now = S + 3 * DAY; f.deps().status();
  f.now = S - 20 * DAY; f.deps().status();
  f.now = S - 18 * DAY; assert.equal(f.deps().status().trial.daysLeft, 9);
  f.now = S - 40 * DAY; assert.equal(f.deps().status().trial.daysLeft, 9);
  f.now = S - 35 * DAY; assert.equal(f.deps().status().trial.daysLeft, 4);
});

test('the moved mark is signed, and survives losing any one copy', () => {
  const h = aheadTrial();
  const oldAnchor = h.anchor, oldRecord = h.record;
  h.now = NOW; h.deps().status();
  const moved = h.record;
  h.record = { ...moved, trial: { ...moved.trial, moved: undefined } };
  h.anchor = null;
  assert.equal(h.deps().status().trial.state, 'ended', 'taking the mark off breaks the record');
  h.record = moved; h.anchor = oldAnchor; // an old outside copy does not bring the old start back
  h.now = NOW + 3 * DAY;
  assert.equal(h.deps().status().trial.daysLeft, 11);
  assert.ok(h.anchor.moved);
  h.record = oldRecord; // nor does an old record, and it takes the second count over
  assert.equal(h.deps().status().trial.daysLeft, 11);
  assert.ok(h.record.trial.moved);
  h.wipe();
  const st = h.deps().status();
  assert.equal(st.trial.daysLeft, 11);
  assert.ok(h.record.trial.moved);
});

test('setting the clock back keeps the days already used, also when the trial ran out while the app was closed', () => {
  for (const [lastSeen, left] of [[13, 1], [9, 5]]) {
    const h = aheadTrial(T0);
    h.now = T0 + lastSeen * DAY; h.deps().status();
    h.now = T0 - 10 * DAY; // an honest trial, clock set back before its start
    assert.equal(h.deps().status().trial.daysLeft, left);
    h.now = T0 - 10 * DAY + left * DAY;
    assert.equal(h.deps().status().trial.state, 'ended', 'only the days that were left');
    h.now = T0 + 9.5 * DAY;
    assert.equal(h.deps().status().trial.state, 'ended', 'and the right clock does not open it again');
  }
});

test('a clock that is wrong for a while costs an honest trial nothing', () => {
  const LATER = Date.parse('2028-12-18T20:00:00Z');
  for (const wrong of [Date.parse('2027-01-01T00:00:00Z'), Date.parse('2015-01-01T00:00:00Z'), LATER - 2 * DAY]) {
    const h = aheadTrial(LATER);
    h.now = LATER + 2 * DAY; h.deps().status();
    const seen = h.record.trial.seenAt;
    for (let day = 3; day <= 6; day++) { // a flat battery: the wrong date at every start, then the right one
      h.now = wrong; assert.equal(h.deps().status().trial.state, 'active');
      h.now = wrong + 20 * 60 * 1000; h.deps().status();
      assert.ok(h.record.trial.seenAt >= seen, 'the latest time seen never goes down');
      h.now = LATER + day * DAY;
      const st = h.deps().status();
      assert.equal(st.trial.daysLeft, 14 - day);
      assert.equal(st.trial.startedAt, new Date(LATER).toISOString());
    }
  }
});

test('a start on a clock a few days ahead still ends after about 14 real days', () => {
  const HOUR = 3600 * 1000;
  for (const ahead of [1.5, 2, 5, 10, 14]) for (const step of [1, 7, 20]) for (const restart of [false, true]) {
    const h = aheadTrial(NOW + ahead * DAY);
    let access = h.deps(), hours = 0, left = 15;
    for (; hours < 40 * 24; hours += step) {
      h.now = NOW + hours * HOUR;
      if (restart) access = h.deps();
      const st = access.status().trial;
      if (st.state === 'ended') break;
      assert.ok(st.daysLeft <= left, 'the days left never go up');
      left = st.daysLeft;
    }
    assert.ok(Math.abs(hours / 24 - 14) <= 1, `${ahead} days ahead, every ${step} h: ${hours / 24} days`);
  }
});

test('an older outside copy that cannot be written costs no days after a wrong clock', () => {
  const h = aheadTrial(NOW);
  h.now = NOW + 3 * DAY; h.deps().status();
  h.now = NOW - 30 * DAY; h.deps().status();
  const stuck = h.anchor;
  h.now = NOW + 4 * DAY;
  for (let n = 0; n < 3; n++) { h.anchor = stuck; assert.equal(h.deps().status().trial.daysLeft, 10); }
});

test('days used on the second count stay used when the clock goes ahead again', () => {
  const h = aheadTrial();
  const ahead = h.now;
  h.now = NOW; h.deps().status();
  h.now = NOW + 10 * DAY; h.deps().status();
  h.now = ahead + DAY;
  assert.equal(h.deps().status().trial.daysLeft, 4);
  h.now = ahead + 3 * DAY;
  assert.equal(h.deps().status().trial.daysLeft, 2);
  h.now = ahead + 5 * DAY;
  assert.equal(h.deps().status().trial.state, 'ended');
  h.now = NOW + 10 * DAY;
  assert.equal(h.deps().status().trial.state, 'ended');
});

test('putting back any older copy never earns a second move', () => {
  const h = aheadTrial();
  const first = { record: h.record, anchor: h.anchor };
  h.now = NOW; h.deps().status();
  h.now = NOW + 12 * DAY; h.deps().status();
  const { record, anchor } = h;
  for (const [r, a] of [[first.record, anchor], [record, first.anchor], [null, anchor], [record, null]]) {
    h.record = r; h.anchor = a; h.now = NOW - 3 * DAY;
    assert.equal(h.deps().status().trial.daysLeft, 2);
  }
});

test('the trial does not start under a date that cannot be right', () => {
  const h = withAnchor(harness());
  h.now = Date.parse('2015-01-01T00:00:00Z');
  const res = h.deps().startTrial();
  assert.equal(res.code, 'CLOCK_WRONG');
  assert.match(res.message, /Set the right date/);
  assert.equal(h.record, null);
  h.now = T0;
  assert.equal(h.deps().startTrial().code, 'STARTED');
});

test('the start is not moved for a clock that lost its date, a small error, or a trial that ran out', () => {
  const lost = aheadTrial(T0);
  lost.now = Date.parse('2015-01-01T00:00:00Z');
  assert.equal(lost.deps().status().trial.startedAt, new Date(T0).toISOString());
  const small = aheadTrial(T0);
  small.now = T0 - 20 * 3600 * 1000;
  assert.equal(small.deps().status().trial.startedAt, new Date(T0).toISOString());
  const out = aheadTrial(T0);
  out.now = T0 + 15 * DAY;
  assert.equal(out.deps().status().trial.state, 'ended');
  out.now = T0 - 5 * DAY;
  assert.equal(out.deps().status().trial.state, 'ended', 'a used trial stays used');
});

test('a damaged trial record carries on from the outside copy; without one it stays ended', () => {
  const h = withAnchor(harness());
  h.now = T0;
  h.deps().startTrial();
  h.now = T0 + 6 * DAY;
  h.deps().status();
  h.record = { v: 1, trial: { ...h.record.trial, sig: 'AAAA' } };
  const st = h.deps().status();
  assert.equal(st.edition, 'trial');
  assert.equal(st.trial.daysLeft, 8, 'no days gained');
  h.record = { v: 1, trial: { junk: true } };
  h.anchor = null;
  assert.equal(h.deps().status().trial.state, 'ended');
});

// ------------------------------------------- damaged files and blocked tools
function onDisk(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-disk-'));
  const box = { dir, now: T0, marker: null, up: 0, verify: () => ({ ok: true, id: 'abc', issued: 'x', to: '' }) };
  box.file = n => path.join(dir, n);
  box.open = (extra = {}, storeOpts = {}) => pro.createProAccess({ now: () => box.now, ...pro.createFileStore({ dir, ...storeOpts }), ...pro.joinAnchorStores([pro.createAnchorFile(box.file('outside.json'))]),
    readMarker: () => box.marker, writeMarker: iso => { box.marker = iso; }, verifyKey: t => (t === 'GOODKEY' ? box.verify() : { ok: false, reason: 'malformed' }), ...extra });
  try { return fn(box); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('a trial secret that no longer opens never stops a paid key or the status', () => {
  for (const spoil of [b => fs.writeFileSync(b.file('pro-access.secret'), '{cut'), b => fs.writeFileSync(b.file('pro-access.secret'), Buffer.from([1, 2, 3]))]) onDisk(b => {
    const sealed = { protect: t => Buffer.from(t), unprotect: raw => { if (raw.length < 10) throw new Error('other Windows'); return raw.toString('utf8'); } };
    b.open({}, sealed).startTrial();
    spoil(b);
    b.now = T0 + 2 * DAY;
    const a = b.open({}, sealed);
    assert.equal(a.status().trial.daysLeft, 12, 'the copy outside carries the trial on');
    assert.equal(a.enterKey('GOODKEY').success, true);
    const again = b.open({}, sealed).status();
    assert.equal(again.edition, 'pro');
    assert.equal(again.trial.daysLeft, 12);
  });
  // Nothing can be signed at all: the key still saves and the trial record stays as it was.
  onDisk(b => {
    b.open().startTrial();
    const before = JSON.parse(fs.readFileSync(b.file('pro-access.json'), 'utf8')).trial;
    const no = () => { throw new Error('no'); };
    const a = b.open({ getSecret: no, newSecret: no });
    assert.equal(a.enterKey('GOODKEY').status.edition, 'pro');
    assert.deepEqual(JSON.parse(fs.readFileSync(b.file('pro-access.json'), 'utf8')).trial, before);
  });
  // Protection that is off for now keeps the old secret.
  onDisk(b => {
    fs.writeFileSync(b.file('pro-access.secret'), Buffer.from([1, 2, 3, 4]));
    assert.equal(pro.createFileStore({ dir: b.dir }).newSecret(), null);
    assert.equal(fs.readFileSync(b.file('pro-access.secret')).length, 4);
  });
});

test('a damaged record file never loses a paid key', () => {
  for (const bad of ['', '\0\0\0\0', '{"v":1,"licenseKey":"GOODKEY","trial":{"id"']) onDisk(b => {
    b.open().startTrial();
    b.open().enterKey('GOODKEY');
    fs.writeFileSync(b.file('pro-access.json'), bad);
    const a = b.open();
    assert.equal(a.status().edition, 'pro');
    a.markRecapShown(); b.now += DAY; a.status();
    assert.equal(b.open().status().edition, 'pro', 'and the next save keeps it');
    assert.ok(fs.existsSync(b.file('pro-access.json.damaged')));
  });
  // No second copy either: what is left of the file still has the key in it.
  onDisk(b => {
    b.open().enterKey('GOODKEY');
    fs.rmSync(b.file('pro-access.backup.json'));
    fs.writeFileSync(b.file('pro-access.json'), '{"v":1,"licenseKey":"GOODKEY","tri');
    assert.equal(b.open().status().edition, 'pro');
  });
  // A file that cannot be opened right now is not written over.
  onDisk(b => {
    let locked = true, writes = 0;
    const a = b.open({ readRecord: () => { if (locked) throw Object.assign(new Error('x'), { code: 'EBUSY' }); return { v: 1, licenseKey: 'GOODKEY' }; }, writeRecord: () => { writes++; return true; } });
    assert.equal(a.status().edition, 'free');
    assert.equal(a.startTrial().success, false);
    assert.equal(writes, 0);
    assert.equal(b.marker, null, 'a trial that did not start is not used up');
    locked = false;
    assert.equal(a.status().edition, 'pro');
  });
});

test('a blocked reg.exe does not tell a new person the trial was used', () => {
  onDisk(b => {
    const blocked = pro.createAnchorRegistry(() => { throw Object.assign(new Error('blocked'), { code: 'EPERM' }); });
    const open = () => b.open(pro.joinAnchorStores([pro.createAnchorFile(b.file('outside.json')), blocked]));
    assert.equal(open().status().trial.state, 'available');
    assert.equal(open().startTrial().success, true);
    assert.equal(open().status().trial.daysLeft, 14);
    // A damaged copy still counts as one that was there.
    fs.rmSync(b.file('pro-access.json')); b.marker = null;
    fs.writeFileSync(b.file('outside.json'), '{cut');
    assert.equal(open().status().trial.state, 'ended');
  });
});

test('a clock set far ahead by mistake does not end the trial for good; time that really passed does', () => {
  onDisk(b => {
    const H = DAY / 24, up = { uptime: () => b.up };
    const pass = ms => { b.now += ms; b.up += ms; };
    const a = b.open(up);
    a.startTrial(); pass(2 * DAY); a.status();
    b.now += 60 * DAY; // the clock jumps, Windows did not run that long
    assert.equal(a.status().trial.state, 'ended', 'while the clock says so');
    pass(3 * H); a.status();
    b.up = 0; assert.equal(b.open(up).status().trial.state, 'ended', 'also after a restart');
    b.now -= 60 * DAY;
    assert.equal(b.open(up).status().trial.state, 'active', 'and it is back with the right date');
    assert.equal(b.open(up).status().trial.daysLeft, 12);
  });
  onDisk(b => {
    const up = { uptime: () => b.up };
    const a = b.open(up);
    a.startTrial();
    b.now += 20 * DAY; b.up += 20 * DAY; a.status(); // asleep for 20 days
    b.now = T0 + DAY;
    assert.equal(b.open(up).status().trial.state, 'ended', 'turning the clock back does not help');
  });
  onDisk(b => {
    const up = { uptime: () => b.up };
    b.open(up).startTrial();
    b.now += 5 * DAY; b.up = 0;
    const a = b.open(up); a.status();
    for (let h = 0; h < 25; h++) { b.now += DAY / 24; b.up += DAY / 24; a.status(); }
    b.now = T0 + DAY;
    assert.equal(b.open(up).status().trial.daysLeft, 8, 'a date that stood for a day of running counts');
  });
});
