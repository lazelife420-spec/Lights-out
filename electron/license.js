'use strict';

// Lights Out Pro license keys, checked offline.
//
// A key is a purchase receipt signed by the owner's own Ed25519 key. The app
// checks the signature against the public keys pinned in
// license/public-keys.json. There is no activation server, no account and no
// phone-home: a key works on every PC and phone the buyer owns, with the
// network off, forever. Keys that leak can be listed by id in
// license/revoked.json, which ships with updates.
//
// Format:  LO1-<base64url(payload JSON)>.<base64url(Ed25519 signature)>
// Payload: { v: 1, id, ed: 'pro', iat: 'YYYY-MM-DD', to? }
//   id   random key id (hex), used for revocation
//   ed   edition; only 'pro' today
//   iat  issue date (informational; keys never expire)
//   to   optional buyer label chosen by the buyer (never an email by default)
//
// The source is MIT licensed, so this check is an honest receipt, not DRM:
// anyone may build the app without it. See docs/PRICING.md.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PREFIX = 'LO1-';
const EDITIONS = new Set(['pro']);
const MAX_KEY_LENGTH = 1024;

function b64urlDecode(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  return Buffer.from(text, 'base64url');
}

function canonicalPayload(payload) {
  const out = { v: payload.v, id: payload.id, ed: payload.ed, iat: payload.iat };
  if (payload.to !== undefined) out.to = payload.to;
  return Buffer.from(JSON.stringify(out), 'utf8');
}

function normalizeKeyText(text) {
  return String(text || '').replace(/\s+/g, '');
}

function loadPinnedKeys(dir = path.join(__dirname, 'license')) {
  const readJson = (name, fallback) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { return fallback; }
  };
  const publicKeys = readJson('public-keys.json', []);
  const revoked = readJson('revoked.json', []);
  return {
    publicKeys: Array.isArray(publicKeys) ? publicKeys.filter(k => typeof k === 'string' && k.trim()) : [],
    revoked: Array.isArray(revoked) ? revoked.filter(id => typeof id === 'string') : [],
  };
}

function toPublicKey(entry) {
  try {
    return crypto.createPublicKey(entry.includes('BEGIN') ? entry : { key: Buffer.from(entry, 'base64'), format: 'der', type: 'spki' });
  } catch {
    return null;
  }
}

function validPayload(payload) {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    && payload.v === 1
    && typeof payload.id === 'string' && /^[0-9a-f]{16,64}$/.test(payload.id)
    && EDITIONS.has(payload.ed)
    && typeof payload.iat === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.iat)
    && (payload.to === undefined || (typeof payload.to === 'string' && payload.to.length <= 80));
}

// Returns { ok: true, edition, id, issued, to } or { ok: false, reason }.
// Reasons: not-configured, malformed, bad-signature, revoked.
function verifyLicenseKey(keyText, options = {}) {
  const pins = options.publicKeys ? { publicKeys: options.publicKeys, revoked: options.revoked || [] } : loadPinnedKeys(options.dir);
  const publicKeys = pins.publicKeys.map(toPublicKey).filter(Boolean);
  if (!publicKeys.length) return { ok: false, reason: 'not-configured' };

  const text = normalizeKeyText(keyText);
  if (!text.startsWith(PREFIX) || text.length > MAX_KEY_LENGTH) return { ok: false, reason: 'malformed' };
  const parts = text.slice(PREFIX.length).split('.');
  if (parts.length !== 2) return { ok: false, reason: 'malformed' };
  const body = b64urlDecode(parts[0]);
  const signature = b64urlDecode(parts[1]);
  if (!body || !signature || signature.length !== 64) return { ok: false, reason: 'malformed' };

  let payload;
  try { payload = JSON.parse(body.toString('utf8')); } catch { return { ok: false, reason: 'malformed' }; }
  if (!validPayload(payload)) return { ok: false, reason: 'malformed' };
  // Only the canonical encoding is accepted, so one purchase has one key text.
  if (!canonicalPayload(payload).equals(body)) return { ok: false, reason: 'malformed' };

  const signed = publicKeys.some(key => {
    try { return crypto.verify(null, body, key, signature); } catch { return false; }
  });
  if (!signed) return { ok: false, reason: 'bad-signature' };
  if (pins.revoked.includes(payload.id)) return { ok: false, reason: 'revoked' };
  return { ok: true, edition: payload.ed, id: payload.id, issued: payload.iat, to: payload.to || '' };
}

// Owner-side: sign a key with the private key (a KeyObject or PEM text).
// Used by scripts/issue-license.js on the owner's PC only.
function issueLicenseKey(privateKey, { id = crypto.randomBytes(12).toString('hex'), ed = 'pro', iat = new Date().toISOString().slice(0, 10), to } = {}) {
  const payload = { v: 1, id, ed, iat };
  if (to) payload.to = String(to).slice(0, 80);
  if (!validPayload(payload)) throw new Error('Invalid license payload');
  const body = canonicalPayload(payload);
  const key = typeof privateKey === 'string' ? crypto.createPrivateKey(privateKey) : privateKey;
  const signature = crypto.sign(null, body, key);
  return PREFIX + body.toString('base64url') + '.' + signature.toString('base64url');
}

function publicKeyEntry(publicKey) {
  return publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
}

module.exports = { verifyLicenseKey, issueLicenseKey, loadPinnedKeys, publicKeyEntry, PREFIX };
