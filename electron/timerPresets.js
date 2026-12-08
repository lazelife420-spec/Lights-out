// Timer styles: the validated, shareable timer preset file (Studio Store v1,
// docs/STORE_V1.md).
//
// A timer style describes a Mode someone can install: its name, icon, colour,
// length, ending, warning minutes, ring look and sound. Like clockFaces.js,
// this module is the single gate a style passes through: only the keys listed
// here, only the values listed here, a fresh plain object out. It holds no
// images, fonts, URLs, scripts or file paths.
//
// Installing a style never grants more than the user could pick by hand, and
// never less safety: toProfile() always sets autoStart, forceShutdown and
// muteSystem to false, whatever the file says. A style cannot start a timer.

'use strict';

const TIMER_FORMAT_VERSION = 1;
const MAX_TEXT_LENGTH = 60;
const MAX_DESCRIPTION_LENGTH = 140;
const MAX_ICON_CODE_POINTS = 4;

const ENDINGS = Object.freeze(['none', 'sleep', 'lock', 'logout', 'hibernate', 'restart', 'shutdown']);
const LENGTH_MODES = Object.freeze(['duration', 'clock']);
const RING_STYLES = Object.freeze(['', 'glow', 'neon', 'midnight', 'solid', 'minimal']);
const SOUNDS = Object.freeze(['', 'off', 'rain', 'whitenoise', 'brownnoise', 'crickets', 'ocean']);
const LICENSES = Object.freeze(['', 'CC0', 'CC BY 4.0', 'All rights reserved']);
// The Mode colours profiles.js accepts (PROFILE_ACCENT_PALETTE).
const COLORS = Object.freeze(['#5b8cff', '#a855f7', '#22d3ee', '#34d399', '#f59e0b', '#fb7185']);

const MINUTES_MIN = 1;
const MINUTES_MAX = 24 * 60;
const WARNING_MIN = 0;
const WARNING_MAX = 15;

// '' for ring and sound means "whatever Appearance is set to".
const DEFAULT_TIMER = Object.freeze({
  lightsOutTimer: TIMER_FORMAT_VERSION,
  name: 'My timer',
  author: '',
  license: '',
  description: '',
  icon: '',
  color: '#5b8cff',
  length: Object.freeze({ mode: 'duration', minutes: 30, at: '23:30' }),
  ending: 'none',
  warningMinutes: 2,
  ring: '',
  sound: ''
});

const TOP_KEYS = Object.freeze(Object.keys(DEFAULT_TIMER));
const LENGTH_KEYS = Object.freeze(Object.keys(DEFAULT_TIMER.length));

// Plain words for the ending, shown before Install.
const ENDING_LABELS = Object.freeze({
  none: 'No PC action (timer only)',
  sleep: 'Sleep this PC',
  lock: 'Lock this PC',
  logout: 'Sign out of Windows',
  hibernate: 'Hibernate this PC',
  restart: 'Restart this PC',
  shutdown: 'Shut down this PC'
});

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

const STRIP = /[\u0000-\u001f\u007f-\u009f\u200b-\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const collapsed = value.replace(STRIP, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(collapsed).slice(0, max).join('');
}

// An icon is a short emoji or a letter or two. Spaces and controls go; the
// zero-width joiner (U+200D) stays so joined emoji survive.
function cleanIcon(value) {
  if (typeof value !== 'string') return null;
  const stripped = value.replace(STRIP, '').replace(/\s+/g, '');
  return Array.from(stripped).slice(0, MAX_ICON_CODE_POINTS).join('');
}

function cleanTime(value) {
  if (typeof value !== 'string') return null;
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(value);
  return m ? `${m[1]}:${m[2]}` : null;
}

function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

// Validate a parsed timer style. Returns { ok: true, timer, ignored,
// newerVersion } or { ok: false, error }. Never throws.
function validateTimer(input) {
  if (!isPlainObject(input)) return { ok: false, error: 'NOT_AN_OBJECT' };
  if (!has(input, 'lightsOutTimer')) return { ok: false, error: 'NOT_A_TIMER' };
  const version = input.lightsOutTimer;
  if (!Number.isInteger(version) || version < 1) return { ok: false, error: 'BAD_VERSION' };

  const ignored = [];
  const skip = (path, reason) => { ignored.push({ path, reason }); };
  const timer = { ...DEFAULT_TIMER, length: { ...DEFAULT_TIMER.length } };

  for (const key of Object.keys(input)) {
    if (!TOP_KEYS.includes(key)) skip(key, 'unknown field');
  }

  for (const [key, max] of [['name', MAX_TEXT_LENGTH], ['author', MAX_TEXT_LENGTH], ['description', MAX_DESCRIPTION_LENGTH]]) {
    if (!has(input, key)) continue;
    const text = cleanText(input[key], max);
    if (text === null) skip(key, `expected text, got ${describe(input[key])}`);
    else if (key === 'name' && !text) skip(key, 'empty name');
    else timer[key] = text;
  }

  if (has(input, 'icon')) {
    const icon = cleanIcon(input.icon);
    if (icon === null) skip('icon', `expected text, got ${describe(input.icon)}`);
    else timer.icon = icon;
  }

  const pickEnum = (key, allowed) => {
    if (!has(input, key)) return;
    const value = typeof input[key] === 'string' ? input[key].toLowerCase() : input[key];
    const match = allowed.find(item => item.toLowerCase() === value);
    if (typeof value === 'string' && match !== undefined) timer[key] = match;
    else skip(key, 'not one of the allowed values');
  };
  pickEnum('license', LICENSES);
  pickEnum('color', COLORS);
  pickEnum('ending', ENDINGS);
  pickEnum('ring', RING_STYLES);
  pickEnum('sound', SOUNDS);

  if (has(input, 'length')) {
    const length = input.length;
    if (!isPlainObject(length)) {
      skip('length', `expected an object, got ${describe(length)}`);
    } else {
      for (const key of Object.keys(length)) {
        if (!LENGTH_KEYS.includes(key)) skip(`length.${key}`, 'unknown field');
      }
      if (has(length, 'mode')) {
        if (LENGTH_MODES.includes(length.mode)) timer.length.mode = length.mode;
        else skip('length.mode', 'not one of the allowed values');
      }
      if (has(length, 'minutes')) {
        const minutes = length.minutes;
        if (typeof minutes !== 'number' || !Number.isFinite(minutes)) {
          skip('length.minutes', 'expected a number');
        } else {
          const clamped = Math.min(MINUTES_MAX, Math.max(MINUTES_MIN, Math.round(minutes)));
          if (clamped !== minutes) skip('length.minutes', `out of range, used ${clamped}`);
          timer.length.minutes = clamped;
        }
      }
      if (has(length, 'at')) {
        const at = cleanTime(length.at);
        if (at === null) skip('length.at', 'expected HH:MM (24-hour)');
        else timer.length.at = at;
      }
    }
  }

  if (has(input, 'warningMinutes')) {
    const warning = input.warningMinutes;
    if (typeof warning !== 'number' || !Number.isFinite(warning)) {
      skip('warningMinutes', 'expected a number');
    } else {
      const clamped = Math.min(WARNING_MAX, Math.max(WARNING_MIN, Math.round(warning)));
      if (clamped !== warning) skip('warningMinutes', `out of range, used ${clamped}`);
      timer.warningMinutes = clamped;
    }
  }

  return { ok: true, timer, ignored, newerVersion: version > TIMER_FORMAT_VERSION };
}

// The Mode (profiles.js shape) a style installs as. The safety fields are
// fixed here, never read from the file.
function toProfile(input) {
  const result = validateTimer(input);
  if (!result.ok) return null;
  const t = result.timer;
  const byline = t.author ? `by ${t.author}` : '';
  const notes = [t.description, byline].filter(Boolean).join(' · ');
  return {
    name: Array.from(t.name).slice(0, 32).join(''),
    kind: 'timer',
    avatar: t.icon,
    accent: t.color,
    action: t.ending,
    mode: t.length.mode,
    seconds: t.length.minutes * 60,
    clock: t.length.at,
    notes,
    gracePeriod: t.warningMinutes,
    ringStyle: t.ring,
    soundscape: t.sound,
    autoStart: false,
    forceShutdown: false,
    muteSystem: false,
    dryRun: false,
    pinned: false
  };
}

// A saved Mode back to a style (Timers tab: "start from my Mode").
function fromProfile(profile) {
  if (!isPlainObject(profile)) return validateTimer({ lightsOutTimer: TIMER_FORMAT_VERSION }).timer;
  const minutes = Math.round((Number(profile.seconds) || 1800) / 60);
  const raw = {
    lightsOutTimer: TIMER_FORMAT_VERSION,
    name: profile.name,
    description: typeof profile.notes === 'string' ? profile.notes : '',
    icon: typeof profile.avatar === 'string' ? profile.avatar : '',
    length: { mode: profile.mode === 'clock' ? 'clock' : 'duration', minutes, at: profile.clock },
    ending: profile.action,
    warningMinutes: Number(profile.gracePeriod),
    ring: profile.ringStyle || '',
    sound: profile.soundscape || ''
  };
  if (COLORS.includes(profile.accent)) raw.color = profile.accent;
  const result = validateTimer(raw);
  return result.ok ? result.timer : validateTimer({ lightsOutTimer: TIMER_FORMAT_VERSION }).timer;
}

function describeEnding(ending) {
  return ENDING_LABELS[ending] || ENDING_LABELS.none;
}

module.exports = {
  TIMER_FORMAT_VERSION,
  MAX_TEXT_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  ENDINGS,
  ENDING_LABELS,
  LENGTH_MODES,
  RING_STYLES,
  SOUNDS,
  LICENSES,
  COLORS,
  DEFAULT_TIMER,
  MINUTES_MIN,
  MINUTES_MAX,
  WARNING_MAX,
  validateTimer,
  toProfile,
  fromProfile,
  describeEnding
};
