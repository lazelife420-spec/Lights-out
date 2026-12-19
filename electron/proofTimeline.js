'use strict';

// Nightly proof timeline: one signed receipt per night, chained.
//
// A night runs from noon to noon local time and is named by its evening date.
// Once a night is over, Lights Out seals it: it gathers what the run receipts,
// the Schedule history and its own small event journal (lights off, Wi-Fi
// blocked or restored) recorded inside that window, writes a canonical JSON
// body naming the previous night's hash, and signs it with an Ed25519 key that
// was made on this PC and never leaves it. Quiet nights are sealed too, so a
// missing night is visible as a break in the chain.
//
// Nothing here starts a timer, touches lights, the network or power. A seal
// failure never blocks a run. See docs/NIGHTLY_PROOF_V1.md.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createPersistence } = require('./receiptPersistence');
const verify = require('./proofVerify');

const MAX_NIGHTS = 400;
const MAX_EVENTS = 2000;
const MAX_SEAL_PER_PASS = 400;
const BACKFILL_NIGHTS = 14;
const NIGHT_START_HOUR = 12;

// ── Night windows (local time) ──────────────────────────────────────────────
const pad = n => String(n).padStart(2, '0');
function nightKeyFor(ms) {
  const d = new Date(ms);
  if (d.getHours() < NIGHT_START_HOUR) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function nightWindow(key) {
  const [y, m, d] = key.split('-').map(Number);
  return { from: new Date(y, m - 1, d, NIGHT_START_HOUR).getTime(), to: new Date(y, m - 1, d + 1, NIGHT_START_HOUR).getTime() };
}
function nextNight(key) {
  const [y, m, d] = key.split('-').map(Number);
  const n = new Date(y, m - 1, d + 1, NIGHT_START_HOUR);
  return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`;
}
const isNightKey = key => typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key);

// ── Event collection (pure) ─────────────────────────────────────────────────
const clip = (v, n = 80) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, n) : null);
const iso = v => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

const MISSED_RESULTS = new Set(['missed']);
const PROBLEM_RESULTS = new Set(['blocked', 'error', 'spawn_failed', 'command_returned_failure', 'interrupted']);

function receiptEvents(receipt) {
  if (!receipt || typeof receipt !== 'object') return [];
  const out = [];
  const test = receipt.dryRun === true;
  const started = iso(receipt.startedAt);
  if (started) out.push({ at: started, kind: 'timer.started', action: clip(receipt.action, 20), test, origin: clip(receipt.origin, 20),
    plannedEndsAt: iso(receipt.plannedEndsAt), mode: clip(receipt.nightModeTitle) });
  const result = clip(receipt.result, 40);
  const ended = iso(receipt.endedAt) || iso(receipt.timerElapsedAt);
  if (result && result !== 'running' && (ended || started)) {
    out.push({ at: ended || started, kind: 'timer.ended', result, test,
      // An exit status is never a Windows outcome (runReceipts.js).
      outcome: 'unverified', pauses: receipt.pauseCount | 0, snoozes: receipt.snoozeCount | 0 });
  }
  return out;
}

const LEDGER_KIND = { missed: 'schedule.missed', skipped: 'schedule.skipped', failed: 'schedule.failed', interrupted: 'schedule.interrupted' };
function ledgerEvents(entry) {
  if (!entry || typeof entry !== 'object') return [];
  const at = iso(entry.scheduledFor) || iso(entry.at);
  if (!at) return [];
  const kind = LEDGER_KIND[entry.status] || 'schedule.ran';
  const actions = Array.isArray(entry.actions) ? entry.actions.map(a => clip(a && a.type, 30)).filter(Boolean) : [];
  return [{ at, kind, name: clip(entry.name), status: clip(entry.status, 30), reason: clip(entry.reason, 40), actions }];
}

const JOURNAL_KINDS = new Set(['power.waited', 'lights.off', 'lights.restore', 'wifi.blocked', 'wifi.restored', 'wifi.failed', 'app.started']);
function journalEvents(event) {
  if (!event || !JOURNAL_KINDS.has(event.kind)) return [];
  const at = iso(event.at);
  if (!at) return [];
  const out = { at, kind: event.kind };
  if (event.kind === 'lights.restore') { out.confirmed = event.confirmed === true; out.code = clip(event.code, 40); out.source = clip(event.source, 20); }
  if (event.kind === 'lights.off') { out.confirmed = event.confirmed === true; out.code = clip(event.code, 40); out.source = clip(event.source, 20); if (event.attempts === 2) out.attempts = 2; }
  if (event.kind.startsWith('wifi.')) out.provider = clip(event.provider, 30);
  if (event.kind === 'power.waited') {
    out.minutes = Math.max(0, Math.min(24 * 60, Math.round(Number(event.minutes) || 0)));
    out.reason = clip(event.reason, 60);
    if (event.gaveUp === true) out.gaveUp = true;
  }
  return [out];
}

function eventsForNight(key, { receipts = [], ledger = [], journal = [] }) {
  const { from, to } = nightWindow(key);
  const all = [...receipts.flatMap(receiptEvents), ...ledger.flatMap(ledgerEvents), ...journal.flatMap(journalEvents)];
  return all.filter(e => { const t = Date.parse(e.at); return t >= from && t < to; })
    .map(e => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== null && v !== undefined)))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
}

function summarize(events) {
  const real = e => e.test !== true;
  const first = kind => { const e = events.find(x => x.kind === kind); return e ? e.at : null; };
  const lightsOff = events.find(e => e.kind === 'lights.off' && e.confirmed);
  const missed = events.filter(e => e.kind === 'schedule.missed' || (e.kind === 'timer.ended' && MISSED_RESULTS.has(e.result))).length;
  const problems = events.filter(e => e.kind === 'wifi.failed' || e.kind === 'schedule.failed' || e.kind === 'schedule.interrupted'
    || (['lights.off', 'lights.restore'].includes(e.kind) && !e.confirmed) || (e.kind === 'timer.ended' && PROBLEM_RESULTS.has(e.result))).length;
  const runs = events.filter(e => e.kind === 'timer.started');
  const activity = events.filter(e => e.kind !== 'app.started');
  let status = 'quiet';
  if (problems) status = 'problem';
  else if (missed) status = 'missed';
  else if (runs.some(real) || activity.some(e => e.kind !== 'timer.started' && e.kind !== 'timer.ended')) status = 'ran';
  else if (runs.length) status = 'test';
  return {
    status,
    timerRuns: runs.filter(real).length,
    testRuns: runs.length - runs.filter(real).length,
    timerStartedAt: (runs.find(real) || runs[0] || {}).at || null,
    lightsOffAt: lightsOff ? lightsOff.at : null,
    wifiBlockedAt: first('wifi.blocked'),
    wifiRestoredAt: first('wifi.restored'),
    schedulesRan: events.filter(e => e.kind === 'schedule.ran').length,
    missed,
    problems
  };
}

// ── Signing key: made here, kept here ───────────────────────────────────────
// protect/unprotect wrap the private key at rest (Electron safeStorage, which
// is Windows DPAPI for this user). An existing key that cannot be read is
// never replaced: sealing pauses instead of silently starting a new identity.
function createKeyStore({ file, protect = null, unprotect = null, fsImpl = fs }) {
  let cached = null;
  let status = null;
  function read() {
    let text;
    try { text = fsImpl.readFileSync(file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw Object.assign(new Error('Signing key unreadable'), { code: 'KEY_UNREADABLE' }); }
    const data = JSON.parse(text);
    if (data.format !== 'lights-out.night-key' || data.version !== 1) throw Object.assign(new Error('Unknown key file'), { code: 'KEY_UNKNOWN' });
    const raw = Buffer.from(data.publicKey, 'base64');
    let der = Buffer.from(data.privateKey, 'base64');
    if (data.protection === 'os') {
      if (!unprotect) throw Object.assign(new Error('Key protection unavailable'), { code: 'KEY_PROTECTION_UNAVAILABLE' });
      der = Buffer.from(unprotect(der), 'base64');
    }
    const privateKey = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    const derivedRaw = Buffer.from(crypto.createPublicKey(privateKey).export({ format: 'jwk' }).x, 'base64url');
    if (!derivedRaw.equals(raw)) throw Object.assign(new Error('Key pair mismatch'), { code: 'KEY_MISMATCH' });
    return { privateKey, raw, protection: data.protection, createdAt: data.createdAt };
  }
  function create(nowIso) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
    const der = privateKey.export({ format: 'der', type: 'pkcs8' });
    let protection = 'file';
    let stored = der;
    if (protect) {
      try { stored = Buffer.from(protect(der.toString('base64'))); protection = 'os'; }
      catch { stored = der; protection = 'file'; }
    }
    const data = { format: 'lights-out.night-key', version: 1, createdAt: nowIso, protection,
      publicKey: raw.toString('base64'), privateKey: stored.toString('base64') };
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    // wx: never overwrite a key that appeared meanwhile.
    fsImpl.writeFileSync(file, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return read();
  }
  function get({ create: allowCreate = false, nowIso = new Date().toISOString() } = {}) {
    if (cached) return cached;
    try {
      cached = read() || (allowCreate ? create(nowIso) : null);
      status = cached ? { ok: true } : { ok: false, code: 'NO_KEY' };
    } catch (error) {
      status = { ok: false, code: error.code || 'KEY_ERROR' };
      cached = null;
    }
    return cached;
  }
  return {
    get,
    status: () => status || (get(), status),
    publicInfo() {
      const key = get();
      if (!key) return { available: false, code: (status && status.code) || 'NO_KEY' };
      return { available: true, fingerprint: verify.fingerprint(key.raw), publicKey: verify.sshPublicKeyLine(key.raw),
        protection: key.protection, createdAt: key.createdAt || null };
    }
  };
}

// ── Timeline ────────────────────────────────────────────────────────────────
function memoryPersistence() {
  let data = { receipts: [] };
  return { load: () => structuredClone(data), save: d => { data = structuredClone(d); return true; }, getStatus: () => ({ saved: true }) };
}

function createProofTimeline({
  dir = null,
  now = () => Date.now(),
  keyStore,
  sources = () => ({ receipts: [], ledger: [] }),
  appVersion = null,
  timelineStore = dir ? createPersistence(path.join(dir, 'proof-timeline.json')) : memoryPersistence(),
  journalStore = dir ? createPersistence(path.join(dir, 'proof-events.json')) : memoryPersistence()
} = {}) {
  let timeline = null;
  let journal = null;
  const loadTimeline = () => (timeline ||= timelineStore.load());
  const loadJournal = () => (journal ||= journalStore.load());

  function record(event) {
    try {
      const entry = journalEvents({ ...event, at: event.at || new Date(now()).toISOString() })[0];
      if (!entry) return false;
      const data = loadJournal();
      data.receipts.push(entry);
      if (data.receipts.length > MAX_EVENTS) data.receipts = data.receipts.slice(-MAX_EVENTS);
      return journalStore.save(data);
    } catch { return false; }
  }

  // Throws when a source cannot be read: a night is never sealed as quiet
  // because its history was unavailable.
  function gather() {
    const src = sources() || {};
    return {
      receipts: Array.isArray(src.receipts) ? src.receipts : [],
      ledger: Array.isArray(src.ledger) ? src.ledger : [],
      journal: loadJournal().receipts
    };
  }

  function earliestDataNight(src, current) {
    let earliest = null;
    for (const e of [...src.receipts.flatMap(receiptEvents), ...src.ledger.flatMap(ledgerEvents), ...src.journal.flatMap(journalEvents)]) {
      const t = Date.parse(e.at);
      if (Number.isFinite(t) && (earliest === null || t < earliest)) earliest = t;
    }
    const floor = new Date(now()); floor.setDate(floor.getDate() - BACKFILL_NIGHTS);
    const key = nightKeyFor(Math.max(earliest ?? now(), floor.getTime()));
    return key < current ? key : current;
  }

  // Seals every finished night not yet sealed. Returns { sealed, reason }.
  function seal() {
    const data = loadTimeline();
    const current = nightKeyFor(now());
    let src;
    try { src = gather(); } catch { return { sealed: 0, reason: 'SOURCES_UNREADABLE' }; }
    if (!isNightKey(data.nextNight)) data.nextNight = earliestDataNight(src, current);
    if (data.nextNight >= current) {
      if (data.nextNight !== current) data.nextNight = current;
      return { sealed: 0, reason: null };
    }
    const key = keyStore.get({ create: true, nowIso: new Date(now()).toISOString() });
    if (!key) return { sealed: 0, reason: keyStore.status().code || 'NO_KEY' };
    const fp = verify.fingerprint(key.raw);
    let sealed = 0;
    while (data.nextNight < current && sealed < MAX_SEAL_PER_PASS) {
      const night = data.nextNight;
      const last = data.receipts[data.receipts.length - 1] || null;
      const { from, to } = nightWindow(night);
      const events = eventsForNight(night, src);
      const body = {
        format: verify.RECEIPT_FORMAT,
        version: 1,
        night,
        window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
        seq: last ? last.body.seq + 1 : (Number.isSafeInteger(data.nextSeq) ? data.nextSeq : 0),
        prev: last ? last.sha256 : (data.prevHash || null),
        keyFingerprint: fp,
        sealedAt: new Date(now()).toISOString(),
        app: appVersion ? { name: 'Lights Out', version: String(appVersion) } : { name: 'Lights Out' },
        summary: summarize(events),
        events,
        limits: [...verify.LIMITS]
      };
      const bytes = verify.bodyBytes(body);
      data.receipts.push({ body, sha256: verify.sha256Hex(bytes), signature: verify.sshsigSign(bytes, key.privateKey, key.raw) });
      data.nextNight = nextNight(night);
      sealed++;
    }
    if (data.receipts.length > MAX_NIGHTS) {
      const dropped = data.receipts.splice(0, data.receipts.length - MAX_NIGHTS);
      const lastDropped = dropped[dropped.length - 1];
      data.prunedThroughSeq = lastDropped.body.seq;
    }
    if (!timelineStore.save(data)) return { sealed, reason: 'SAVE_FAILED' };
    return { sealed, reason: null };
  }

  function tonight() {
    const key = nightKeyFor(now());
    let events;
    try { events = eventsForNight(key, gather()); } catch { return { night: key, sealed: false, unavailable: true, summary: summarize([]), events: [] }; }
    return { night: key, sealed: false, summary: summarize(events), events };
  }

  function list(limit = 14) {
    const data = loadTimeline();
    const n = Math.max(1, Math.min(MAX_NIGHTS, Number(limit) || 14));
    return {
      key: keyStore.publicInfo(),
      tonight: tonight(),
      nights: data.receipts.slice(-n).reverse().map(r => ({ night: r.body.night, seq: r.body.seq, sha256: r.sha256,
        sealedAt: r.body.sealedAt, summary: r.body.summary, events: r.body.events })),
      total: data.receipts.length,
      persistence: timelineStore.getStatus()
    };
  }

  function exportBundle() {
    const data = loadTimeline();
    const info = keyStore.publicInfo();
    return {
      format: verify.BUNDLE_FORMAT,
      version: 1,
      exportedAt: new Date(now()).toISOString(),
      publicKey: info.available ? info.publicKey : null,
      fingerprint: info.available ? info.fingerprint : null,
      signerPrincipal: verify.SIGNER_PRINCIPAL,
      namespace: verify.NAMESPACE,
      howToVerify: [
        'Offline, with Node: node verify-night-proof.js <this file> --pin <fingerprint you wrote down>',
        'Offline, with OpenSSH only: node verify-night-proof.js <this file> --ssh-out <folder>, then run the printed ssh-keygen -Y verify commands.'
      ],
      limits: [...verify.LIMITS],
      receipts: data.receipts.map(r => ({ body: r.body, sha256: r.sha256, signature: r.signature }))
    };
  }

  function verifyAll() {
    const info = keyStore.publicInfo();
    const data = loadTimeline();
    if (!data.receipts.length) return { ok: false, reason: 'empty', count: 0, failed: 0, nights: [] };
    return verify.verifyRecords(data.receipts, { publicKey: info.available ? info.publicKey : null });
  }

  // Settings › App & Pro › Erase history (historyEraser.js), when the user
  // also ticks the nightly proof. Every sealed night and the event journal go;
  // the signing key stays. The chain starts again at seq 0 from the current
  // night, so erased nights are never sealed again as quiet ones.
  function erase() {
    const data = loadTimeline();
    const journalData = loadJournal();
    const before = { receipts: data.receipts.slice(), journal: journalData.receipts.slice(), extra: { nextNight: data.nextNight, prevHash: data.prevHash, nextSeq: data.nextSeq, prunedThroughSeq: data.prunedThroughSeq } };
    data.receipts = [];
    data.nextNight = nightKeyFor(now());
    data.prevHash = null;
    data.nextSeq = 0;
    delete data.prunedThroughSeq;
    journalData.receipts = [];
    const ok = timelineStore.save(data) && journalStore.save(journalData);
    if (!ok) {
      data.receipts = before.receipts;
      Object.assign(data, before.extra);
      journalData.receipts = before.journal;
    }
    return ok;
  }

  return { record, seal, list, tonight, exportBundle, verifyAll, erase };
}

module.exports = {
  createProofTimeline, createKeyStore,
  nightKeyFor, nightWindow, nextNight, eventsForNight, summarize,
  receiptEvents, ledgerEvents, journalEvents
};
