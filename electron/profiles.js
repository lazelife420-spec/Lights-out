// Profiles Module for Lights Out Electron
// Ported from PowerShell LightsOut.Profiles.psm1
// Manages saved timer profiles with quick-load capability

const path = require('path');
const crypto = require('crypto');
const { writeTmpVerifyRename, safeLoadJson } = require('./durableJsonStore');

const PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
// Ids the last load or import changed: [{ from, to }]. main uses this to
// re-point references (calendar rule profileId, the persisted selection).
let lastIdMigrations = [];

// Default profiles storage
const PROFILES_FILE = 'profiles.json';
const PROFILE_ACCENT_PALETTE = Object.freeze([
  '#5b8cff',
  '#a855f7',
  '#22d3ee',
  '#34d399',
  '#f59e0b',
  '#fb7185'
]);

const PROFILE_RING_STYLES = Object.freeze(['glow', 'neon', 'midnight', 'solid', 'minimal']);
const PROFILE_SOUNDSCAPES = Object.freeze(['off', 'rain', 'whitenoise', 'brownnoise', 'crickets', 'ocean']);

// In-memory cache
let profilesCache = [];
let configPath = null;

// ─────────────────────────────────────────────────────────────────────────────
// Configuration Persistence
// ─────────────────────────────────────────────────────────────────────────────

function getConfigPath() {
  if (!configPath) {
    let userDataDir;
    try {
      const { app } = require('electron');
      userDataDir = app.getPath('userData');
    } catch {
      const os = require('os');
      userDataDir = os.tmpdir();
    }
    configPath = path.join(userDataDir, PROFILES_FILE);
  }
  return configPath;
}

function loadProfilesFromDisk() {
  try {
    const configFile = getConfigPath();
    const { data, recovered } = safeLoadJson(configFile, Array.isArray);
    if (Array.isArray(data)) {
      profilesCache = normalizeAll(data);
      // A changed id is written back once, so it is the same on every launch.
      if (recovered || lastIdMigrations.length) saveProfilesToDisk();
      return profilesCache;
    }
  } catch (error) {
    console.error('Failed to load profiles:', error.message);
  }
  profilesCache = [];
  return profilesCache;
}

function saveProfilesToDisk() {
  try {
    const configFile = getConfigPath();
    const success = writeTmpVerifyRename(configFile, profilesCache);
    return success;
  } catch (error) {
    console.error('Failed to save profiles:', error.message);
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Profile Normalization & Validation
// ─────────────────────────────────────────────────────────────────────────────

function normalizeProfile(raw) {
  if (!raw) return null;

  const name = String(raw.name || '').trim();
  if (!name) return null;

  const validActions = ['shutdown', 'restart', 'sleep', 'hibernate', 'logout', 'lock', 'none'];
  const action = validActions.includes(raw.action) ? raw.action : 'shutdown';

  const validModes = ['duration', 'clock', 'calendar'];
  const mode = validModes.includes(raw.mode) ? raw.mode : 'duration';

  const id = normalizeProfileId(raw.id);
  const seconds = Math.max(60, Math.round(Number(raw.seconds) || 1800));
  const rawClock = typeof raw.clock === 'string' ? raw.clock.trim() : '';
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawClock) ? rawClock : '23:30';
  // Optional free-text reminder of what/why this profile is for. Capped well
  // under the hosts-file/PowerShell-injection-relevant lengths elsewhere in
  // the app since this never reaches a shell command -- it is only ever
  // rendered as text (escapeHtml'd) or a title="" tooltip in the renderer.
  const notes = String(raw.notes || '').trim().substring(0, 280);
  // Auto-start is opt-in (default OFF) so selecting a profile never launches a
  // power action without the user pressing Start.
  const autoStart = raw.autoStart !== undefined ? Boolean(raw.autoStart) : false;
  const kind = raw.kind === 'family' ? 'family' : 'timer';
  const avatarValue = String(raw.avatar || '').trim().replace(/[\x00-\x1f\x7f]/g, '');
  const avatar = Array.from(avatarValue).slice(0, 4).join('');
  const accentValue = typeof raw.accent === 'string' ? raw.accent.trim().toLowerCase() : '';
  const accent = PROFILE_ACCENT_PALETTE.includes(accentValue) ? accentValue : null;

  return {
    id,
    name: name.substring(0, 32),
    kind,
    avatar,
    accent,
    action,
    mode,
    seconds,
    clock,
    notes,
    scheduledAt: raw.scheduledAt || '',
    calendarSource: raw.calendarSource || '',
    calendarEventUid: raw.calendarEventUid || '',
    calendarEventTitle: raw.calendarEventTitle || '',
    autoStart,
    pinned: Boolean(raw.pinned),
    // Extended options
    dryRun: Boolean(raw.dryRun),
    forceShutdown: Boolean(raw.forceShutdown),
    muteSystem: Boolean(raw.muteSystem),
    gracePeriod: Number.isFinite(Number(raw.gracePeriod)) ? Math.max(0, Number(raw.gracePeriod)) : 2,
    smartLightsEnabled: Boolean(raw.smartLightsEnabled),
    smartLightsMode: raw.smartLightsMode || 'gradual_dim',
    // Last Light
    lastLightEnabled: Boolean(raw.lastLightEnabled),
    lastLightSequence: raw.lastLightSequence || 'ClassicFade',
    lastLightSound: raw.lastLightSound || 'Off',
    ritualId: raw.ritualId === 'standard' ? 'standard' : 'none',
    // Studio Store timer presets (timerPresets.js): a ring look and sound used
    // while this Mode is loaded. '' = whatever Appearance is set to.
    ringStyle: PROFILE_RING_STYLES.includes(raw.ringStyle) ? raw.ringStyle : '',
    soundscape: PROFILE_SOUNDSCAPES.includes(raw.soundscape) ? raw.soundscape : '',
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString(),
    // When this profile was last loaded via apply() -- distinct from
    // updatedAt (which tracks metadata edits). Null until first used.
    lastUsedAt: raw.lastUsedAt || null
  };
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 9);
}

// Builds before 11.3 kept any imported id ('wind.down', 'Wind Down', 7). An
// id outside the path-safe pattern is replaced by one derived from it, so it
// is the same on every launch and distinct from other ids. Only a profile
// with no id at all gets a fresh random one.
function legacyProfileId(text) {
  const base = text.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 100);
  const digest = crypto.createHash('sha256').update(text).digest('hex').slice(0, 8);
  return `${base}-${digest}`;
}

function normalizeProfileId(value) {
  const rawId = typeof value === 'string' ? value.trim()
    : (typeof value === 'number' && Number.isFinite(value) ? String(value) : '');
  if (PROFILE_ID_PATTERN.test(rawId)) return rawId;
  return rawId ? legacyProfileId(rawId) : generateId();
}

function normalizeAll(rawProfiles) {
  const migrations = [];
  const normalized = rawProfiles.map(raw => {
    const profile = normalizeProfile(raw);
    if (profile && raw.id !== profile.id) migrations.push({ from: raw.id === undefined ? null : raw.id, to: profile.id });
    return profile;
  }).filter(p => p !== null);
  lastIdMigrations = migrations;
  return normalized;
}

// ─────────────────────────────────────────────────────────────────────────────
// Profile CRUD Operations
// ─────────────────────────────────────────────────────────────────────────────

function getAllProfiles() {
  return [...profilesCache];
}

function getProfileById(id) {
  const exact = profilesCache.find(p => p.id === id);
  if (exact) return exact;
  // A reference saved by an older build (a calendar rule's profileId) may
  // still name an id that load replaced. The replacement is derived from it,
  // so it still resolves to that profile and never to any other.
  const replaced = replacementIdFor(id);
  return replaced ? profilesCache.find(p => p.id === replaced) || null : null;
}

function replacementIdFor(id) {
  const rawId = typeof id === 'string' ? id.trim()
    : (typeof id === 'number' && Number.isFinite(id) ? String(id) : '');
  if (!rawId) return null;
  const replaced = PROFILE_ID_PATTERN.test(rawId) ? rawId : legacyProfileId(rawId);
  return replaced === id ? null : replaced;
}

function createProfile(profileData) {
  const normalized = normalizeProfile(profileData);
  if (!normalized) {
    return { success: false, error: 'Invalid profile data' };
  }

  // Check for duplicate names
  const existingIndex = profilesCache.findIndex(p => 
    p.name.toLowerCase() === normalized.name.toLowerCase()
  );

  if (existingIndex >= 0) {
    // Update existing
    normalized.id = profilesCache[existingIndex].id;
    normalized.createdAt = profilesCache[existingIndex].createdAt;
    normalized.lastUsedAt = normalized.lastUsedAt || profilesCache[existingIndex].lastUsedAt || null;
    normalized.updatedAt = new Date().toISOString();
    profilesCache[existingIndex] = normalized;
  } else {
    // Add new
    normalized.updatedAt = new Date().toISOString();
    profilesCache.push(normalized);
  }

  const saved = saveProfilesToDisk();
  return saved 
    ? { success: true, profile: normalized, action: existingIndex >= 0 ? 'updated' : 'created' }
    : { success: false, error: 'Failed to save profile' };
}

function updateProfile(id, updates) {
  const index = profilesCache.findIndex(p => p.id === id);
  if (index < 0) {
    return { success: false, error: 'Profile not found' };
  }

  const merged = { ...profilesCache[index], ...updates, id, updatedAt: new Date().toISOString() };
  const normalized = normalizeProfile(merged);
  if (!normalized) {
    return { success: false, error: 'Invalid profile data' };
  }

  profilesCache[index] = normalized;
  const saved = saveProfilesToDisk();
  return saved 
    ? { success: true, profile: normalized }
    : { success: false, error: 'Failed to save profile' };
}

function deleteProfile(id) {
  const initialLength = profilesCache.length;
  profilesCache = profilesCache.filter(p => p.id !== id);
  
  if (profilesCache.length === initialLength) {
    return { success: false, error: 'Profile not found' };
  }

  const saved = saveProfilesToDisk();
  return saved 
    ? { success: true }
    : { success: false, error: 'Failed to save after delete' };
}

function reorderProfiles(orderedIds) {
  if (!Array.isArray(orderedIds)) {
    return { success: false, error: 'Invalid order list' };
  }
  const orderedMap = new Map();
  orderedIds.forEach((id, index) => orderedMap.set(id, index));

  profilesCache.sort((a, b) => {
    const aIndex = orderedMap.get(a.id);
    const bIndex = orderedMap.get(b.id);
    if (aIndex !== undefined && bIndex !== undefined) {
      return aIndex - bIndex;
    }
    if (aIndex !== undefined) return -1;
    if (bIndex !== undefined) return 1;
    return 0;
  });

  saveProfilesToDisk();
  return { success: true, profiles: [...profilesCache] };
}

// ─────────────────────────────────────────────────────────────────────────────
// Profile Application
// ─────────────────────────────────────────────────────────────────────────────

function applyProfile(profileId, currentState = {}) {
  const profile = getProfileById(profileId);
  if (!profile) {
    return { success: false, error: 'Profile not found' };
  }

  // Calculate duration based on mode
  let durationSeconds = profile.seconds;
  let endsAt = null;

  if (profile.mode === 'clock' && profile.clock) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(profile.clock).trim());
    if (match) {
      const hours = Number(match[1]);
      const minutes = Number(match[2]);
      const now = new Date();
      const target = new Date(now);
      target.setHours(hours, minutes, 0, 0);
      if (target <= now) target.setDate(target.getDate() + 1);
      durationSeconds = Math.max(60, Math.round((target - now) / 1000));
      endsAt = target.toISOString();
    }
  }

  return {
    success: true,
    profile,
    timerOptions: {
      durationSeconds,
      action: profile.action,
      dryRun: profile.dryRun,
      forceShutdown: profile.forceShutdown,
      muteSystem: profile.muteSystem,
      gracePeriod: profile.gracePeriod,
      lastLightEnabled: profile.lastLightEnabled,
      lastLightSequence: profile.lastLightSequence,
      lastLightSound: profile.lastLightSound,
      endsAt
    },
    autoStart: profile.autoStart
  };
}


// Stamps lastUsedAt and persists to disk. Kept separate from applyProfile()
// (which stays pure/side-effect-free for unit testing) -- callers invoke
// this only after a successful apply.
function markProfileUsed(profileId) {
  const index = profilesCache.findIndex(p => p.id === profileId);
  if (index < 0) return null;

  profilesCache[index] = { ...profilesCache[index], lastUsedAt: new Date().toISOString() };
  saveProfilesToDisk();
  return profilesCache[index];
}

// ─────────────────────────────────────────────────────────────────────────────
// Profile Hints & Display
// ─────────────────────────────────────────────────────────────────────────────

function getProfileHint(profile) {
  if (!profile || typeof profile !== 'object') return '';

  const action = typeof profile.action === 'string' && profile.action ? profile.action : 'shutdown';
  const actionLabel = action.charAt(0).toUpperCase() + action.slice(1);

  switch (profile.mode) {
    case 'clock':
      return typeof profile.clock === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(profile.clock)
        ? `${actionLabel} at ${profile.clock}`
        : `${actionLabel} (clock)`;
    case 'calendar':
      if (profile.calendarEventTitle) {
        return `${actionLabel} - ${profile.calendarEventTitle}`;
      }
      if (profile.scheduledAt) {
        try {
          const dt = new Date(profile.scheduledAt);
          if (!Number.isNaN(dt.getTime())) {
            return `${actionLabel} at ${dt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
          }
        } catch {}
      }
      return `${actionLabel} (calendar)`;
    default: {
      const secs = Number(profile.seconds);
      const minutes = Number.isFinite(secs) && secs > 0 ? Math.ceil(secs / 60) : 30;
      return `${actionLabel} in ${minutes}m`;
    }
  }
}

function formatDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Import/Export
// ─────────────────────────────────────────────────────────────────────────────

function exportProfiles() {
  return JSON.stringify(profilesCache, null, 2);
}

function importProfiles(jsonString, { merge = false } = {}) {
  const previousCache = profilesCache;
  const previousMigrations = lastIdMigrations;
  try {
    const parsed = JSON.parse(jsonString);
    if (!Array.isArray(parsed)) {
      return { success: false, error: 'Invalid format: expected array' };
    }

    const normalized = normalizeAll(parsed);
    if (merge) {
      const merged = [...previousCache];
      for (const incoming of normalized) {
        const existingIndex = merged.findIndex(p => p.id === incoming.id);
        if (existingIndex >= 0) {
          merged[existingIndex] = incoming;
        } else {
          merged.push(incoming);
        }
      }
      profilesCache = merged;
    } else {
      profilesCache = normalized;
    }
    const saved = saveProfilesToDisk();
    if (!saved) {
      profilesCache = previousCache;
      lastIdMigrations = previousMigrations;
      return { success: false, error: 'Failed to save imported profiles' };
    }
    return { success: true, count: normalized.length, total: profilesCache.length };
  } catch (error) {
    profilesCache = previousCache;
    lastIdMigrations = previousMigrations;
    return { success: false, error: `Import failed: ${error.message}` };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Default Profiles
// ─────────────────────────────────────────────────────────────────────────────

function createDefaultProfiles() {
  const defaults = [
    {
      name: 'Movie Night',
      action: 'sleep',
      mode: 'duration',
      seconds: 7200, // 2 hours
      autoStart: false
    },
    {
      name: 'Quick Nap',
      action: 'sleep',
      mode: 'duration',
      seconds: 1800, // 30 min
      autoStart: false
    },
    {
      name: 'Work Focus',
      action: 'shutdown',
      mode: 'duration',
      seconds: 3600, // 1 hour
      forceShutdown: false,
      autoStart: false
    },
    {
      name: 'Hard Stop',
      action: 'shutdown',
      mode: 'duration',
      seconds: 900, // 15 min
      forceShutdown: true,
      autoStart: false
    }
  ];

  const results = [];
  for (const def of defaults) {
    // Only create if no profile with this name exists
    const exists = profilesCache.some(p => 
      p.name.toLowerCase() === def.name.toLowerCase()
    );
    if (!exists) {
      const result = createProfile(def);
      if (result.success) results.push(result.profile);
    }
  }

  return results;
}

// ─────────────────────────────────────────────────────────────────────────────
// Initialization
// ─────────────────────────────────────────────────────────────────────────────

function initialize() {
  loadProfilesFromDisk();
  // No starter My Modes (screen map, 2026-12-08): a new install already has
  // whole-house Modes and presets, and the four starters repeated them
  // ("Movie Night" twice). My Modes starts empty with a Save current plan
  // card. Upgraders keep the starters they have on disk, and a user who
  // deletes every My Mode no longer gets them back on the next launch.
  return profilesCache.length;
}

// ─────────────────────────────────────────────────────────────────────────────
// Exports
// ─────────────────────────────────────────────────────────────────────────────

module.exports = {
  // Initialization
  initialize,
  reload: loadProfilesFromDisk,
  
  // CRUD
  getAll: getAllProfiles,
  getById: getProfileById,
  create: createProfile,
  update: updateProfile,
  delete: deleteProfile,
  reorder: reorderProfiles,
  
  // Application
  apply: applyProfile,
  markUsed: markProfileUsed,
  
  // Utilities
  getHint: getProfileHint,
  formatDuration,
  PROFILE_ACCENT_PALETTE,
  normalize: normalizeProfile,
  getIdMigrations: () => lastIdMigrations.map(m => ({ ...m })),
  
  // Import/Export
  export: exportProfiles,
  import: importProfiles,
  
  // Defaults
  createDefaults: createDefaultProfiles,

  // Testing helpers
  _load: loadProfilesFromDisk,
  _reset: () => { profilesCache = []; },
  
  // Direct access (use with caution)
  get cache() { return [...profilesCache]; }
};
