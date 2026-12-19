'use strict';
// Owner-only: answer one founder-key request. Pro is free for people who used
// Lights Out 11.6.0 or earlier before Pro opened, and for beta testers. Runs
// on the owner's PC next to the signing key. It opens no port and sends no
// email: it writes a reply for the owner to send. Not shipped in the app.
//
//   node scripts/founder-key.js issue --store DIR --key PRIVATE.pem --email X
//        --why used-before --history "<the line from their email>" [--opened YYYY-MM-DD]
//   node scripts/founder-key.js issue --store DIR --key PRIVATE.pem --email X --why beta
//        One key per email address. Asking again returns the same draft, never
//        a second key. used-before needs their history line, and its first
//        night must be before the day Pro opened (--opened, once it has).
//   node scripts/founder-key.js delivered --store DIR --ref FK-...   after sending
//   node scripts/founder-key.js list --store DIR
//
// The store must be outside the repository: the drafts hold addresses and
// keys. The ledger holds neither: a hash of the address, the key id, the why.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { issueLicenseKey, verifyLicenseKey, loadPinnedKeys } = require('../license');

const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;
const HISTORY_RE = /^Lights Out (\d+)\.(\d+)\.(\d+)\S* on this PC: first night (\d{4}-\d{2}-\d{2}), (\d+) (?:runs?|nights) recorded \((\d+) real\)\.$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const repoRoot = path.resolve(__dirname, '..', '..');

class Refused extends Error {}

function checkStore(store) {
  if (!store) throw new Refused('REFUSED: --store is required.');
  const dir = path.resolve(store);
  if (dir === repoRoot || dir.startsWith(repoRoot + path.sep)) throw new Refused('REFUSED: the store must be outside the repository.');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const ledgerFile = dir => path.join(dir, 'founder-keys.jsonl');
function rows(dir) {
  let text = '';
  try { text = fs.readFileSync(ledgerFile(dir), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line));
}
const append = (dir, row) => fs.appendFileSync(ledgerFile(dir), JSON.stringify(row) + '\n', { mode: 0o600 });
const who = email => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');

function firstNight(history) {
  const m = HISTORY_RE.exec(String(history || '').trim());
  if (!m || !Number.isFinite(Date.parse(m[4] + 'T00:00:00Z'))) throw new Refused('REFUSED: that is not a Lights Out history line. Ask them to press "copy my history line" in Settings, App & Pro.');
  if (Number(m[5]) < 1) throw new Refused('REFUSED: the history line shows no runs.');
  return m[4];
}

function draft(email, key, ref) {
  return [
    `To: ${email}`,
    'Subject: Your free Lights Out Pro key',
    '',
    'Thank you for using Lights Out early. Pro is yours, free.',
    '',
    'Your key:',
    '',
    key,
    '',
    'In Lights Out, open Settings, App & Pro, paste it into "Have a key?" and press Use key.',
    'It works offline on your Windows PCs. Keep this email.',
    'It is yours for life with every 11.x update. A later major version may be a paid upgrade, at a discount for Pro owners.',
    '',
    `Reference: ${ref}`,
    ''
  ].join('\n');
}

function issue(store, { email, why, history, opened }, privateKey, pins = loadPinnedKeys()) {
  const dir = checkStore(store);
  if (!EMAIL_RE.test(String(email || '').trim())) throw new Refused('REFUSED: --email must be one email address.');
  if (why !== 'used-before' && why !== 'beta') throw new Refused('REFUSED: --why must be used-before or beta.');
  if (opened !== undefined && !DATE_RE.test(opened)) throw new Refused('REFUSED: --opened must be a date, YYYY-MM-DD.');
  let first = null;
  if (why === 'used-before') {
    first = firstNight(history);
    if (opened && first >= opened) throw new Refused(`REFUSED: their first night (${first}) is not before the day Pro opened (${opened}).`);
  }
  const hash = who(email);
  const before = rows(dir).find(r => r.event === 'ISSUED' && r.who === hash);
  if (before) return `ALREADY  ${before.ref}: this address has key ${before.keyId}. No second key was made. Draft: outbox/${before.ref}.txt`;
  const ref = 'FK-' + hash.slice(0, 10).toUpperCase();
  const key = issueLicenseKey(privateKey, { to: `Founder ${ref}` });
  const check = verifyLicenseKey(key, pins);
  if (!check.ok) throw new Refused(`REFUSED: self-check failed (${check.reason}). This private key is not the one this build accepts. Nothing was issued.`);
  fs.mkdirSync(path.join(dir, 'outbox'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'outbox', ref + '.txt'), draft(String(email).trim(), key, ref), { mode: 0o600 });
  append(dir, { at: new Date().toISOString(), event: 'ISSUED', ref, who: hash, keyId: check.id, why, firstNight: first });
  return `ISSUED   ${ref}: key ${check.id}. Send outbox/${ref}.txt, then: delivered --ref ${ref}`;
}

function delivered(store, ref) {
  const dir = checkStore(store);
  const all = rows(dir).filter(r => r.ref === ref);
  if (!all.length) throw new Refused(`REFUSED: ${ref || 'that reference'} was not issued.`);
  if (all.some(r => r.event === 'DELIVERED')) return `ALREADY  ${ref} is marked delivered.`;
  append(dir, { at: new Date().toISOString(), event: 'DELIVERED', ref });
  return `DELIVERED ${ref}`;
}

function list(store) {
  const all = rows(checkStore(store));
  return all.filter(r => r.event === 'ISSUED').map(r => `${r.ref}  ${r.at.slice(0, 10)}  ${r.why}  key ${r.keyId}  ${all.some(d => d.ref === r.ref && d.event === 'DELIVERED') ? 'sent' : 'NOT SENT YET'}`);
}

function run(argv, io = { out: s => process.stdout.write(s + '\n'), err: s => process.stderr.write(s + '\n') }, pins = undefined) {
  const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  try {
    if (argv[0] === 'issue') {
      let privateKey;
      try { privateKey = crypto.createPrivateKey(fs.readFileSync(path.resolve(opt('--key')), 'utf8')); } catch { io.err('Could not read that private key.'); return 1; }
      io.out(issue(opt('--store'), { email: opt('--email'), why: opt('--why'), history: opt('--history'), opened: opt('--opened') }, privateKey, pins || loadPinnedKeys()));
      return 0;
    }
    if (argv[0] === 'delivered') { io.out(delivered(opt('--store'), opt('--ref'))); return 0; }
    if (argv[0] === 'list') { io.out(list(opt('--store')).join('\n') || 'No founder keys yet.'); return 0; }
  } catch (e) {
    if (e instanceof Refused) { io.err(e.message); return 1; }
    throw e;
  }
  io.err('Usage: founder-key.js issue|delivered|list --store DIR ...');
  return 2;
}

if (require.main === module) process.exitCode = run(process.argv.slice(2));
module.exports = { run, issue, delivered, list, firstNight, Refused };
