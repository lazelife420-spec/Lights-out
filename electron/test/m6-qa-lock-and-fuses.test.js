'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ELECTRON_ROOT = path.resolve(__dirname, '..');
const mainSource = fs.readFileSync(path.join(ELECTRON_ROOT, 'main.js'), 'utf8');
const preloadSource = fs.readFileSync(path.join(ELECTRON_ROOT, 'preload.js'), 'utf8');
const packageScript = fs.readFileSync(path.join(ELECTRON_ROOT, 'scripts', 'package-native-windows.ps1'), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `expected function ${name}`);
  let depth = 0;
  let inBody = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') { depth++; inBody = true; }
    else if (ch === '}') {
      depth--;
      if (inBody && depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

function evalQaPolicy({ isPackaged, appDir, argv = [], env = {} }) {
  const fnSource = extractFunction(mainSource, 'isQaBuildAllowed');
  const ctx = {
    app: { isPackaged },
    fs,
    path,
    __dirname: appDir,
    process: { argv, env },
    Boolean,
    JSON
  };
  vm.runInNewContext(`
    ${fnSource}
    const QA_BUILD_ALLOWED = isQaBuildAllowed();
    const DESKTOP_UX_PROOF = QA_BUILD_ALLOWED && (process.argv.includes('--desktop-ux-proof') || process.env.LIGHTS_OUT_DESKTOP_UX_GATE === '1');
    const QA_POWER_LOCK = QA_BUILD_ALLOWED && (DESKTOP_UX_PROOF || process.env.LIGHTS_OUT_QA_POWER_LOCK === '1');
    const INSTALLER_QA_MODE = QA_BUILD_ALLOWED && process.env.LIGHTS_OUT_INSTALLER_QA === '1';
    this.out = { QA_BUILD_ALLOWED, DESKTOP_UX_PROOF, QA_POWER_LOCK, INSTALLER_QA_MODE };
  `, ctx);
  return ctx.out;
}

test('M6: packaged production build without .qa-build.json denies QA_POWER_LOCK, DESKTOP_UX_PROOF, and INSTALLER_QA_MODE', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-m6-prod-'));
  try {
    const res = evalQaPolicy({
      isPackaged: true,
      appDir: dir,
      argv: ['--desktop-ux-proof'],
      env: { LIGHTS_OUT_QA_POWER_LOCK: '1', LIGHTS_OUT_DESKTOP_UX_GATE: '1', LIGHTS_OUT_INSTALLER_QA: '1' }
    });
    assert.deepEqual({ ...res }, {
      QA_BUILD_ALLOWED: false,
      DESKTOP_UX_PROOF: false,
      QA_POWER_LOCK: false,
      INSTALLER_QA_MODE: false
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M6: packaged build with corrupt or false .qa-build.json also fails closed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-m6-bad-stamp-'));
  try {
    fs.writeFileSync(path.join(dir, '.qa-build.json'), '{not-json', 'utf8');
    assert.equal(evalQaPolicy({ isPackaged: true, appDir: dir, env: { LIGHTS_OUT_QA_POWER_LOCK: '1' } }).QA_POWER_LOCK, false);

    fs.writeFileSync(path.join(dir, '.qa-build.json'), JSON.stringify({ qaBuild: false }), 'utf8');
    assert.equal(evalQaPolicy({ isPackaged: true, appDir: dir, env: { LIGHTS_OUT_QA_POWER_LOCK: '1' } }).QA_POWER_LOCK, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M6: packaged QA-stamped build and dev launches honour QA_POWER_LOCK, DESKTOP_UX_PROOF, and INSTALLER_QA_MODE', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-m6-qa-stamp-'));
  try {
    fs.writeFileSync(path.join(dir, '.qa-build.json'), JSON.stringify({ qaBuild: true }), 'utf8');
    const qaRes = evalQaPolicy({
      isPackaged: true,
      appDir: dir,
      argv: ['--desktop-ux-proof'],
      env: { LIGHTS_OUT_QA_POWER_LOCK: '1', LIGHTS_OUT_INSTALLER_QA: '1' }
    });
    assert.deepEqual({ ...qaRes }, {
      QA_BUILD_ALLOWED: true,
      DESKTOP_UX_PROOF: true,
      QA_POWER_LOCK: true,
      INSTALLER_QA_MODE: true
    });

    // Tolerate a UTF-8 BOM if written externally, while package-native-windows.ps1 writes BOM-free UTF-8.
    fs.writeFileSync(path.join(dir, '.qa-build.json'), '\uFEFF' + JSON.stringify({ qaBuild: true }), 'utf8');
    assert.equal(evalQaPolicy({ isPackaged: true, appDir: dir, env: { LIGHTS_OUT_QA_POWER_LOCK: '1' } }).QA_POWER_LOCK, true);

    const devRes = evalQaPolicy({
      isPackaged: false,
      appDir: dir,
      env: { LIGHTS_OUT_QA_POWER_LOCK: '1' }
    });
    assert.equal(devRes.QA_BUILD_ALLOWED, true);
    assert.equal(devRes.QA_POWER_LOCK, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M6: preload.js requires main-gated --lo-qa-proof=1 alongside proof flags', () => {
  assert.match(mainSource, /\.\.\.\(DESKTOP_UX_PROOF \? \['--lo-qa-proof=1'\] : \[\]\)/);
  assert.match(preloadSource, /process\.argv\.includes\('--lo-qa-proof=1'\) && \(process\.argv\.includes\('--desktop-ux-proof'\) \|\| process\.env\.LIGHTS_OUT_DESKTOP_UX_GATE === '1'\)/);
});

test('M6: package-native-windows.ps1 flips fuses before stamping and verifies fuses on final stamped EXE', () => {
  const applyIdx = packageScript.indexOf('electron-fuses.js') >= 0 ? packageScript.indexOf('--apply') : -1;
  const stampIdx = packageScript.indexOf('stamp-windows-identity.ps1');
  const verifyIdIdx = packageScript.indexOf('verify-windows-identity.ps1');
  const verifyFuseIdx = packageScript.indexOf('--verify');
  assert.ok(applyIdx > 0 && stampIdx > applyIdx, 'fuses must be applied before identity stamping');
  assert.ok(verifyIdIdx > stampIdx && verifyFuseIdx > verifyIdIdx, 'fuses must be verified on the final stamped executable');
  assert.match(packageScript, /\[switch\]\$QaBuild/);
  assert.match(packageScript, /\.qa-build\.json/);
});

test('M6: electron-fuses.js exports applyProductionFuses and verifyProductionFuses', () => {
  const fuses = require('../scripts/electron-fuses');
  assert.equal(typeof fuses.applyProductionFuses, 'function');
  assert.equal(typeof fuses.verifyProductionFuses, 'function');
});
