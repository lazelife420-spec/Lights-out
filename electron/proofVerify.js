'use strict';

// Nightly proof: the parts anyone can check offline, with no Lights Out
// install and no network. Node's own crypto only.
//
// A night receipt is a JSON body, written as canonical JSON (sorted keys, no
// spaces). Its signature is a standard OpenSSH signature (SSHSIG, Ed25519,
// sha512), so `ssh-keygen -Y verify` checks the same bytes without any code
// from this project. Each body names the SHA-256 of the previous body, so a
// removed, reordered or edited night breaks the chain.
//
// What this proves, and what it does not, is stated in every body (LIMITS).

const crypto = require('node:crypto');

const RECEIPT_FORMAT = 'lights-out.night-receipt';
const BUNDLE_FORMAT = 'lights-out.night-proof';
const NAMESPACE = 'lights-out-night';
const SIGNER_PRINCIPAL = 'lights-out-night-proof';
const HASH_ALG = 'sha512';
const MAGIC = Buffer.from('SSHSIG');

const LIMITS = Object.freeze([
  'Signed on this PC with a key made on this PC. No company or service vouches for it.',
  'Proves these records were not changed or removed after sealing, by anyone without that key.',
  'Records what Lights Out saw and asked for. Windows power outcomes stay unverified.'
]);

function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite number in receipt');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (typeof value === 'object') {
    return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort()
      .map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  throw new TypeError('Unsupported value in receipt');
}

const bodyBytes = body => Buffer.from(canonical(body), 'utf8');
const sha256Hex = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const bodyHash = body => sha256Hex(bodyBytes(body));

// ── OpenSSH wire format ─────────────────────────────────────────────────────
function sshString(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'utf8');
  const len = Buffer.alloc(4); len.writeUInt32BE(b.length);
  return Buffer.concat([len, b]);
}
function reader(buf) {
  let off = 0;
  return {
    bytes(n) { if (off + n > buf.length) throw new Error('Truncated signature'); const out = buf.subarray(off, off + n); off += n; return out; },
    u32() { return this.bytes(4).readUInt32BE(0); },
    str() { return this.bytes(this.u32()); },
    done() { return off === buf.length; }
  };
}

function publicKeyBlob(rawPublicKey) {
  if (!Buffer.isBuffer(rawPublicKey) || rawPublicKey.length !== 32) throw new Error('Ed25519 public key must be 32 bytes');
  return Buffer.concat([sshString('ssh-ed25519'), sshString(rawPublicKey)]);
}
function rawFromBlob(blob) {
  const r = reader(blob);
  if (r.str().toString() !== 'ssh-ed25519') throw new Error('Only ssh-ed25519 keys are accepted');
  const raw = r.str();
  if (raw.length !== 32 || !r.done()) throw new Error('Malformed ssh-ed25519 key');
  return Buffer.from(raw);
}
// "ssh-ed25519 AAAA… comment", as in an allowed_signers or .pub file.
function sshPublicKeyLine(rawPublicKey) {
  return 'ssh-ed25519 ' + publicKeyBlob(rawPublicKey).toString('base64');
}
function parseSshPublicKey(line) {
  const m = /^\s*ssh-ed25519\s+([A-Za-z0-9+/=]+)/.exec(String(line || ''));
  if (!m) throw new Error('Expected an ssh-ed25519 public key');
  return rawFromBlob(Buffer.from(m[1], 'base64'));
}
// Same text `ssh-keygen -l` prints for the key.
function fingerprint(rawPublicKey) {
  return 'SHA256:' + crypto.createHash('sha256').update(publicKeyBlob(rawPublicKey)).digest('base64').replace(/=+$/, '');
}
function publicKeyObject(rawPublicKey) {
  return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: rawPublicKey.toString('base64url') }, format: 'jwk' });
}

function signedData(message, namespace) {
  const digest = crypto.createHash(HASH_ALG).update(message).digest();
  return Buffer.concat([MAGIC, sshString(namespace), sshString(''), sshString(HASH_ALG), sshString(digest)]);
}
function armor(blob) {
  const b64 = blob.toString('base64').match(/.{1,70}/g).join('\n');
  return `-----BEGIN SSH SIGNATURE-----\n${b64}\n-----END SSH SIGNATURE-----\n`;
}
function unarmor(text) {
  const m = /-----BEGIN SSH SIGNATURE-----([\s\S]*?)-----END SSH SIGNATURE-----/.exec(String(text || ''));
  if (!m) throw new Error('Not an SSH signature');
  return Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
}

function sshsigSign(message, privateKey, rawPublicKey, namespace = NAMESPACE) {
  const sig = crypto.sign(null, signedData(message, namespace), privateKey);
  const version = Buffer.alloc(4); version.writeUInt32BE(1);
  const blob = Buffer.concat([MAGIC, version, sshString(publicKeyBlob(rawPublicKey)), sshString(namespace),
    sshString(''), sshString(HASH_ALG), sshString(Buffer.concat([sshString('ssh-ed25519'), sshString(sig)]))]);
  return armor(blob);
}

// Returns { ok, rawPublicKey, reason }.
function sshsigVerify(message, armored, namespace = NAMESPACE) {
  try {
    const r = reader(unarmor(armored));
    if (!r.bytes(6).equals(MAGIC)) return { ok: false, reason: 'bad-magic' };
    if (r.u32() !== 1) return { ok: false, reason: 'bad-version' };
    const raw = rawFromBlob(r.str());
    if (r.str().toString() !== namespace) return { ok: false, reason: 'wrong-namespace' };
    r.str(); // reserved
    const hashAlg = r.str().toString();
    if (hashAlg !== HASH_ALG) return { ok: false, reason: 'unsupported-hash' };
    const sr = reader(r.str());
    if (sr.str().toString() !== 'ssh-ed25519') return { ok: false, reason: 'unsupported-signature' };
    const sig = sr.str();
    if (!r.done() || !sr.done()) return { ok: false, reason: 'trailing-bytes' };
    const ok = crypto.verify(null, signedData(message, namespace), publicKeyObject(raw), sig);
    return { ok, rawPublicKey: raw, reason: ok ? null : 'bad-signature' };
  } catch (error) {
    return { ok: false, reason: 'malformed-signature', detail: error.message };
  }
}

// ── Chain check ─────────────────────────────────────────────────────────────
// records: [{ body, signature }], oldest first. pin: optional fingerprint or
// ssh-ed25519 line the person wrote down; without it the bundle's own key is
// used and the result says it was not pinned.
function verifyRecords(records, { publicKey = null, pin = null } = {}) {
  const nights = [];
  let raw = null;
  try { raw = publicKey ? (Buffer.isBuffer(publicKey) ? publicKey : parseSshPublicKey(publicKey)) : null; }
  catch { return { ok: false, reason: 'bad-public-key', nights }; }
  let expectFp = raw ? fingerprint(raw) : null;
  let pinned = false;
  let pinFp = null;
  if (pin) {
    pinFp = String(pin).trim();
    if (pinFp.startsWith('ssh-ed25519')) { try { pinFp = fingerprint(parseSshPublicKey(pinFp)); } catch { return { ok: false, reason: 'bad-pin', nights }; } }
    if (expectFp && pinFp !== expectFp) return { ok: false, reason: 'pin-mismatch', nights };
    pinned = true;
  }
  let prevHash = null;
  let prevSeq = null;
  let firstSeq = null;
  let ok = true;
  for (const record of Array.isArray(records) ? records : []) {
    const body = record && record.body;
    const problems = [];
    if (!body || body.format !== RECEIPT_FORMAT || body.version !== 1) problems.push('unknown-format');
    let hash = null;
    try { hash = bodyHash(body); } catch { problems.push('not-canonical'); }
    const sig = hash ? sshsigVerify(bodyBytes(body), record.signature) : { ok: false, reason: 'not-canonical' };
    if (!sig.ok) problems.push(sig.reason);
    else {
      const fp = fingerprint(sig.rawPublicKey);
      if (pinFp && fp !== pinFp) problems.push('pin-mismatch');
      // Without a key named up front, the first night's key is the one every
      // later night must use.
      if (!expectFp) expectFp = fp;
      else if (fp !== expectFp) problems.push('other-key');
      if (body.keyFingerprint !== fp) problems.push('key-label-mismatch');
    }
    if (record.sha256 && hash && record.sha256 !== hash) problems.push('hash-label-mismatch');
    if (body && Number.isSafeInteger(body.seq)) {
      if (firstSeq === null) firstSeq = body.seq;
      if (prevSeq !== null && body.seq !== prevSeq + 1) problems.push('gap-in-sequence');
      if (prevSeq !== null && body.prev !== prevHash) problems.push('chain-broken');
      if (prevSeq === null && body.seq === 0 && body.prev !== null) problems.push('chain-broken');
      prevSeq = body.seq;
    } else problems.push('no-sequence');
    prevHash = hash;
    if (problems.length) ok = false;
    nights.push({ night: body && body.night, seq: body && body.seq, sha256: hash, ok: problems.length === 0, problems });
  }
  return {
    ok: ok && nights.length > 0,
    reason: nights.length ? (ok ? null : 'night-failed') : 'empty',
    count: nights.length,
    failed: nights.filter(n => !n.ok).length,
    // Older nights may have been pruned; the chain is checked from here on.
    startsAtSeq: firstSeq,
    pinned,
    fingerprint: expectFp,
    nights
  };
}

function verifyBundle(bundle, { pin = null } = {}) {
  if (!bundle || bundle.format !== BUNDLE_FORMAT || bundle.version !== 1) return { ok: false, reason: 'not-a-night-proof-bundle', nights: [] };
  return verifyRecords(bundle.receipts, { publicKey: bundle.publicKey, pin });
}

module.exports = {
  RECEIPT_FORMAT, BUNDLE_FORMAT, NAMESPACE, SIGNER_PRINCIPAL, LIMITS,
  canonical, bodyBytes, bodyHash, sha256Hex,
  publicKeyBlob, sshPublicKeyLine, parseSshPublicKey, fingerprint,
  sshsigSign, sshsigVerify, verifyRecords, verifyBundle
};
