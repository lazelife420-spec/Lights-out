'use strict';
// The owner-held signature over SHA256SUMS.txt: real ssh-keygen signatures verify,
// anything else (tampered sums, a foreign key, a wrong namespace, a missing pin) is refused.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const sig = require('../scripts/release-signature');

const FIXTURE = path.join(__dirname, 'fixtures', 'release-signature');
const read = name => fs.readFileSync(path.join(FIXTURE, name));

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-sig-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a signature made by OpenSSH ssh-keygen -Y sign verifies against its pinned key', () => {
  const result = sig.verifyMessage(read('SHA256SUMS.txt'), read('SHA256SUMS.txt.sig').toString(), read('allowed_signers').toString());
  assert.equal(result.status, 'verified');
  assert.equal(result.principal, 'lights-out-releases');
  assert.match(result.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
});

test('a changed checksum file no longer verifies', () => {
  const tampered = Buffer.from(read('SHA256SUMS.txt').toString().replace('1111', '1112'));
  assert.throws(() => sig.verifyMessage(tampered, read('SHA256SUMS.txt.sig').toString(), read('allowed_signers').toString()), /does not match/);
  const crlf = Buffer.from(read('SHA256SUMS.txt').toString().replace(/\n/g, '\r\n'));
  assert.throws(() => sig.verifyMessage(crlf, read('SHA256SUMS.txt.sig').toString(), read('allowed_signers').toString()), /does not match/);
});

test('a valid signature from a key that is not pinned is refused', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const message = read('SHA256SUMS.txt');
  const foreign = sig.signMessage(message, privateKey);
  assert.throws(() => sig.verifyMessage(message, foreign, read('allowed_signers').toString()), /not a pinned release key/);
  // The same signature verifies once its key is the pinned one.
  assert.equal(sig.verifyMessage(message, foreign, sig.allowedSignersLine(publicKey) + '\n').status, 'verified');
});

test('signatures for another namespace or principal are refused', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const message = Buffer.from('sums\n');
  assert.throws(() => sig.verifyMessage(message, sig.signMessage(message, privateKey, { namespace: 'git' }), sig.allowedSignersLine(publicKey)), /namespace is "git"/);
  assert.throws(() => sig.verifyMessage(message, sig.signMessage(message, privateKey), sig.allowedSignersLine(publicKey, 'someone-else')), /No release key is pinned/);
});

test('the repository pin file starts with no key and is refused, not trusted, until the owner adds one', () => {
  const pinned = fs.readFileSync(sig.DEFAULT_SIGNERS, 'utf8');
  const keys = sig.parseAllowedSigners(pinned);
  for (const key of keys) assert.ok(key.principals.includes(sig.PRINCIPAL), 'every pinned key is a release key');
  if (!keys.length) {
    assert.throws(() => sig.verifyMessage(read('SHA256SUMS.txt'), read('SHA256SUMS.txt.sig').toString(), pinned), /No release key is pinned/);
  }
});

test('allowed_signers options and non-Ed25519 keys are refused rather than half-honoured', () => {
  const line = read('allowed_signers').toString().trim();
  const [principal, , key] = line.split(/\s+/);
  assert.throws(() => sig.parseAllowedSigners(`${principal} valid-before="20300101" ssh-ed25519 ${key}`), /options are not supported/);
  assert.throws(() => sig.parseAllowedSigners(`${principal} ssh-rsa AAAAB3NzaC1yc2E=`), /not "principal ssh-ed25519 KEY"/);
  assert.equal(sig.parseAllowedSigners(`# comment\r\n\r\n${line}\r\n`).length, 1, 'CRLF and comments are fine');
});

test('a directory without a signature reports unsigned, or fails when a signature is required', t => {
  const dir = tempDir(t);
  fs.copyFileSync(path.join(FIXTURE, 'SHA256SUMS.txt'), path.join(dir, 'SHA256SUMS.txt'));
  assert.deepEqual(sig.verifyDirectory(dir), { status: 'unsigned' });
  assert.throws(() => sig.verifyDirectory(dir, { require: true }), /required but missing/);
  fs.copyFileSync(path.join(FIXTURE, 'SHA256SUMS.txt.sig'), path.join(dir, 'SHA256SUMS.txt.sig'));
  assert.equal(sig.verifyDirectory(dir, { require: true, signers: path.join(FIXTURE, 'allowed_signers') }).status, 'verified');
});

test('sign() hands the key path to ssh-keygen and never reads the key itself', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'SHA256SUMS.txt'), 'abc  x\n');
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'release-signature.js'), 'utf8');
  const signBody = source.slice(source.indexOf('function sign('), source.indexOf('function cliArg('));
  assert.doesNotMatch(signBody, /readFileSync\(keyPath/, 'the private key is never read');
  assert.match(signBody, /'-Y', 'sign', '-f', keyPath, '-n', NAMESPACE/);
  assert.throws(() => sig.sign(dir, undefined), /--key/);
  assert.throws(() => sig.sign(dir, path.join(dir, 'missing-key'), { sshKeygen: path.join(dir, 'no-such-ssh-keygen') }), /Could not run ssh-keygen/);
});

test('the release verifier checks a signature that is present and can require one', t => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'release-artifacts.js'), 'utf8');
  assert.match(source, /releaseSignature\.verifyDirectory\(output, \{ require: requireSignature/);
  assert.match(source, /--require-signature/);
  t.diagnostic('release-artifacts verify covers the signature next to the checksums');
});
