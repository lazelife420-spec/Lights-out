'use strict';
// Owner-held signature on a release's SHA256SUMS.txt — proof without renting trust.
//
// The owner keeps one Ed25519 SSH key offline and signs SHA256SUMS.txt with the
// ssh-keygen that ships with Windows, macOS and Linux:
//
//   node scripts/release-signature.js sign <dir> --key <path to private key>
//     (runs: ssh-keygen -Y sign -f <key> -n file <dir>/SHA256SUMS.txt; ssh-keygen
//      asks for the passphrase itself — this script never reads the private key)
//
// Anyone can then check the signature against the public key pinned in this
// repository (release-signing/allowed_signers) and on theprooffoundry.com:
//
//   node scripts/release-signature.js verify <dir> [--require]
//   ssh-keygen -Y verify -f allowed_signers -I lights-out-releases -n file \
//     -s SHA256SUMS.txt.sig < SHA256SUMS.txt
//
// The verifier below is a dependency-free implementation of OpenSSH's SSHSIG
// format (PROTOCOL.sshsig) for ssh-ed25519 keys, so CI and the release tooling
// can check a signature without ssh-keygen.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const MAGIC = Buffer.from('SSHSIG');
const NAMESPACE = 'file';
const PRINCIPAL = 'lights-out-releases';
const SUMS = 'SHA256SUMS.txt';
const SIG = 'SHA256SUMS.txt.sig';
const DEFAULT_SIGNERS = path.join(__dirname, '..', 'release-signing', 'allowed_signers');

function sshString(buf) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(buf.length);
  return Buffer.concat([len, buf]);
}

function reader(buf) {
  let at = 0;
  const need = n => { if (at + n > buf.length) throw new Error('Signature is truncated'); };
  return {
    bytes(n) { need(n); const out = buf.subarray(at, at + n); at += n; return out; },
    u32() { need(4); const v = buf.readUInt32BE(at); at += 4; return v; },
    string() { return this.bytes(this.u32()); },
    done() { return at === buf.length; }
  };
}

function ed25519Key(raw) {
  if (raw.length !== 32) throw new Error('ssh-ed25519 public key must be 32 bytes');
  return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
}

// The SSH wire form of an ssh-ed25519 public key: string "ssh-ed25519", string key.
function wirePublicKey(raw) {
  return Buffer.concat([sshString(Buffer.from('ssh-ed25519')), sshString(raw)]);
}

function parseWirePublicKey(blob) {
  const r = reader(blob);
  const type = r.string().toString();
  if (type !== 'ssh-ed25519') throw new Error(`Only ssh-ed25519 release keys are accepted, not ${type}`);
  const raw = r.string();
  if (!r.done()) throw new Error('Unexpected data after the public key');
  ed25519Key(raw);
  return raw;
}

function unarmor(text) {
  const m = String(text).match(/-----BEGIN SSH SIGNATURE-----([\s\S]*?)-----END SSH SIGNATURE-----/);
  if (!m) throw new Error('Not an SSH signature (no BEGIN/END SSH SIGNATURE block)');
  return Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
}

function armor(blob) {
  const b64 = blob.toString('base64').match(/.{1,70}/g).join('\n');
  return `-----BEGIN SSH SIGNATURE-----\n${b64}\n-----END SSH SIGNATURE-----\n`;
}

function parseSignature(text) {
  const r = reader(unarmor(text));
  if (!r.bytes(6).equals(MAGIC)) throw new Error('Not an SSHSIG signature');
  const version = r.u32();
  if (version !== 1) throw new Error(`Unsupported SSHSIG version ${version}`);
  const publicKey = parseWirePublicKey(r.string());
  const namespace = r.string().toString();
  const reserved = r.string();
  const hashAlgorithm = r.string().toString();
  const sr = reader(r.string());
  const sigType = sr.string().toString();
  if (sigType !== 'ssh-ed25519') throw new Error(`Unsupported signature type ${sigType}`);
  const signature = sr.string();
  if (!sr.done() || !r.done()) throw new Error('Unexpected data after the signature');
  return { publicKey, namespace, reserved, hashAlgorithm, signature };
}

function signedData(namespace, reserved, hashAlgorithm, message) {
  const digest = crypto.createHash(hashAlgorithm).update(message).digest();
  return Buffer.concat([MAGIC, sshString(Buffer.from(namespace)), sshString(reserved), sshString(Buffer.from(hashAlgorithm)), sshString(digest)]);
}

// allowed_signers: "principals [options] ssh-ed25519 BASE64 [comment]" per line (ssh-keygen(1)).
// Options (cert-authority, namespaces=, valid-after=, valid-before=) are refused rather than
// half-honoured: a key pinned here is a plain release key for the "file" namespace.
function parseAllowedSigners(text) {
  const keys = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const fields = line.split(/\s+/);
    const typeAt = fields.indexOf('ssh-ed25519');
    if (typeAt < 1) throw new Error(`allowed_signers line is not "principal ssh-ed25519 KEY": ${line}`);
    if (typeAt > 1) throw new Error(`allowed_signers options are not supported: ${fields.slice(1, typeAt).join(' ')}`);
    const principals = fields[0].split(',');
    const raw = parseWirePublicKey(Buffer.from(fields[typeAt + 1] || '', 'base64'));
    keys.push({ principals, raw, fingerprint: fingerprint(raw) });
  }
  return keys;
}

// The same SHA256 fingerprint ssh-keygen -l prints.
function fingerprint(raw) {
  return 'SHA256:' + crypto.createHash('sha256').update(wirePublicKey(raw)).digest('base64').replace(/=+$/, '');
}

function verifyMessage(message, signatureText, signersText, { principal = PRINCIPAL } = {}) {
  const sig = parseSignature(signatureText);
  if (sig.namespace !== NAMESPACE) throw new Error(`Signature namespace is "${sig.namespace}", expected "${NAMESPACE}"`);
  if (!['sha256', 'sha512'].includes(sig.hashAlgorithm)) throw new Error(`Unsupported hash ${sig.hashAlgorithm}`);
  const keys = parseAllowedSigners(signersText).filter(k => k.principals.includes(principal));
  if (!keys.length) throw new Error(`No release key is pinned for ${principal} yet`);
  const key = keys.find(k => k.raw.equals(sig.publicKey));
  if (!key) throw new Error(`Signed by ${fingerprint(sig.publicKey)}, which is not a pinned release key`);
  const ok = crypto.verify(null, signedData(sig.namespace, sig.reserved, sig.hashAlgorithm, message), ed25519Key(key.raw), sig.signature);
  if (!ok) throw new Error('Signature does not match SHA256SUMS.txt');
  return { status: 'verified', principal, fingerprint: key.fingerprint };
}

// Signs with an in-memory Ed25519 KeyObject. Used by tests to build fixtures; real
// releases are signed by ssh-keygen with the owner's offline key (see sign()).
function signMessage(message, privateKey, { namespace = NAMESPACE, hashAlgorithm = 'sha512' } = {}) {
  const jwk = crypto.createPublicKey(privateKey).export({ format: 'jwk' });
  const raw = Buffer.from(jwk.x, 'base64url');
  const sig = crypto.sign(null, signedData(namespace, Buffer.alloc(0), hashAlgorithm, message), privateKey);
  const blob = Buffer.concat([MAGIC, Buffer.from([0, 0, 0, 1]), sshString(wirePublicKey(raw)), sshString(Buffer.from(namespace)),
    sshString(Buffer.alloc(0)), sshString(Buffer.from(hashAlgorithm)),
    sshString(Buffer.concat([sshString(Buffer.from('ssh-ed25519')), sshString(sig)]))]);
  return armor(blob);
}

function allowedSignersLine(publicKey, principal = PRINCIPAL) {
  const key = publicKey.type === 'public' ? publicKey : crypto.createPublicKey(publicKey);
  const raw = Buffer.from(key.export({ format: 'jwk' }).x, 'base64url');
  return `${principal} ssh-ed25519 ${wirePublicKey(raw).toString('base64')}`;
}

// Checks <dir>/SHA256SUMS.txt.sig. Returns { status: 'unsigned' } when there is no
// signature and require is false; throws on a bad, foreign or required-but-missing one.
function verifyDirectory(dir, { require = false, signers = DEFAULT_SIGNERS } = {}) {
  const sumsPath = path.join(dir, SUMS);
  const sigPath = path.join(dir, SIG);
  if (!fs.existsSync(sigPath)) {
    if (require) throw new Error(`${SIG} is required but missing in ${dir}`);
    return { status: 'unsigned' };
  }
  if (!fs.existsSync(signers)) throw new Error(`Pinned release key file not found: ${signers}`);
  return verifyMessage(fs.readFileSync(sumsPath), fs.readFileSync(sigPath, 'utf8'), fs.readFileSync(signers, 'utf8'));
}

function sign(dir, keyPath, { sshKeygen = 'ssh-keygen', signers = DEFAULT_SIGNERS } = {}) {
  const sumsPath = path.join(dir, SUMS);
  if (!fs.existsSync(sumsPath)) throw new Error(`${SUMS} not found in ${dir}`);
  if (!keyPath) throw new Error('--key <path to your release private key> is required');
  fs.rmSync(path.join(dir, SIG), { force: true });
  const run = spawnSync(sshKeygen, ['-Y', 'sign', '-f', keyPath, '-n', NAMESPACE, sumsPath], { stdio: 'inherit' });
  if (run.error) throw new Error(`Could not run ssh-keygen: ${run.error.message}`);
  if (run.status !== 0) throw new Error(`ssh-keygen -Y sign failed (${run.status})`);
  return verifyDirectory(dir, { require: true, signers });
}

function cliArg(name) {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
}

if (require.main === module) {
  const [action, dir] = process.argv.slice(2);
  try {
    if (!dir || !['sign', 'verify'].includes(action)) throw new Error('Usage: release-signature.js sign|verify DIR [--key KEY] [--require] [--signers FILE]');
    const signers = cliArg('--signers') ? path.resolve(cliArg('--signers')) : DEFAULT_SIGNERS;
    const result = action === 'sign'
      ? sign(path.resolve(dir), cliArg('--key'), { signers })
      : verifyDirectory(path.resolve(dir), { require: process.argv.includes('--require'), signers });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(`Release signature: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { verifyMessage, verifyDirectory, signMessage, sign, parseAllowedSigners, parseSignature, allowedSignersLine, fingerprint,
  PRINCIPAL, NAMESPACE, SUMS, SIG, DEFAULT_SIGNERS };
