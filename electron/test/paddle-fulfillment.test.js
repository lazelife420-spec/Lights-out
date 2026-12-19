'use strict';
// Owner fulfillment tool (scripts/paddle-fulfillment.js). Throwaway keypairs
// and a throwaway webhook secret only; events shaped like a real Paddle
// sandbox purchase of Lights Out Pro with LOEARLY7 (1900 - 500, tax 182).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { publicKeyEntry, verifyLicenseKey } = require('../license');
const F = require('../scripts/paddle-fulfillment');

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'commerce', 'lights-out-pro.commerce.sandbox.json'), 'utf8'));
const SECRET = 'pdl_ntfset_test_' + crypto.randomBytes(8).toString('hex');
const id = p => p + '_' + crypto.randomBytes(13).toString('hex').slice(0, 26).replace(/[^a-z0-9]/g, 'a');

function keys() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return { privateKey, pins: { publicKeys: [publicKeyEntry(publicKey)], revoked: [] } };
}
function store() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lo-fulfil-')); }
function sign(body, ts = Math.floor(Date.now() / 1000), secret = SECRET) {
  const raw = Buffer.from(JSON.stringify(body));
  return { raw, header: `ts=${ts};h1=` + crypto.createHmac('sha256', secret).update(Buffer.concat([Buffer.from(ts + ':'), raw])).digest('hex') };
}
function txn(over = {}, totals = {}) {
  return {
    id: id('txn'), status: 'completed', customer_id: 'ctm_buyer', currency_code: 'USD', discount_id: 'dsc_01ma3jbeghbkbmfrbksgt9bc6k', custom_data: null,
    items: [{ price: { id: 'pri_01ma3jbdzj1qwfyfk6877b4638' }, quantity: 1 }],
    details: { totals: { subtotal: '1900', discount: '500', tax: '182', total: '1582', ...totals } }, ...over
  };
}
const evt = (type, data, at = '2026-12-18T03:18:54Z') => ({ event_id: id('evt'), event_type: type, occurred_at: at, data });
const customer = evt('customer.created', { id: 'ctm_buyer', email: 'buyer@example.com' }, '2026-12-18T03:18:29Z');

test('signed webhook: recorded once, wrong secret / body / stale time refused before anything is stored', () => {
  const s = store(); const body = evt('transaction.completed', txn());
  const { raw, header } = sign(body);
  assert.throws(() => F.receive(s, raw, header, 'wrong'), /does not match/);
  assert.throws(() => F.receive(s, Buffer.from(raw.toString().replace('1582', '1583')), header, SECRET), /does not match/);
  const old = sign(body, Math.floor(Date.now() / 1000) - 900);
  assert.throws(() => F.receive(s, old.raw, old.header, SECRET), /off \(limit 300s\)/);
  assert.equal(fs.existsSync(path.join(s, 'paddle-events.jsonl')), false);
  assert.equal(F.receive(s, raw, header, SECRET), 'RECORDED');
  assert.equal(F.receive(s, raw, header, SECRET), 'DUPLICATE');
  const rotated = sign(evt('customer.created', { id: 'ctm_x', email: 'x@example.com' }));
  const twoH1 = rotated.header + ';h1=' + 'a'.repeat(64);
  assert.equal(F.receive(s, rotated.raw, twoH1, SECRET), 'RECORDED');
});

test('LOEARLY7 sandbox purchase: one key, checked by the app verifier, draft email, idempotent', () => {
  const s = store(); const k = keys(); const t = txn();
  F.importEvents(s, { data: [customer, evt('transaction.completed', t)] });
  assert.equal(F.importEvents(s, [customer]).DUPLICATE, 1);
  assert.deepEqual(F.plan(s, CFG).map(r => r.action), ['ISSUE']);
  const out = F.fulfill(s, CFG, k.privateKey, k.pins);
  assert.match(out[0], /^ISSUED/);
  const draft = fs.readFileSync(path.join(s, 'outbox', t.id + '.txt'), 'utf8');
  assert.match(draft, /^To: buyer@example\.com/);
  const key = draft.split('\n').find(l => l.startsWith('LO1-'));
  const v = verifyLicenseKey(key, k.pins);
  assert.equal(v.ok, true); assert.equal(v.to, t.id);
  assert.deepEqual(F.fulfill(s, CFG, k.privateKey, k.pins), []);
  assert.equal(fs.readdirSync(path.join(s, 'outbox')).length, 1);
  assert.match(F.delivered(s, t.id), /DELIVERED/);
});

test('full price, no discount, issues; anything else is held UNMATCHED', () => {
  const s = store(); const k = keys();
  const ok = txn({ discount_id: null }, { discount: '0', tax: '0', total: '1900' });
  const wrong = [
    txn({ discount_id: 'dsc_01ma3jbe32cxqsn8dve4n981mg' }),                                   // Cache Vault's EARLY7
    txn({ items: [{ price: { id: 'pri_01m9yjbrbn0s2ymj0azmtjr37h' }, quantity: 1 }] }),        // Cache Vault price
    txn({ items: [{ price: { id: 'pri_01ma3jbdzj1qwfyfk6877b4638' }, quantity: 2 }] }),
    txn({ currency_code: 'EUR' }),
    txn({}, { discount: '1900', total: '0', tax: '0' }),                                         // 100% off
    txn({ discount_id: null }, { subtotal: '100', discount: '0', total: '100', tax: '0' })
  ];
  F.importEvents(s, [customer, ...[ok, ...wrong].map(t => evt('transaction.completed', t))]);
  const rows = F.plan(s, CFG);
  assert.equal(rows.find(r => r.txn === ok.id).action, 'ISSUE');
  for (const t of wrong) assert.equal(rows.find(r => r.txn === t.id).action, 'UNMATCHED', JSON.stringify(t.details));
  const out = F.fulfill(s, CFG, k.privateKey, k.pins);
  assert.equal(out.filter(l => l.startsWith('ISSUED')).length, 1);
});

test('no buyer email: NEEDS_EMAIL, nothing issued', () => {
  const s = store(); const k = keys(); const t = txn({ customer_id: 'ctm_nobody' });
  F.importEvents(s, [evt('transaction.completed', t)]);
  assert.equal(F.plan(s, CFG)[0].action, 'NEEDS_EMAIL');
  assert.match(F.fulfill(s, CFG, k.privateKey, k.pins)[0], /^NEEDS_EMAIL/);
  assert.equal(fs.existsSync(path.join(s, 'outbox')), false);
});

test('approved full refund revokes the key in the next release; partial and before-issue are never guessed', () => {
  const s = store(); const k = keys(); const t = txn();
  F.importEvents(s, [customer, evt('transaction.completed', t)]);
  F.fulfill(s, CFG, k.privateKey, k.pins);
  const keyId = fs.readFileSync(path.join(s, 'ledger.jsonl'), 'utf8').match(/"keyId":"([0-9a-f]+)"/)[1];
  const adj = { id: 'adj_1', action: 'refund', type: 'full', transaction_id: t.id };
  F.importEvents(s, [evt('adjustment.created', { ...adj, status: 'pending_approval' }, '2026-12-18T04:00:00Z')]);
  assert.equal(F.plan(s, CFG)[0].action, 'DONE');
  F.importEvents(s, [evt('adjustment.updated', { ...adj, status: 'approved' }, '2026-12-18T04:05:00Z')]);
  assert.equal(F.plan(s, CFG)[0].action, 'REFUND');
  assert.match(F.fulfill(s, CFG, k.privateKey, k.pins)[0], /^REFUNDED/);
  const revoked = JSON.parse(fs.readFileSync(path.join(s, 'revoke-next-release.json'), 'utf8'));
  assert.deepEqual(revoked, [keyId]);
  const key = fs.readFileSync(path.join(s, 'outbox', t.id + '.txt'), 'utf8').split('\n').find(l => l.startsWith('LO1-'));
  assert.equal(verifyLicenseKey(key, { ...k.pins, revoked }).reason, 'revoked');
  assert.deepEqual(F.fulfill(s, CFG, k.privateKey, k.pins), []);

  const s2 = store(); const t2 = txn(); const t3 = txn();
  F.importEvents(s2, [customer, evt('transaction.completed', t2), evt('transaction.completed', t3),
    evt('adjustment.updated', { id: 'adj_2', action: 'refund', type: 'partial', status: 'approved', transaction_id: t2.id }),
    evt('adjustment.updated', { id: 'adj_3', action: 'refund', type: 'full', status: 'approved', transaction_id: t3.id })]);
  const rows = F.plan(s2, CFG);
  assert.equal(rows.find(r => r.txn === t2.id).action, 'PARTIAL_REFUND_REVIEW');
  assert.equal(rows.find(r => r.txn === t3.id).action, 'REFUNDED_BEFORE_ISSUE');
});

test('owner rules: store outside the repo, a key not pinned in this build issues nothing, never shipped', () => {
  assert.throws(() => F.importEvents(path.join(__dirname, 'x'), []), /outside the repository/);
  const s = store(); const k = keys(); const other = keys();
  F.importEvents(s, [customer, evt('transaction.completed', txn())]);
  assert.match(F.fulfill(s, CFG, other.privateKey, k.pins)[0], /^FAILED .*nothing issued/);
  assert.equal(fs.existsSync(path.join(s, 'ledger.jsonl')), false);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.build.files.some(f => /paddle-fulfillment|commerce\//.test(f)), false);
});
