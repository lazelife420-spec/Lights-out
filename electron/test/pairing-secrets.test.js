// Audit M2 (2026-12-08): one master secret, purpose keys derived from it,
// challenge-response for phones, signed family commands, and a phone page
// whose plain-JS HMAC matches the desktop exactly.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const rc = require('../remoteControl');

const companionHtml = fs.readFileSync(path.join(__dirname, '..', 'companion.html'), 'utf8');

function pageCrypto() {
  const m = companionHtml.match(/\/\* lo-pairing-crypto:start \*\/([\s\S]*?)\/\* lo-pairing-crypto:end \*\//);
  assert.ok(m, 'companion.html keeps its pairing crypto in a marked block');
  return new Function(`${m[1]}; return { loHmacSha256Hex, loPhoneKeyFrom, loAuthProof };`)();
}

test('purpose keys are distinct, stable and different from the master', () => {
  const master = rc.generateToken();
  const phone = rc.derivePhoneKey(master);
  const family = rc.deriveFamilyKey(master);
  assert.match(phone, rc.PHONE_KEY_PATTERN);
  assert.match(family, /^[0-9a-f]{64}$/);
  assert.notEqual(phone, family);
  assert.equal(phone.includes(master), false);
  assert.equal(rc.derivePhoneKey(master), phone, 'same master, same key');
  assert.notEqual(rc.derivePhoneKey(rc.generateToken()), phone, 'a regenerated master changes the key');
  assert.equal(phone, crypto.createHmac('sha256', Buffer.from(master, 'utf8')).update('lo-phone-v1').digest('hex'));
  assert.equal(rc.derivePhoneKey(''), '');
  assert.equal(rc.deriveFamilyKey(undefined), '');
});

test('phone proofs verify only for the same key and nonce', () => {
  const key = rc.derivePhoneKey(rc.generateToken());
  const nonce = rc.generateChallengeNonce();
  assert.match(nonce, rc.CHALLENGE_NONCE_PATTERN);
  assert.notEqual(rc.generateChallengeNonce(), nonce);
  const proof = rc.phoneAuthProof(key, nonce);
  assert.equal(rc.verifyPhoneAuthProof(key, nonce, proof), true);
  assert.equal(rc.verifyPhoneAuthProof(key, rc.generateChallengeNonce(), proof), false, 'a proof for one nonce fails another');
  assert.equal(rc.verifyPhoneAuthProof(rc.derivePhoneKey('other'), nonce, proof), false);
  for (const bad of [undefined, null, '', key, proof.toUpperCase(), proof.slice(1), { proof }]) {
    assert.equal(rc.verifyPhoneAuthProof(key, nonce, bad), false);
  }
});

test('short codes are random six-character hex values, not parts of a secret', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const code = rc.generateShortCode();
    assert.match(code, /^[0-9A-F]{6}$/);
    seen.add(code);
  }
  assert.ok(seen.size > 190, 'codes vary');
});

test('family signatures bind timestamp, nonce and body', () => {
  const key = rc.deriveFamilyKey(rc.generateToken());
  const body = JSON.stringify({ command: 'pause' });
  const at = 1_800_000_000_000;
  const headers = rc.signFamilyCommand(key, body, { timestamp: at, nonce: 'a'.repeat(32) });
  assert.deepEqual(rc.verifyFamilyCommand(key, headers, body, { now: at }), { ok: true, nonce: 'a'.repeat(32) });
  assert.equal(rc.verifyFamilyCommand(key, headers, body + ' ', { now: at }).error, 'bad_signature');
  assert.equal(rc.verifyFamilyCommand(rc.deriveFamilyKey('x'), headers, body, { now: at }).error, 'bad_signature');
  assert.equal(rc.verifyFamilyCommand(key, headers, body, { now: at + 61_000 }).error, 'stale');
  assert.equal(rc.verifyFamilyCommand(key, headers, body, { now: at, seenNonce: () => true }).error, 'replay');
  assert.equal(rc.verifyFamilyCommand(key, { ...headers, 'x-lightsout-timestamp': String(at + 1) }, body, { now: at }).error, 'bad_signature');
  assert.equal(rc.verifyFamilyCommand(key, {}, body, { now: at }).error, 'unsigned');
  assert.equal(rc.verifyFamilyCommand('', headers, body, { now: at }).error, 'not_configured');
});

test('the phone page computes the same HMAC, phone key and proof as the desktop', () => {
  const page = pageCrypto();
  for (let n = 0; n < 200; n++) {
    const key = crypto.randomBytes(n % 140).toString('hex');
    const message = crypto.randomBytes(n).toString('latin1') + '✓é';
    const expected = crypto.createHmac('sha256', Buffer.from(key, 'utf8')).update(Buffer.from(message, 'utf8')).digest('hex');
    assert.equal(page.loHmacSha256Hex(key, message), expected, `length ${n}`);
  }
  const master = rc.generateToken();
  const phoneKey = rc.derivePhoneKey(master);
  const nonce = rc.generateChallengeNonce();
  assert.equal(page.loPhoneKeyFrom(master), phoneKey, 'a pre-update token migrates to the same phone key');
  assert.equal(page.loPhoneKeyFrom(phoneKey), phoneKey, 'a phone key is kept as is');
  assert.equal(page.loPhoneKeyFrom(phoneKey.toUpperCase()), phoneKey);
  assert.equal(page.loPhoneKeyFrom('A1B2C3'), '', 'a short code is not a key');
  assert.equal(page.loPhoneKeyFrom('not a key'), '');
  assert.equal(page.loAuthProof(phoneKey, nonce), rc.phoneAuthProof(phoneKey, nonce));
});

test('the phone page never puts the key in a URL or request', () => {
  assert.equal(/new WebSocket\([^)]*\?t=/.test(companionHtml), false, 'no ?t= on the WebSocket URL');
  assert.equal(companionHtml.includes('/pair-check?t='), false, 'no token preflight');
  assert.match(companionHtml, /socket = new WebSocket\(`\$\{proto\}\/\/\$\{host\}\/`\)/);
  assert.match(companionHtml, /type: 'auth', proof: loAuthProof\(pairToken, data\.nonce\)/);
  assert.match(companionHtml, /\.get\('k'\)/, 'reads the #k= fragment');
  assert.match(companionHtml, /history\.replaceState\(null, '', location\.pathname\)/, 'strips the key from the address bar');
  assert.match(companionHtml, /!socketAuthenticated\) return false;/, 'no command leaves before the PC accepts the answer');
});

test('the desktop link carries the phone key in the fragment, never the master', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /url = `http:\/\/\$\{lanIp\}:\$\{port\}\/\?host=\$\{encodeURIComponent\(`\$\{lanIp\}:\$\{port\}`\)\}#k=\$\{phoneKey\}`;/);
  assert.match(mainSrc, /url = `http:\/\/127\.0\.0\.1:\$\{port\}\/#k=\$\{phoneKey\}`;/);
  assert.equal(/\?t=\$\{rc\.token\}/.test(mainSrc), false, 'the master token is not in any link');
  assert.equal(/rc\.token\.slice\(0, 6\)/.test(mainSrc), false, 'the short code is not a slice of the master');
  assert.match(mainSrc, /familyKey: remoteControl\.deriveFamilyKey\(rc\.token\)/);
});
