'use strict';
// The founder-key path end to end with a throwaway signing key: the history
// line the app writes, one key per person, and the key turning Pro on.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const founder = require('../scripts/founder-key');
const pro = require('../proAccess');
const { publicKeyEntry, verifyLicenseKey } = require('../license');

const LINE = 'Lights Out 11.9.0 on this PC: first night 2026-09-02, 124 runs recorded (101 real).';
function setup() {
  const pair = crypto.generateKeyPairSync('ed25519');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-founder-'));
  const pins = { publicKeys: [publicKeyEntry(pair.publicKey)], revoked: [] };
  const draft = ref => fs.readFileSync(path.join(dir, 'outbox', ref + '.txt'), 'utf8');
  return { pair, dir, pins, draft, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const refOf = text => /FK-[0-9A-F]{10}/.exec(text)[0];

test('a request with a history line gets one key, and that key turns Pro on and survives a restart', () => {
  const s = setup();
  const said = founder.issue(s.dir, { email: 'someone@example.com', why: 'used-before', history: LINE }, s.pair.privateKey, s.pins);
  assert.match(said, /^ISSUED/);
  const mail = s.draft(refOf(said));
  assert.match(mail, /^To: someone@example\.com$/m);
  const key = mail.split('\n').find(l => l.startsWith('LO1-'));
  let record = null;
  const make = () => pro.createProAccess({ now: () => Date.now(), readRecord: () => record, writeRecord: o => { record = JSON.parse(JSON.stringify(o)); return true; },
    getSecret: () => Buffer.alloc(32, 7), readMarker: () => null, writeMarker: () => {}, verifyKey: k => verifyLicenseKey(k, s.pins) });
  assert.equal(make().status().edition, 'free');
  assert.equal(make().enterKey(key).success, true);
  assert.equal(make().status().edition, 'pro');
  assert.match(make().status().license.to, /^Founder FK-/);
  s.done();
});

test('asking twice never makes a second key, whatever the capitals', () => {
  const s = setup();
  founder.issue(s.dir, { email: 'a@example.com', why: 'beta' }, s.pair.privateKey, s.pins);
  assert.match(founder.issue(s.dir, { email: ' A@Example.com ', why: 'beta' }, s.pair.privateKey, s.pins), /^ALREADY/);
  assert.equal(founder.list(s.dir).length, 1);
  s.done();
});

test('it refuses a missing or made-up line, a first night after Pro opened, and a wrong signing key', () => {
  const s = setup();
  const ask = extra => () => founder.issue(s.dir, { email: 'a@example.com', why: 'used-before', history: LINE, ...extra }, s.pair.privateKey, s.pins);
  for (const history of [undefined, '', 'I used it for ages', LINE.replace('124', '0')]) assert.throws(ask({ history }), founder.Refused);
  assert.throws(ask({ opened: '2026-09-02' }), /not before the day Pro opened/);
  assert.throws(ask({ why: 'friend' }), founder.Refused);
  assert.throws(ask({ email: 'not an address' }), founder.Refused);
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  assert.throws(() => founder.issue(s.dir, { email: 'a@example.com', why: 'beta' }, other, s.pins), /Nothing was issued/);
  assert.equal(founder.list(s.dir).length, 0);
  s.done();
});

test('the ledger never holds an address or a key, and the store cannot be in the repo', () => {
  const s = setup();
  const ref = refOf(founder.issue(s.dir, { email: 'private@example.com', why: 'beta' }, s.pair.privateKey, s.pins));
  assert.match(founder.list(s.dir)[0], /NOT SENT YET/);
  founder.delivered(s.dir, ref);
  assert.match(founder.list(s.dir)[0], /sent$/);
  const ledger = fs.readFileSync(path.join(s.dir, 'founder-keys.jsonl'), 'utf8');
  assert.doesNotMatch(ledger, /private@|LO1-/);
  assert.throws(() => founder.list(path.join(__dirname, 'x')), /outside the repository/);
  s.done();
});

test('the line the app writes is the line this tool reads', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const shape = /line: `(Lights Out [^`]+)`/.exec(main)[1];
  const line = shape.replace('${app.getVersion()}', '11.9.0').replace('${day}', '2026-09-02').replace('${all.length}', '124').replace("${all.length === 1 ? '' : 's'}", 's').replace('${real.length}', '101');
  assert.equal(founder.firstNight(line), '2026-09-02');
  // The mail opens with it written in, to the one support address.
  assert.match(main, /shell\.openExternal\(founderRequestUrl\(/);
  assert.match(main, /`\$\{FOUNDER_MAILTO\}&body=\$\{encodeURIComponent\(body\)\}`/);
});
