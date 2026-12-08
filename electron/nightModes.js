// Modes: declarative, main-process-owned catalogue of one-tap presets.
// Each mode is a validated declaration resolved by main before execution.
// No arbitrary scripts, no executable arrays, no renderer-owned validation.

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Schema version and allowed values
// ─────────────────────────────────────────────────────────────────────────────

const SCHEMA_VERSION = 1;

const ALLOWED_ACTIONS = Object.freeze([
  'shutdown', 'sleep', 'restart', 'hibernate', 'lock', 'logout'
]);

const ALLOWED_EXECUTION_PATHS = Object.freeze([
  'start-timer',
  'start-standard-ritual',
  // Lights and an overnight Wi-Fi timer (the mode's `house` declaration),
  // applied by main.js only after the run really started.
  'apply-house-settings'
]);

// House settings a catalogue mode may declare. Data only:
//   lights        a built-in light scene ({ kind: 'builtin', id }) or null
//   wifiUntil     'HH:MM': block the Wi-Fi Guard devices from the start until
//                 this time with a one-time Wi-Fi timer. A Wi-Fi timer, not
//                 the run's own block, because a run gives Wi-Fi back before
//                 the PC sleeps or shuts down; the timer's block stays on the
//                 router with the PC off and ends at its time.
//   wifiRequired  the mode is not available until Wi-Fi timers are ready
//   contentBlock  also block distracting websites on this PC for the run
const HOUSE_KEYS = Object.freeze(['lights', 'wifiUntil', 'wifiRequired', 'contentBlock']);
const HOUSE_SCENES = Object.freeze(['night', 'dim', 'off']);
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
// School Night without Wi-Fi timers set up. The browser-preview fallback in
// renderer.js carries the same words (smoke.js keeps them in step).
const WIFI_SETUP_AVAILABILITY = Object.freeze({ supported: false, reason: 'Needs Wi-Fi timers: set up Wi-Fi Guard with a Netgear, ASUS or Hitron router or a webhook, add the devices, and turn on Run Wi-Fi timers in Schedule.' });
const LEAVES_WIFI = 'this mode leaves Wi-Fi alone';
const NO_DEVICES = 'Wi-Fi Guard has no devices to block';
const MIN_WIFI_MINUTES = 5;
const MAX_WIFI_MINUTES = 16 * 60;

const ALLOWED_STATUSES = Object.freeze([
  'ready',
  'coming_soon',
  'needs_device_setup',
  'needs_router_setup',
  'unsupported'
]);

// ─────────────────────────────────────────────────────────────────────────────
// Built-in catalogue
// ─────────────────────────────────────────────────────────────────────────────

const BUILT_IN_CATALOGUE = Object.freeze([
  Object.freeze({
    id: 'quick-sleep',
    version: 1,
    title: 'Quick Sleep',
    subtitle: 'A short countdown, then sleep this PC.',
    artworkId: 'quick-sleep',
    status: 'ready',
    availability: { supported: true, reason: null },
    timer: {
      durationSeconds: 900,
      action: 'sleep',
      ritualId: 'none'
    },
    actions: [{ type: 'start-timer' }],
    tags: ['15 MIN', 'SLEEP', 'READY']
  }),
  Object.freeze({
    id: 'lights-down',
    version: 1,
    title: 'Lights Down',
    subtitle: 'A guided ritual, then sleep this PC.',
    artworkId: 'lights-down',
    status: 'ready',
    availability: { supported: true, reason: null },
    timer: {
      durationSeconds: 2700,
      action: 'sleep',
      ritualId: 'standard'
    },
    actions: [{ type: 'start-standard-ritual' }, { type: 'start-timer' }],
    tags: ['45 MIN', 'SLEEP', 'RITUAL', 'READY']
  }),
  Object.freeze({
    id: 'movie-wind-down',
    version: 1,
    title: 'Movie Wind-Down',
    subtitle: 'Finish watching, then let this PC sleep.',
    artworkId: 'movie-wind-down',
    status: 'ready',
    availability: { supported: true, reason: null },
    timer: {
      durationSeconds: 5400,
      action: 'sleep',
      ritualId: 'standard'
    },
    actions: [{ type: 'start-standard-ritual' }, { type: 'start-timer' }],
    tags: ['90 MIN', 'SLEEP', 'RITUAL', 'READY']
  }),
  Object.freeze({
    id: 'full-shutdown',
    version: 1,
    title: 'Full Shutdown',
    subtitle: 'A guided ritual, then shut down this PC.',
    artworkId: 'full-shutdown',
    status: 'ready',
    availability: { supported: true, reason: null },
    timer: {
      durationSeconds: 3600,
      action: 'shutdown',
      ritualId: 'standard'
    },
    actions: [{ type: 'start-standard-ritual' }, { type: 'start-timer' }],
    tags: ['60 MIN', 'SHUTDOWN', 'RITUAL', 'READY']
  }),
  Object.freeze({
    id: 'quiet-house',
    version: 2,
    title: 'Quiet House',
    subtitle: 'Night lights, Wi-Fi off for the house until 7:00, then sleep this PC.',
    artworkId: 'quiet-house',
    status: 'ready',
    availability: { supported: true, reason: null },
    timer: {
      durationSeconds: 1800,
      action: 'sleep',
      ritualId: 'none'
    },
    house: Object.freeze({ lights: Object.freeze({ kind: 'builtin', id: 'night' }), wifiUntil: '07:00', wifiRequired: false, contentBlock: false }),
    actions: [{ type: 'apply-house-settings' }, { type: 'start-timer' }],
    tags: ['30 MIN', 'SLEEP', 'LIGHTS', 'WI-FI']
  }),
  Object.freeze({
    id: 'school-night',
    version: 2,
    title: 'School Night',
    subtitle: 'Guided wind-down, distracting sites blocked, the kids\' Wi-Fi off until 7:00, then shut down.',
    artworkId: 'school-night',
    status: 'ready',
    availability: { supported: true, reason: null },
    timer: {
      durationSeconds: 1800,
      action: 'shutdown',
      ritualId: 'standard'
    },
    house: Object.freeze({ lights: Object.freeze({ kind: 'builtin', id: 'night' }), wifiUntil: '07:00', wifiRequired: true, contentBlock: true }),
    actions: [{ type: 'apply-house-settings' }, { type: 'start-standard-ritual' }, { type: 'start-timer' }],
    tags: ['30 MIN', 'SHUTDOWN', 'RITUAL', 'WI-FI']
  })
]);

// ─────────────────────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────────────────────

function validateMode(mode) {
  if (!mode || typeof mode !== 'object') return { valid: false, error: 'Mode is not an object' };
  if (!mode.id || typeof mode.id !== 'string') return { valid: false, error: 'Missing or invalid mode id' };
  if (typeof mode.version !== 'number' || mode.version < 1) return { valid: false, error: 'Invalid mode version' };
  if (!mode.title || typeof mode.title !== 'string') return { valid: false, error: 'Missing or invalid mode title' };
  if (!ALLOWED_STATUSES.includes(mode.status)) return { valid: false, error: `Unknown status: ${mode.status}` };

  if (!mode.timer || typeof mode.timer !== 'object') return { valid: false, error: 'Missing timer definition' };
  if (typeof mode.timer.durationSeconds !== 'number' || mode.timer.durationSeconds < 60 || mode.timer.durationSeconds > 86400) {
    return { valid: false, error: 'Timer duration out of range (60–86400)' };
  }
  if (!ALLOWED_ACTIONS.includes(mode.timer.action)) {
    return { valid: false, error: `Unknown timer action: ${mode.timer.action}` };
  }

  if (!Array.isArray(mode.actions) || mode.actions.length === 0) {
    return { valid: false, error: 'Missing actions array' };
  }
  for (const action of mode.actions) {
    if (!action || !ALLOWED_EXECUTION_PATHS.includes(action.type)) {
      return { valid: false, error: `Unknown or invalid action type: ${action && action.type}` };
    }
  }
  const wantsHouse = mode.actions.some(action => action.type === 'apply-house-settings');
  if (wantsHouse !== Boolean(mode.house)) return { valid: false, error: 'House settings and actions disagree' };
  if (mode.house) {
    const house = mode.house;
    if (typeof house !== 'object' || Object.keys(house).some(key => !HOUSE_KEYS.includes(key))) return { valid: false, error: 'Invalid house settings' };
    if (house.lights !== null && !(house.lights && house.lights.kind === 'builtin' && HOUSE_SCENES.includes(house.lights.id))) return { valid: false, error: 'Invalid house light scene' };
    if (house.wifiUntil !== null && !(typeof house.wifiUntil === 'string' && HHMM.test(house.wifiUntil))) return { valid: false, error: 'Invalid house Wi-Fi time' };
    if (typeof house.wifiRequired !== 'boolean' || typeof house.contentBlock !== 'boolean') return { valid: false, error: 'Invalid house settings' };
    if (house.wifiRequired && !house.wifiUntil) return { valid: false, error: 'Invalid house settings' };
  }

  return { valid: true, error: null };
}

// What this PC can do for a mode's house settings right now. ctx:
//   wifiTimersReady  Run Wi-Fi timers is on, with a router or webhook that can
//                    confirm a block, and at least one Wi-Fi Guard device
//   wifiProblem      why not, in words, or null
// A mode that needs Wi-Fi (School Night) is not available without it; one
// that only uses it when it can (Quiet House) still runs and says what it
// leaves out. No ctx means "not set up": the safe answer.
function availabilityFor(mode, ctx = {}) {
  if (!mode) return { status: 'unsupported', availability: { supported: false, reason: null } };
  if (mode.status !== 'ready' || !mode.house || !mode.house.wifiRequired || ctx.wifiTimersReady === true) {
    return { status: mode.status, availability: { ...mode.availability } };
  }
  const why = typeof ctx.wifiProblem === 'string' && ctx.wifiProblem ? ` Right now: ${ctx.wifiProblem}.` : '';
  return { status: 'needs_router_setup', availability: { supported: false, reason: `${WIFI_SETUP_AVAILABILITY.reason}${why}` } };
}

// The one-time Wi-Fi timer a house mode adds at start: from the next minute
// until wifiUntil, for every Wi-Fi Guard device. -> { ok, timer } or
// { ok: false, reason }. Pure: `now` is a Date, `macs` the device list.
function houseWifiTimer(mode, now, macs) {
  if (!mode || !mode.house || !mode.house.wifiUntil) return { ok: false, reason: LEAVES_WIFI };
  const devices = [...new Set((macs || []).filter(mac => typeof mac === 'string' && /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(mac.trim()))
    .map(mac => mac.trim().toLowerCase().replace(/-/g, ':')))].slice(0, 32);
  if (!devices.length) return { ok: false, reason: NO_DEVICES };
  const start = new Date(now.getTime() + 60000);
  const pad = n => String(n).padStart(2, '0');
  const startText = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
  const [eh, em] = mode.house.wifiUntil.split(':').map(Number);
  const minutes = ((eh * 60 + em) - (start.getHours() * 60 + start.getMinutes()) + 1440) % 1440;
  if (minutes < MIN_WIFI_MINUTES) return { ok: false, reason: `it is already ${mode.house.wifiUntil}` };
  if (minutes > MAX_WIFI_MINUTES) return { ok: false, reason: `a Wi-Fi timer can block for at most 16 hours, and ${mode.house.wifiUntil} is further away` };
  return {
    ok: true,
    timer: {
      id: `wifi-mode-${mode.id}`,
      label: `${mode.title} (tonight)`,
      repeat: 'once',
      date: `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`,
      start: startText,
      end: mode.house.wifiUntil,
      enabled: true,
      devices
    }
  };
}

function isAvailable(mode) {
  if (!mode) return false;
  return mode.status === 'ready' && mode.availability && mode.availability.supported === true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Catalogue access
// ─────────────────────────────────────────────────────────────────────────────

function getCatalogue(ctx = {}) {
  // Presentation DTO only: no executable action arrays, command strings, or internal objects.
  return BUILT_IN_CATALOGUE.map(mode => ({
    id: mode.id,
    version: mode.version,
    title: mode.title,
    subtitle: mode.subtitle,
    artworkId: mode.artworkId,
    ...availabilityFor(mode, ctx),
    durationSeconds: mode.timer.durationSeconds,
    action: mode.timer.action,
    ritualId: mode.timer.ritualId,
    tags: [...mode.tags]
  }));
}

function getById(id, ctx = {}) {
  if (!id || typeof id !== 'string') return null;
  const mode = BUILT_IN_CATALOGUE.find(m => m.id === id);
  if (!mode) return null;
  return {
    id: mode.id,
    version: mode.version,
    title: mode.title,
    subtitle: mode.subtitle,
    artworkId: mode.artworkId,
    ...availabilityFor(mode, ctx),
    timer: { ...mode.timer },
    house: mode.house ? { ...mode.house, lights: mode.house.lights ? { ...mode.house.lights } : null } : null,
    actions: mode.actions.map(a => ({ ...a })),
    tags: [...mode.tags]
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolution: convert a mode selection into canonical timer options
// ─────────────────────────────────────────────────────────────────────────────

function resolveForExecution(nightModeId, ctx = {}) {
  const mode = getById(nightModeId, ctx);
  if (!mode) return { success: false, error: `Unknown mode: ${nightModeId}` };

  const validation = validateMode(mode);
  if (!validation.valid) return { success: false, error: validation.error };

  if (!isAvailable(mode)) {
    return { success: false, error: `Mode "${mode.title}" is not available: ${mode.availability.reason || mode.status}` };
  }

  // Determine execution path from the actions array
  const hasRitual = mode.actions.some(a => a.type === 'start-standard-ritual');
  const ritualId = hasRitual ? 'standard' : (mode.timer.ritualId || 'none');

  return {
    success: true,
    resolved: {
      nightModeId: mode.id,
      nightModeVersion: mode.version,
      nightModeTitle: mode.title,
      durationSeconds: mode.timer.durationSeconds,
      action: mode.timer.action,
      ritualId,
      dryRun: false,
      forceShutdown: false,
      muteSystem: false,
      gracePeriod: 2
    },
    house: mode.house
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// START-time resolution: compare actual execution against canonical mode.
// Returns main-resolved identity or null fields if execution was modified.
// ─────────────────────────────────────────────────────────────────────────────

function resolveNightModeStart(options, ctx = {}) {
  const empty = { nightModeId: null, nightModeTitle: null, nightModeVersion: null };
  if (!options || !options.nightModeId) return empty;
  const mode = getById(options.nightModeId, ctx);
  if (!mode || !isAvailable(mode)) return empty;
  if (options.durationSeconds !== mode.timer.durationSeconds) return empty;
  if (options.action !== mode.timer.action) return empty;
  return {
    nightModeId: mode.id,
    nightModeTitle: mode.title,
    nightModeVersion: mode.version,
    ritualId: mode.timer.ritualId || 'none'
  };
}

module.exports = {
  SCHEMA_VERSION,
  ALLOWED_ACTIONS,
  ALLOWED_EXECUTION_PATHS,
  ALLOWED_STATUSES,
  BUILT_IN_CATALOGUE,
  validateMode,
  isAvailable,
  getCatalogue,
  getById,
  availabilityFor,
  houseWifiTimer,
  resolveForExecution,
  resolveNightModeStart
};
