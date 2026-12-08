'use strict';
// Owner-only: make the Pro signing key pair, or sign one Pro license key.
// Run on the owner's PC. The private key never goes in the repo.
//
//   node scripts/issue-license.js --keygen <folder outside the repo>
//     Writes lights-out-license-private.pem there and prints the public key
//     line to add to electron/license/public-keys.json.
//   node scripts/issue-license.js --key <private.pem> [--to "label"]
//     Prints one LO1- license key for a buyer.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { issueLicenseKey, verifyLicenseKey, publicKeyEntry } = require('../license');

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const repoRoot = path.resolve(__dirname, '..', '..');

if (opt('--keygen')) {
  const dir = path.resolve(opt('--keygen'));
  if (dir === repoRoot || dir.startsWith(repoRoot + path.sep)) {
    console.error('Refusing to write the private key inside the repository.');
    process.exit(2);
  }
  const file = path.join(dir, 'lights-out-license-private.pem');
  if (fs.existsSync(file)) { console.error('Refusing to overwrite ' + file); process.exit(2); }
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
  console.log('Private key: ' + file + ' (back it up offline; it cannot be recovered)');
  console.log('Add this line to electron/license/public-keys.json:');
  console.log(JSON.stringify(publicKeyEntry(publicKey)));
} else if (opt('--key')) {
  const privateKey = crypto.createPrivateKey(fs.readFileSync(opt('--key'), 'utf8'));
  const key = issueLicenseKey(privateKey, { to: opt('--to') });
  const check = verifyLicenseKey(key, { publicKeys: [publicKeyEntry(crypto.createPublicKey(privateKey))] });
  if (!check.ok) { console.error('Self-check failed: ' + check.reason); process.exit(1); }
  console.log(key);
} else {
  console.error('Usage: issue-license.js --keygen <dir> | --key <private.pem> [--to label]');
  process.exit(2);
}
