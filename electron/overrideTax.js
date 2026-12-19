// Override Tax: escalating snooze cost system.
// First snooze is free. Each subsequent snooze raises the stakes:
// - 2nd: logged to accountability partner
// - 3rd: tomorrow's timer auto-tightens by 15 min
// - 4th+: must type a reason (like emergency override)
// Override (cancel via override) breaks streak + all above.

const path = require('path');
const { writeTmpVerifyRename, safeLoadJson } = require('./durableJsonStore');
const { nightKey } = require('./streaks');

const TAX_FILE = 'override-tax.json';

let cache = null;

const DEFAULTS = {
  // Per-session snooze escalation tracking (reset on timer start).
  sessionSnoozeCount: 0,
  // Accumulated "debt" — how many minutes tomorrow's timer should be shortened.
  tomorrowDebt: 0,
  // The night (YYYY-MM-DD) that debt was last added to.
  debtNight: null,
  // History of override tax events for auditing.
  history: [],
  // Settings (user-configurable).
  config: {
    enabled: true,
    freeSnoozes: 1,           // first N snoozes are free (no cost)
    notifyOnEscalation: true, // notify accountability partner on 2nd+ snooze
    tightenMinutes: 15,       // minutes to subtract from tomorrow's timer per escalation
    maxTighten: 60,           // cap on total tightening (never make timer < 5 min)
    requireReasonAfter: 3,    // require typed reason after N snoozes
    streakBreakOnOverride: true // override always breaks streak
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Persistence
// ─────────────────────────────────────────────────────────────────────────────

function getPath() {
  let userDataDir;
  try {
    const { app } = require('electron');
    userDataDir = app.getPath('userData');
  } catch {
    const os = require('os');
    userDataDir = os.tmpdir();
  }
  return path.join(userDataDir, TAX_FILE);
}

function load() {
  if (cache) return cache;
  try {
    const p = getPath();
    const { data, recovered } = safeLoadJson(p);
    if (data && typeof data === 'object') {
      cache = { ...structuredClone(DEFAULTS), ...data, config: { ...DEFAULTS.config, ...(data.config || {}) } };
      if (recovered) save();
    } else {
      cache = structuredClone(DEFAULTS);
    }
  } catch {
    cache = structuredClone(DEFAULTS);
  }
  return cache;
}

function save() {
  if (!cache) return;
  try {
    writeTmpVerifyRename(getPath(), cache);
  } catch { /* best-effort */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

// Call on timer start — resets session snooze count.
// Settings › App & Pro › Erase history: snooze history and tomorrow's
// shortening go; the snooze settings stay.
function clearHistory() {
  const data = load();
  const previous = { history: data.history, tomorrowDebt: data.tomorrowDebt, debtNight: data.debtNight, sessionSnoozeCount: data.sessionSnoozeCount };
  data.history = [];
  data.tomorrowDebt = 0;
  data.debtNight = null;
  data.sessionSnoozeCount = 0;
  try {
    if (writeTmpVerifyRename(getPath(), data)) return true;
  } catch { /* fall through */ }
  Object.assign(data, previous);
  return false;
}

function resetSession() {
  const data = load();
  data.sessionSnoozeCount = 0;
  save();
}

// Call before allowing a snooze. Returns the cost assessment. `friend` is the
// name of whoever really gets a message about it ('' when nobody does): the
// dialog used to say a partner would be told when none was set up.
function assessSnoozeCost({ friend = '' } = {}) {
  const data = load();
  const cfg = data.config;
  if (!cfg.enabled) {
    return { allowed: true, cost: 'free', level: 0, consequences: [], tomorrowDebt: 0, tightenMinutes: 0 };
  }

  const count = data.sessionSnoozeCount + 1; // the snooze about to happen
  const level = Math.max(0, count - cfg.freeSnoozes);

  const consequences = [];

  if (level === 0) {
    // Free snooze — no cost.
    return { allowed: true, cost: 'free', level: 0, consequences: [], snoozeNumber: count, tomorrowDebt: data.tomorrowDebt, tightenMinutes: cfg.tightenMinutes };
  }

  if (level >= 1) {
    consequences.push({
      type: 'logged',
      severity: 'medium',
      message: `Snooze #${count} goes on tonight's record.`,
      icon: '\u{1F4DD}'
    });
  }

  if (level >= 1 && friend) {
    consequences.push({
      type: 'accountability',
      severity: 'high',
      message: `${friend} gets a message about snooze #${count}.`,
      icon: '\u{1F4E2}'
    });
  }

  if (level >= 2) {
    const debt = tomorrowAfter(data, cfg);
    if (debt > 0) consequences.push({
      type: 'tighten',
      severity: 'high',
      message: `Tomorrow's timer will be ${debt} min shorter.`,
      icon: '\u23F0'
    });
  }

  const requireReason = count >= cfg.requireReasonAfter;
  if (requireReason) {
    consequences.push({
      type: 'reason',
      severity: 'high',
      message: 'It needs a reason this time.',
      icon: '\u270D\uFE0F'
    });
  }

  return {
    allowed: true,
    cost: level >= 2 ? 'heavy' : 'medium',
    level,
    snoozeNumber: count,
    consequences,
    requireReason,
    tomorrowDebt: data.tomorrowDebt,
    tomorrowAfter: level >= 2 ? tomorrowAfter(data, cfg) : data.tomorrowDebt,
    tightenMinutes: cfg.tightenMinutes
  };
}

// What tomorrow's timer loses once this snooze is taken (recordSnooze's sum).
function tomorrowAfter(data, cfg) {
  return data.tomorrowDebt + Math.max(0, Math.min(cfg.tightenMinutes, cfg.maxTighten - data.tomorrowDebt));
}

// Call after snooze is confirmed. Records the cost and applies penalties.
function recordSnooze(reason, { now = new Date() } = {}) {
  const data = load();
  const cfg = data.config;
  if (!cfg.enabled) {
    return { level: 0, snoozeNumber: data.sessionSnoozeCount, tomorrowDebt: data.tomorrowDebt };
  }
  data.sessionSnoozeCount++;

  const level = Math.max(0, data.sessionSnoozeCount - cfg.freeSnoozes);

  // Apply tomorrow's tightening debt (never negative if maxTighten was lowered).
  if (level >= 2) {
    const addDebt = Math.max(0, Math.min(cfg.tightenMinutes, cfg.maxTighten - data.tomorrowDebt));
    data.tomorrowDebt += addDebt;
    if (addDebt > 0) data.debtNight = nightKey(now);
  }

  // Record in history.
  data.history.push({
    date: new Date().toISOString(),
    type: 'snooze',
    snoozeNumber: data.sessionSnoozeCount,
    level,
    reason: reason || null,
    tomorrowDebt: data.tomorrowDebt
  });

  // Keep last 90 days of history.
  const cutoff = new Date(Date.now() - 90 * 86400000).toISOString();
  data.history = data.history.filter(h => h.date >= cutoff);

  save();
  return { level, snoozeNumber: data.sessionSnoozeCount, tomorrowDebt: data.tomorrowDebt };
}

// Get the tightening debt for today's timer (call on timer start to adjust duration).
function getTomorrowDebt() {
  const data = load();
  return data.tomorrowDebt;
}

// Minutes to take off the run that is starting, then the debt is paid. "Tomorrow"
// means a later night: a run started on the night it was earned keeps its full
// length. A run too short to take it (maxMinutes) leaves the debt for a longer
// one. A debt saved by an older build has no night and counts as earlier.
function consumeDebt({ maxMinutes = Infinity, now = new Date() } = {}) {
  const data = load();
  if (!data.config.enabled) return 0;
  const debt = data.tomorrowDebt;
  if (!(debt > 0) || debt > maxMinutes) return 0;
  if (data.debtNight && data.debtNight === nightKey(now)) return 0;
  data.tomorrowDebt = 0;
  data.debtNight = null;
  save();
  return debt;
}

// Get override tax config.
function getConfig() {
  return load().config;
}

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

// Update override tax config (allowlisted & bounded fields only).
function updateConfig(updates) {
  const data = load();
  if (!updates || typeof updates !== 'object') return data.config;
  const cfg = data.config;
  if (typeof updates.enabled === 'boolean') cfg.enabled = updates.enabled;
  if (updates.freeSnoozes !== undefined) cfg.freeSnoozes = clampInt(updates.freeSnoozes, 0, 20, cfg.freeSnoozes);
  if (typeof updates.notifyOnEscalation === 'boolean') cfg.notifyOnEscalation = updates.notifyOnEscalation;
  if (updates.tightenMinutes !== undefined) cfg.tightenMinutes = clampInt(updates.tightenMinutes, 0, 120, cfg.tightenMinutes);
  if (updates.maxTighten !== undefined) cfg.maxTighten = clampInt(updates.maxTighten, 0, 240, cfg.maxTighten);
  if (updates.requireReasonAfter !== undefined) cfg.requireReasonAfter = clampInt(updates.requireReasonAfter, 0, 20, cfg.requireReasonAfter);
  if (typeof updates.streakBreakOnOverride === 'boolean') cfg.streakBreakOnOverride = updates.streakBreakOnOverride;
  save();
  return data.config;
}

// Get tax stats for the UI.
function getStats() {
  const data = load();
  const now = new Date();
  const weekAgo = new Date(now - 7 * 86400000).toISOString();
  const weekHistory = data.history.filter(h => h.date >= weekAgo);
  const totalSnoozes = weekHistory.filter(h => h.type === 'snooze').length;
  const taxedSnoozes = weekHistory.filter(h => h.type === 'snooze' && h.level > 0).length;

  return {
    sessionSnoozeCount: data.sessionSnoozeCount,
    tomorrowDebt: data.tomorrowDebt,
    weekSnoozes: totalSnoozes,
    weekTaxedSnoozes: taxedSnoozes,
    config: data.config
  };
}

module.exports = {
  resetSession,
  clearHistory,
  assessSnoozeCost,
  recordSnooze,
  getTomorrowDebt,
  consumeDebt,
  getConfig,
  updateConfig,
  getStats,
  // Testing helpers.
  _load: load,
  _reset: () => { cache = null; }
};
