'use strict';
// Owner-only: turn Paddle purchases of Lights Out Pro into license keys, and
// refunds into revocations. Runs on the owner's PC next to the signing key.
// It opens no port, holds no Paddle API key and sends no email. Not shipped
// in the app (not in build.files). Same design as Cache Vault's
// tools/commerce/paddle_fulfillment.py.
//
//   receive  --store DIR --body FILE --signature "<Paddle-Signature>" --secret-env NAME
//            One webhook delivery, saved byte for byte by any relay. Checks the
//            HMAC itself (ts + h1 over "ts:raw_body", 5 minute window, any h1
//            may match so secret rotation works), then records the event once.
//   import   --store DIR --events FILE
//            Events the owner pulled from Paddle's own API (the Events list,
//            sandbox or live), as JSON. No signature: the trust is the owner's
//            authenticated API read. Each event_id is recorded once.
//   plan     --store DIR --commerce FILE
//            What would happen per transaction: ISSUE, NEEDS_EMAIL, UNMATCHED,
//            REFUND, REFUNDED_BEFORE_ISSUE, PARTIAL_REFUND_REVIEW, DONE.
//   fulfill  --store DIR --commerce FILE --key PRIVATE.pem
//            Issues one LO1- key per paid transaction (idempotent), checks each
//            against the keys pinned in this build, and writes the delivery
//            email draft to DIR/outbox/<txn>.txt. Refunds mark the ledger
//            REFUNDED and add the key id to DIR/revoke-next-release.json.
//   delivered --store DIR --txn ID   after sending a draft.
//   revocations --store DIR          key ids to put in license/revoked.json.
//
// A key is issued only for a completed transaction with exactly one line, the
// configured price, quantity 1, the configured currency and subtotal, and no
// discount, or exactly the early-buyer discount (LOEARLY7: its discount id,
// its amount, and total minus tax equal to its net price). Anything else is
// held as UNMATCHED for the owner. The store must be outside the repository.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { issueLicenseKey, verifyLicenseKey, loadPinnedKeys } = require('../license');

const SCHEMA = 'pf.paddle-fulfillment/v1';
const TXN_RE = /^txn_[a-z0-9]{26}$/;
const EVT_RE = /^evt_[a-z0-9]{26}$/;
const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;
const TOLERANCE_S = 300;
const HANDLED = new Set(['transaction.completed', 'customer.created', 'customer.updated', 'adjustment.created', 'adjustment.updated']);
const repoRoot = path.resolve(__dirname, '..', '..');

class Refused extends Error {}

function insideRepo(target) {
  const dir = path.resolve(target);
  return dir === repoRoot || dir.startsWith(repoRoot + path.sep);
}

// ---------------------------------------------------------------- signature
function parseSignature(header) {
  let ts = null; const h1 = [];
  for (const part of String(header || '').split(';')) {
    const [k, v = ''] = part.trim().split('=');
    if (k === 'ts' && /^\d+$/.test(v)) ts = Number(v);
    else if (k === 'h1' && /^[0-9a-f]{64}$/.test(v)) h1.push(v);
  }
  if (ts === null || !h1.length) throw new Refused('REFUSED: Paddle-Signature header is missing ts or h1.');
  return { ts, h1 };
}

function verifySignature(raw, header, secret, now = Math.floor(Date.now() / 1000), tolerance = TOLERANCE_S) {
  if (!secret) throw new Refused('REFUSED: no webhook secret.');
  const { ts, h1 } = parseSignature(header);
  if (Math.abs(now - ts) > tolerance) throw new Refused(`REFUSED: signature timestamp is ${now - ts}s off (limit ${tolerance}s).`);
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(Buffer.concat([Buffer.from(ts + ':'), raw])).digest('hex'));
  if (!h1.some(c => crypto.timingSafeEqual(expected, Buffer.from(c)))) throw new Refused('REFUSED: Paddle signature does not match.');
  return ts;
}

// ---------------------------------------------------------------- store
function checkStore(store) {
  if (!store) throw new Refused('REFUSED: --store is required.');
  if (insideRepo(store)) throw new Refused('REFUSED: the store holds buyer emails and keys; keep it outside the repository.');
  fs.mkdirSync(store, { recursive: true });
}
const eventsFile = store => path.join(store, 'paddle-events.jsonl');
const ledgerFile = store => path.join(store, 'ledger.jsonl');

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map((l, i) => {
    try { return JSON.parse(l); } catch { throw new Refused(`REFUSED: ${path.basename(file)} line ${i + 1} is corrupt.`); }
  });
}

function appendJsonl(file, obj) {
  const fd = fs.openSync(file, 'a', 0o600);
  try { fs.writeSync(fd, JSON.stringify(obj) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function recordEvent(store, body, source) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refused('REFUSED: event is not a JSON object.');
  if (!EVT_RE.test(String(body.event_id))) throw new Refused('REFUSED: event has no valid event_id.');
  if (!HANDLED.has(body.event_type)) return 'IGNORED';
  if (readJsonl(eventsFile(store)).some(e => e.event_id === body.event_id)) return 'DUPLICATE';
  appendJsonl(eventsFile(store), { schema: SCHEMA, received_at: new Date().toISOString(), source, event_id: body.event_id, event_type: body.event_type, occurred_at: body.occurred_at || null, data: body.data || {} });
  return 'RECORDED';
}

function receive(store, raw, header, secret, now) {
  checkStore(store);
  const ts = verifySignature(raw, header, secret, now);
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { throw new Refused('REFUSED: body is not JSON.'); }
  return recordEvent(store, body, 'webhook:' + ts);
}

// Accepts Paddle's Events list shape ({ data: [...] }, { events: [...] }) or a
// plain array. Field names as Paddle sends them (event_id, event_type, data).
function importEvents(store, list) {
  checkStore(store);
  const arr = Array.isArray(list) ? list : (list && (list.data || list.events)) || null;
  if (!Array.isArray(arr)) throw new Refused('REFUSED: --events must hold a list of Paddle events.');
  const counts = { RECORDED: 0, DUPLICATE: 0, IGNORED: 0 };
  for (const e of arr) counts[recordEvent(store, e, 'paddle-api')]++;
  return counts;
}

// ---------------------------------------------------------------- plan
function loadCommerce(file) {
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const pad = cfg.paddle || {};
  if (!(cfg.product && Array.isArray(pad.priceIds) && pad.priceIds.length && pad.currency && /^\d+$/.test(String(pad.unitAmount || '')))) {
    throw new Refused(`REFUSED: ${file} needs product, paddle.priceIds, currency, unitAmount.`);
  }
  return cfg;
}

function ledgerState(store) {
  const st = {};
  for (const ev of readJsonl(ledgerFile(store))) st[ev.txn] = { ...(st[ev.txn] || {}), status: ev.event, ...(ev.keyId ? { keyId: ev.keyId } : {}) };
  return st;
}

function matchEarly(txn, totals, pad) {
  const early = pad.earlyDiscount || {};
  const ids = early.discountIds || [];
  if (!(early.code && ids.length && /^\d+$/.test(String(early.amount || '')) && /^\d+$/.test(String(early.netTotal || '')))) return `discount ${totals.discount}`;
  if (!ids.includes(txn.discount_id)) return `discount_id ${txn.discount_id} is not ${early.code}`;
  if (txn.discount && typeof txn.discount === 'object' && txn.discount.code != null && String(txn.discount.code).toUpperCase() !== String(early.code).toUpperCase()) return `discount code ${txn.discount.code} is not ${early.code}`;
  if (String(totals.discount) !== String(early.amount)) return `discount ${totals.discount} != ${early.amount}`;
  const net = Number(totals.total) - Number(totals.tax || 0);
  if (!Number.isInteger(net)) return `total ${totals.total} is not a number`;
  if (String(net) !== String(early.netTotal)) return `net total ${net} != ${early.netTotal}`;
  if (Number(pad.unitAmount) - Number(early.amount) !== Number(early.netTotal)) return 'earlyDiscount config does not add up';
  return null;
}

function matchTxn(txn, cfg) {
  const pad = cfg.paddle;
  const items = txn.items || [];
  if (items.length !== 1) return `${items.length} line items`;
  const item = items[0];
  const priceId = (item.price && item.price.id) || item.price_id;
  if (!pad.priceIds.includes(priceId)) return `price ${priceId} is not ${cfg.product}`;
  if (Number(item.quantity || 0) !== 1) return `quantity ${item.quantity}`;
  if (txn.currency_code !== pad.currency) return `currency ${txn.currency_code}`;
  const totals = (txn.details && txn.details.totals) || {};
  if (String(totals.subtotal) !== String(pad.unitAmount)) return `subtotal ${totals.subtotal} != ${pad.unitAmount}`;
  const discount = String(totals.discount == null ? '0' : totals.discount);
  if (discount !== '0' && discount !== '') { const why = matchEarly(txn, totals, pad); if (why) return why; } else if (txn.discount_id) return `discount_id ${txn.discount_id} with no discount amount`;
  if (txn.status !== 'completed') return `status ${txn.status}`;
  return null;
}

function plan(store, cfg) {
  const events = readJsonl(eventsFile(store)).sort((a, b) => String(a.occurred_at || '').localeCompare(String(b.occurred_at || '')) || String(a.received_at).localeCompare(String(b.received_at)));
  const emails = {}; const txns = {}; const adjustments = {};
  for (const e of events) {
    const d = e.data || {};
    if (e.event_type === 'customer.created' || e.event_type === 'customer.updated') { if (d.id && typeof d.email === 'string') emails[d.id] = d.email; }
    else if (e.event_type === 'transaction.completed' && TXN_RE.test(String(d.id))) txns[d.id] = d;
    else if ((e.event_type === 'adjustment.created' || e.event_type === 'adjustment.updated') && (d.action === 'refund' || d.action === 'chargeback') && TXN_RE.test(String(d.transaction_id))) adjustments[d.id] = d;
  }
  const approved = {};
  for (const a of Object.values(adjustments)) if (a.status === 'approved' || a.action === 'chargeback') (approved[a.transaction_id] = approved[a.transaction_id] || []).push(a);
  const ledger = ledgerState(store);
  const rows = [];
  for (const id of [...new Set([...Object.keys(txns), ...Object.keys(approved)])].sort()) {
    const txn = txns[id]; const state = (ledger[id] || {}).status; const row = { txn: id, ledger: state || 'NONE' };
    const adjs = approved[id] || [];
    if (adjs.length) {
      if (adjs.some(a => a.type === 'partial')) row.action = 'PARTIAL_REFUND_REVIEW';
      else if (state === 'REFUNDED') row.action = 'DONE';
      else if (state === 'ISSUED' || state === 'DELIVERED') row.action = 'REFUND';
      else row.action = 'REFUNDED_BEFORE_ISSUE';
    } else if (!txn) continue;
    else { const why = matchTxn(txn, cfg); if (why) Object.assign(row, { action: 'UNMATCHED', reason: why });
      else if (state === 'ISSUED' || state === 'DELIVERED' || state === 'REFUNDED') row.action = 'DONE';
      else { const email = (txn.custom_data && txn.custom_data.email) || emails[txn.customer_id || ''];
        if (typeof email === 'string' && EMAIL_RE.test(email)) Object.assign(row, { action: 'ISSUE', email }); else row.action = 'NEEDS_EMAIL'; } }
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------- fulfill
function draftEmail(cfg, email, txn, key) {
  return [
    `To: ${email}`,
    'Subject: Your Lights Out Pro key',
    '',
    'Thank you for buying Lights Out Pro.',
    '',
    'Your key:',
    '',
    key,
    '',
    'In Lights Out, open the Pro panel, paste it into "Have a key?" and press Use key.',
    'The key works offline on your Windows PCs. Keep this email.',
    'It is yours for life with every 11.x update. A later major version may be a paid upgrade, at a discount for Pro owners.',
    '',
    `Order: ${txn}`,
    `Refunds within ${cfg.refundDays || 30} days: reply to this email. A refunded key stops working after the next update.`,
    ''
  ].join('\n');
}

function fulfill(store, cfg, privateKey, pins = loadPinnedKeys()) {
  checkStore(store);
  const report = [];
  const outbox = path.join(store, 'outbox');
  const revokeFile = path.join(store, 'revoke-next-release.json');
  for (const row of plan(store, cfg)) {
    const { txn, action } = row;
    if (action === 'ISSUE') {
      const key = issueLicenseKey(privateKey, { to: txn });
      const check = verifyLicenseKey(key, pins);
      if (!check.ok) { report.push(`FAILED   ${txn}: self-check ${check.reason}; nothing issued`); continue; }
      fs.mkdirSync(outbox, { recursive: true });
      fs.writeFileSync(path.join(outbox, txn + '.txt'), draftEmail(cfg, row.email, txn, key), { mode: 0o600 });
      appendJsonl(ledgerFile(store), { schema: SCHEMA, at: new Date().toISOString(), txn, event: 'ISSUED', keyId: check.id });
      report.push(`ISSUED   ${txn} key ${check.id} -> draft outbox/${txn}.txt (send it, then: delivered --txn ${txn})`);
    } else if (action === 'REFUND') {
      const keyId = ledgerState(store)[txn].keyId;
      const list = fs.existsSync(revokeFile) ? JSON.parse(fs.readFileSync(revokeFile, 'utf8')) : [];
      if (keyId && !list.includes(keyId)) { list.push(keyId); fs.writeFileSync(revokeFile, JSON.stringify(list, null, 1) + '\n'); }
      appendJsonl(ledgerFile(store), { schema: SCHEMA, at: new Date().toISOString(), txn, event: 'REFUNDED', keyId });
      report.push(`REFUNDED ${txn}: key ${keyId} added to revoke-next-release.json`);
    } else if (action !== 'DONE') {
      report.push(`${action.padEnd(8)} ${txn}` + (row.reason ? `: ${row.reason}` : ''));
    }
  }
  return report;
}

function delivered(store, txn) {
  checkStore(store);
  const st = ledgerState(store)[txn];
  if (!st || st.status !== 'ISSUED') throw new Refused(`REFUSED: ${txn} is ${st ? st.status : 'not issued'}.`);
  appendJsonl(ledgerFile(store), { schema: SCHEMA, at: new Date().toISOString(), txn, event: 'DELIVERED', keyId: st.keyId });
  return `DELIVERED ${txn}`;
}

// ---------------------------------------------------------------- cli
function run(argv, io = { out: s => process.stdout.write(s + '\n'), err: s => process.stderr.write(s + '\n') }, env = process.env) {
  const cmd = argv[0];
  const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const store = opt('--store') && path.resolve(opt('--store'));
  try {
    if (cmd === 'receive') { io.out(receive(store, fs.readFileSync(opt('--body')), opt('--signature'), env[opt('--secret-env') || ''] || '')); return 0; }
    if (cmd === 'import') { io.out(JSON.stringify(importEvents(store, JSON.parse(fs.readFileSync(opt('--events'), 'utf8'))))); return 0; }
    if (cmd === 'plan') { checkStore(store); io.out(JSON.stringify(plan(store, loadCommerce(opt('--commerce'))).map(({ email, ...r }) => r), null, 2)); return 0; }
    if (cmd === 'fulfill') {
      let privateKey;
      try { privateKey = crypto.createPrivateKey(fs.readFileSync(path.resolve(opt('--key')), 'utf8')); } catch { io.err('Could not read that private key.'); return 1; }
      const lines = fulfill(store, loadCommerce(opt('--commerce')), privateKey);
      io.out(lines.length ? lines.join('\n') : 'Nothing to do.');
      return lines.some(l => l.startsWith('FAILED')) ? 1 : 0;
    }
    if (cmd === 'delivered') { io.out(delivered(store, opt('--txn'))); return 0; }
    if (cmd === 'revocations') { checkStore(store); const f = path.join(store, 'revoke-next-release.json'); io.out(fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '[]'); return 0; }
  } catch (e) {
    if (e instanceof Refused) { io.err(e.message); return 1; }
    throw e;
  }
  io.err('Usage: paddle-fulfillment.js receive|import|plan|fulfill|delivered|revocations --store DIR ...');
  return 2;
}

if (require.main === module) process.exitCode = run(process.argv.slice(2));
module.exports = { run, receive, importEvents, plan, fulfill, delivered, verifySignature, matchTxn, Refused };
