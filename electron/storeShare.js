// Studio Store v1 (docs/STORE_V1.md): signed share files and catalogs.
//
// A share wraps one item: a classic face (clockFaces.js), a custom clock or
// timer face (faceCanvas.js), a timer preset (timerPresets.js), a light look
// (lightLooks.js) or a set of those,
// with its maker's Ed25519 public key and signature:
//
//   { lightsOutShare: 1, kind: 'face' | 'custom' | 'mode' | 'set' | 'light', item: {...},
//     signer: { publicKey: <base64url, 32 bytes>, name: '' },
//     signedAt: <ISO time>, signature: <base64url, 64 bytes> }
//
// The signature covers SIGNING_PREFIX + canonical JSON of every field but
// `signature`, with the item exactly as written in the file, so any change to
// any byte that matters breaks it. A share with a bad signature is refused.
// A plain face or timer file (no wrapper) still opens, marked unsigned.
//
// Pure Node (crypto only): no Electron, no file or network access. The same
// code runs in main, in the unit tests and in scripts/verify-share.js.

'use strict';

const crypto = require('crypto');
const clockFaces = require('./clockFaces');
const timerPresets = require('./timerPresets');
const lightLooks = require('./lightLooks');
const faceCanvas = require('./faceCanvas');

const SHARE_FORMAT_VERSION = 1;
const CATALOG_FORMAT_VERSION = 1;
const SIGNING_PREFIX = 'lights-out-share-v1\n';
// Classic faces and presets are tiny; custom faces may embed pictures.
const MAX_SHARE_BYTES = 900 * 1024;
const KIND_MAX_BYTES = Object.freeze({ face: 8 * 1024, mode: 8 * 1024, custom: 400 * 1024, set: 890 * 1024, light: 8 * 1024 });
const MAX_CATALOG_BYTES = 8 * 1024 * 1024;
const MAX_CATALOG_ITEMS = 200;
const MAX_DEPTH = 8;
// face: classic Clock Studio face. custom: layered clock or timer face.
// mode: timer preset (installs as a Mode). set: a matching bundle of those.
const KINDS = Object.freeze(['face', 'custom', 'mode', 'set', 'light']);
const KIND_LABELS = Object.freeze({ face: 'Classic face', custom: 'Custom face', mode: 'Timer preset', set: 'Set' });
const MARKERS = Object.freeze({ lightsOutFace: 'face', lightsOutCustomFace: 'custom', lightsOutTimer: 'mode', lightsOutSet: 'set', lightsOutLightLook: 'light' });
const SHARE_KEYS = Object.freeze(['lightsOutShare', 'kind', 'item', 'signer', 'signedAt', 'signature']);
const B64URL = /^[A-Za-z0-9_-]+$/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function depthOf(value, depth = 0) {
  if (depth > MAX_DEPTH) return depth;
  if (Array.isArray(value)) return value.reduce((max, v) => Math.max(max, depthOf(v, depth + 1)), depth + 1);
  if (isPlainObject(value)) return Object.values(value).reduce((max, v) => Math.max(max, depthOf(v, depth + 1)), depth + 1);
  return depth;
}

// Canonical JSON: object keys sorted, no whitespace. Only JSON values.
function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Cannot sign a non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  throw new Error(`Cannot sign a ${typeof value}`);
}

function signingBytes(share) {
  const body = {};
  for (const key of SHARE_KEYS) if (key !== 'signature' && Object.prototype.hasOwnProperty.call(share, key)) body[key] = share[key];
  return Buffer.from(SIGNING_PREFIX + canonical(body), 'utf8');
}

// Short, readable maker id: the first 64 bits of SHA-256(raw public key).
function fingerprint(publicKey) {
  if (typeof publicKey !== 'string' || !B64URL.test(publicKey)) return '';
  const raw = Buffer.from(publicKey, 'base64url');
  if (raw.length !== 32) return '';
  const hex = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16).toUpperCase();
  return hex.match(/.{4}/g).join('-');
}

function publicKeyObject(publicKey) {
  return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' });
}

// -- Keys ---------------------------------------------------------------------
// { publicKey: base64url raw, privateKeyPem }. Storage is the caller's job.
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKey: publicKey.export({ format: 'jwk' }).x,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' })
  };
}

function publicKeyFromPrivate(privateKeyPem) {
  return crypto.createPublicKey(crypto.createPrivateKey(privateKeyPem)).export({ format: 'jwk' }).x;
}

// -- Items --------------------------------------------------------------------
function validateSet(input) {
  if (!isPlainObject(input) || !Object.prototype.hasOwnProperty.call(input, 'lightsOutSet')) return { ok: false, error: 'NOT_A_SET' };
  if (!Number.isInteger(input.lightsOutSet) || input.lightsOutSet < 1) return { ok: false, error: 'BAD_VERSION' };
  const ignored = [];
  const head = timerPresets.validateTimer({ lightsOutTimer: 1, name: input.name, author: input.author, license: input.license });
  const set = { lightsOutSet: 1, name: head.timer.name === 'My timer' ? 'My set' : head.timer.name, author: head.timer.author, license: head.timer.license };
  for (const key of Object.keys(input)) {
    if (!['lightsOutSet', 'name', 'author', 'license', 'clock', 'timer', 'preset', 'light'].includes(key)) ignored.push({ path: key, reason: 'unknown field' });
  }
  for (const [key, want] of [['clock', 'clock'], ['timer', 'timer']]) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const r = faceCanvas.validateFace(input[key]);
    if (!r.ok || r.face.for !== want) { ignored.push({ path: key, reason: `not a custom ${want} face` }); continue; }
    set[key] = r.face;
    for (const i of r.ignored) ignored.push({ path: `${key}.${i.path}`, reason: i.reason });
  }
  if (Object.prototype.hasOwnProperty.call(input, 'preset')) {
    const r = timerPresets.validateTimer(input.preset);
    if (!r.ok) ignored.push({ path: 'preset', reason: 'not a timer preset' });
    else {
      set.preset = r.timer;
      for (const i of r.ignored) ignored.push({ path: `preset.${i.path}`, reason: i.reason });
    }
  }
  if (Object.prototype.hasOwnProperty.call(input, 'light')) {
    const r = lightLooks.validateLook(input.light);
    if (!r.ok) ignored.push({ path: 'light', reason: 'not a light look' });
    else {
      set.light = r.look;
      for (const i of r.ignored) ignored.push({ path: `light.${i.path}`, reason: i.reason });
    }
  }
  if (!set.clock && !set.timer && !set.preset && !set.light) return { ok: false, error: 'EMPTY_SET' };
  return { ok: true, item: set, ignored, newerVersion: input.lightsOutSet > 1 };
}

function validateItem(kind, item) {
  if (kind === 'custom') {
    const r = faceCanvas.validateFace(item);
    return r.ok ? { ok: true, item: r.face, ignored: r.ignored, newerVersion: r.newerVersion } : r;
  }
  if (kind === 'set') return validateSet(item);
  if (kind === 'face') {
    const r = clockFaces.validateFace(item);
    return r.ok ? { ok: true, item: r.face, ignored: r.ignored, newerVersion: r.newerVersion } : r;
  }
  if (kind === 'mode') {
    const r = timerPresets.validateTimer(item);
    return r.ok ? { ok: true, item: r.timer, ignored: r.ignored, newerVersion: r.newerVersion } : r;
  }
  if (kind === 'light') {
    const r = lightLooks.validateLook(item);
    return r.ok ? { ok: true, item: r.look, ignored: r.ignored, newerVersion: r.newerVersion } : r;
  }
  return { ok: false, error: 'UNKNOWN_KIND' };
}

// Stable id of an item's content (validated form), for "Installed" and dedupe.
function itemHash(kind, item) {
  const r = validateItem(kind, item);
  if (!r.ok) return '';
  return crypto.createHash('sha256').update(`${kind}\n${canonical(r.item)}`).digest('hex');
}

// Sign a validated item. `name` is the maker's display name (plain text).
function signShare({ kind, item, privateKeyPem, name = '', now = new Date() }) {
  const checked = validateItem(kind, item);
  if (!checked.ok) throw new Error(`Cannot sign: ${checked.error}`);
  const signerName = clockFaces.validateFace({ lightsOutFace: 1, author: name }).face.author;
  const share = {
    lightsOutShare: SHARE_FORMAT_VERSION,
    kind,
    item: checked.item,
    signer: { publicKey: publicKeyFromPrivate(privateKeyPem), name: signerName },
    signedAt: new Date(now).toISOString()
  };
  share.signature = crypto.sign(null, signingBytes(share), crypto.createPrivateKey(privateKeyPem)).toString('base64url');
  const size = Buffer.byteLength(JSON.stringify(share), 'utf8');
  if (size > KIND_MAX_BYTES[kind] + 1024) throw new Error(`Share is over ${Math.round(KIND_MAX_BYTES[kind] / 1024)} KB`);
  return share;
}

// Check one parsed share object. Returns
// { ok: true, kind, item, ignored, newerVersion, signed: true, signer: { publicKey, name, fingerprint }, signedAt, hash }
// or { ok: false, error }. Never throws.
function verifyShareObject(input) {
  if (!isPlainObject(input)) return { ok: false, error: 'NOT_AN_OBJECT' };
  if (depthOf(input) > MAX_DEPTH) return { ok: false, error: 'TOO_DEEP' };
  if (!Object.prototype.hasOwnProperty.call(input, 'lightsOutShare')) return { ok: false, error: 'NOT_A_SHARE' };
  const version = input.lightsOutShare;
  if (!Number.isInteger(version) || version < 1) return { ok: false, error: 'BAD_VERSION' };
  if (version > SHARE_FORMAT_VERSION) return { ok: false, error: 'NEWER_SHARE' };
  for (const key of Object.keys(input)) if (!SHARE_KEYS.includes(key)) return { ok: false, error: 'UNKNOWN_FIELD' };
  if (!KINDS.includes(input.kind)) return { ok: false, error: 'UNKNOWN_KIND' };
  const signer = input.signer;
  if (!isPlainObject(signer) || typeof signer.publicKey !== 'string' || Object.keys(signer).some(k => k !== 'publicKey' && k !== 'name')) {
    return { ok: false, error: 'BAD_SIGNER' };
  }
  const fp = fingerprint(signer.publicKey);
  if (!fp) return { ok: false, error: 'BAD_SIGNER' };
  if (typeof input.signedAt !== 'string' || !Number.isFinite(Date.parse(input.signedAt)) || input.signedAt.length > 40) {
    return { ok: false, error: 'BAD_DATE' };
  }
  if (typeof input.signature !== 'string' || !B64URL.test(input.signature) || Buffer.from(input.signature, 'base64url').length !== 64) {
    return { ok: false, error: 'BAD_SIGNATURE' };
  }
  let good = false;
  try {
    good = crypto.verify(null, signingBytes(input), publicKeyObject(signer.publicKey), Buffer.from(input.signature, 'base64url'));
  } catch {
    good = false;
  }
  if (!good) return { ok: false, error: 'BAD_SIGNATURE' };
  if (Buffer.byteLength(JSON.stringify(input.item === undefined ? null : input.item), 'utf8') > KIND_MAX_BYTES[input.kind]) return { ok: false, error: 'TOO_LARGE' };
  const checked = validateItem(input.kind, input.item);
  if (!checked.ok) return { ok: false, error: checked.error };
  const name = typeof signer.name === 'string' ? clockFaces.validateFace({ lightsOutFace: 1, author: signer.name }).face.author : '';
  return {
    ok: true,
    kind: input.kind,
    item: checked.item,
    ignored: checked.ignored,
    newerVersion: checked.newerVersion,
    signed: true,
    signer: { publicKey: signer.publicKey, name, fingerprint: fp },
    signedAt: input.signedAt,
    hash: itemHash(input.kind, checked.item)
  };
}

// Any of: a signed share, a plain face, a plain timer style.
function parseShareValue(value) {
  if (!isPlainObject(value)) return { ok: false, error: 'NOT_AN_OBJECT' };
  if (depthOf(value) > MAX_DEPTH) return { ok: false, error: 'TOO_DEEP' };
  if (Object.prototype.hasOwnProperty.call(value, 'lightsOutShare')) return verifyShareObject(value);
  for (const [marker, kind] of Object.entries(MARKERS)) {
    if (!Object.prototype.hasOwnProperty.call(value, marker)) continue;
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > KIND_MAX_BYTES[kind]) return { ok: false, error: 'TOO_LARGE' };
    const checked = validateItem(kind, value);
    if (!checked.ok) return { ok: false, error: checked.error };
    return { ok: true, kind, item: checked.item, ignored: checked.ignored, newerVersion: checked.newerVersion, signed: false, signer: null, signedAt: '', hash: itemHash(kind, checked.item) };
  }
  return { ok: false, error: 'NOT_A_SHARE' };
}

function parseShareText(text) {
  if (typeof text !== 'string') return { ok: false, error: 'NOT_TEXT' };
  if (Buffer.byteLength(text, 'utf8') > MAX_SHARE_BYTES) return { ok: false, error: 'TOO_LARGE' };
  let parsed;
  try { parsed = JSON.parse(text.replace(/^\ufeff/, '').trim()); } catch { return { ok: false, error: 'NOT_JSON' }; }
  return parseShareValue(parsed);
}

// -- Catalogs -----------------------------------------------------------------
// { lightsOutCatalog: 1, name, items: [share | face | timer] }. Bad items are
// skipped and counted, never repaired. `requireSigned` drops unsigned items
// (online catalogs); the built-in catalog may hold unsigned starters.
function parseCatalogText(text, { requireSigned = false, source = 'catalog' } = {}) {
  if (typeof text !== 'string') return { ok: false, error: 'NOT_TEXT' };
  if (Buffer.byteLength(text, 'utf8') > MAX_CATALOG_BYTES) return { ok: false, error: 'TOO_LARGE' };
  let parsed;
  try { parsed = JSON.parse(text.replace(/^\ufeff/, '')); } catch { return { ok: false, error: 'NOT_JSON' }; }
  if (!isPlainObject(parsed) || parsed.lightsOutCatalog !== CATALOG_FORMAT_VERSION || !Array.isArray(parsed.items)) {
    return { ok: false, error: 'NOT_A_CATALOG' };
  }
  const name = clockFaces.validateFace({ lightsOutFace: 1, name: typeof parsed.name === 'string' && parsed.name ? parsed.name : 'Catalog' }).face.name;
  const items = [];
  const seen = new Set();
  let skipped = 0;
  for (const raw of parsed.items.slice(0, MAX_CATALOG_ITEMS)) {
    const result = parseShareValue(raw);
    if (!result.ok || (requireSigned && !result.signed) || seen.has(result.hash)) { skipped++; continue; }
    seen.add(result.hash);
    items.push({ ...result, source, share: raw });
  }
  skipped += Math.max(0, parsed.items.length - MAX_CATALOG_ITEMS);
  return { ok: true, name, items, skipped };
}

function buildCatalog(name, shares) {
  return { lightsOutCatalog: CATALOG_FORMAT_VERSION, name, items: shares };
}

module.exports = {
  SHARE_FORMAT_VERSION,
  CATALOG_FORMAT_VERSION,
  SIGNING_PREFIX,
  MAX_SHARE_BYTES,
  MAX_CATALOG_BYTES,
  MAX_CATALOG_ITEMS,
  KIND_MAX_BYTES,
  KINDS,
  KIND_LABELS,
  canonical,
  fingerprint,
  generateKeyPair,
  publicKeyFromPrivate,
  validateItem,
  validateSet,
  itemHash,
  signShare,
  verifyShareObject,
  parseShareValue,
  parseShareText,
  parseCatalogText,
  buildCatalog
};
