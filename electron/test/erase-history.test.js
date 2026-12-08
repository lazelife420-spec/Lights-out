'use strict';

// Settings › Your data › Erase history (historyEraser.js). Temp files and
// fakes only: no Electron, no settings file, no timer, lights or network.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { eraseHistory, KEEP_LEDGER_MS } = require('../historyEraser');
const { createLedger } = require('../routineLedger');
const pt = require('../proofTimeline');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

function fakes({ failStreaks = false } = {}) {
  const calls = [];
  return {
    calls,
    parts: {
      runReceipts: { clearReceipts: () => { calls.push('receipts'); return { cleared: true }; } },
      streaks: { clearHistory: () => { calls.push('streaks'); return !failStreaks; } },
      overrideTax: { clearHistory: () => { calls.push('snoozes'); return true; } },
      routineLedger: { eraseBefore: cutoff => { calls.push(['ledger', cutoff]); return { removed: 1, kept: 0 }; } },
      proofTimeline: { erase: () => { calls.push('proof'); return true; } }
    }
  };
}

test('refused while a timer is running or paused: nothing is touched', () => {
  const f = fakes();
  const r = eraseHistory({ timerActive: true, includeProof: true, parts: f.parts });
  assert.deepEqual([r.ok, r.code], [false, 'TIMER_ACTIVE']);
  assert.deepEqual(f.calls, []);
});

test('erases receipts, streaks, snoozes and old Schedule history; proof only when asked', () => {
  const f = fakes();
  const now = Date.parse('2026-12-08T20:00:00Z');
  const r = eraseHistory({ now, parts: f.parts });
  assert.equal(r.ok, true);
  assert.deepEqual(r.erased, ['receipts', 'streaks', 'snoozes', 'schedule-history']);
  assert.deepEqual(f.calls.at(-1), ['ledger', now - KEEP_LEDGER_MS]);
  assert.ok(!f.calls.includes('proof'));
  const g = fakes();
  assert.deepEqual(eraseHistory({ now, includeProof: true, parts: g.parts }).erased.at(-1), 'nightly-proof');
});

test('a part that fails is reported, the rest still go', () => {
  const f = fakes({ failStreaks: true });
  const r = eraseHistory({ parts: f.parts });
  assert.deepEqual([r.ok, r.code, r.failed], [false, 'PARTIAL', ['streaks']]);
  assert.ok(r.erased.includes('receipts'));
});

test('the Schedule ledger keeps recent and unfinished entries, so nothing runs twice', () => {
  let stored = { schemaVersion: 1, entries: [
    { occurrenceKey: 'old', scheduledFor: '2026-12-01T22:30:00Z', status: 'simulated' },
    { occurrenceKey: 'old-running', scheduledFor: '2026-12-01T22:30:00Z', status: 'running' },
    { occurrenceKey: 'recent', scheduledFor: '2026-12-08T10:00:00Z', status: 'failed' }
  ] };
  const ledger = createLedger({ read: () => stored, write: d => { stored = structuredClone(d); return true; } });
  const r = ledger.eraseBefore(Date.parse('2026-12-07T00:00:00Z'));
  assert.deepEqual(r, { removed: 1, kept: 2 });
  assert.deepEqual(stored.entries.map(e => e.occurrenceKey), ['old-running', 'recent']);
});

test('erasing the nightly proof restarts the chain from the current night and keeps the key', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-erase-'));
  let t = Date.parse('2026-12-01T15:00:00');
  const keyStore = pt.createKeyStore({ file: path.join(dir, 'proof-key', 'night-signing-key.json') });
  const make = () => pt.createProofTimeline({ dir, now: () => t, keyStore, sources: () => ({ receipts: [], ledger: [] }) });
  let timeline = make();
  timeline.record({ kind: 'app.started' });
  t = Date.parse('2026-12-04T15:00:00');
  assert.ok(timeline.seal().sealed >= 3);
  const fp = keyStore.publicInfo().fingerprint;
  assert.equal(timeline.erase(), true);
  assert.equal(timeline.list().total, 0);
  // A fresh load from disk sees the same: nothing sealed, journal empty.
  timeline = make();
  assert.equal(timeline.list().total, 0);
  assert.equal(timeline.seal().sealed, 0, 'erased nights are not sealed again as quiet ones');
  t = Date.parse('2026-12-05T15:00:00');
  assert.equal(timeline.seal().sealed, 1);
  const bundle = timeline.exportBundle();
  assert.deepEqual([bundle.receipts[0].body.night, bundle.receipts[0].body.seq, bundle.receipts[0].body.prev], ['2026-12-04', 0, null]);
  assert.equal(keyStore.publicInfo().fingerprint, fp, 'the signing key stays');
  assert.equal(timeline.verifyAll().ok, true);
});

test('wired: IPC guards on a live timer, the button asks first, and the module ships', () => {
  const main = read('main.js');
  const handler = main.slice(main.indexOf("ipcMain.handle('erase-history'"), main.indexOf("ipcMain.handle('get-receipt-stats'"));
  assert.match(handler, /timerActive: Boolean\(timerState\.running \|\| timerState\.paused \|\| activeReceiptId\)/);
  assert.match(read('preload.js'), /eraseHistory: \(options\) => ipcRenderer\.invoke\('erase-history', options\)/);
  const html = read('index.html');
  assert.match(html, /id="btn-erase-history"/);
  assert.match(html, /<span class="set-erase-confirm" id="set-erase-confirm" hidden>/);
  const rs = read('renderer-settings.js');
  const setup = rs.slice(rs.indexOf('function setupEraseHistory'));
  assert.ok(setup.indexOf('keep.focus()') < setup.indexOf('api.eraseHistory'), 'Keep is focused before anything is erased');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.build.files.includes('historyEraser.js'));
});
