#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { flipFuses, FuseState, FuseVersion, FuseV1Options, getCurrentFuseWire } = require('@electron/fuses');

async function applyProductionFuses(exePath) {
  const resolved = path.resolve(exePath);
  await flipFuses(resolved, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false
  });
  return verifyProductionFuses(resolved);
}

async function verifyProductionFuses(exePath) {
  const resolved = path.resolve(exePath);
  const wire = await getCurrentFuseWire(resolved);
  const runAsNode = wire[FuseV1Options.RunAsNode];
  const nodeCliInspect = wire[FuseV1Options.EnableNodeCliInspectArguments];
  if (runAsNode !== FuseState.DISABLE) {
    throw new Error(`Electron fuse RunAsNode must be DISABLE (${FuseState.DISABLE}), got ${runAsNode} for ${resolved}`);
  }
  if (nodeCliInspect !== FuseState.DISABLE) {
    throw new Error(`Electron fuse EnableNodeCliInspectArguments must be DISABLE (${FuseState.DISABLE}), got ${nodeCliInspect} for ${resolved}`);
  }
  return {
    exePath: resolved,
    version: wire.version,
    runAsNode: 'DISABLE',
    nodeCliInspect: 'DISABLE'
  };
}

async function main() {
  const mode = process.argv[2];
  const exePath = process.argv[3];
  if (!['--apply', '--verify'].includes(mode) || !exePath) {
    console.error('Usage: node scripts/electron-fuses.js <--apply|--verify> <exePath>');
    process.exit(1);
  }
  const result = mode === '--apply'
    ? await applyProductionFuses(exePath)
    : await verifyProductionFuses(exePath);
  console.log(JSON.stringify(result));
}

if (require.main === module) {
  main().catch(err => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}

module.exports = { applyProductionFuses, verifyProductionFuses };
