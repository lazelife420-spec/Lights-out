// Run Receipts: durable proof of every timer run.
// Append-only, local-only, no cloud telemetry.
// Stores the newest 100 in userData/run-receipts.json. Older receipts are
// never deleted: they move, verified and flushed, into monthly archive files
// (userData/run-receipts-archive/YYYY-MM.json) before they leave the main file.

const path = require('path');
const { createPersistence } = require('./receiptPersistence');

const RECEIPTS_FILE = 'run-receipts.json';
const MAX_RECEIPTS = 100;
const RECEIPT_VERSION = 2;
const ARCHIVE_MONTH = /^\d{4}-\d{2}$|^undated$/;

let cache = null;
let configPath = null;
let persistence = null;
const archiveStores = new Map();
let archiveIo = null;

function storage() {
  if (!persistence) {
    const file = getConfigPath();
    persistence = file ? createPersistence(file, {
      diagnose: ({ code }) => console.warn('[receipt-persistence]', code, 'Proof save unavailable; timer intent is preserved.')
    }) : {
      load: () => ({ receipts: [] }), save: () => false,
      getStatus: () => ({ saved: false, pending: true, recoveredFrom: null, errorCode: 'USERDATA_UNAVAILABLE' })
    };
  }
  return persistence;
}

function getPersistenceStatus() { return storage().getStatus(); }
function view(receipt) { return receipt ? { ...receipt, persistence: getPersistenceStatus() } : null; }
function assertReadable(data) {
  if (!data.receipts.length && getPersistenceStatus().saved === false) {
    throw Object.assign(new Error('Receipts unavailable; existing history has been preserved'), { code: 'RECEIPTS_UNAVAILABLE' });
  }
}

// Lazily get the userData path. Falls back to os.tmpdir() if not in Electron.
function getConfigPath() {
  if (!configPath) {
    let userDataDir;
    try {
      const { app } = require('electron');
      userDataDir = app.getPath('userData');
    } catch {
      if (process.versions.electron) {
        console.warn('[receipt-persistence] USERDATA_UNAVAILABLE; no alternate user profile will be written.');
        return null;
      }
      const os = require('os');
      // Non-Electron callers have no application profile. Keep separate test /
      // CLI processes from corrupting each other's pending receipt transitions.
      configPath = path.join(os.tmpdir(), `lightsout-${process.pid}-${RECEIPTS_FILE}`);
      return configPath;
    }
    configPath = path.join(userDataDir, RECEIPTS_FILE);
  }
  return configPath;
}

function load() {
  if (cache) return cache;
  cache = storage().load();
  return cache;
}

function save(options) {
  return cache ? storage().save(cache, options) : false;
}

// ---- Monthly archives -------------------------------------------------------
function archiveDir() {
  const file = getConfigPath();
  if (!file) return null;
  return path.join(path.dirname(file), path.basename(file, '.json') + '-archive');
}
function fsIo() { return archiveIo || require('node:fs'); }
function archiveStore(month) {
  const dir = archiveDir();
  if (!dir || !ARCHIVE_MONTH.test(month)) return null;
  if (!archiveStores.has(month)) {
    archiveStores.set(month, createPersistence(path.join(dir, `${month}.json`), {
      fs: fsIo(),
      diagnose: ({ code }) => console.warn('[receipt-archive]', month, code)
    }));
  }
  return archiveStores.get(month);
}
function archiveMonths() {
  const dir = archiveDir();
  if (!dir) return [];
  try {
    return fsIo().readdirSync(dir)
      .map(name => /^(\d{4}-\d{2}|undated)\.json$/.exec(name))
      .filter(Boolean).map(m => m[1]).sort((a, b) => (a === 'undated' ? -1 : b === 'undated' ? 1 : a.localeCompare(b)));
  } catch { return []; }
}
function monthOf(receipt) {
  for (const key of ['startedAt', 'endedAt', 'plannedEndsAt']) {
    const t = receipt && receipt[key] ? new Date(receipt[key]) : null;
    if (t && !Number.isNaN(t.getTime())) return t.toISOString().slice(0, 7);
  }
  if (receipt && typeof receipt.nightKey === 'string' && /^\d{4}-\d{2}/.test(receipt.nightKey)) return receipt.nightKey.slice(0, 7);
  return 'undated';
}
function loadArchive(month) {
  const store = archiveStore(month);
  return store ? store.load() : { receipts: [] };
}
// Write receipts into their month files (merge by id; the newer copy wins).
// Returns true only when every month file was saved and verified.
function writeToArchive(receipts) {
  if (!archiveDir()) return false;
  try { fsIo().mkdirSync(archiveDir(), { recursive: true }); } catch { return false; }
  const byMonth = new Map();
  for (const r of receipts) {
    const m = monthOf(r);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(r);
  }
  let ok = true;
  for (const [month, list] of byMonth) {
    const store = archiveStore(month);
    if (!store) { ok = false; continue; }
    const data = store.load();
    if (store.getStatus().saved === false && store.getStatus().errorCode) { ok = false; continue; }
    const index = new Map(data.receipts.map((r, i) => [r.id, i]));
    for (const r of list) {
      if (index.has(r.id)) data.receipts[index.get(r.id)] = r;
      else { index.set(r.id, data.receipts.length); data.receipts.push(r); }
    }
    data.receipts.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    if (!store.save(data)) ok = false;
  }
  return ok;
}
function sortKey(r) {
  return String(r.startedAt || r.endedAt || (r.nightKey ? r.nightKey + 'T12:00:00.000Z' : '') || '');
}
function archivedReceipts() {
  const out = [];
  for (const month of archiveMonths()) out.push(...loadArchive(month).receipts);
  return out;
}
// Every receipt, oldest first: archives, then the main file. If a receipt is
// in both (an archive saved, then the main save failed), the main copy wins.
function allReceipts() {
  const primary = load().receipts;
  const ids = new Set(primary.map(r => r.id));
  return [...archivedReceipts().filter(r => !ids.has(r.id)), ...primary];
}
function archivedCount() {
  const ids = new Set(load().receipts.map(r => r.id));
  return archivedReceipts().filter(r => !ids.has(r.id)).length;
}

function generateId() {
  return `r_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// Create a new receipt when a timer starts.
function createRunReceipt(timerState) {
  const receipt = {
    id: generateId(),
    version: RECEIPT_VERSION,
    startedAt: new Date().toISOString(),
    plannedEndsAt: timerState.endsAt || null,
    timerElapsedAt: null,
    endedAt: null,
    action: timerState.action || 'shutdown',
    profileId: timerState.profileId || null,
    profileName: timerState.profileName || null,
    nightModeId: timerState.nightModeId || null,
    nightModeTitle: timerState.nightModeTitle || null,
    nightModeVersion: timerState.nightModeVersion || null,
    durationSeconds: timerState.totalSeconds || 0,
    // Display only: where the run started (older receipts simply lack it).
    origin: typeof timerState.origin === 'string' ? timerState.origin : null,
    routineOccurrenceKey: timerState.routineOccurrenceKey || null,
    remainingSeconds: null,
    dryRun: !!timerState.dryRun,
    forceShutdown: !!timerState.forceShutdown,
    // No gracefulClose: no code path implemented it, so a receipt no longer
    // claims one. A non-forced request already lets Windows ask apps to close.
    result: 'running',
    pauseCount: 0,
    snoozeCount: 0,
    cancelReason: null,
    warningsShown: 0,
    lastLightSequence: null,
    powerCommand: null,
    notes: null
  };

  const data = load();
  data.receipts.push(receipt);
  prune(data);
  save();
  return view(receipt);
}

// Update a receipt by id.
function updateRunReceipt(id, updates) {
  const data = load();
  const receipt = data.receipts.find(r => r.id === id);
  if (!receipt) return null;
  Object.assign(receipt, updates);
  save();
  return view(receipt);
}

// Capture events at their source. An exit status is never an OS outcome.
// Legacy result values remain stored intact and are interpreted at read time.
function recordActionEvent(id, event) {
  const allowed = ['timer_elapsed', 'action_requested', 'command_spawned', 'command_returned_success',
    'command_returned_failure', 'spawn_failed', 'outcome_unverified', 'cancelled', 'blocked'];
  if (!event || !allowed.includes(event.state)) throw new TypeError('Unknown action evidence');
  const receipt = load().receipts.find(r => r.id === id);
  if (!receipt) return null;
  const evidence = receipt.powerEvidence || { version: 1, systemOutcome: 'unverified', events: [] };
  const entry = { ...event, systemOutcome: 'unverified' };
  evidence.events.push(entry);
  evidence.systemOutcome = 'unverified';
  receipt.powerEvidence = evidence;
  receipt.result = entry.state;
  if (entry.state === 'timer_elapsed') receipt.timerElapsedAt = entry.at;
  if (entry.state === 'action_requested') receipt.powerCommand = entry.command
    ? [entry.command, ...(entry.arguments || [])].join(' ') : receipt.action;
  save();
  return view(receipt);
}

// Mark a receipt as paused (increment pauseCount).
function receiptPaused(id) {
  const data = load();
  const receipt = data.receipts.find(r => r.id === id);
  if (!receipt) return null;
  receipt.pauseCount = (receipt.pauseCount || 0) + 1;
  save();
  return view(receipt);
}

// Mark a receipt as snoozed (increment snoozeCount).
function receiptSnoozed(id) {
  const data = load();
  const receipt = data.receipts.find(r => r.id === id);
  if (!receipt) return null;
  receipt.snoozeCount = (receipt.snoozeCount || 0) + 1;
  save();
  return view(receipt);
}

// Mark a warning shown (increment warningsShown).
function receiptWarning(id) {
  const data = load();
  const receipt = data.receipts.find(r => r.id === id);
  if (!receipt) return null;
  receipt.warningsShown = (receipt.warningsShown || 0) + 1;
  save();
  return view(receipt);
}

// Look up a single receipt by id (used to decide whether a persisted
// recovery snapshot still points at a live 'running' receipt).
function getReceiptById(id) {
  if (!id) return null;
  const data = load();
  return view(data.receipts.find(r => r.id === id));
}

function getReceiptByOccurrence(key) {
  if (!key) return null;
  return view(load().receipts.find(r => r.routineOccurrenceKey === key));
}

// Fallback correlation for a persisted activeTimer snapshot saved by a
// pre-upgrade build, before the snapshot carried receiptId. Only one timer
// can ever be running at a time, so if a still-valid recoverable snapshot
// exists but can't name its receipt directly, the most recently created
// 'running' receipt is it -- used so that migration boundary doesn't
// misclassify a genuinely still-recoverable run as orphaned.
function getMostRecentRunningReceiptId() {
  const data = load();
  for (let i = data.receipts.length - 1; i >= 0; i--) {
    if (data.receipts[i].result === 'running') return data.receipts[i].id;
  }
  return null;
}

// Startup reconciliation: a receipt can be left at result:'running' forever
// if the process that started it ended (crash, force-kill, power loss)
// before it ever reached a terminal update. That reads as a currently-active
// run in the receipt viewer and Copy Proof export indefinitely, which is
// false proof. Finalize every 'running' receipt as 'interrupted' EXCEPT the
// one identified by protectedReceiptId (the receipt tied to a still-valid,
// still-recoverable persisted timer snapshot, if any) -- that one stays
// 'running' until the user resumes, discards, cancels, or it completes.
// Idempotent: once a receipt leaves 'running' it is never touched again.
function reconcileOrphanedRunningReceipts(protectedReceiptId, reconciledAt) {
  const data = load();
  const timestamp = reconciledAt || new Date().toISOString();
  const reconciledIds = [];
  for (const receipt of data.receipts) {
    const inFlight = ['action_requested', 'command_spawned', 'completing'].includes(receipt.result);
    if (receipt.result !== 'running' && receipt.result !== 'timer_elapsed' && !inFlight) continue;
    if (!inFlight && protectedReceiptId && receipt.id === protectedReceiptId) continue;
    const lastState = receipt.result;
    receipt.result = inFlight ? 'outcome_unverified' : 'interrupted';
    if (!inFlight || !receipt.endedAt) receipt.endedAt = timestamp;
    receipt.reconciliationReason = inFlight ? 'host-ended-during-action; Windows outcome unknown' : 'orphaned-running-receipt';
    receipt.reconciledAt = timestamp;
    if (inFlight) {
      receipt.lastActionState = lastState;
      const evidence = receipt.powerEvidence || { version: 1, events: [] };
      evidence.systemOutcome = 'unverified';
      evidence.events.push({ state: 'outcome_unverified', at: timestamp, systemOutcome: 'unverified', reason: 'startup-reconciliation', lastState });
      receipt.powerEvidence = evidence;
    }
    reconciledIds.push(receipt.id);
  }
  if (reconciledIds.length) save();
  return reconciledIds;
}

// Get the latest receipt.
function getLatestReceipt() {
  const data = load();
  assertReadable(data);
  return view(data.receipts[data.receipts.length - 1]);
}

// List receipts (most recent first). Past the main file's 100 it reads the
// monthly archives too.
function listReceipts(limit = 20) {
  const data = load();
  assertReadable(data);
  const source = limit > data.receipts.length ? allReceipts() : data.receipts;
  return source.slice(-limit).reverse().map(view);
}

// All receipts, oldest first -- unlike listReceipts() (most-recent-first,
// capped at a display limit), this is the full stored ledger for export.
function getAllReceiptsForExport() {
  const data = load();
  assertReadable(data);
  return allReceipts().map(view);
}

// Clear all receipts (the user's own Erase history), archives included.
function clearReceipts() {
  const previous = load();
  cache = { receipts: [] };
  const cleared = save({ recoverPending: false });
  if (!cleared) { cache = previous; return { cleared }; }
  let archivesCleared = true;
  for (const month of archiveMonths()) {
    const store = archiveStore(month);
    if (!store || !store.save({ receipts: [] }, { recoverPending: false })) archivesCleared = false;
  }
  return { cleared: cleared && archivesCleared };
}

// Keep the newest MAX_RECEIPTS in the main file. The rest move to the monthly
// archives first; if an archive cannot be saved, they stay in the main file
// (it grows) rather than being lost.
function prune(data) {
  if (data.receipts.length <= MAX_RECEIPTS) return;
  const overflow = data.receipts.slice(0, data.receipts.length - MAX_RECEIPTS);
  if (writeToArchive(overflow)) data.receipts = data.receipts.slice(-MAX_RECEIPTS);
}

// ---- Windows outcome ---------------------------------------------------------
const SYSTEM_OUTCOMES = new Set(['verified', 'did_not_happen', 'unexpected_shutdown', 'not_checkable', 'unverified']);
// Store what the Windows event log says about a receipt's power action
// (windowsOutcome.js). receipt.result is never changed.
function applySystemOutcome(id, outcome, check) {
  if (!SYSTEM_OUTCOMES.has(outcome)) throw new TypeError('Unknown system outcome');
  const set = receipt => {
    const evidence = receipt.powerEvidence || { version: 1, systemOutcome: 'unverified', events: [] };
    evidence.systemOutcome = outcome;
    evidence.windowsCheck = check || null;
    receipt.powerEvidence = evidence;
  };
  const data = load();
  const receipt = data.receipts.find(r => r.id === id);
  if (receipt) { set(receipt); save(); return view(receipt); }
  const month = archiveMonths().find(m => loadArchive(m).receipts.some(r => r.id === id));
  if (!month) return null;
  const store = archiveStore(month);
  const archive = store.load();
  const archived = archive.receipts.find(r => r.id === id);
  set(archived);
  return store.save(archive) ? view(archived) : null;
}
// Check every receipt still waiting for a Windows answer.
async function verifyWithWindows(options = {}) {
  const windowsOutcome = options.windowsOutcome || require('./windowsOutcome');
  return windowsOutcome.verifyReceipts(allReceipts(), { ...options, apply: applySystemOutcome });
}

// ---- Reconstruction -----------------------------------------------------------
// One time: nights in the streak record that are older than the oldest
// receipt (their receipts were pruned by builds before 11.8.0) come back as
// summary-only entries, labelled reconstructed. They are never counted as
// real runs, never verified and never sealed into nightly proof.
function reconstructFromStreaks(streakEvents, { nightOf, nightKeyOf, instantOf, now = new Date() } = {}) {
  const data = load();
  if (data.reconstruction && data.reconstruction.done === true) return { created: 0, skipped: 'already-done' };
  if (!Array.isArray(streakEvents) || typeof nightOf !== 'function') return { created: 0, skipped: 'no-streaks' };
  const all = allReceipts();
  const dated = all.filter(r => !r.reconstructed).map(r => r.startedAt || r.endedAt).filter(Boolean).sort();
  const oldest = dated.length ? new Date(dated[0]) : null;
  const firstNight = oldest && typeof nightKeyOf === 'function' ? nightKeyOf(oldest) : null;
  const existing = new Set(all.map(r => r.id));
  const byNight = new Map();
  for (const e of streakEvents) {
    if (!e || typeof e.date !== 'string' || e.testMode === true) continue;
    const night = nightOf(e);
    if (!night || (firstNight && night >= firstNight)) continue;
    byNight.set(night, e);
  }
  const created = [];
  for (const [night, e] of [...byNight].sort((a, b) => a[0].localeCompare(b[0]))) {
    const id = `x_${night}`;
    if (existing.has(id)) continue;
    const at = typeof instantOf === 'function' ? instantOf(e) : null;
    created.push({
      id, version: RECEIPT_VERSION, reconstructed: true, reconstructedFrom: 'streaks.json',
      nightKey: night, startedAt: null, endedAt: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null,
      action: typeof e.action === 'string' ? e.action : null, snoozed: e.snoozed === true,
      dryRun: null, result: 'reconstructed', durationSeconds: null,
      notes: 'Rebuilt from the streak record. The full receipt was removed by an older version of Lights Out; only the night, the time and the ending are known.'
    });
  }
  if (created.length && !writeToArchive(created)) return { created: 0, skipped: 'archive-failed' };
  data.reconstruction = { done: true, at: now.toISOString(), created: created.length, source: 'streaks.json', before: firstNight };
  save();
  return { created: created.length };
}

// Get summary stats across all receipts. Two independent axes:
// - Outcome: every receipt lands in exactly one bucket, so completed +
//   cancelled + dryRun + blocked + interrupted + other always equals total
//   ('other' = running, completing or an unknown result). 'completed' is a
//   an unverified non-Test ending only; it never means Windows acted.
//   A completed result on a Test Mode receipt joins the 'dryRun' (Test
//   completed) bucket, so a Test Mode run is never counted as real.
// - Mode (UI-R3 Fire 10): testRuns (dryRun === true) + realRuns (dryRun ===
//   false) + unknownModeRuns (anything else, e.g. a receipt with no dryRun
//   field) always equals total. A missing mode is never counted as real.
// Read-only: nothing stored is changed.
function getReceiptStats() {
  const data = load();
  assertReadable(data);
  const everything = allReceipts();
  const reconstructed = everything.filter(r => r.reconstructed === true).length;
  const receipts = everything.filter(r => r.reconstructed !== true);
  const total = receipts.length;
  const outcomeOf = r => r?.powerEvidence?.systemOutcome || 'unverified';
  // Compatibility key 'completed' now labels UNVERIFIED endings in every UI.
  // Timer endings and independently observed Windows outcomes are separate.
  const isFinished = r => ['power_executed', 'completed', 'command_returned_success', 'outcome_unverified'].includes(r.result);
  const realEndings = receipts.filter(r => isFinished(r) && r.dryRun !== true);
  const verified = realEndings.filter(r => outcomeOf(r) === 'verified').length;
  const unexpected = realEndings.filter(r => outcomeOf(r) === 'unexpected_shutdown').length;
  const didNotHappen = realEndings.filter(r => outcomeOf(r) === 'did_not_happen').length;
  const notCheckable = realEndings.filter(r => outcomeOf(r) === 'not_checkable').length;
  // 'completed' keeps its meaning: real endings Windows has NOT confirmed.
  const completed = realEndings.length - verified - unexpected - didNotHappen - notCheckable;
  const cancelled = receipts.filter(r => r.result === 'cancelled').length;
  const dryRun = receipts.filter(r => r.result === 'dry_run_completed' || (isFinished(r) && r.dryRun === true)).length;
  const blocked = receipts.filter(r => ['blocked', 'error', 'spawn_failed', 'command_returned_failure'].includes(r.result)).length;
  const interrupted = receipts.filter(r => r.result === 'interrupted').length;
  const other = total - completed - verified - unexpected - didNotHappen - notCheckable - cancelled - dryRun - blocked - interrupted;
  const testRuns = receipts.filter(r => r.dryRun === true).length;
  const realRuns = receipts.filter(r => r.dryRun === false).length;
  const unknownModeRuns = total - testRuns - realRuns;
  const timerFinished = receipts.filter(r => r.timerElapsedAt || ['power_executed', 'completed', 'dry_run_completed'].includes(r.result)).length;
  const legacyUnverified = receipts.filter(r => ['power_executed', 'completed'].includes(r.result) && r.dryRun !== true).length;
  return { total, completed, verified, unexpected, didNotHappen, notCheckable, cancelled, dryRun, blocked, interrupted, other,
    testRuns, realRuns, unknownModeRuns, timerFinished, legacyUnverified, systemOutcomesObserved: verified + unexpected + didNotHappen,
    reconstructed, archived: archivedCount(), inMainFile: data.receipts.length, persistence: getPersistenceStatus() };
}

function reset() {
  cache = null;
  persistence = null;
  archiveStores.clear();
}
// Tests only: route archive file I/O through a fake fs.
function _setArchiveIo(io) { archiveIo = io; archiveStores.clear(); }

module.exports = {
  createRunReceipt,
  updateRunReceipt,
  recordActionEvent,
  getPersistenceStatus,
  receiptPaused,
  receiptSnoozed,
  receiptWarning,
  getReceiptById,
  getReceiptByOccurrence,
  getMostRecentRunningReceiptId,
  reconcileOrphanedRunningReceipts,
  getLatestReceipt,
  listReceipts,
  getAllReceiptsForExport,
  clearReceipts,
  getReceiptStats,
  applySystemOutcome,
  verifyWithWindows,
  reconstructFromStreaks,
  _archiveDir: archiveDir,
  _setArchiveIo,
  _load: load,
  _reset: reset,
  MAX_RECEIPTS,
  RECEIPT_VERSION
};
