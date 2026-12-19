'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync, spawnSync } = require('node:child_process');

const pt = require('../proofTimeline');
const pv = require('../proofVerify');

const ROOT = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lo-proof-'));

function makeTimeline({ start = '2026-12-01T15:00:00', receipts = [], ledger = [], dir = tmp(), sources } = {}) {
  let t = Date.parse(start);
  const keyStore = pt.createKeyStore({ file: path.join(dir, 'proof-key', 'night-signing-key.json') });
  const timeline = pt.createProofTimeline({ now: () => t, keyStore, appVersion: '11.6.0',
    sources: sources || (() => ({ receipts, ledger })) });
  return { timeline, keyStore, dir, setNow: v => { t = Date.parse(v); } };
}

test('a night runs noon to noon local time and is named by its evening', () => {
  assert.equal(pt.nightKeyFor(Date.parse('2026-12-01T23:30:00')), '2026-12-01');
  assert.equal(pt.nightKeyFor(Date.parse('2026-12-02T06:00:00')), '2026-12-01');
  assert.equal(pt.nightKeyFor(Date.parse('2026-12-02T12:00:00')), '2026-12-02');
  const w = pt.nightWindow('2026-12-01');
  assert.equal(w.from, new Date(2026, 11, 1, 12).getTime());
  assert.equal(w.to, new Date(2026, 11, 2, 12).getTime());
  assert.equal(pt.nextNight('2026-12-31'), '2027-01-01');
});

test('canonical JSON sorts keys and drops undefined', () => {
  assert.equal(pv.canonical({ b: 1, a: [true, null, 'x'], c: undefined }), '{"a":[true,null,"x"],"b":1}');
  assert.throws(() => pv.canonical({ a: NaN }));
});

test('finished nights are sealed in a chain, quiet nights included, tonight never', () => {
  const receipts = [{ startedAt: '2026-12-01T22:30:00', endedAt: '2026-12-01T23:00:00', result: 'completed', action: 'sleep' }];
  const ledger = [{ scheduledFor: '2026-12-02T22:00:00', status: 'missed', reason: 'missed-not-running', name: 'Lights out', actions: [{ type: 'timer.start' }] }];
  const { timeline, setNow } = makeTimeline({ receipts, ledger });
  timeline.record({ kind: 'lights.off', confirmed: true, source: 'timer', at: '2026-12-01T23:00:01' });
  timeline.record({ kind: 'wifi.blocked', provider: 'windows', at: '2026-12-01T23:00:02' });
  timeline.record({ kind: 'wifi.restored', provider: 'windows', at: '2026-12-02T07:00:00' });
  assert.deepEqual(timeline.seal(), { sealed: 0, reason: null }, 'the current night stays open');
  setNow('2026-12-04T13:00:00');
  assert.deepEqual(timeline.seal(), { sealed: 3, reason: null });
  assert.deepEqual(timeline.seal(), { sealed: 0, reason: null }, 'sealing twice adds nothing');
  const list = timeline.list();
  assert.deepEqual(list.nights.map(n => [n.night, n.seq, n.summary.status]),
    [['2026-12-03', 2, 'quiet'], ['2026-12-02', 1, 'missed'], ['2026-12-01', 0, 'ran']]);
  const first = list.nights[2].summary;
  assert.equal(first.timerRuns, 1);
  assert.ok(first.lightsOffAt && first.wifiBlockedAt && first.wifiRestoredAt);
  assert.equal(list.tonight.sealed, false);
  assert.equal(list.tonight.night, '2026-12-04');
  const v = timeline.verifyAll();
  assert.equal(v.ok, true);
  assert.equal(v.count, 3);
});

test('Test Mode runs and problems are labelled honestly', () => {
  const s = pt.summarize(pt.eventsForNight('2026-12-01', { receipts: [
    { startedAt: '2026-12-01T22:00:00', endedAt: '2026-12-01T22:10:00', result: 'dry_run_completed', dryRun: true }] }));
  assert.equal(s.status, 'test');
  assert.equal(s.timerRuns, 0);
  const p = pt.summarize([{ at: '2026-12-01T23:00:00.000Z', kind: 'lights.off', confirmed: false }]);
  assert.equal(p.status, 'problem');
  const ended = pt.receiptEvents({ startedAt: '2026-12-01T22:00:00', endedAt: '2026-12-01T23:00:00', result: 'command_returned_success' });
  assert.equal(ended[1].outcome, 'unverified', 'an exit status is never a Windows outcome');
});

function sealedBundle() {
  const { timeline, setNow } = makeTimeline({ receipts: [{ startedAt: '2026-12-01T22:30:00', endedAt: '2026-12-01T23:00:00', result: 'completed' }] });
  setNow('2026-12-05T13:00:00');
  timeline.seal();
  return timeline.exportBundle();
}

test('the export carries the public key only and verifies with a pin', () => {
  const bundle = sealedBundle();
  const text = JSON.stringify(bundle);
  assert.doesNotMatch(text, /privateKey|PRIVATE KEY/);
  assert.match(bundle.publicKey, /^ssh-ed25519 /);
  const ok = pv.verifyBundle(bundle, { pin: bundle.fingerprint });
  assert.equal(ok.ok, true);
  assert.equal(ok.pinned, true);
  assert.equal(pv.verifyBundle(bundle, { pin: bundle.publicKey }).ok, true, 'a pinned key line works too');
  assert.equal(pv.verifyBundle(bundle, { pin: 'SHA256:somebodyElse' }).reason, 'pin-mismatch');
});

test('an edited, removed or reordered night fails the check', () => {
  const edited = sealedBundle();
  edited.receipts[1].body.summary.status = 'ran';
  const e = pv.verifyBundle(edited);
  assert.equal(e.ok, false);
  assert.deepEqual(e.nights[1].problems.includes('bad-signature'), true);

  const removed = sealedBundle();
  removed.receipts.splice(1, 1);
  const r = pv.verifyBundle(removed);
  assert.equal(r.ok, false);
  assert.ok(r.nights[1].problems.includes('gap-in-sequence'));

  const swapped = sealedBundle();
  [swapped.receipts[1], swapped.receipts[2]] = [swapped.receipts[2], swapped.receipts[1]];
  assert.equal(pv.verifyBundle(swapped).ok, false);
});

test('a night signed by another key fails, even when the bundle names that key', () => {
  const a = sealedBundle();
  const b = sealedBundle();
  const mixed = { ...a, receipts: [a.receipts[0], { ...b.receipts[1], body: { ...b.receipts[1].body, prev: a.receipts[0].sha256 } }] };
  assert.equal(pv.verifyBundle(mixed).ok, false);
  const swappedKey = { ...a, publicKey: b.publicKey };
  assert.equal(pv.verifyBundle(swappedKey).ok, false);
});

test('stock OpenSSH verifies the same signatures (ssh-keygen -Y verify)', { skip: spawnSync('ssh-keygen', ['-?']).error ? 'ssh-keygen not installed' : false }, () => {
  const bundle = sealedBundle();
  const dir = tmp();
  const bundleFile = path.join(dir, 'b.json');
  fs.writeFileSync(bundleFile, JSON.stringify(bundle));
  const out = path.join(dir, 'ssh');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'verify-night-proof.js'), bundleFile, '--pin', bundle.fingerprint, '--ssh-out', out]);
  const files = fs.readdirSync(out).filter(f => f.endsWith('.json'));
  assert.equal(files.length, bundle.receipts.length);
  for (const f of files) {
    const res = spawnSync('ssh-keygen', ['-Y', 'verify', '-f', 'allowed_signers', '-I', pv.SIGNER_PRINCIPAL, '-n', pv.NAMESPACE, '-s', f + '.sig'],
      { cwd: out, input: fs.readFileSync(path.join(out, f)) });
    assert.equal(res.status, 0, String(res.stderr));
  }
  // And a changed byte is refused by OpenSSH as well.
  const f = path.join(out, files[0]);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"night"', '"nite"'));
  const bad = spawnSync('ssh-keygen', ['-Y', 'verify', '-f', 'allowed_signers', '-I', pv.SIGNER_PRINCIPAL, '-n', pv.NAMESPACE, '-s', files[0] + '.sig'],
    { cwd: out, input: fs.readFileSync(f) });
  assert.notEqual(bad.status, 0);
});

test('the verify script exits 1 on a tampered file', () => {
  const bundle = sealedBundle();
  bundle.receipts[0].body.events = [];
  const file = path.join(tmp(), 'b.json');
  fs.writeFileSync(file, JSON.stringify(bundle));
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'verify-night-proof.js'), file]);
  assert.equal(res.status, 1);
  assert.match(String(res.stdout), /NOT verified/);
});

test('an unreadable key is never replaced and sealing pauses', () => {
  const dir = tmp();
  const file = path.join(dir, 'proof-key', 'night-signing-key.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ not json');
  const { timeline, setNow } = makeTimeline({ dir, receipts: [{ startedAt: '2026-12-01T22:30:00', result: 'cancelled', endedAt: '2026-12-01T22:40:00' }] });
  setNow('2026-12-03T13:00:00');
  const res = timeline.seal();
  assert.equal(res.sealed, 0);
  assert.ok(res.reason);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
});

test('the key is wrapped by the OS when protection is available, and reloads', () => {
  const dir = tmp();
  const file = path.join(dir, 'k.json');
  const protect = s => Buffer.from('wrapped:' + s);
  const unprotect = b => String(b).slice('wrapped:'.length);
  const a = pt.createKeyStore({ file, protect, unprotect });
  const info = (a.get({ create: true }), a.publicInfo());
  assert.equal(info.protection, 'os');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /BEGIN/);
  const b = pt.createKeyStore({ file, protect, unprotect });
  assert.equal(b.publicInfo().fingerprint, info.fingerprint);
  const c = pt.createKeyStore({ file });
  assert.equal(c.publicInfo().available, false, 'without the OS unwrap the key stays unavailable');
});

test('a night is never sealed as quiet when its history cannot be read', () => {
  const { timeline, setNow } = makeTimeline({ sources: () => { throw new Error('receipts unavailable'); } });
  setNow('2026-12-05T13:00:00');
  assert.deepEqual(timeline.seal(), { sealed: 0, reason: 'SOURCES_UNREADABLE' });
});

test('main records lights and Wi-Fi for the proof and exposes read-only IPC', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  assert.match(main, /recordProofEvent\(\{ kind: 'lights\.off', source: 'timer'/);
  assert.match(main, /recordProofEvent\(\{ kind: status\.blocked \? 'wifi\.blocked' : 'wifi\.restored'/);
  for (const ch of ['proof-timeline-list', 'proof-timeline-verify', 'proof-timeline-export']) {
    assert.match(main, new RegExp(`ipcMain\\.handle\\('${ch}'`));
    assert.match(preload, new RegExp(`'${ch}'`));
  }
  assert.doesNotMatch(preload, /privateKey/);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const f of ['proofTimeline.js', 'proofVerify.js', 'renderer-proof-timeline.js', 'proof-timeline.css']) assert.ok(pkg.build.files.includes(f), f);
});

test('the Proof page describes nights in plain words', () => {
  const src = fs.readFileSync(path.join(ROOT, 'renderer-proof-timeline.js'), 'utf8');
  const ctx = vm.createContext({ document: { getElementById: () => null }, api: {} });
  vm.runInContext(src + ';this.text = proofNightEventText; this.head = proofNightHeadline; this.status = n => proofNightStatus(n).label;', ctx);
  assert.equal(ctx.text({ kind: 'wifi.blocked' }), 'Wi-Fi blocked');
  assert.equal(ctx.text({ kind: 'schedule.missed', name: 'Lights out', reason: 'missed-not-running' }), '“Lights out” missed (Lights Out was closed)');
  assert.equal(ctx.text({ kind: 'timer.started', action: 'sleep', test: true }), 'Timer started, ending in sleep (Test Mode)');
  assert.equal(ctx.text({ kind: 'lights.off', confirmed: false, code: 'TIMEOUT' }), 'Lights off not confirmed (TIMEOUT)');
  assert.match(ctx.head({ missed: 2 }), /2 missed/);
  // A timer night says what Windows says; it never just says "Ran".
  const night = (outcome, summary = {}) => ctx.status({ outcome, summary: { status: 'ran', timerRuns: 1, ...summary } });
  assert.equal(night('ended'), 'Ended, unconfirmed');
  assert.equal(night('confirmed'), 'Windows confirmed');
  assert.equal(night('refuted'), 'Did not happen');
  assert.equal(night('cancelled'), 'Cancelled');
  assert.equal(night('none', { timerRuns: 0 }), 'Ran', 'lights or a schedule, no timer');
  assert.equal(night('confirmed', { status: 'problem' }), 'Needs a look', 'a problem is never hidden');
  assert.doesNotMatch(src, /bedtime|Tonight tab|Night Mode/i);
});
