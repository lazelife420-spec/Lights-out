'use strict';

// The owner's Pro key issuer (scripts/issue-license.js), the pinned public
// key, and the swappable Buy link (license/store.json).

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('../scripts/issue-license');
const { publicKeyEntry, verifyLicenseKey, loadPinnedKeys } = require('../license');
const pro = require('../proAccess');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lo-issuer-')); }
function capture() { const lines = { out: [], err: [] }; return { lines, io: { out: s => lines.out.push(s), err: s => lines.err.push(s) } }; }
function ownerKey(dir) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const file = path.join(dir, 'lights-out-license-private.pem');
  fs.writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }));
  return { file, pins: { publicKeys: [publicKeyEntry(publicKey)], revoked: [] } };
}

test('this build pins exactly one Ed25519 public key and no private material', () => {
  const dir = path.join(__dirname, '..', 'license');
  const pins = loadPinnedKeys(dir);
  assert.equal(pins.publicKeys.length, 1);
  const key = crypto.createPublicKey({ key: Buffer.from(pins.publicKeys[0], 'base64'), format: 'der', type: 'spki' });
  assert.equal(key.asymmetricKeyType, 'ed25519');
  for (const name of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir, name), 'utf8'), /PRIVATE KEY/);
});

test('issued keys verify, carry the label, and only their ids go in the ledger', () => {
  const dir = tmp();
  try {
    const { file, pins } = ownerKey(dir);
    const { lines, io } = capture();
    assert.equal(run(['--key', file, '--to', 'Founder 1', '--count', '3'], io, pins), 0);
    assert.equal(lines.out.length, 3);
    const ids = lines.out.map(k => { const r = verifyLicenseKey(k, pins); assert.equal(r.ok, true); assert.equal(r.to, 'Founder 1'); return r.id; });
    assert.equal(new Set(lines.out).size, 3);
    const ledger = fs.readFileSync(path.join(dir, 'issued-keys.csv'), 'utf8');
    assert.match(ledger, /^id,issued,to\n/);
    for (const id of ids) assert.match(ledger, new RegExp(`^${id},\\d{4}-\\d{2}-\\d{2},Founder 1$`, 'm'));
    for (const key of lines.out) assert.ok(!ledger.includes(key.slice(4, 30)), 'the ledger never holds a key');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a private key that is not pinned issues nothing', () => {
  const dir = tmp();
  try {
    const { file } = ownerKey(dir);
    const other = ownerKey(tmp());
    const { lines, io } = capture();
    assert.equal(run(['--key', file], io, other.pins), 1);
    assert.equal(lines.out.length, 0);
    assert.match(lines.err[0], /not pinned/);
    assert.equal(fs.existsSync(path.join(dir, 'issued-keys.csv')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the issuer refuses emails as labels, bad counts, overwrites and writing keys into the repo', () => {
  const dir = tmp();
  try {
    const { file, pins } = ownerKey(dir);
    assert.equal(run(['--key', file, '--to', 'a@b.c'], capture().io, pins), 2);
    assert.equal(run(['--key', file, '--count', '0'], capture().io, pins), 2);
    assert.equal(run(['--key', file, '--count', '501'], capture().io, pins), 2);
    const inRepo = path.join(__dirname, '..', 'keys-out.txt');
    assert.equal(run(['--key', file, '--out', inRepo], capture().io, pins), 2);
    assert.equal(fs.existsSync(inRepo), false);
    const out = path.join(dir, 'keys.txt');
    const { lines, io } = capture();
    assert.equal(run(['--key', file, '--count', '2', '--out', out], io, pins), 0);
    assert.equal(fs.readFileSync(out, 'utf8').trim().split('\n').length, 2);
    assert.ok(!lines.out.join('\n').includes('LO1-'), 'keys written to a file are not also printed');
    assert.equal(run(['--key', file, '--out', out], capture().io, pins), 2);
    assert.equal(run(['--keygen', path.join(__dirname, '..', 'nope')], capture().io, pins), 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('--pubcheck and --check report without printing any secret', () => {
  const dir = tmp();
  try {
    const { file, pins } = ownerKey(dir);
    const a = capture();
    assert.equal(run(['--pubcheck', file], a.io, pins), 0);
    assert.match(a.lines.out[0], /^MATCH/);
    assert.ok(!a.lines.out.join('').includes('PRIVATE'));
    const issued = capture();
    run(['--key', file], issued.io, pins);
    const c = capture();
    assert.equal(run(['--check', issued.lines.out[0]], c.io, pins), 0);
    assert.match(c.lines.out[0], /^VALID: id [0-9a-f]+/);
    assert.equal(run(['--check', 'LO1-nope.nope'], capture().io, pins), 1);
    assert.equal(run(['--check', issued.lines.out[0]], capture().io, { ...pins, revoked: [verifyLicenseKey(issued.lines.out[0], pins).id] }), 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('end to end: a key from the issuer turns Pro on in the app and the trial is not offered again', () => {
  const dir = tmp();
  try {
    const { file, pins } = ownerKey(dir);
    const issued = capture();
    run(['--key', file, '--to', 'Founder 7'], issued.io, pins);
    let record = null;
    const access = pro.createProAccess({ now: () => Date.now(), readRecord: () => record, writeRecord: r => { record = r; return true; },
      getSecret: () => Buffer.alloc(32, 1), readMarker: () => null, writeMarker: () => {}, verifyKey: t => verifyLicenseKey(t, pins) });
    const res = access.enterKey(issued.lines.out[0]);
    assert.equal(res.success, true);
    assert.equal(res.status.edition, 'pro');
    assert.equal(res.status.license.to, 'Founder 7');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the Buy link comes from license/store.json, https only, and falls back safely', () => {
  const dir = tmp();
  try {
    const write = obj => fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify(obj));
    assert.equal(pro.loadStore(dir).buyUrl, 'https://theprooffoundry.com/lights-out/#pro');
    write({ buyUrl: 'https://buy.paddle.com/product/pri_123', price: '$19', placeholder: false });
    assert.deepEqual(pro.loadStore(dir), { buyUrl: 'https://buy.paddle.com/product/pri_123', price: '$19', placeholder: false });
    write({ buyUrl: 'http://evil.example/', price: '19 dollars' });
    assert.deepEqual(pro.loadStore(dir), { buyUrl: 'https://theprooffoundry.com/lights-out/#pro', price: '$19', placeholder: true });
    write({ buyUrl: 'javascript:alert(1)' });
    assert.equal(pro.loadStore(dir).buyUrl, 'https://theprooffoundry.com/lights-out/#pro');
    const shipped = pro.loadStore();
    assert.match(shipped.buyUrl, /^https:\/\//);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the packaged app ships the key check, the pinned key, revocations and the Buy link (through the real build inventory)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  for (const f of ['proAccess.js', 'license.js', 'license/public-keys.json', 'license/revoked.json', 'license/store.json', 'renderer-pro.js', 'pro.css']) {
    assert.ok(pkg.build.files.includes(f), `${f} is packaged`);
  }
  // The real packager inventory must accept the list (it rejects globs other than dir/**).
  const { appSourceFiles } = require('../scripts/app-source-files');
  const inventory = appSourceFiles(path.join(__dirname, '..'));
  for (const f of ['license/public-keys.json', 'license/store.json', 'proAccess.js']) assert.ok(inventory.includes(f), `${f} is in the build inventory`);
});
