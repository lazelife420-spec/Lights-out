'use strict';
// Owner-only: make the Pro signing key pair, sign Pro license keys, and check
// them. Run on the owner's PC. The private key never goes in the repo and is
// never printed.
//
//   node scripts/issue-license.js --keygen <folder outside the repo>
//     Writes lights-out-license-private.pem there (refuses to overwrite) and
//     prints the PUBLIC key line for electron/license/public-keys.json.
//   node scripts/issue-license.js --key <private.pem> [--to "label"] [--count N] [--out <file>]
//     Signs N (default 1) LO1- keys. Each is checked against the keys pinned
//     in the app before it is handed out. Keys go to stdout, or to --out (a
//     file outside the repo, never overwritten). Every key's id, date and
//     label (never the key itself) is added to issued-keys.csv beside the
//     private key, so a leaked key can be revoked by id (license/revoked.json).
//   node scripts/issue-license.js --pubcheck <private.pem>
//     Says whether that private key's public half is pinned in this build.
//   node scripts/issue-license.js --check <LO1-key>
//     Checks one key against this build's pinned keys and revocation list.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { issueLicenseKey, verifyLicenseKey, publicKeyEntry, loadPinnedKeys } = require('../license');

const repoRoot = path.resolve(__dirname, '..', '..');
const insideRepo = target => {
  const dir = path.resolve(target);
  return dir === repoRoot || dir.startsWith(repoRoot + path.sep);
};

function readPrivateKey(file) {
  return crypto.createPrivateKey(fs.readFileSync(path.resolve(file), 'utf8'));
}

function pinnedMatch(privateKey, pins = loadPinnedKeys()) {
  return pins.publicKeys.includes(publicKeyEntry(crypto.createPublicKey(privateKey)));
}

function csvField(text) {
  const s = String(text || '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function run(argv, io = { out: s => process.stdout.write(s + '\n'), err: s => process.stderr.write(s + '\n') }, pinsOverride = null) {
  const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const pinsNow = () => pinsOverride || loadPinnedKeys();

  if (opt('--keygen')) {
    const dir = path.resolve(opt('--keygen'));
    if (insideRepo(dir)) { io.err('Refusing to write the private key inside the repository.'); return 2; }
    const file = path.join(dir, 'lights-out-license-private.pem');
    if (fs.existsSync(file)) { io.err('Refusing to overwrite ' + file); return 2; }
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
    io.out('Private key: ' + file + ' (back it up offline; it cannot be recovered)');
    io.out('Add this line to electron/license/public-keys.json:');
    io.out(JSON.stringify(publicKeyEntry(publicKey)));
    return 0;
  }

  if (opt('--pubcheck')) {
    let privateKey;
    try { privateKey = readPrivateKey(opt('--pubcheck')); } catch { io.err('Could not read that private key.'); return 1; }
    const ok = pinnedMatch(privateKey, pinsNow());
    io.out(ok ? 'MATCH: this private key signs keys this build accepts.' : 'NO MATCH: this build does not pin this key.');
    return ok ? 0 : 1;
  }

  if (opt('--check')) {
    const result = verifyLicenseKey(opt('--check'), pinsNow());
    io.out(result.ok ? `VALID: id ${result.id}, issued ${result.issued}${result.to ? ', to ' + result.to : ''}` : `INVALID: ${result.reason}`);
    return result.ok ? 0 : 1;
  }

  if (opt('--key')) {
    const keyFile = path.resolve(opt('--key'));
    let privateKey;
    try { privateKey = readPrivateKey(keyFile); } catch { io.err('Could not read that private key.'); return 1; }
    const pins = pinsNow();
    if (!pinnedMatch(privateKey, pins)) { io.err('This private key is not pinned in electron/license/public-keys.json; keys it signs would not work. Nothing was issued.'); return 1; }
    const count = opt('--count') === undefined ? 1 : Number(opt('--count'));
    if (!Number.isInteger(count) || count < 1 || count > 500) { io.err('--count must be 1 to 500.'); return 2; }
    const to = opt('--to');
    if (to !== undefined && (to.length > 80 || /@/.test(to))) { io.err('--to is a short label of up to 80 characters, never an email address.'); return 2; }
    const outFile = opt('--out') ? path.resolve(opt('--out')) : null;
    if (outFile && insideRepo(outFile)) { io.err('Refusing to write license keys inside the repository.'); return 2; }
    if (outFile && fs.existsSync(outFile)) { io.err('Refusing to overwrite ' + outFile); return 2; }
    const keys = [];
    const rows = [];
    for (let i = 0; i < count; i++) {
      const key = issueLicenseKey(privateKey, { to });
      const check = verifyLicenseKey(key, pins);
      if (!check.ok) { io.err('Self-check failed: ' + check.reason + '. Nothing was issued.'); return 1; }
      keys.push(key);
      rows.push([check.id, check.issued, check.to].map(csvField).join(','));
    }
    const ledger = path.join(path.dirname(keyFile), 'issued-keys.csv');
    const header = fs.existsSync(ledger) ? '' : 'id,issued,to\n';
    fs.appendFileSync(ledger, header + rows.join('\n') + '\n', { mode: 0o600 });
    if (outFile) {
      fs.writeFileSync(outFile, keys.join('\n') + '\n', { mode: 0o600, flag: 'wx' });
      io.out(`Wrote ${keys.length} key${keys.length === 1 ? '' : 's'} to ${outFile}; ids logged in ${ledger}.`);
    } else {
      for (const key of keys) io.out(key);
    }
    return 0;
  }

  io.err('Usage: issue-license.js --keygen <dir> | --key <private.pem> [--to label] [--count N] [--out file] | --pubcheck <private.pem> | --check <key>');
  return 2;
}

if (require.main === module) process.exitCode = run(process.argv.slice(2));
module.exports = { run, pinnedMatch };
