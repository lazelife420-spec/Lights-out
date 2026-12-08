'use strict';
// The suspend helper compiled by csc v4 carries a build time and a random module id.
// pe-deterministic.js derives both from the file's content so two builds match.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { normalize, mvidOffset, locate } = require('../scripts/pe-deterministic');

// A minimal PE32+ image with a CLR header, metadata root, #~ (Module table only) and #GUID.
function fakeAssembly({ timestamp = 0x5f5e1000, mvid = crypto.randomBytes(16), code = 'helper', debug = false } = {}) {
  const buf = Buffer.alloc(0x600);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x40, 0x3c);
  buf.writeUInt32LE(0x00004550, 0x40);
  buf.writeUInt16LE(0x8664, 0x44);
  buf.writeUInt16LE(1, 0x46);
  buf.writeUInt32LE(timestamp, 0x48);
  buf.writeUInt16LE(240, 0x54);
  const opt = 0x58;
  buf.writeUInt16LE(0x20b, opt);
  buf.writeUInt32LE(16, opt + 108);
  const dirs = opt + 112;
  buf.writeUInt32LE(0x2000, dirs + 14 * 8);
  buf.writeUInt32LE(72, dirs + 14 * 8 + 4);
  if (debug) { buf.writeUInt32LE(0x2300, dirs + 6 * 8); buf.writeUInt32LE(28, dirs + 6 * 8 + 4); }
  const section = opt + 240;
  buf.write('.text', section, 'latin1');
  buf.writeUInt32LE(0x1000, section + 8);
  buf.writeUInt32LE(0x2000, section + 12);
  buf.writeUInt32LE(0x400, section + 16);
  buf.writeUInt32LE(0x200, section + 20);
  const file = rva => 0x200 + rva - 0x2000;
  buf.writeUInt32LE(72, file(0x2000));
  buf.writeUInt32LE(0x2048, file(0x2000) + 8);
  const root = file(0x2048);
  buf.writeUInt32LE(0x424a5342, root);
  buf.writeUInt16LE(1, root + 4);
  buf.writeUInt16LE(1, root + 6);
  buf.writeUInt32LE(12, root + 12);
  buf.write('v4.0.30319', root + 16, 'latin1');
  let at = root + 16 + 12;
  buf.writeUInt16LE(2, at + 2);
  at += 4;
  const tablesAt = 0x80;
  const guidAt = 0x100;
  buf.writeUInt32LE(tablesAt, at); buf.writeUInt32LE(0x40, at + 4); buf.write('#~\0\0', at + 8, 'latin1'); at += 12;
  buf.writeUInt32LE(guidAt, at); buf.writeUInt32LE(16, at + 4); buf.write('#GUID\0\0\0', at + 8, 'latin1');
  const tables = root + tablesAt;
  buf[tables + 4] = 2;
  buf[tables + 6] = 0;
  buf.writeBigUInt64LE(1n, tables + 8);
  buf.writeUInt32LE(1, tables + 24);
  buf.writeUInt16LE(1, tables + 28 + 4); // Module row: Generation, Name, Mvid = 1
  mvid.copy(buf, root + guidAt);
  buf.write(code, 0x500, 'latin1');
  return buf;
}

test('two compiles that differ only in build time and module id normalize to identical bytes', () => {
  const a = fakeAssembly({ timestamp: 0x60000001 });
  const b = fakeAssembly({ timestamp: 0x6abcdef0 });
  assert.notDeepEqual(a, b);
  const na = normalize(a);
  const nb = normalize(b);
  assert.deepEqual(na, nb);
  assert.deepEqual(normalize(na), na, 'normalizing twice changes nothing');
});

test('different code still gives a different module id and build stamp', () => {
  const a = normalize(fakeAssembly({ code: 'helper v1' }));
  const b = normalize(fakeAssembly({ code: 'helper v2' }));
  const pe = locate(a);
  const mvid = mvidOffset(a, pe);
  assert.notDeepEqual(a.subarray(mvid, mvid + 16), b.subarray(mvid, mvid + 16));
  assert.notEqual(a.readUInt32LE(pe.timestamp), b.readUInt32LE(pe.timestamp));
  assert.equal(a[mvid + 7] >> 4, 4, 'module id is a version 4 GUID');
  assert.equal(a.readUInt32LE(pe.timestamp) >>> 31, 0, 'stamp is a positive time');
});

test('a debug directory (build path, PDB id) and non-PE input are refused', () => {
  assert.throws(() => normalize(fakeAssembly({ debug: true })), /debug directory/);
  assert.throws(() => normalize(Buffer.from('not a program')), /Not a PE file/);
});

test('the packager normalizes the suspend helper and compiles it without debug info', () => {
  const scripts = path.join(__dirname, '..', 'scripts');
  assert.match(fs.readFileSync(path.join(scripts, 'build-windows-suspend.ps1'), 'utf8'), /\/debug- /);
  const packager = fs.readFileSync(path.join(scripts, 'package-native-windows.ps1'), 'utf8');
  const build = packager.indexOf("'build-windows-suspend.ps1'");
  const fix = packager.indexOf("'pe-deterministic.js'");
  assert.ok(build > 0 && fix > build, 'normalized right after it is compiled, before anything is hashed or zipped');
  assert.ok(fix < packager.indexOf('Write-PortableZip $UnpackedDir'));
});
