// Wi-Fi timers (docs/WIFI_TIMERS_V1.md): Schedule entries that block Wi-Fi
// for chosen devices for a window and then give it back.
//
// - A Wi-Fi timer never starts a countdown and never touches PC power or
//   lights. It lives in wifiGuard.timers, never in calendar.builtin.rules
//   (older builds read every entry there as a Shutdown timer rule).
// - It runs only while "Run Wi-Fi timers" (wifiGuard.runTimers) is on, which
//   is off by default and separate from Auto-start and Run light rules.
// - It uses the provider set up in Wi-Fi Guard: a router (TP-Link, ASUS,
//   Netgear) or the webhook. Never the Wi-Fi adapter (decision 2): that would
//   cut this PC's own internet, lights and phone link for hours.
// - Start: on time, or late on wake (owner decision 2026-12-17, 11.9). The
//   same one-minute check as timer and light rules. A start the PC slept
//   through, or that came while Lights Out was closed, blocks at the next
//   check (launch or wake) for the rest of that window only, recorded as
//   "started-late-on-wake". Never after the window ends, and never with less
//   than MIN_LATE_REMAINING_MS of it left (then it is missed, as before).
// - End: always, even late. Restoring is the safe direction. A window whose
//   end passed while the PC was off or asleep is restored by the next check
//   (the next launch or wake). A failed restore is tried again every minute.
// - Every window ends at most 16 hours after it starts.
// - Before any network request the window is written to its own recovery
//   record (wifi-timer-recovery.json): the timer, its end and the device MACs.
//   Never a credential: those are read again from settings at restore time.
//   It is separate from the run's record (wifi-guard-recovery.json), so a
//   run's power gate never waits on a timer's block (decision 1).
// - Devices are owned per MAC. A device blocked by a run and a timer at once
//   is restored only when neither holds it any more: a timer's end leaves a
//   run's devices alone, and a run's restore leaves a timer's devices alone
//   (main.js filters the run's unblock with heldMacs()).
// - Each start is claimed in the routine ledger before any network request.
// - QA, proof and installer-verification launches never change the network:
//   the occurrence is recorded as blocked. The one exception is a webhook on
//   loopback (127.x), which reaches no router or device; the Electron proof
//   uses it.
//
// validate* and the occurrence helpers are pure. createEngine takes its clock,
// ledger, journal and provider calls as arguments, so it is tested without a
// router.

'use strict';

const routineModel = require('./routineModel');

const MAX_TIMERS = 16;
const MAX_LABEL_LENGTH = 40;
const MAX_DEVICES = 32;
const MIN_WINDOW_MINUTES = 5;
const MAX_WINDOW_MINUTES = 16 * 60;
const MAX_LATENESS_MS = 5 * 60 * 1000;
const MAX_LOOKBACK_MS = 24 * 60 * 60 * 1000;
// A late start needs at least this much of its window left.
const MIN_LATE_REMAINING_MS = MIN_WINDOW_MINUTES * 60 * 1000;
const LATE_START_REASON = 'started-late-on-wake';
const TIMER_ID_PATTERN = /^wifi-[a-z0-9-]{1,60}$/;
const TIMER_KEYS = Object.freeze(['id', 'label', 'repeat', 'start', 'end', 'days', 'monthDays', 'months', 'date', 'enabled', 'devices']);
const DAY_NAMES = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MAC = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/;
// Providers a Wi-Fi timer may use. Not 'adapter' (decision 2).
const TIMER_PROVIDERS = Object.freeze(['tplink', 'asus', 'netgear', 'hitron', 'unifi', 'mikrotik', 'webhook']);
const JOURNAL_SCHEMA = 'lights-out.wifi-timer-recovery/v1';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cleanLabel(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH);
}

// 'aa-bb-cc-dd-ee-ff' and 'AA:BB:…' are the same device.
function macKey(value) {
  return typeof value === 'string' && MAC.test(value.trim()) ? value.trim().toLowerCase().replace(/-/g, ':') : null;
}

const minutesOf = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

// Minutes from start to end; an end at or before the start is the next day.
function windowMinutes(start, end) {
  const diff = (minutesOf(end) - minutesOf(start) + 1440) % 1440;
  return diff;
}

function scheduleOf(timer) {
  return routineModel.schedule({
    kind: timer.repeat || 'weekly', time: timer.start,
    weekdays: (timer.days || DAY_NAMES).map(d => (DAY_NAMES.indexOf(d) || 7)),
    monthDays: timer.monthDays || [], months: timer.months, date: timer.date
  }, 'windows');
}

// One stored timer -> { ok, timer } | { ok: false, error }.
function validateTimer(input) {
  if (!isPlainObject(input)) return { ok: false, error: 'This Wi-Fi timer is not valid.' };
  if (Object.keys(input).some(key => !TIMER_KEYS.includes(key))) return { ok: false, error: 'This Wi-Fi timer has a field Lights Out does not accept.' };
  if (typeof input.id !== 'string' || !TIMER_ID_PATTERN.test(input.id)) return { ok: false, error: 'This Wi-Fi timer has no valid identity.' };
  const label = cleanLabel(input.label);
  if (!label) return { ok: false, error: 'Name the Wi-Fi timer.' };
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') return { ok: false, error: 'This Wi-Fi timer is not valid.' };
  if (typeof input.start !== 'string' || !TIME.test(input.start)) return { ok: false, error: 'Choose when Wi-Fi is blocked.' };
  if (typeof input.end !== 'string' || !TIME.test(input.end)) return { ok: false, error: 'Choose when Wi-Fi comes back.' };
  const minutes = windowMinutes(input.start, input.end);
  if (minutes < MIN_WINDOW_MINUTES) return { ok: false, error: `Block Wi-Fi for at least ${MIN_WINDOW_MINUTES} minutes.` };
  if (minutes > MAX_WINDOW_MINUTES) return { ok: false, error: 'A Wi-Fi timer can block for at most 16 hours.' };
  const repeat = input.repeat || 'weekly';
  if (!['weekly', 'monthly', 'once'].includes(repeat)) return { ok: false, error: 'Choose how this Wi-Fi timer repeats.' };
  const timer = { id: input.id, label, repeat, start: input.start, end: input.end, enabled: input.enabled !== false };
  if (repeat === 'weekly') {
    const days = Array.isArray(input.days) ? [...new Set(input.days)] : [];
    if (!days.length || !days.every(day => DAY_NAMES.includes(day))) return { ok: false, error: 'Choose the days for this Wi-Fi timer.' };
    timer.days = DAY_NAMES.filter(day => days.includes(day));
  }
  if (repeat === 'monthly') timer.monthDays = Array.isArray(input.monthDays) ? [...new Set(input.monthDays)] : input.monthDays;
  if (repeat !== 'once' && input.months !== undefined) timer.months = Array.isArray(input.months) ? [...new Set(input.months)] : input.months;
  if (repeat === 'once') timer.date = input.date;
  try { scheduleOf(timer); } catch (error) {
    return { ok: false, error: `${error && error.message ? error.message : 'This Wi-Fi timer is not valid'}.` };
  }
  if (!Array.isArray(input.devices) || !input.devices.length) return { ok: false, error: 'Choose the devices this Wi-Fi timer blocks.' };
  if (input.devices.length > MAX_DEVICES) return { ok: false, error: `Choose at most ${MAX_DEVICES} devices.` };
  const devices = [];
  for (const raw of input.devices) {
    const key = macKey(raw);
    if (!key) return { ok: false, error: 'A chosen device has no valid MAC address.' };
    if (!devices.includes(key)) devices.push(key);
  }
  timer.devices = devices;
  return { ok: true, timer };
}

// Names for Wi-Fi Guard devices (wifiGuard.deviceNames: { mac: name }), so
// the By device list reads "Sam's tablet" instead of a MAC. Names are
// display text only: blocking always goes by MAC. Kept only for devices
// Wi-Fi Guard has now.
const MAX_DEVICE_NAME_LENGTH = 32;
function validateDeviceNames(input, knownMacs) {
  const out = {};
  if (!isPlainObject(input)) return out;
  const known = new Set((knownMacs || []).map(macKey).filter(Boolean));
  for (const [raw, value] of Object.entries(input)) {
    const key = macKey(raw);
    if (!key || !known.has(key) || typeof value !== 'string') continue;
    const name = value.replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_DEVICE_NAME_LENGTH);
    if (name) out[key] = name;
  }
  return out;
}

function validateTimers(input) {
  const timers = [];
  let dropped = 0;
  const seen = new Set();
  for (const raw of Array.isArray(input) ? Array.from(input) : []) {
    const checked = validateTimer(raw);
    if (!checked.ok || seen.has(checked.timer.id) || timers.length >= MAX_TIMERS) { dropped++; continue; }
    seen.add(checked.timer.id);
    timers.push(checked.timer);
  }
  return { timers, dropped };
}

function checkTimersForSave(input) {
  if (!Array.isArray(input)) return { ok: false, error: 'The Wi-Fi timers are not valid. Nothing was saved.' };
  if (input.length > MAX_TIMERS) return { ok: false, error: `Keep at most ${MAX_TIMERS} Wi-Fi timers. Nothing was saved.` };
  const out = [];
  const seen = new Set();
  for (const raw of Array.from(input)) {
    const checked = validateTimer(raw);
    if (!checked.ok) return { ok: false, error: `${checked.error} Nothing was saved.` };
    if (seen.has(checked.timer.id)) return { ok: false, error: 'Two Wi-Fi timers share an identity. Nothing was saved.' };
    seen.add(checked.timer.id);
    out.push(checked.timer);
  }
  return { ok: true, timers: out };
}

function localDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function occurrenceKey(timer, day) {
  return `v1:windows:local:wifi:${timer.id}:${day}`;
}

// The windows whose start falls in (fromMs, toMs], oldest first:
// [{ timer, day, startAt, endAt, key }]. Times are local; the end is the end
// time on the start day, or the next day when it is not after the start.
function windowsStartingBetween(timers, fromMs, toMs) {
  const out = [];
  if (!(toMs > fromMs)) return out;
  for (const timer of timers) {
    if (timer.enabled === false) continue;
    let schedule;
    try { schedule = scheduleOf(timer); } catch { continue; }
    const [sh, sm] = timer.start.split(':').map(Number);
    const [eh, em] = timer.end.split(':').map(Number);
    const nextDay = minutesOf(timer.end) <= minutesOf(timer.start) ? 1 : 0;
    const first = new Date(fromMs); first.setHours(0, 0, 0, 0);
    for (let d = new Date(first); d.getTime() <= toMs; d.setDate(d.getDate() + 1)) {
      const day = localDay(d);
      if (!routineModel.matchesDate(schedule, day)) continue;
      const startAt = new Date(d.getFullYear(), d.getMonth(), d.getDate(), sh, sm, 0, 0);
      const endAt = new Date(d.getFullYear(), d.getMonth(), d.getDate() + nextDay, eh, em, 0, 0);
      if (startAt.getTime() > fromMs && startAt.getTime() <= toMs) out.push({ timer, day, startAt, endAt, key: occurrenceKey(timer, day) });
    }
  }
  return out.sort((a, b) => a.startAt - b.startAt || a.timer.id.localeCompare(b.timer.id));
}

// The window of a timer that covers `atMs`, if any (for the Schedule page).
function activeWindowAt(timers, atMs) {
  return windowsStartingBetween(timers, atMs - MAX_WINDOW_MINUTES * 60 * 1000 - 1, atMs)
    .filter(w => w.endAt.getTime() > atMs).pop() || null;
}

// A webhook on this PC's loopback (127.x, ::1, localhost). A QA, proof or
// installer launch may reach only this, the same rule light rules follow, so
// the Electron proof can drive a simulated webhook. Never a router.
function isLoopbackWebhook(config) {
  if (!config || config.provider !== 'webhook') return false;
  let host;
  try { host = new URL(String(config.webhookUrl || '').trim()).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return false; }
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

// Why the Wi-Fi Guard setup cannot run a timer now, or null.
function setupProblem(wifiGuard) {
  const config = wifiGuard || {};
  if (config.provider === 'adapter') return 'Wi-Fi timers need a router or webhook in Wi-Fi Guard, not this PC\u2019s Wi-Fi adapter';
  if (config.provider === 'tplink') return 'TP-Link routers cannot confirm a block; use the Custom webhook in Wi-Fi Guard';
  if (!TIMER_PROVIDERS.includes(config.provider)) return 'Wi-Fi Guard has no router or webhook set up';
  if (config.configured === false) return 'Wi-Fi Guard is not set up';
  return null;
}

// ── Recovery record ──────────────────────────────────────────────────────────
// { schema, windows: [{ key, timerId, label, provider, macs, endsAt, restoreFailed }] }
function cleanWindow(entry) {
  if (!isPlainObject(entry)) return null;
  if (typeof entry.key !== 'string' || !entry.key.startsWith('v1:windows:local:wifi:')) return null;
  if (!TIMER_PROVIDERS.includes(entry.provider)) return null;
  const macs = Array.isArray(entry.macs) ? entry.macs.map(macKey).filter(Boolean) : [];
  const endsAt = Date.parse(entry.endsAt);
  if (!macs.length || !Number.isFinite(endsAt)) return null;
  return { key: entry.key, timerId: String(entry.timerId || ''), label: cleanLabel(entry.label) || 'Wi-Fi timer', provider: entry.provider,
    macs: [...new Set(macs)], endsAt: new Date(endsAt).toISOString(), restoreFailed: entry.restoreFailed === true };
}

function createFileJournal({ getFilePath, store = require('./durableJsonStore') }) {
  return {
    read() {
      let data = null;
      try { data = store.safeLoadJson(getFilePath()).data; } catch { return []; }
      if (!data || data.schema !== JOURNAL_SCHEMA || !Array.isArray(data.windows)) return [];
      return data.windows.map(cleanWindow).filter(Boolean);
    },
    write(windows) {
      return store.writeTmpVerifyRename(getFilePath(), { schema: JOURNAL_SCHEMA, windows: windows.map(cleanWindow).filter(Boolean) }) !== false;
    }
  };
}

// ── The engine ───────────────────────────────────────────────────────────────
// deps:
//   now()                 -> ms
//   getWifiGuard()        -> the wifiGuard settings section (with credentials)
//   ledger                -> routineLedger ({ claimOccurrence, update })
//   journal               -> { read() -> windows, write(windows) -> true }
//   block(config)         -> wifiGuard.blockInternet
//   unblock(config)       -> wifiGuard.unblockInternet
//   networkAllowed(cfg)   -> false in QA, proof and installer launches,
//                            unless cfg is a loopback webhook
//   runHeldMacs()         -> Set of MAC keys a run is blocking now
//   onChange(event)       -> optional, after a block, restore or outcome
//   launchedAt, savedCheckedThrough(), saveCheckedThrough(v) as lightRules.
function createEngine(deps) {
  let windows = [];
  let loaded = false;
  let checkedThrough = null;
  let restored = false;
  let tail = Promise.resolve();
  const launchedAt = Number.isFinite(deps.launchedAt) ? deps.launchedAt : deps.now();
  const notRunningBefore = launchedAt - 60 * 1000;
  const changed = event => { if (typeof deps.onChange === 'function') { try { deps.onChange(event); } catch { /* display only */ } } };
  const queue = task => {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  };
  function load() {
    if (loaded) return;
    loaded = true;
    try { windows = deps.journal.read() || []; } catch { windows = []; }
  }
  function persist(next) {
    try { if (deps.journal.write(next) === false) return false; } catch { return false; }
    windows = next;
    return true;
  }
  function heldMacs(except = null) {
    load();
    const held = new Set();
    for (const w of windows) if (w !== except) for (const mac of w.macs) held.add(mac);
    return held;
  }
  function runHeld() {
    try { return new Set([...(deps.runHeldMacs() || [])].map(macKey).filter(Boolean)); } catch { return new Set(); }
  }
  function configFor(provider, macs) {
    const settings = deps.getWifiGuard() || {};
    return { ...JSON.parse(JSON.stringify(settings)), provider, deviceMacs: macs };
  }
  function ledgerUpdate(key, patch) {
    try { deps.ledger.update(key, patch); } catch { /* the outcome list is display; the record holds the truth */ }
  }

  // Restore one window: only the devices no other window and no run holds.
  async function restoreWindow(w, { late = false, why = null } = {}) {
    const others = heldMacs(w);
    const run = runHeld();
    const macs = w.macs.filter(mac => !others.has(mac) && !run.has(mac));
    let result = { success: true };
    if (macs.length) {
      try { result = await deps.unblock(configFor(w.provider, macs)); } catch { result = { success: false }; }
    }
    const finishedAt = new Date(deps.now()).toISOString();
    if (result && result.success === true) {
      persist(windows.filter(x => x !== w));
      const kept = w.macs.length - macs.length;
      const reason = why || (late ? 'restored-late' : kept ? `${kept === 1 ? '1 device stays' : `${kept} devices stay`} blocked by another owner` : null);
      ledgerUpdate(w.key, { status: 'wifi_restored', reason, finishedAt, actions: [{ id: 'wifi', type: 'wifi.block', target: 'local', status: 'wifi_restored' }] });
      changed({ type: 'restored', key: w.key });
      return { success: true };
    }
    if (!w.restoreFailed) {
      persist(windows.map(x => (x === w ? { ...x, restoreFailed: true } : x)));
      ledgerUpdate(w.key, { status: 'failed', reason: 'restore-failed', finishedAt });
      changed({ type: 'restore-failed', key: w.key, label: w.label });
    }
    return { success: false };
  }

  async function startWindow(win) {
    const { timer, key } = win;
    const config = deps.getWifiGuard() || {};
    if (deps.networkAllowed(config) !== true) return { status: 'blocked', reason: 'qa-launch' };
    const problem = setupProblem(config);
    if (problem) return { status: 'failed', reason: problem };
    if (win.endAt.getTime() <= deps.now()) return { status: 'missed', reason: 'missed-late' };
    // Devices a run or another window already blocks are owned too, but not
    // sent again.
    const already = new Set([...heldMacs(), ...runHeld()]);
    const toSend = timer.devices.filter(mac => !already.has(mac));
    const entry = { key, timerId: timer.id, label: timer.label, provider: config.provider, macs: timer.devices.slice(),
      endsAt: win.endAt.toISOString(), restoreFailed: false };
    // The record is on disk before any request, or nothing is sent.
    if (!persist([...windows, entry])) return { status: 'failed', reason: 'Lights Out could not save the Wi-Fi recovery record. Nothing was blocked.' };
    const held = windows[windows.length - 1];
    if (!toSend.length) return { status: 'wifi_blocked', reason: 'already-blocked' };
    let result;
    try { result = await deps.block(configFor(config.provider, toSend)); } catch { result = { success: false }; }
    if (result && result.success === true) {
      changed({ type: 'blocked', key });
      return { status: 'wifi_blocked', reason: null };
    }
    // A failed or uncertain block is compensated at once (a router may have
    // taken part of it). If that restore fails too, the window stays recorded
    // with its end set to now, and every check tries again.
    if (result && result.mutationAttempted === false) {
      persist(windows.filter(x => x !== held));
      return { status: 'failed', reason: 'block-failed' };
    }
    const compensated = { ...held, endsAt: new Date(deps.now()).toISOString() };
    persist(windows.map(x => (x === held ? compensated : x)));
    const restoredNow = await restoreWindow(windows.find(x => x.key === key));
    return { status: 'failed', reason: restoredNow.success ? 'block-failed' : 'block-failed-restore-pending' };
  }

  async function checkNow() {
    load();
    const now = deps.now();
    const settings = deps.getWifiGuard() || {};
    // Ends first, always (even while Run Wi-Fi timers is off): restoring is
    // the safe direction. A QA launch never calls a provider, not even to
    // restore, except a loopback webhook (isLoopbackWebhook).
    if (deps.networkAllowed(settings) === true) {
      for (const w of windows.slice()) {
        if (Date.parse(w.endsAt) <= now || w.restoreFailed) {
          await restoreWindow(w, { late: !w.restoreFailed && now - Date.parse(w.endsAt) > MAX_LATENESS_MS });
        }
      }
    }
    // Wi-Fi off-times are a Pro feature (proAccess.js): without Pro nothing
    // new is blocked, exactly as with Run Wi-Fi timers off. Blocks already
    // held still end on time (above), so the trial ending never strands a device.
    const startsAllowed = typeof deps.startsAllowed !== 'function' || deps.startsAllowed() === true;
    if (settings.runTimers !== true || !startsAllowed) {
      checkedThrough = now;
      restored = true;
      try { deps.saveCheckedThrough?.(null); } catch { /* next check */ }
      return { started: 0, missed: 0 };
    }
    let started = 0;
    let missed = 0;
    try {
      if (!restored) {
        restored = true;
        let saved = null;
        try { saved = typeof deps.savedCheckedThrough === 'function' ? deps.savedCheckedThrough() : null; } catch { saved = null; }
        if (checkedThrough === null && Number.isFinite(saved) && saved < now) checkedThrough = saved;
      }
      const from = Math.max(now - MAX_LOOKBACK_MS, checkedThrough ?? now - 60 * 1000);
      const { timers } = validateTimers(settings.timers);
      for (const win of windowsStartingBetween(timers, from, now)) {
        checkedThrough = win.startAt.getTime() - 1;
        const claimed = deps.ledger.claimOccurrence({ occurrenceKey: win.key, routineId: win.timer.id, name: win.timer.label,
          scheduledFor: win.startAt.toISOString(), actions: [{ id: 'wifi', type: 'wifi.block' }] });
        if (!claimed) continue;
        const beforeLaunch = win.startAt.getTime() < notRunningBefore;
        const late = beforeLaunch || deps.now() - win.startAt.getTime() > MAX_LATENESS_MS;
        let outcome;
        if (late && win.endAt.getTime() - deps.now() < MIN_LATE_REMAINING_MS) {
          // Over, or nearly over: never block after (or at the very end of) the window.
          outcome = { status: 'missed', reason: beforeLaunch ? 'missed-not-running' : 'missed-late' };
          missed++;
        } else {
          try { outcome = await startWindow(win); } catch (error) {
            outcome = { status: 'failed', reason: (error && error.message) || 'block-failed' };
          }
          // A late block that went through says so in its outcome.
          if (late && outcome.status === 'wifi_blocked') outcome = { ...outcome, reason: outcome.reason || LATE_START_REASON };
          if (outcome.status === 'wifi_blocked' && typeof deps.onBlocked === 'function') { try { deps.onBlocked(); } catch { /* count only */ } }
          started++;
        }
        ledgerUpdate(win.key, { status: outcome.status, reason: outcome.reason || null, endsAt: win.endAt.toISOString(),
          finishedAt: outcome.status === 'wifi_blocked' ? null : new Date(deps.now()).toISOString(),
          actions: [{ id: 'wifi', type: 'wifi.block', target: 'local', status: outcome.status }] });
        changed({ type: 'outcome', key: win.key });
      }
      checkedThrough = now;
    } finally {
      try { deps.saveCheckedThrough?.(checkedThrough); } catch { /* next check */ }
    }
    return { started, missed };
  }

  return {
    check: () => queue(checkNow),
    // MAC keys the timers hold now (main filters a run's block and restore).
    heldMacs: () => heldMacs(),
    // The windows on record, for the Schedule page and Devices page.
    held: () => { load(); return windows.map(w => ({ ...w, macs: w.macs.slice() })); },
    // Restore internet (the user's button) or Run Wi-Fi timers turned off:
    // every window ends now. why: 'restored-by-user' | 'restored-switch-off'.
    // Quitting does not end a window (main.js keeps it for the next launch).
    restoreAll: ({ why = 'restored-by-user' } = {}) => queue(async () => {
      load();
      if (deps.networkAllowed(deps.getWifiGuard() || {}) !== true) return { success: windows.length === 0 };
      for (const w of windows.slice()) await restoreWindow(w, { why });
      return { success: windows.length === 0, pending: windows.length };
    })
  };
}

// A new timer's ID: wifi- plus a random suffix, unique in the list.
function newTimerId(timers, random = Math.random) {
  const taken = new Set((timers || []).map(timer => timer.id));
  for (let n = 0; n < 64; n++) {
    const id = `wifi-${Math.floor(random() * 0x7fffffff).toString(36)}`;
    if (TIMER_ID_PATTERN.test(id) && !taken.has(id)) return id;
  }
  return `wifi-${Date.now().toString(36)}`;
}

module.exports = {
  MAX_TIMERS,
  MAX_LABEL_LENGTH,
  MAX_WINDOW_MINUTES,
  MIN_WINDOW_MINUTES,
  MAX_LATENESS_MS,
  TIMER_PROVIDERS,
  JOURNAL_SCHEMA,
  MAX_DEVICE_NAME_LENGTH,
  macKey,
  validateDeviceNames,
  windowMinutes,
  validateTimer,
  validateTimers,
  checkTimersForSave,
  occurrenceKey,
  windowsStartingBetween,
  activeWindowAt,
  setupProblem,
  isLoopbackWebhook,
  createFileJournal,
  createEngine,
  newTimerId,
  cleanLabel
};
