// Shared validation + token helpers for LAN remote control (family + companion).
// Pure, dependency-light (Node core only) so it is unit-testable without Electron.

const crypto = require('crypto');

const ALLOWED_COMMANDS = ['start', 'pause', 'resume', 'snooze', 'cancel'];
// Remote control may only trigger these actions. Notably excludes 'logout',
// 'hibernate', and never permits a forced shutdown.
const ALLOWED_ACTIONS = ['shutdown', 'sleep', 'restart'];
const DURATION_MIN = 60;            // 1 minute
const DURATION_MAX = 24 * 60 * 60;  // 24 hours
const SNOOZE_MIN = 60;              // 1 minute
const SNOOZE_MAX = 60 * 60;         // 1 hour

function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

// ─────────────────────────────────────────────────────────────────────────────
// Pairing secrets (audit M2, 2026-12-08).
//
// The saved remote-control `token` is the MASTER secret. It never leaves this
// PC. Each use gets its own key derived with HMAC-SHA256, so a key that leaks
// from one use cannot be replayed against another, and regenerating the master
// rotates every key at once:
//   phoneKey  = HMAC(master, "lo-phone-v1")   handed to a phone once, at pairing
//   familyKey = HMAC(master, "lo-family-v1")  signs PC-to-PC family commands
// A paired phone never sends its key. It answers a fresh random challenge with
// HMAC(phoneKey, "lo-phone-auth-v1|" + nonce), so a captured handshake is
// useless and the key is not in any URL, request line or browser history.
// Keys are lowercase hex strings; HMAC keys are their UTF-8 bytes, so the
// phone page (plain JS, no WebCrypto over LAN HTTP) computes the same values.
// ─────────────────────────────────────────────────────────────────────────────

const PHONE_KEY_PURPOSE = 'lo-phone-v1';
const FAMILY_KEY_PURPOSE = 'lo-family-v1';
const PHONE_AUTH_CONTEXT = 'lo-phone-auth-v1';
const FAMILY_SIGN_CONTEXT = 'lo-family-cmd-v1';
const PHONE_KEY_PATTERN = /^[0-9a-f]{64}$/;
const LEGACY_TOKEN_PATTERN = /^[0-9a-f]{48}$/;
const CHALLENGE_NONCE_PATTERN = /^[0-9a-f]{64}$/;
const SHORT_CODE_ALPHABET = '0123456789ABCDEF';
const SHORT_CODE_LENGTH = 6;

function hmacHex(key, message) {
  return crypto.createHmac('sha256', Buffer.from(String(key), 'utf8')).update(Buffer.from(String(message), 'utf8')).digest('hex');
}

function derivePurposeKey(master, purpose) {
  if (typeof master !== 'string' || master.length === 0) return '';
  if (typeof purpose !== 'string' || purpose.length === 0) return '';
  return hmacHex(master, purpose);
}

function derivePhoneKey(master) {
  return derivePurposeKey(master, PHONE_KEY_PURPOSE);
}

function deriveFamilyKey(master) {
  return derivePurposeKey(master, FAMILY_KEY_PURPOSE);
}

function generateChallengeNonce() {
  return crypto.randomBytes(32).toString('hex');
}

function phoneAuthProof(phoneKey, nonce) {
  if (typeof phoneKey !== 'string' || !phoneKey) return '';
  if (typeof nonce !== 'string' || !nonce) return '';
  return hmacHex(phoneKey, `${PHONE_AUTH_CONTEXT}|${nonce}`);
}

function verifyPhoneAuthProof(phoneKey, nonce, proof) {
  if (typeof proof !== 'string' || !PHONE_KEY_PATTERN.test(proof)) return false;
  const expected = phoneAuthProof(phoneKey, nonce);
  return Boolean(expected) && tokensMatch(proof, expected);
}

// A fresh short pairing code: its own random value, never a slice of a
// long-term secret. Six uppercase hex characters, so the phone page and the
// desktop UI keep the format people already know.
function generateShortCode() {
  const bytes = crypto.randomBytes(SHORT_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < SHORT_CODE_LENGTH; i++) code += SHORT_CODE_ALPHABET[bytes[i] & 0x0f];
  return code;
}

function familySigningInput(timestamp, nonce, body) {
  return `${FAMILY_SIGN_CONTEXT}\n${timestamp}\n${nonce}\n${body}`;
}

// Signs one family command body. Returns the headers the server expects.
function signFamilyCommand(familyKey, body, { timestamp = Date.now(), nonce = crypto.randomBytes(16).toString('hex') } = {}) {
  if (typeof familyKey !== 'string' || !familyKey) throw new TypeError('familyKey required');
  const ts = String(Math.trunc(Number(timestamp)));
  return {
    'x-lightsout-timestamp': ts,
    'x-lightsout-nonce': nonce,
    'x-lightsout-signature': hmacHex(familyKey, familySigningInput(ts, nonce, String(body)))
  };
}

// Verifies a signed family command. `seenNonce(nonce)` returns true when the
// nonce was already used inside the freshness window. Returns { ok } or
// { ok: false, error } with a stable error code.
function verifyFamilyCommand(familyKey, headers, body, { now = Date.now(), maxSkewMs = 60000, seenNonce = () => false } = {}) {
  if (typeof familyKey !== 'string' || !familyKey) return { ok: false, error: 'not_configured' };
  const h = headers || {};
  const ts = String(h['x-lightsout-timestamp'] || '');
  const nonce = String(h['x-lightsout-nonce'] || '');
  const signature = String(h['x-lightsout-signature'] || '');
  if (!/^[0-9]{1,16}$/.test(ts) || !/^[0-9a-f]{16,64}$/.test(nonce) || !PHONE_KEY_PATTERN.test(signature)) {
    return { ok: false, error: 'unsigned' };
  }
  const expected = hmacHex(familyKey, familySigningInput(ts, nonce, String(body)));
  if (!tokensMatch(signature, expected)) return { ok: false, error: 'bad_signature' };
  if (Math.abs(Number(now) - Number(ts)) > maxSkewMs) return { ok: false, error: 'stale' };
  if (seenNonce(nonce)) return { ok: false, error: 'replay' };
  return { ok: true, nonce };
}

// Constant-time token comparison. Rejects empty/missing/type-mismatched tokens.
function tokensMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (provided.length === 0 || expected.length === 0) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// Validate + normalize an inbound remote command.
// Returns { ok: true, command } with a sanitized command, or { ok: false, error }.
function validateCommand(cmd) {
  if (!cmd || typeof cmd !== 'object') return { ok: false, error: 'malformed command' };
  const command = cmd.command;
  if (!ALLOWED_COMMANDS.includes(command)) return { ok: false, error: 'unknown command' };

  if (command === 'start') {
    const action = cmd.action || 'shutdown';
    if (!ALLOWED_ACTIONS.includes(action)) return { ok: false, error: 'action not allowed' };
    const duration = Number(cmd.durationSeconds);
    if (!Number.isInteger(duration) || duration < DURATION_MIN || duration > DURATION_MAX) {
      return { ok: false, error: 'duration out of bounds' };
    }
    // Remote control never forces a shutdown.
    return { ok: true, command: { command, action, durationSeconds: duration, forceShutdown: false } };
  }

  if (command === 'snooze') {
    const seconds = Number(cmd.seconds);
    if (!Number.isInteger(seconds) || seconds < SNOOZE_MIN || seconds > SNOOZE_MAX) {
      return { ok: false, error: 'snooze out of bounds' };
    }
    return { ok: true, command: { command, seconds } };
  }

  // pause / resume / cancel take no parameters.
  return { ok: true, command: { command } };
}

const REJECTION_REASONS = Object.freeze({
  INVALID_REQUEST_ID: 'invalid_request_id',
  REQUEST_ID_CONFLICT: 'request_id_conflict',
  INVALID_PAYLOAD: 'invalid_payload',
  UNSUPPORTED_ACTION: 'unsupported_action',
  NOT_AUTHENTICATED: 'not_authenticated',
  NOT_IDLE: 'not_idle',
  NO_ACTIVE_TIMER: 'no_active_timer',
  SNOOZE_REFUSED: 'snooze_refused',
  ALREADY_PAUSED: 'already_paused',
  ALREADY_RUNNING: 'already_running',
  MODE_UNKNOWN: 'mode_unknown',
  MODE_UNAVAILABLE: 'mode_unavailable',
  RITUAL_ACTIVE: 'ritual_active',
  STALE_STATE: 'stale_state',
  IDEMPOTENCY_CAPACITY: 'idempotency_capacity',
  UPGRADE_REQUIRED: 'upgrade_required',
  UNSUPPORTED_PROTOCOL_VERSION: 'unsupported_protocol_version',
  INVALID_PROTOCOL_VERSION: 'invalid_protocol_version',
  INTERNAL_ERROR: 'internal_error'
});

const ACK_STATUSES = Object.freeze({
  ACCEPTED: 'accepted',
  COMPLETED: 'completed',
  REJECTED: 'rejected'
});

const COMPANION_ACTIONS = ['start', 'startNightMode', 'getNightModes', 'pause', 'resume', 'togglePause', 'snooze', 'cancel'];
const MUTATING_COMPANION_ACTIONS = ['start', 'startNightMode', 'pause', 'resume', 'togglePause', 'snooze', 'cancel'];
// Explicit pause/resume remain disabled by default in C3-A until C3-B wires main-process handlers.
const DEFAULT_V3_ENABLED_ACTIONS = ['start', 'startNightMode', 'getNightModes', 'togglePause', 'snooze', 'cancel'];

const REQUEST_ID_REGEX = /^[a-zA-Z0-9_-]{16,64}$/;

function createRequestId(cryptoSource = (typeof globalThis !== 'undefined' ? globalThis.crypto : undefined)) {
  if (typeof cryptoSource?.randomUUID === 'function') {
    return cryptoSource.randomUUID().toLowerCase();
  }
  if (typeof cryptoSource?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoSource.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // RFC 4122 Version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 Variant 10xx
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toLowerCase();
  }
  if (cryptoSource === undefined && typeof crypto !== 'undefined' && typeof crypto.randomBytes === 'function') {
    const bytes = crypto.randomBytes(16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toLowerCase();
  }
  throw new Error('No secure crypto source available');
}

function createCommandAck({ requestId, action, status, duplicate = false, reason = null, stateRevision = null }) {
  if (typeof requestId !== 'string' || !REQUEST_ID_REGEX.test(requestId)) {
    throw new TypeError('Invalid requestId for commandAck');
  }
  if (typeof action !== 'string' || !COMPANION_ACTIONS.includes(action)) {
    throw new TypeError('Invalid action for commandAck');
  }
  if (!Object.values(ACK_STATUSES).includes(status)) {
    throw new TypeError('Invalid status for commandAck');
  }

  const isDup = Boolean(duplicate);

  let finalReason = null;
  if (status === ACK_STATUSES.REJECTED) {
    if (typeof reason !== 'string' || !Object.values(REJECTION_REASONS).includes(reason)) {
      throw new TypeError('Rejected commandAck requires valid rejection reason');
    }
    finalReason = reason;
  } else {
    if (reason !== null && reason !== undefined) {
      throw new TypeError('Accepted or completed commandAck must have null reason');
    }
  }

  let finalRevision = null;
  if (stateRevision !== null && stateRevision !== undefined) {
    if (typeof stateRevision !== 'number' || !Number.isInteger(stateRevision) || stateRevision < 0) {
      throw new TypeError('stateRevision must be a non-negative integer or null');
    }
    finalRevision = stateRevision;
  }

  return {
    type: 'commandAck',
    protocolVersion: 3,
    requestId,
    action,
    status,
    duplicate: isDup,
    reason: finalReason,
    stateRevision: finalRevision
  };
}

function canonicalize(obj, seen = new WeakSet()) {
  if (obj === null || typeof obj !== 'object') {
    if (typeof obj === 'function' || typeof obj === 'symbol') {
      return undefined;
    }
    return obj;
  }
  if (seen.has(obj)) {
    throw new TypeError('Cyclic object cannot be canonicalized');
  }
  seen.add(obj);

  if (Array.isArray(obj)) {
    const res = obj.map(item => canonicalize(item, seen));
    seen.delete(obj);
    return res;
  }

  const sortedKeys = Object.keys(obj).sort();
  const res = {};
  for (const key of sortedKeys) {
    if (key === 'requestId' || key === 'protocolVersion') continue;
    const val = canonicalize(obj[key], seen);
    if (val !== undefined) {
      Object.defineProperty(res, key, {
        value: val,
        enumerable: true,
        configurable: true,
        writable: true
      });
    }
  }
  seen.delete(obj);
  return res;
}

function canonicalStringify(validatedPayload) {
  return JSON.stringify(canonicalize(validatedPayload));
}

// Legacy shipping companion validator (preserves current shipped unversioned behavior without requiring protocolVersion/requestId).
const LEGACY_COMPANION_ACTIONS = ['start', 'startNightMode', 'getNightModes', 'togglePause', 'snooze', 'cancel'];

function validateCompanionMessage(msg) {
  if (!msg || typeof msg !== 'object') return { ok: false, error: 'malformed message' };
  const action = msg.action;
  if (!LEGACY_COMPANION_ACTIONS.includes(action)) return { ok: false, error: 'unknown action' };

  if (action === 'start') {
    const timerAction = msg.timerAction || 'shutdown';
    if (!ALLOWED_ACTIONS.includes(timerAction)) return { ok: false, error: 'action not allowed' };
    const duration = Number(msg.durationSeconds);
    if (!Number.isInteger(duration) || duration < DURATION_MIN || duration > DURATION_MAX) {
      return { ok: false, error: 'duration out of bounds' };
    }
    return { ok: true, message: { action, timerAction, durationSeconds: duration } };
  }

  if (action === 'startNightMode') {
    const nightModeId = msg.nightModeId;
    if (typeof nightModeId !== 'string' || nightModeId.length === 0) {
      return { ok: false, error: 'missing or invalid nightModeId' };
    }
    // Canonical resolution happens on the desktop. The phone may not smuggle
    // timer options, Dry Run, force flags, or a ritual origin.
    return { ok: true, message: { action, nightModeId } };
  }

  if (action === 'getNightModes') {
    return { ok: true, message: { action } };
  }

  if (action === 'snooze') {
    const seconds = Number(msg.seconds);
    if (!Number.isInteger(seconds) || seconds < SNOOZE_MIN || seconds > SNOOZE_MAX) {
      return { ok: false, error: 'snooze out of bounds' };
    }
    return { ok: true, message: { action, seconds } };
  }

  // togglePause / cancel take no parameters.
  return { ok: true, message: { action } };
}

// Strict Protocol V3 Companion Validator (additive C3-A primitive for opt-in C3-B server dispatch).
function validateCompanionV3Message(raw, options = {}) {
  const enabledActions = Array.isArray(options.enabledActions) ? options.enabledActions : DEFAULT_V3_ENABLED_ACTIONS;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, command: null, canonicalPayload: null, error: 'malformed payload', reason: REJECTION_REASONS.INVALID_PAYLOAD };
  }

  const action = raw.action;
  if (typeof action !== 'string' || !COMPANION_ACTIONS.includes(action)) {
    return { ok: false, command: null, canonicalPayload: null, error: 'unknown action', reason: REJECTION_REASONS.UNSUPPORTED_ACTION };
  }

  if (!enabledActions.includes(action)) {
    return { ok: false, command: null, canonicalPayload: null, error: 'action disabled in current configuration', reason: REJECTION_REASONS.UNSUPPORTED_ACTION };
  }

  // Read-only query: getNightModes (protocolVersion is optional, but validated if present)
  if (action === 'getNightModes') {
    const pv = raw.protocolVersion;
    if (pv !== undefined && pv !== null) {
      if (typeof pv !== 'number' || !Number.isInteger(pv)) {
        return { ok: false, command: null, canonicalPayload: null, error: 'invalid protocol version type', reason: REJECTION_REASONS.INVALID_PROTOCOL_VERSION };
      }
      if (pv < 3) {
        return { ok: false, command: null, canonicalPayload: null, error: 'upgrade required', reason: REJECTION_REASONS.UPGRADE_REQUIRED };
      }
      if (pv > 3) {
        return { ok: false, command: null, canonicalPayload: null, error: 'unsupported protocol version', reason: REJECTION_REASONS.UNSUPPORTED_PROTOCOL_VERSION };
      }
    }
    let correlationId = null;
    if (raw.correlationId !== undefined && raw.correlationId !== null) {
      if (typeof raw.correlationId === 'string' && raw.correlationId.length > 0 && raw.correlationId.length <= 64) {
        correlationId = raw.correlationId;
      }
    }
    const command = { action: 'getNightModes', correlationId };
    const canonicalPayload = canonicalize(command);
    return { ok: true, command, canonicalPayload, error: null, reason: null };
  }

  // Mutating V3 commands check protocolVersion and requestId
  const pv = raw.protocolVersion;
  if (pv === undefined || pv === null) {
    return { ok: false, command: null, canonicalPayload: null, error: 'missing protocol version', reason: REJECTION_REASONS.UPGRADE_REQUIRED };
  }
  if (typeof pv !== 'number' || !Number.isInteger(pv)) {
    return { ok: false, command: null, canonicalPayload: null, error: 'invalid protocol version type', reason: REJECTION_REASONS.INVALID_PROTOCOL_VERSION };
  }
  if (pv < 3) {
    return { ok: false, command: null, canonicalPayload: null, error: 'upgrade required', reason: REJECTION_REASONS.UPGRADE_REQUIRED };
  }
  if (pv > 3) {
    return { ok: false, command: null, canonicalPayload: null, error: 'unsupported protocol version', reason: REJECTION_REASONS.UNSUPPORTED_PROTOCOL_VERSION };
  }

  const requestId = raw.requestId;
  if (typeof requestId !== 'string' || !REQUEST_ID_REGEX.test(requestId)) {
    return { ok: false, command: null, canonicalPayload: null, error: 'invalid request id', reason: REJECTION_REASONS.INVALID_REQUEST_ID };
  }

  let command = null;
  let canonicalPayload = null;

  if (action === 'start') {
    const timerAction = (raw.timerAction === undefined || raw.timerAction === null) ? 'shutdown' : raw.timerAction;
    if (typeof timerAction !== 'string' || !ALLOWED_ACTIONS.includes(timerAction)) {
      return { ok: false, command: null, canonicalPayload: null, error: 'action not allowed', reason: REJECTION_REASONS.INVALID_PAYLOAD };
    }
    const duration = raw.durationSeconds;
    if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < DURATION_MIN || duration > DURATION_MAX) {
      return { ok: false, command: null, canonicalPayload: null, error: 'duration out of bounds', reason: REJECTION_REASONS.INVALID_PAYLOAD };
    }
    command = { protocolVersion: 3, requestId, action, timerAction, durationSeconds: duration };
    canonicalPayload = canonicalize({ action, timerAction, durationSeconds: duration });
    return { ok: true, command, canonicalPayload, error: null, reason: null };
  }

  if (action === 'startNightMode') {
    const nightModeId = raw.nightModeId;
    if (typeof nightModeId !== 'string' || nightModeId.length === 0) {
      return { ok: false, command: null, canonicalPayload: null, error: 'missing or invalid nightModeId', reason: REJECTION_REASONS.INVALID_PAYLOAD };
    }
    command = { protocolVersion: 3, requestId, action, nightModeId };
    canonicalPayload = canonicalize({ action, nightModeId });
    return { ok: true, command, canonicalPayload, error: null, reason: null };
  }

  if (action === 'snooze') {
    const seconds = raw.seconds;
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < SNOOZE_MIN || seconds > SNOOZE_MAX) {
      return { ok: false, command: null, canonicalPayload: null, error: 'snooze out of bounds', reason: REJECTION_REASONS.INVALID_PAYLOAD };
    }
    command = { protocolVersion: 3, requestId, action, seconds };
    canonicalPayload = canonicalize({ action, seconds });
    return { ok: true, command, canonicalPayload, error: null, reason: null };
  }

  // pause / resume / togglePause / cancel
  command = { protocolVersion: 3, requestId, action };
  canonicalPayload = canonicalize({ action });
  return { ok: true, command, canonicalPayload, error: null, reason: null };
}

module.exports = {
  ALLOWED_COMMANDS,
  ALLOWED_ACTIONS,
  COMPANION_ACTIONS,
  MUTATING_COMPANION_ACTIONS,
  DEFAULT_V3_ENABLED_ACTIONS,
  REQUEST_ID_REGEX,
  DURATION_MIN,
  DURATION_MAX,
  SNOOZE_MIN,
  SNOOZE_MAX,
  REJECTION_REASONS,
  ACK_STATUSES,
  createRequestId,
  createCommandAck,
  canonicalize,
  canonicalStringify,
  generateToken,
  tokensMatch,
  PHONE_KEY_PURPOSE,
  FAMILY_KEY_PURPOSE,
  PHONE_AUTH_CONTEXT,
  FAMILY_SIGN_CONTEXT,
  PHONE_KEY_PATTERN,
  LEGACY_TOKEN_PATTERN,
  CHALLENGE_NONCE_PATTERN,
  hmacHex,
  derivePurposeKey,
  derivePhoneKey,
  deriveFamilyKey,
  generateChallengeNonce,
  phoneAuthProof,
  verifyPhoneAuthProof,
  generateShortCode,
  signFamilyCommand,
  verifyFamilyCommand,
  validateCommand,
  validateCompanionMessage,
  validateCompanionV3Message
};
