'use strict';

// Lights Out Pro access: a pasted license key, or the free 14-day trial.
//
// The trial (docs/PRICING.md, owner's call of 2026-12-17):
// - every Pro feature for 14 days, started with one click, once per install;
// - the 14 days, and the early price in the first 7 of them, both count from
//   that click: never from the install, a release or a calendar date;
// - reinstalling, or clearing the app's data folder, does not start it again.
//   The start is also kept in two places outside that folder, a file and the
//   Windows registry, and a fresh copy carries on with the days that were
//   left. Losing one of them changes nothing: the others put it back;
// - fully offline: no account, no server, nothing leaves this PC;
// - the record is signed with a secret made on this PC (HMAC-SHA256, the
//   secret wrapped by Windows when safeStorage is available), so an edited
//   record is not believed. An edited or unreadable record counts as a trial
//   already used: it never unlocks Pro and never offers a second trial;
// - a clock moved back does not give time back (the record keeps the latest
//   time it has seen and never lowers it). A start made under a clock far
//   ahead gets a second count from the real date, once, beside the first one
//   and with the days already used; the first counts again as soon as the
//   clock is back past it. And nothing is ever deleted when the trial ends:
//   receipts, nightly proof, rules, timers and modes all stay. Only the Pro
//   actions go back to locked, and each says how to buy;
// - a local recap of what the trial was used for, shown once when it ends.
//
// The source is MIT: like the key check (license.js), this is an honest
// receipt, not DRM.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const license = require('./license');

const TRIAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_MS = TRIAL_DAYS * DAY_MS;
// Where Buy Pro goes: license/store.json, so the checkout link can be
// swapped without touching code. Only an https link is used; anything else
// falls back to the product page.
const DEFAULT_STORE = Object.freeze({ buyUrl: 'https://theprooffoundry.com/lights-out/#pro', price: '$19', placeholder: true });
// Early-buyer price (store.json "early"): during trial days 1..days, Buy
// carries the Paddle discount code as ?discount_code= (Paddle's own
// hosted-checkout name; a site checkout passes it on as discountCode).
const DISCOUNT_PARAM = 'discount_code';
// The Early Upgrade campaign's end (ms, UTC) from store.json
// "early_upgrade_campaign_ends": a plain date means the end of that day
// (UTC); a full ISO time must carry a zone. Anything else = null.
function campaignEndMs(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const ms = Date.parse(`${text}T00:00:00Z`);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === text ? ms + DAY_MS : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}
function loadEarly(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const code = typeof raw.code === 'string' && /^[A-Za-z0-9]{1,32}$/.test(raw.code) ? raw.code : null;
  const price = typeof raw.price === 'string' && /^[$€£]?\d{1,4}(\.\d{2})?$/.test(raw.price) ? raw.price : null;
  const days = Number.isInteger(raw.days) && raw.days >= 1 && raw.days <= 14 ? raw.days : null;
  // Counted from each person's own trial start. A last day for everyone is
  // optional: left out = none; written but unreadable = no offer at all.
  const ends = raw.early_upgrade_campaign_ends;
  const campaignEnds = ends === undefined || ends === null ? Infinity : campaignEndMs(ends);
  if (!code || !price || !days || campaignEnds === null) return null;
  return Object.freeze({ code, price, days, campaignEnds });
}
// "$14 early / $19 regular, USD, plus applicable tax, for new trial users,
// ends Jan 31. Same license and 30-day refund as $19."
function earlyDisclosure(price, regular, endsAtMs) {
  const ends = new Date(endsAtMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${price} early / ${regular} regular, USD, plus applicable tax, for new trial users, ends ${ends}. Same license and 30-day refund as ${regular}.`;
}
function earlyCheckoutNote(code, regular) {
  return `The ${code} code is filled in at checkout, which shows the final price before you pay. If it shows ${regular}, the early price no longer applies.`;
}
function loadStore(dir = path.join(__dirname, 'license')) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, 'store.json'), 'utf8')); } catch { raw = null; }
  const out = { ...DEFAULT_STORE };
  if (raw && typeof raw === 'object') {
    if (typeof raw.buyUrl === 'string' && /^https:\/\/[^\s"'<>]+$/.test(raw.buyUrl) && raw.buyUrl.length <= 300) out.buyUrl = raw.buyUrl;
    if (typeof raw.price === 'string' && /^[$€£]?\d{1,4}(\.\d{2})?$/.test(raw.price)) out.price = raw.price;
    if (typeof raw.placeholder === 'boolean') out.placeholder = raw.placeholder;
    const early = loadEarly(raw.early);
    if (early) out.early = early;
  }
  return out;
}
const STORE = loadStore();
const PRICE = STORE.price;
const BUY_URL = STORE.buyUrl;
const EARLY = STORE.early || null;

// The Buy link with ?discount_code=<code> (before any #fragment).
function buyUrlWithCode(url, code) {
  if (!code) return url;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return url;
    u.searchParams.set(DISCOUNT_PARAM, code);
    return u.toString();
  } catch { return url; }
}

// The trial bar turns amber in the last days; the one-time reminders.
const AMBER_DAYS = 4;
const REMINDER_DAY = 10;
const REMINDERS = Object.freeze(['day10', 'lastDay']);
// Pro steps the trial shows but does not hand over: the signed nightly
// proof export is previewed in the app; saving the file needs a key.
const PREVIEW_ONLY = Object.freeze(['proofExport']);

// What Pro adds (docs/PRICING.md). Everything else is free for good.
const FEATURES = Object.freeze({
  houseModes: 'Whole-house Modes for real (rehearsing in Test Mode stays free)',
  proofHistory: 'Full nightly proof history and export (the last 7 nights stay free)',
  wifiTimers: 'Wi-Fi off-times by device',
  sunsetRules: 'Sunset-aware light rules',
  wakeReport: 'What woke my PC, by name, and one press to stop it waking it again',
  stayAsleep: 'Stay asleep tonight: wake timers and wake devices held until morning',
  updateGuard: 'Windows Update restart guard',
  afterMedia: 'Sleep or shut down when your video ends',
  wifiCoverage: 'Wi-Fi Guard coverage check and private-address warning'
});
// How a refusal names what was asked for, as one sentence.
const REFUSAL_LEADS = Object.freeze({
  houseModes: 'Running a whole-house Mode for real is part of Lights Out Pro (rehearsing it in Test Mode stays free).',
  proofHistory: 'Full proof history and export are part of Lights Out Pro (the last 7 nights stay free).',
  wifiTimers: 'Wi-Fi off-times are part of Lights Out Pro.',
  sunsetRules: 'Sunset light rules are part of Lights Out Pro.',
  wakeReport: 'Seeing what woke your PC, and stopping it, is part of Lights Out Pro.',
  stayAsleep: 'Stay asleep tonight is part of Lights Out Pro.',
  updateGuard: 'The Windows Update restart guard is part of Lights Out Pro.',
  afterMedia: 'Sleeping or shutting down when your video ends is part of Lights Out Pro.',
  wifiCoverage: 'The Wi-Fi Guard coverage check is part of Lights Out Pro.'
});
const FREE_PROOF_NIGHTS = 7;
const USE_KEYS = Object.freeze(['houseModes', 'wifiBlocks', 'sunsetRules', 'proofExports']);

function canonical(record) {
  const t = record.trial;
  const body = { v: 1, id: t.id, startedAt: t.startedAt, seenAt: t.seenAt,
    uses: USE_KEYS.map(k => Number(t.uses && t.uses[k]) || 0), recapShown: Boolean(t.recapShown) };
  // Added in the early-buyer build; left out when empty so records signed
  // by 11.9 still verify.
  const shown = Array.isArray(t.remindersShown) ? REMINDERS.filter(r => t.remindersShown.includes(r)) : [];
  if (shown.length) body.remindersShown = shown;
  if (t.moved) body.moved = { startedAt: t.moved.startedAt, seenAt: t.moved.seenAt };
  return JSON.stringify(body);
}

function sign(secret, record) {
  return crypto.createHmac('sha256', secret).update(canonical(record)).digest('base64url');
}

function validIso(text) {
  return typeof text === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(text) && Number.isFinite(Date.parse(text));
}

// Without Pro, saved Pro settings may be kept or removed, never added or
// changed. A rule's sunset timing: { [ruleId]: { event, offset } }.
function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
function addsOrChangesSun(savedMap, nextMap) {
  const saved = savedMap && typeof savedMap === 'object' ? savedMap : {};
  return Object.entries(nextMap || {}).some(([id, sun]) => !saved[id] || stable(saved[id]) !== stable(sun));
}
// Wi-Fi off-times: a list of timers with ids.
function addsOrChangesTimers(savedList, nextList) {
  const saved = new Map((Array.isArray(savedList) ? savedList : []).filter(t => t && typeof t.id === 'string').map(t => [t.id, stable(t)]));
  return (Array.isArray(nextList) ? nextList : []).some(t => !t || saved.get(t.id) !== stable(t));
}

// The trial start kept outside the app's data folder, so a reinstall or a
// cleared folder carries on instead of starting again. Sealed against casual
// edits; the seal's key is in this file, so it is a notice, not a lock.
const ANCHOR_SEAL = 'lights-out.pro-trial-start.v1';
function sealAnchor(t) {
  const body = { v: 1, id: String(t.id), startedAt: t.startedAt, seenAt: t.seenAt, ...(t.moved ? { moved: { startedAt: t.moved.startedAt, seenAt: t.moved.seenAt } } : {}) };
  return { ...body, seal: crypto.createHmac('sha256', ANCHOR_SEAL).update(JSON.stringify(body)).digest('base64url') };
}
// The second count (see restartFromNow), or undefined when it is not there.
function validMoved(m) {
  return m === undefined || Boolean(m && typeof m === 'object' && validIso(m.startedAt) && validIso(m.seenAt));
}
// null = none; false = there, but not believable; else { id, startedAt, seenAt }.
function openAnchor(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || typeof raw.id !== 'string' || !validIso(raw.startedAt) || !validIso(raw.seenAt) || !validMoved(raw.moved)) return false;
  return sealAnchor(raw).seal === raw.seal ? { id: raw.id, startedAt: raw.startedAt, seenAt: raw.seenAt, ...(raw.moved ? { moved: { startedAt: raw.moved.startedAt, seenAt: raw.moved.seenAt } } : {}) } : false;
}
const earlier = (a, b) => (Date.parse(b) < Date.parse(a) ? b : a);
const later = (a, b) => (Date.parse(b) > Date.parse(a) ? b : a);
const spent = count => Date.parse(count.seenAt) - Date.parse(count.startedAt);
// Two copies of one trial: the earliest start and the latest time seen win.
// Of two second counts the one with the most time used wins whole (it only
// ever grows). One in either copy is kept, so putting an older copy back never
// allows another one.
function joinTimes(a, b) {
  const moved = a.moved && b.moved
    ? (spent(b.moved) > spent(a.moved) || (spent(b.moved) === spent(a.moved) && later(a.moved.seenAt, b.moved.seenAt) !== a.moved.seenAt) ? b.moved : a.moved)
    : a.moved || b.moved;
  return { ...a, startedAt: earlier(a.startedAt, b.startedAt), seenAt: later(a.seenAt, b.seenAt), ...(moved ? { moved } : {}) };
}
// Several copies, joined. One that was edited is ignored while another is sound.
function joinAnchors(raws) {
  const opened = (Array.isArray(raws) ? raws : [raws]).map(openAnchor);
  const sound = opened.filter(Boolean);
  const whole = opened.every(Boolean) && sound.every(a => Boolean(a.moved) === Boolean(sound[0].moved));
  if (!sound.length) return { anchor: opened.some(a => a === false) ? false : null, whole };
  return { anchor: sound.reduce(joinTimes), whole };
}
const ANCHOR_STEP_MS = 6 * 60 * 60 * 1000;
// No clock reads earlier than this in real life: it is before the first build
// with a trial. A PC that lost its date starts years earlier.
const CLOCK_FLOOR = Date.parse('2026-12-01T00:00:00Z');

// deps: { now(), readRecord(), writeRecord(obj) -> bool, getSecret() -> Buffer,
//         readMarker() -> iso|null, writeMarker(iso), verifyKey?(text),
//         readAnchor?() -> obj|null or a list of them, writeAnchor?(obj),
//         newSecret?() -> Buffer|null (the old one cannot be opened any more),
//         uptime?() -> ms since Windows started, sleep included }
function createProAccess(deps) {
  const now = () => deps.now();
  const verifyKey = deps.verifyKey || (text => license.verifyLicenseKey(text));
  // The early offer (store.json); tests may pass deps.early (null = none).
  const OFFER = deps.early !== undefined ? deps.early : EARLY;
  let cache = null;
  let diskTrial = null;

  function load() {
    if (cache) return cache;
    let raw = null, unread = false;
    try { raw = deps.readRecord(); } catch { raw = null; unread = true; }
    diskTrial = raw && typeof raw === 'object' && raw.trial ? raw.trial : null;
    const record = { licenseKey: '', trial: null, broken: false };
    if (raw && typeof raw === 'object') {
      if (typeof raw.licenseKey === 'string') record.licenseKey = raw.licenseKey;
      if (raw.trial !== undefined && raw.trial !== null) {
        const t = raw.trial;
        const shaped = t && typeof t === 'object' && typeof t.id === 'string' && validIso(t.startedAt) && validIso(t.seenAt) && validMoved(t.moved)
          && typeof t.sig === 'string';
        let good = false;
        if (shaped) {
          try {
            const expect = sign(deps.getSecret(), { trial: t });
            good = expect.length === t.sig.length && crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(t.sig));
          } catch { good = false; }
        }
        if (good) {
          record.trial = { id: t.id, startedAt: t.startedAt, seenAt: t.seenAt, ...(t.moved ? { moved: { startedAt: t.moved.startedAt, seenAt: t.moved.seenAt } } : {}), recapShown: Boolean(t.recapShown),
            remindersShown: Array.isArray(t.remindersShown) ? REMINDERS.filter(r => t.remindersShown.includes(r)) : [],
            uses: Object.fromEntries(USE_KEYS.map(k => [k, Math.max(0, Math.floor(Number(t.uses && t.uses[k]) || 0))])) };
        } else {
          record.broken = true;
        }
      }
    } else if (raw !== null) {
      record.broken = true;
    }
    // The file is there but could not be opened (locked, no rights): answer
    // from the copies outside, save nothing over it, and read it again next time.
    if (unread) { record.unread = true; return withAnchor(record); }
    cache = withAnchor(record);
    return cache;
  }

  // Joins the record with the start kept outside the data folder: the earliest
  // start and the latest time seen win, whichever copy they come from.
  let anchorSeen = 0;
  function keepAnchor(trial) {
    if (!deps.writeAnchor) return;
    try { deps.writeAnchor(sealAnchor(trial)); anchorSeen = Date.parse(countNow(trial).seenAt); } catch { /* the record is the main proof */ }
  }
  function withAnchor(record) {
    if (!deps.readAnchor) return record;
    let anchor = false, whole = false;
    try { ({ anchor, whole } = joinAnchors(deps.readAnchor())); } catch { anchor = false; }
    // A damaged record: the copies outside the folder still know the start, so
    // the trial carries on from them. Without a sound one it stays ended.
    if (record.broken && !anchor) return record;
    if (!record.trial) {
      if (anchor === false) return { ...record, broken: true };
      if (!anchor) return record;
      const next = { ...record, broken: false, trial: { ...anchor, recapShown: false, remindersShown: [], uses: Object.fromEntries(USE_KEYS.map(k => [k, 0])) } };
      anchorSeen = Date.parse(countNow(anchor).seenAt);
      save(next);
      if (!whole) keepAnchor(next.trial);
      return next;
    }
    if (!anchor) { keepAnchor(record.trial); return record; }
    const joined = { ...record, trial: joinTimes(record.trial, anchor) };
    anchorSeen = Date.parse(countNow(anchor).seenAt);
    if (anchor.moved && !record.trial.moved) save(joined);
    if (!whole || (joined.trial.moved && !anchor.moved)) keepAnchor(joined.trial);
    return joined;
  }

  // The trial as it goes into the file. When the secret cannot be opened (the
  // profile moved to another Windows, or a damaged file) a new one is made; if
  // that fails too, the trial already in the file stays as it is. A paid key
  // must always save, so this never throws.
  function signedTrial(record) {
    if (!record.trial) return record.broken ? diskTrial || { unreadable: true } : undefined;
    for (const secret of [deps.getSecret, deps.newSecret]) {
      try {
        const s = secret && secret();
        if (s) return { ...record.trial, sig: sign(s, record) };
      } catch { /* try the next one */ }
    }
    return null;
  }
  function save(record, { keyEntered = false } = {}) {
    if (record.unread) return false;
    const trial = signedTrial(record);
    if (trial === null && !keyEntered) return false;
    const out = { v: 1, licenseKey: record.licenseKey || undefined, trial: trial || diskTrial || undefined };
    let ok = false;
    try { ok = deps.writeRecord(out) !== false; } catch { ok = false; }
    if (ok) { cache = record; diskTrial = out.trial || null; }
    return ok;
  }

  function markerTime() {
    try { const m = deps.readMarker(); return validIso(m) ? m : null; } catch { return null; }
  }

  // The count the clock belongs to right now: the second one only while the
  // clock reads before the first one's start.
  function countNow(trial) {
    return trial.moved && now() < Date.parse(trial.seenAt) ? trial.moved : trial;
  }

  // A trial started while the PC clock was set ahead would never end once the
  // clock is right. It gets a second count from the real date, once, that
  // begins with the days already used. The first count is left as it is, so a
  // clock that was only wrong for a while costs nothing. Never on a clock that
  // lost its date, and never after the trial ran out by its own record.
  function restartFromNow(record) {
    const trial = record.trial, t = now();
    if (trial.moved || t < CLOCK_FLOOR || t >= Date.parse(trial.startedAt) - DAY_MS || spent(trial) >= TRIAL_MS) return record;
    const moved = { startedAt: new Date(t - Math.max(0, spent(trial))).toISOString(), seenAt: new Date(t).toISOString() };
    const next = { ...record, trial: { ...trial, moved } };
    if (!save(next)) return record;
    keepAnchor(next.trial);
    return next;
  }

  // A clock set ahead by mistake must not eat the trial for good. A gap of more
  // than a day counts at once only when Windows was running that long; any other
  // waits until the new date has stood for a day of running. Until then the
  // trial shows what the clock says, and nothing is written down.
  let lastLook = null, ahead = null;
  function maybeClockSet(t, seen) {
    if (!deps.uptime) return false;
    const up = deps.uptime(), prev = lastLook;
    lastLook = { t, up };
    if (t - seen <= DAY_MS) { ahead = null; return false; }
    if (ahead && Math.abs((t - ahead.t) - (up - ahead.up)) > 60 * 60 * 1000) ahead = null;
    if (!ahead && prev && prev.t - seen <= DAY_MS && Math.abs((t - prev.t) - (up - prev.up)) <= DAY_MS) return false;
    if (!ahead) ahead = { t, up };
    return up - ahead.up < DAY_MS;
  }

  // Elapsed trial time never runs backwards: the record keeps the latest
  // time it has seen, so setting the clock back does not add days.
  function touch(record) {
    if (!record.trial) return record;
    record = restartFromNow(record);
    const t = now(), iso = new Date(t).toISOString(), trial = { ...record.trial };
    const first = countNow(record.trial) === record.trial;
    const seen = Date.parse(countNow(record.trial).seenAt);
    const clockSet = maybeClockSet(t, seen) && first && !trial.moved;
    if (trial.moved) trial.moved = secondCount(trial, t);
    // Once the first count is past its latest time it goes on too, and time
    // used on the second one stays used.
    if (first && t > seen) {
      trial.seenAt = iso;
      if (trial.moved) trial.startedAt = earlier(trial.startedAt, new Date(t - spent(trial.moved)).toISOString());
    }
    if (t <= seen && trial.moved === record.trial.moved) return record;
    const next = { ...record, trial };
    if (clockSet) return next;
    // Only write in steps of a minute, to keep writes rare.
    const last = trial.moved ? Date.parse(record.trial.moved.seenAt) : seen;
    if (Math.abs(t - last) >= 60 * 1000 || (first && t - seen >= 60 * 1000)) save(next);
    if (Math.abs(t - anchorSeen) >= ANCHOR_STEP_MS && spent(countNow(trial)) < TRIAL_MS + DAY_MS) keepAnchor(next.trial);
    return next;
  }

  // The second count goes on with the clock until the first one passes it, so
  // a start on a clock a few days ahead ends after its real 14 days. A jump is
  // a clock that was set, not time used: back by more than a day, or forward
  // by more than a day onto the first count.
  function secondCount(trial, t) {
    const gap = t - Date.parse(trial.moved.seenAt), seenAt = new Date(t).toISOString();
    if (gap < -DAY_MS || (gap > DAY_MS && t >= Date.parse(trial.startedAt) - DAY_MS)) return { startedAt: new Date(t - spent(trial.moved)).toISOString(), seenAt };
    return gap > 0 ? { ...trial.moved, seenAt } : trial.moved;
  }

  function trialState(record) {
    if (!record.trial) {
      if (record.broken || markerTime()) return { state: 'ended', daysLeft: 0, used: true, tampered: record.broken };
      return { state: 'available', daysLeft: TRIAL_DAYS, used: false };
    }
    // The most time used on either count, seen from the one in force.
    const count = countNow(record.trial);
    const latest = Math.max(now(), Date.parse(count.seenAt));
    const elapsed = Math.max(0, latest - Date.parse(count.startedAt), spent(record.trial), record.trial.moved ? spent(record.trial.moved) : 0);
    const started = latest - elapsed, startedAt = new Date(started).toISOString();
    const endsAt = new Date(started + TRIAL_MS).toISOString();
    if (elapsed >= TRIAL_MS) return { state: 'ended', daysLeft: 0, used: true, startedAt, endsAt };
    const daysLeft = Math.max(1, Math.ceil((TRIAL_MS - elapsed) / DAY_MS));
    // Day 1 is the first 24 hours. Counted from the latest time seen, so a
    // clock set back never reopens an earlier day or the early price.
    const day = Math.min(TRIAL_DAYS, Math.floor(elapsed / DAY_MS) + 1);
    // The early price runs to the end of trial day N (or the campaign's last
    // day, if store.json sets one and it is sooner), from the latest time seen.
    const earlyEnd = OFFER ? Math.min(started + OFFER.days * DAY_MS, OFFER.campaignEnds) : 0;
    const earlyMs = OFFER ? earlyEnd - latest : 0;
    const early = earlyMs > 0 ? { code: OFFER.code, price: OFFER.price, regular: PRICE,
      secondsLeft: Math.floor(earlyMs / 1000), endsAt: new Date(earlyEnd).toISOString(),
      disclosure: earlyDisclosure(OFFER.price, PRICE, earlyEnd), note: earlyCheckoutNote(OFFER.code, PRICE) } : null;
    return { state: 'active', daysLeft, used: true, startedAt, endsAt,
      day, early, amber: daysLeft <= AMBER_DAYS };
  }

  function licenseState(record) {
    if (!record.licenseKey) return null;
    const result = verifyKey(record.licenseKey);
    return result && result.ok ? result : null;
  }

  function status() {
    const record = touch(load());
    const key = licenseState(record);
    const trial = trialState(record);
    const edition = key ? 'pro' : trial.state === 'active' ? 'trial' : 'free';
    const early = edition === 'trial' ? trial.early : null;
    return {
      edition, pro: edition !== 'free', trial,
      license: key ? { id: key.id, issued: key.issued, to: key.to } : null,
      price: PRICE, buyUrl: early ? buyUrlWithCode(BUY_URL, early.code) : BUY_URL, checkoutOpen: !STORE.placeholder,
      features: FEATURES, freeProofNights: FREE_PROOF_NIGHTS,
      previewOnly: edition === 'trial' ? [...PREVIEW_ONLY] : [],
      reminderDue: edition === 'trial' ? reminderDue(record, trial) : null,
      recapDue: Boolean(!key && trial.state === 'ended' && record.trial && !record.trial.recapShown)
    };
  }

  function isPro() { return status().pro; }

  // The one-time reminder that is due: 'day10' from trial day 10 (also on a
  // first open on day 11-13), 'lastDay' on the last day. Seeing a later one
  // covers the earlier one, so none shows after a later one.
  function reminderDue(record, trial) {
    if (!record.trial || trial.state !== 'active') return null;
    const shown = record.trial.remindersShown || [];
    const due = trial.daysLeft <= 1 ? 'lastDay' : trial.day >= REMINDER_DAY ? 'day10' : null;
    return due && !shown.includes(due) ? due : null;
  }

  function markReminderShown(which) {
    if (!REMINDERS.includes(which)) return false;
    const record = load();
    if (!record.trial) return false;
    const covered = REMINDERS.slice(0, REMINDERS.indexOf(which) + 1);
    const shown = record.trial.remindersShown || [];
    if (covered.every(r => shown.includes(r))) return true;
    return save({ ...record, trial: { ...record.trial, remindersShown: REMINDERS.filter(r => covered.includes(r) || shown.includes(r)) } });
  }

  // True when this Pro step is preview-only right now (trial, no key).
  function previewOnly(step) {
    return PREVIEW_ONLY.includes(step) && status().edition === 'trial';
  }

  // The answer a preview-only step gives in the trial. Not an error: the
  // preview is there, the save needs a key.
  function keyRequired(step) {
    const st = status();
    const price = st.trial.early ? `${st.trial.early.price} at the Early Upgrade price (reg. ${PRICE})` : `${PRICE} once`;
    return { success: false, code: 'PRO_KEY_REQUIRED', step,
      message: `Saving the signed proof file is part of Lights Out Pro and is not included in the trial. Pro is ${price}.`,
      buyUrl: st.buyUrl };
  }

  function startTrial() {
    const record = touch(load());
    const current = trialState(record);
    if (current.state === 'active') return { success: true, code: 'ALREADY_ACTIVE', status: status() };
    if (current.state !== 'available') return { success: false, code: 'TRIAL_USED', message: 'The free trial has already been used on this PC. Pro is ' + PRICE + ' once.' };
    // A start under a lost date would count as years used once the date is right.
    if (now() < CLOCK_FLOOR) return { success: false, code: 'CLOCK_WRONG', message: 'The date on this PC is wrong, so the trial would end early. Set the right date, then start it. Nothing was changed.' };
    const at = new Date(now()).toISOString();
    const next = { ...record, trial: { id: crypto.randomBytes(8).toString('hex'), startedAt: at, seenAt: at, recapShown: false,
      uses: Object.fromEntries(USE_KEYS.map(k => [k, 0])) } };
    try { deps.writeMarker(at); } catch { /* the record is the main proof */ }
    if (!save(next)) {
      // Not started, so it must not read as used next time.
      try { deps.writeMarker(null); } catch { /* same disk, same trouble */ }
      return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save the trial. Nothing was changed.' };
    }
    keepAnchor(next.trial);
    return { success: true, code: 'STARTED', status: status() };
  }

  function enterKey(text) {
    const clean = String(text || '').replace(/\s+/g, '');
    const result = verifyKey(clean);
    if (!result || !result.ok) {
      const reason = result && result.reason;
      const message = reason === 'not-configured' ? 'This build cannot check keys yet. Nothing was changed.'
        : reason === 'revoked' ? 'That key has been withdrawn. Nothing was changed.'
          : 'That is not a valid Lights Out Pro key. Nothing was changed.';
      return { success: false, code: 'BAD_KEY', reason: reason || 'malformed', message };
    }
    const record = load();
    if (!save({ ...record, licenseKey: clean }, { keyEntered: true })) return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save the key. Nothing was changed.' };
    return { success: true, code: 'OK', status: status() };
  }

  // Counts what the trial was used for, for the recap. Local only.
  function recordUse(kind) {
    if (!USE_KEYS.includes(kind)) return;
    const record = load();
    if (!record.trial || trialState(record).state !== 'active' || licenseState(record)) return;
    const uses = { ...record.trial.uses, [kind]: (record.trial.uses[kind] || 0) + 1 };
    save({ ...record, trial: { ...record.trial, uses } });
  }

  function recap(extra = {}) {
    const record = load();
    if (!record.trial) return null;
    const { startedAt } = countNow(record.trial);
    return { startedAt, endsAt: new Date(Date.parse(startedAt) + TRIAL_MS).toISOString(),
      uses: { ...record.trial.uses }, ...extra, price: PRICE, buyUrl: BUY_URL };
  }

  function markRecapShown() {
    const record = load();
    if (!record.trial || record.trial.recapShown) return true;
    return save({ ...record, trial: { ...record.trial, recapShown: true } });
  }

  // The refusal every Pro action gives when Pro is off. Nothing is changed.
  function refusal(feature) {
    const st = status();
    const offer = st.trial.state === 'available' ? ' Start the free 14-day trial, or buy Pro for ' + PRICE + ' once.' : ' Pro is ' + PRICE + ' once.';
    return { success: false, code: 'PRO_REQUIRED', feature, message: `${REFUSAL_LEADS[feature] || `${FEATURES[feature] || 'This'} is part of Lights Out Pro.`}${offer} Nothing was changed.`,
      trial: st.trial.state, buyUrl: BUY_URL };
  }

  return { status, isPro, startTrial, enterKey, recordUse, recap, markRecapShown, markReminderShown, previewOnly, keyRequired,
    refusal, _reset: () => { cache = null; } };
}

// The real files: pro-access.json and a secret kept beside it, wrapped by
// Windows (DPAPI via safeStorage) when available.
function createFileStore({ dir, protect = null, unprotect = null }) {
  const recordFile = path.join(dir, 'pro-access.json');
  const secretFile = path.join(dir, 'pro-access.secret');
  const backupFile = path.join(dir, 'pro-access.backup.json');
  let secret = null;
  function writeAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    // On disk before it takes the place of the old one: a power cut must not
    // leave an empty file where a paid key was.
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  }
  const parseObject = text => { const v = JSON.parse(text); if (!v || typeof v !== 'object') throw new SyntaxError('not a record'); return v; };
  function readRecord() {
    let text;
    try { text = fs.readFileSync(recordFile, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return null; throw e; }
    try { return parseObject(text); } catch { /* damaged: below */ }
    try { fs.copyFileSync(recordFile, `${recordFile}.damaged`); } catch { /* the rest still works */ }
    try { return parseObject(fs.readFileSync(backupFile, 'utf8')); } catch { /* no second copy */ }
    // What is left of it. The key is checked by its own signature as always.
    const key = /"licenseKey"\s*:\s*"([^"\\]+)"/.exec(text);
    return { v: 1, ...(key ? { licenseKey: key[1] } : {}), ...(/"trial"/.test(text) ? { trial: { unreadable: true } } : {}) };
  }
  function writeRecord(obj) {
    const text = JSON.stringify(obj, null, 2);
    writeAtomic(recordFile, text);
    try { writeAtomic(backupFile, text); } catch { /* the first copy is saved */ }
    return true;
  }
  // Only for a secret that is there, can be read, and does not open. A locked
  // file, or Windows protection that is off right now, may work again later.
  function newSecret() {
    const raw = fs.readFileSync(secretFile);
    if (!unprotect && raw[0] !== 0x7b) return null;
    fs.renameSync(secretFile, `${secretFile}.unreadable`);
    secret = null;
    return getSecret();
  }
  function getSecret() {
    if (secret) return secret;
    if (fs.existsSync(secretFile)) {
      const raw = fs.readFileSync(secretFile);
      const text = unprotect && raw[0] !== 0x7b ? unprotect(raw) : raw.toString('utf8');
      const k = Buffer.from(JSON.parse(text).k, 'base64');
      if (k.length < 32) throw new Error('not a secret');
      secret = k;
      return secret;
    }
    const made = crypto.randomBytes(32);
    const text = JSON.stringify({ v: 1, k: made.toString('base64') });
    writeAtomic(secretFile, protect ? protect(text) : Buffer.from(text, 'utf8'));
    secret = made;
    return secret;
  }
  return {
    getSecret,
    newSecret,
    readRecord,
    writeRecord
  };
}

// The copies outside the data folder: one small file and one registry value,
// start date and last time seen only. The uninstaller leaves both, like the
// data folder itself.
function createAnchorFile(file) {
  return {
    readAnchor: () => {
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return null; throw e; }
      return JSON.parse(text);
    },
    writeAnchor: obj => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
      fs.renameSync(tmp, file);
    }
  };
}

const REGISTRY_KEY = 'HKCU\\Software\\Lights Out';
const REGISTRY_VALUE = 'ProTrial';
// run(args) -> stdout of reg.exe; throws with status 1 when it is not there.
function createAnchorRegistry(run, key = REGISTRY_KEY) {
  return {
    readAnchor: () => {
      let out;
      try { out = String(run(['query', key, '/v', REGISTRY_VALUE])); } catch (e) { if (e && e.status === 1) return null; throw e; }
      const found = /REG_SZ\s+([A-Za-z0-9+/=]+)\s*$/m.exec(out);
      try { return found ? JSON.parse(Buffer.from(found[1], 'base64').toString('utf8')) : {}; } catch { return {}; }
    },
    writeAnchor: obj => { run(['add', key, '/v', REGISTRY_VALUE, '/t', 'REG_SZ', '/d', Buffer.from(JSON.stringify(obj)).toString('base64'), '/f']); }
  };
}
// Reads every copy and writes every copy; one that fails never stops the rest.
// A damaged copy ({}) counts as a trial that was there. One that could not be
// read at all (reg.exe blocked by the PC's rules, a locked file) says nothing:
// it must not tell a new person their trial is used.
function joinAnchorStores(stores) {
  return {
    readAnchor: () => stores.map(s => { try { return s.readAnchor(); } catch (e) { return e instanceof SyntaxError ? {} : null; } }),
    writeAnchor: obj => { for (const s of stores) { try { s.writeAnchor(obj); } catch { /* the other copies still hold it */ } } }
  };
}

module.exports = { loadStore, createProAccess, createFileStore, createAnchorFile, createAnchorRegistry, joinAnchorStores, sealAnchor, openAnchor, addsOrChangesSun, addsOrChangesTimers, buyUrlWithCode, loadEarly, campaignEndMs, TRIAL_DAYS, TRIAL_MS, DAY_MS, PRICE, BUY_URL, EARLY, FEATURES, FREE_PROOF_NIGHTS, USE_KEYS, REMINDERS, AMBER_DAYS };
