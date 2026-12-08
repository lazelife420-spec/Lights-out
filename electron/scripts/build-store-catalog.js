#!/usr/bin/env node
// Rebuild the community catalog (store/catalog.json) from store/items/*.json
// (docs/STORE_V1.md). Every item must be a signed share whose signature
// checks out; anything else fails the build, so a pull request cannot add an
// altered or unsigned item.
//   node electron/scripts/build-store-catalog.js          write the catalog
//   node electron/scripts/build-store-catalog.js --check  fail if it is stale
'use strict';

const fs = require('fs');
const path = require('path');
const share = require('../storeShare');

const root = path.join(__dirname, '..', '..', 'store');
const itemsDir = path.join(root, 'items');
const out = path.join(root, 'catalog.json');

function build() {
  const files = fs.existsSync(itemsDir) ? fs.readdirSync(itemsDir).filter(f => f.endsWith('.json')).sort() : [];
  const items = [];
  const seen = new Set();
  const errors = [];
  for (const name of files) {
    const text = fs.readFileSync(path.join(itemsDir, name), 'utf8');
    const result = share.parseShareText(text);
    if (!result.ok) { errors.push(`${name}: ${result.error}`); continue; }
    if (!result.signed) { errors.push(`${name}: not signed`); continue; }
    if (seen.has(result.hash)) { errors.push(`${name}: duplicate of another item`); continue; }
    seen.add(result.hash);
    items.push(JSON.parse(text));
  }
  return { text: `${JSON.stringify(share.buildCatalog('Lights Out community', items), null, 1)}\n`, errors, count: items.length };
}

if (require.main === module) {
  const { text, errors, count } = build();
  if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : '';
    if (current !== text) { console.error('store/catalog.json is stale: run node electron/scripts/build-store-catalog.js'); process.exit(1); }
    console.log(`store/catalog.json is current (${count} items).`);
  } else {
    fs.writeFileSync(out, text);
    console.log(`Wrote ${out}: ${count} items.`);
  }
}

module.exports = { build };
