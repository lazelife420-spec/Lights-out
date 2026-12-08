'use strict';
// Makes a .NET executable built by the Windows .NET Framework C# compiler
// (csc.exe v4, which has no /deterministic switch) byte-for-byte repeatable.
//
//   node scripts/pe-deterministic.js <file.exe>
//
// That compiler writes two values that change on every build: the COFF header
// TimeDateStamp and the module version id (MVID, a random GUID). This rewrites
// both from a SHA-256 of the file with those fields zeroed — what Roslyn's
// /deterministic does — and clears the optional PE checksum, which csc leaves at
// zero and Windows does not check for user-mode executables. Anything else that
// varies (a debug directory, which carries a build path and a PDB GUID) is refused
// rather than guessed at; build-windows-suspend.ps1 compiles with /debug-.

const fs = require('node:fs');
const crypto = require('node:crypto');

function locate(buf) {
  if (buf.length < 0x40 || buf.readUInt16LE(0) !== 0x5a4d) throw new Error('Not a PE file (no MZ header)');
  const pe = buf.readUInt32LE(0x3c);
  if (pe + 24 > buf.length || buf.readUInt32LE(pe) !== 0x00004550) throw new Error('Not a PE file (no PE signature)');
  const sectionCount = buf.readUInt16LE(pe + 6);
  const optionalSize = buf.readUInt16LE(pe + 20);
  const optional = pe + 24;
  const magic = buf.readUInt16LE(optional);
  if (magic !== 0x10b && magic !== 0x20b) throw new Error(`Unknown optional header magic 0x${magic.toString(16)}`);
  const dirCount = buf.readUInt32LE(optional + (magic === 0x20b ? 108 : 92));
  const dirs = optional + (magic === 0x20b ? 112 : 96);
  const directory = index => index < dirCount ? { rva: buf.readUInt32LE(dirs + index * 8), size: buf.readUInt32LE(dirs + index * 8 + 4) } : { rva: 0, size: 0 };
  const sectionTable = optional + optionalSize;
  const sections = [];
  for (let i = 0; i < sectionCount; i++) {
    const at = sectionTable + i * 40;
    sections.push({ va: buf.readUInt32LE(at + 12), virtualSize: buf.readUInt32LE(at + 8), rawSize: buf.readUInt32LE(at + 16), raw: buf.readUInt32LE(at + 20) });
  }
  const offsetOf = rva => {
    const s = sections.find(x => rva >= x.va && rva < x.va + Math.max(x.virtualSize, x.rawSize));
    if (!s) throw new Error(`RVA 0x${rva.toString(16)} is not in any section`);
    return s.raw + (rva - s.va);
  };
  return { timestamp: pe + 8, checksum: optional + 64, directory, offsetOf };
}

// File offset of the 16-byte MVID: Module table row 0, Mvid column, into the #GUID heap.
function mvidOffset(buf, pe) {
  const clr = pe.directory(14);
  if (!clr.rva) throw new Error('Not a .NET executable (no CLR header)');
  const cor20 = pe.offsetOf(clr.rva);
  const root = pe.offsetOf(buf.readUInt32LE(cor20 + 8));
  if (buf.readUInt32LE(root) !== 0x424a5342) throw new Error('Metadata root signature missing');
  const versionLength = buf.readUInt32LE(root + 12);
  let at = root + 16 + versionLength + 2;
  const streamCount = buf.readUInt16LE(at);
  at += 2;
  const streams = {};
  for (let i = 0; i < streamCount; i++) {
    const offset = buf.readUInt32LE(at);
    const size = buf.readUInt32LE(at + 4);
    let end = at + 8;
    while (buf[end] !== 0) end++;
    const name = buf.toString('ascii', at + 8, end);
    streams[name] = { offset: root + offset, size };
    at = at + 8 + Math.ceil((end - (at + 8) + 1) / 4) * 4;
  }
  const tables = streams['#~'] || streams['#-'];
  const guids = streams['#GUID'];
  if (!tables || !guids) throw new Error('Metadata has no table or GUID stream');
  const heapSizes = buf[tables.offset + 6];
  const valid = buf.readBigUInt64LE(tables.offset + 8);
  if (!(valid & 1n)) throw new Error('Metadata has no Module table');
  let present = 0;
  for (let bit = 0n; bit < 64n; bit++) if (valid & (1n << bit)) present++;
  const module = tables.offset + 24 + present * 4;
  const stringIndex = heapSizes & 1 ? 4 : 2;
  const guidIndexAt = module + 2 + stringIndex;
  const guidIndex = heapSizes & 2 ? buf.readUInt32LE(guidIndexAt) : buf.readUInt16LE(guidIndexAt);
  if (guidIndex < 1 || guidIndex * 16 > guids.size) throw new Error('Module MVID index is out of range');
  return guids.offset + (guidIndex - 1) * 16;
}

function normalize(input) {
  const buf = Buffer.from(input);
  const pe = locate(buf);
  if (pe.directory(6).rva) throw new Error('Executable has a debug directory; compile with /debug- so no build path or PDB id is embedded');
  const mvid = mvidOffset(buf, pe);
  buf.writeUInt32LE(0, pe.timestamp);
  buf.writeUInt32LE(0, pe.checksum);
  buf.fill(0, mvid, mvid + 16);
  const digest = crypto.createHash('sha256').update(buf).digest();
  digest.copy(buf, mvid, 0, 16);
  // GUID version 4 / RFC 4122 variant bits, as Roslyn sets them.
  buf[mvid + 7] = (buf[mvid + 7] & 0x0f) | 0x40;
  buf[mvid + 8] = (buf[mvid + 8] & 0x3f) | 0x80;
  // Keep the top bit clear so the stamp never reads as a negative or far-future time.
  buf.writeUInt32LE(digest.readUInt32LE(16) & 0x7fffffff, pe.timestamp);
  return buf;
}

if (require.main === module) {
  const file = process.argv[2];
  try {
    if (!file) throw new Error('Usage: pe-deterministic.js FILE.exe');
    const out = normalize(fs.readFileSync(file));
    fs.writeFileSync(file, out);
    console.log(`Deterministic PE: ${file} ${crypto.createHash('sha256').update(out).digest('hex')}`);
  } catch (error) {
    console.error(`pe-deterministic: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { normalize, mvidOffset, locate };
