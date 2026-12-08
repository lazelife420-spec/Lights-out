#!/usr/bin/env node
// Check a Lights Out share file or catalog without the app (docs/STORE_V1.md).
//   node electron/scripts/verify-share.js file.lightsout-share.json
//   node electron/scripts/verify-share.js store/catalog.json
// Exit 0 when every signature checks out, 1 otherwise.
'use strict';

const fs = require('fs');
const share = require('../storeShare');

const file = process.argv[2];
if (!file) { console.error('Usage: verify-share.js <share-or-catalog.json>'); process.exit(2); }
const text = fs.readFileSync(file, 'utf8');
let parsed;
try { parsed = JSON.parse(text); } catch { console.error('Not JSON.'); process.exit(1); }

if (parsed && parsed.lightsOutCatalog) {
  const result = share.parseCatalogText(text, { requireSigned: false });
  if (!result.ok) { console.error(`Not a catalog: ${result.error}`); process.exit(1); }
  for (const item of result.items) {
    console.log(`${item.signed ? 'SIGNED  ' : 'UNSIGNED'} ${item.kind.padEnd(6)} ${item.item.name}${item.signed ? `  by ${item.signer.fingerprint}` : ''}`);
  }
  console.log(`${result.items.length} items, ${result.skipped} rejected.`);
  process.exit(result.skipped ? 1 : 0);
}

const result = share.parseShareText(text);
if (!result.ok) { console.error(`Rejected: ${result.error}`); process.exit(1); }
console.log(`${share.KIND_LABELS[result.kind]}: ${result.item.name}`);
console.log(result.signed ? `Signature OK. Maker key ${result.signer.fingerprint}${result.signer.name ? ` (${result.signer.name})` : ''}, signed ${result.signedAt}.` : 'No signature (plain file).');
if (result.ignored.length) console.log(`Ignored fields: ${result.ignored.map(i => i.path).join(', ')}`);
process.exit(0);
