'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { verifyLicenseKey, issueLicenseKey, publicKeyEntry, loadPinnedKeys } = require('../license');

const pair = crypto.generateKeyPairSync('ed25519');
const pub = publicKeyEntry(pair.publicKey);
const other = crypto.generateKeyPairSync('ed25519');

test('a key signed by a pinned key verifies offline', () => {
  const key = issueLicenseKey(pair.privateKey, { id: 'a1b2c3d4e5f60718', iat: '2026-12-08', to: 'Founder 1' });
  assert.match(key, /^LO1-[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(verifyLicenseKey(key, { publicKeys: [pub] }),
    { ok: true, edition: 'pro', id: 'a1b2c3d4e5f60718', issued: '2026-12-08', to: 'Founder 1' });
});

test('pasted keys with spaces or line breaks still verify', () => {
  const key = issueLicenseKey(pair.privateKey);
  const messy = ' ' + key.slice(0, 20) + '\n' + key.slice(20) + '  ';
  assert.equal(verifyLicenseKey(messy, { publicKeys: [pub] }).ok, true);
});

test('no pinned key means not configured, never unlocked', () => {
  const key = issueLicenseKey(pair.privateKey);
  assert.deepEqual(verifyLicenseKey(key, { publicKeys: [] }), { ok: false, reason: 'not-configured' });
  assert.deepEqual(verifyLicenseKey(key, { publicKeys: ['not a key'] }), { ok: false, reason: 'not-configured' });
});

test('a key from another signer is refused', () => {
  const key = issueLicenseKey(other.privateKey);
  assert.deepEqual(verifyLicenseKey(key, { publicKeys: [pub] }), { ok: false, reason: 'bad-signature' });
});

test('an edited payload is refused', () => {
  const key = issueLicenseKey(pair.privateKey, { id: 'a1b2c3d4e5f60718', iat: '2026-12-08', to: 'A' });
  const [body, sig] = key.slice(4).split('.');
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  payload.to = 'B';
  const forged = 'LO1-' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.' + sig;
  assert.equal(verifyLicenseKey(forged, { publicKeys: [pub] }).reason, 'bad-signature');
});

test('non-canonical or malformed keys are refused', () => {
  const opts = { publicKeys: [pub] };
  for (const bad of ['', 'LO1-', 'LO2-abc.def', 'LO1-abc', 'LO1-a.b.c', 'LO1-!!.??', 'x'.repeat(2000)]) {
    assert.equal(verifyLicenseKey(bad, opts).reason, 'malformed', JSON.stringify(bad.slice(0, 20)));
  }
  // Same fields, different key order: signed, but not the one canonical text.
  const body = Buffer.from(JSON.stringify({ id: 'a1b2c3d4e5f60718', v: 1, ed: 'pro', iat: '2026-12-08' }));
  const sig = crypto.sign(null, body, pair.privateKey);
  assert.equal(verifyLicenseKey('LO1-' + body.toString('base64url') + '.' + sig.toString('base64url'), opts).reason, 'malformed');
  // Unknown edition.
  const ed = Buffer.from(JSON.stringify({ v: 1, id: 'a1b2c3d4e5f60718', ed: 'gold', iat: '2026-12-08' }));
  assert.equal(verifyLicenseKey('LO1-' + ed.toString('base64url') + '.' + crypto.sign(null, ed, pair.privateKey).toString('base64url'), opts).reason, 'malformed');
});

test('a revoked key id is refused', () => {
  const key = issueLicenseKey(pair.privateKey, { id: 'deadbeefdeadbeef' });
  assert.deepEqual(verifyLicenseKey(key, { publicKeys: [pub], revoked: ['deadbeefdeadbeef'] }), { ok: false, reason: 'revoked' });
});

test('the shipped pin files parse and hold no private key', () => {
  const dir = path.join(__dirname, '..', 'license');
  const pins = loadPinnedKeys(dir);
  assert.ok(Array.isArray(pins.publicKeys) && Array.isArray(pins.revoked));
  for (const name of fs.readdirSync(dir)) {
    assert.doesNotMatch(fs.readFileSync(path.join(dir, name), 'utf8'), /PRIVATE KEY/);
  }
});

test('issue-license refuses to write a private key inside the repository', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'issue-license.js'), 'utf8');
  assert.match(src, /Refusing to write the private key inside the repository/);
  assert.match(src, /flag: 'wx'/);
});
