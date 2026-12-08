#!/usr/bin/env node
'use strict';

// Check an exported nightly proof file offline. No network, no Lights Out
// install, Node's own crypto only (via ../proofVerify.js).
//
//   node verify-night-proof.js lights-out-night-proof.json [--pin SHA256:…]
//   node verify-night-proof.js lights-out-night-proof.json --ssh-out folder
//
// --pin is the key fingerprint shown in Lights Out (Proof › Nightly proof)
// that you wrote down earlier. Without it, the file's own key is trusted.
// --ssh-out writes each night as its exact signed bytes plus a .sig file and
// an allowed_signers file, so stock OpenSSH can check them with no code from
// this project: ssh-keygen -Y verify -f allowed_signers -I lights-out-night-proof
// -n lights-out-night -s night-….json.sig < night-….json

const fs = require('node:fs');
const path = require('node:path');
const proof = require('../proofVerify');

function parseArgs(argv) {
  const args = { file: null, pin: null, sshOut: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pin') args.pin = argv[++i];
    else if (a === '--ssh-out') args.sshOut = argv[++i];
    else if (a === '--json') args.json = true;
    else if (!args.file) args.file = a;
    else throw new Error('Unexpected argument: ' + a);
  }
  if (!args.file) throw new Error('Usage: verify-night-proof.js <bundle.json> [--pin SHA256:…] [--ssh-out folder] [--json]');
  return args;
}

function writeSshFiles(bundle, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const signersFile = path.join(dir, 'allowed_signers');
  fs.writeFileSync(signersFile, `${proof.SIGNER_PRINCIPAL} namespaces="${proof.NAMESPACE}" ${bundle.publicKey}\n`);
  const commands = [];
  for (const record of bundle.receipts || []) {
    const night = String(record.body && record.body.night).replace(/[^0-9-]/g, '');
    const name = `night-${night}-${record.body.seq}.json`;
    fs.writeFileSync(path.join(dir, name), proof.bodyBytes(record.body));
    fs.writeFileSync(path.join(dir, name + '.sig'), record.signature);
    commands.push(`ssh-keygen -Y verify -f allowed_signers -I ${proof.SIGNER_PRINCIPAL} -n ${proof.NAMESPACE} -s ${name}.sig < ${name}`);
  }
  return commands;
}

function main(argv) {
  const args = parseArgs(argv);
  const bundle = JSON.parse(fs.readFileSync(args.file, 'utf8'));
  const result = proof.verifyBundle(bundle, { pin: args.pin });
  if (args.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  else {
    for (const n of result.nights) console.log(`${n.ok ? 'OK  ' : 'FAIL'} ${n.night} #${n.seq}${n.ok ? '' : '  ' + n.problems.join(', ')}`);
    console.log('');
    console.log(`Key: ${result.fingerprint || bundle.fingerprint || 'unknown'}${result.pinned ? ' (matches your pin)' : ' (not pinned: pass --pin to check it is yours)'}`);
    if (result.startsAtSeq > 0) console.log(`Chain checked from night #${result.startsAtSeq}; older nights were pruned on the PC.`);
    console.log(result.ok ? `Verified: ${result.count} night(s), signatures valid, chain unbroken.`
      : `NOT verified: ${result.reason}${result.failed ? ` (${result.failed} of ${result.count} night(s) failed)` : ''}.`);
  }
  if (args.sshOut && bundle.publicKey) {
    const commands = writeSshFiles(bundle, args.sshOut);
    if (!args.json) { console.log(`\nWrote ${commands.length} night(s) to ${args.sshOut}. In that folder run, for example:`); console.log(commands[commands.length - 1] || ''); }
  }
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
module.exports = { main, writeSshFiles };
