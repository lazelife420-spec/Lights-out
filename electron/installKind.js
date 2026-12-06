'use strict';

// Is this running copy the one Setup installed? Proven, never guessed.
//
// Setup (scripts/windows-installer.nsi) installs per user, writes Uninstall.exe
// next to Lights Out.exe and registers HKCU\...\Uninstall\LightsOut with
// InstallLocation = $INSTDIR. A copy counts as 'installed' only when it is a
// packaged Windows build, its exe folder holds Uninstall.exe, and that folder
// is the registered InstallLocation (a REG_SZ absolute path). Anything else is
// 'portable': an extracted ZIP, a dev run, an installer-QA copy (no
// registration), a second copy elsewhere, or a registry read that failed.
// 'portable' keeps the update path Lights Out always had, so a wrong
// 'portable' answer costs nothing new; only proof gives 'installed'.
//
// classifyInstall and parseRegistryAnswer are pure. detectInstallKind gathers
// the facts through injectable fs and process functions.

const path = require('node:path');
const nodeFs = require('node:fs');
const { spawn: nodeSpawn } = require('node:child_process');
const { runBounded } = require('./boundedProcess');

const UNINSTALL_KEY_PATH = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LightsOut';
const UNINSTALLER_NAME = 'Uninstall.exe';
const REGISTRY_TIMEOUT_MS = 10 * 1000;

// A drive-letter or UNC absolute path, folded for Windows' case-insensitive
// comparison. Returns null for anything else (relative, quoted, empty, a
// device path), so an odd value never matches.
function normalizeWindowsDir(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 32767) return null;
  if (/["\0]/.test(value)) return null;
  if (/^\\\\[?.]\\/.test(value)) return null;
  if (!/^[a-zA-Z]:[\\/]/.test(value) && !/^\\\\[^\\/]+[\\/][^\\/]+/.test(value)) return null;
  return path.win32.resolve(value).toLowerCase();
}

function classifyInstall({ platform, isPackaged, execPath, uninstallerPresent, installLocation }) {
  if (platform !== 'win32') return { kind: 'portable', reason: 'not-windows' };
  if (isPackaged !== true) return { kind: 'portable', reason: 'not-packaged' };
  const exeDir = typeof execPath === 'string' ? normalizeWindowsDir(path.win32.dirname(execPath)) : null;
  if (!exeDir) return { kind: 'portable', reason: 'invalid-exe-path' };
  if (uninstallerPresent !== true) return { kind: 'portable', reason: 'no-uninstaller' };
  if (installLocation == null) return { kind: 'portable', reason: 'not-registered' };
  const registered = normalizeWindowsDir(installLocation);
  if (!registered) return { kind: 'portable', reason: 'invalid-install-location' };
  if (registered !== exeDir) return { kind: 'portable', reason: 'location-mismatch' };
  return { kind: 'installed', reason: 'registered-install' };
}

// The PowerShell below prints one ASCII line: NONE (no key or no value),
// KIND (the value is not REG_SZ), or SZ:<base64 of the UTF-8 value>. Base64
// keeps a non-ASCII user folder intact whatever the console code page is.
function parseRegistryAnswer(output) {
  const line = String(output || '').trim();
  if (line === 'NONE') return { ok: true, installLocation: null };
  if (line === 'KIND') return { ok: false, reason: 'install-location-not-string' };
  const match = /^SZ:([A-Za-z0-9+/]*={0,2})$/.exec(line);
  if (!match) return { ok: false, reason: 'registry-answer-unreadable' };
  return { ok: true, installLocation: Buffer.from(match[1], 'base64').toString('utf8') };
}

// One line of plain ASCII with no double quotes, so it passes to -Command as a
// single argument unchanged.
function registryScript() {
  return [
    "$ProgressPreference = 'SilentlyContinue'",
    `$key = Get-Item -LiteralPath 'HKCU:\\${UNINSTALL_KEY_PATH}' -ErrorAction SilentlyContinue`,
    "if (-not $key -or -not ($key.GetValueNames() -contains 'InstallLocation')) { 'NONE'; exit 0 }",
    "if ($key.GetValueKind('InstallLocation') -ne [Microsoft.Win32.RegistryValueKind]::String) { 'KIND'; exit 0 }",
    "'SZ:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$key.GetValue('InstallLocation')))"
  ].join('; ');
}

function powershellPath(env = process.env) {
  const systemRoot = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows';
  return path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

// The script goes to plain -Command, as in every other PowerShell call Lights
// Out makes. A hidden process running an -EncodedCommand is a pattern
// antivirus tools flag. -ExecutionPolicy is left out because execution policy
// governs script files, not a -Command string.
async function readInstallLocation({ spawn = nodeSpawn, env = process.env } = {}) {
  const output = await runBounded({
    spawn,
    file: powershellPath(env),
    args: ['-NoProfile', '-NonInteractive', '-Command', registryScript()],
    timeoutMs: REGISTRY_TIMEOUT_MS,
    errorPrefix: 'INSTALL_KIND_REGISTRY',
    maxBytes: 64 * 1024
  });
  return parseRegistryAnswer(output);
}

// The answers a later try may change: PowerShell failed to start, timed out
// or printed something unreadable. Every other answer holds while this
// process runs, because its exe folder and Setup's registration stay put
// (Setup refuses to run over a running copy).
const RETRY_REASONS = Object.freeze(['registry-unreadable', 'registry-answer-unreadable']);

function shouldRetry(result) {
  return RETRY_REASONS.includes(result?.reason);
}

// Never throws: any failure answers 'portable' with its reason.
async function detectInstallKind({
  isPackaged,
  execPath = process.execPath,
  platform = process.platform,
  fs = nodeFs,
  readLocation = readInstallLocation
} = {}) {
  const facts = { platform, isPackaged, execPath, uninstallerPresent: false, installLocation: null };
  const early = classifyInstall(facts);
  if (early.reason !== 'no-uninstaller') return early;
  try {
    facts.uninstallerPresent = fs.statSync(path.win32.join(path.win32.dirname(execPath), UNINSTALLER_NAME)).isFile();
  } catch {
    return { kind: 'portable', reason: 'no-uninstaller' };
  }
  if (!facts.uninstallerPresent) return classifyInstall(facts);
  try {
    const answer = await readLocation();
    if (!answer?.ok) return { kind: 'portable', reason: answer?.reason || 'registry-unreadable' };
    facts.installLocation = answer.installLocation;
  } catch {
    return { kind: 'portable', reason: 'registry-unreadable' };
  }
  return classifyInstall(facts);
}

module.exports = {
  UNINSTALL_KEY_PATH,
  UNINSTALLER_NAME,
  normalizeWindowsDir,
  classifyInstall,
  parseRegistryAnswer,
  registryScript,
  powershellPath,
  readInstallLocation,
  RETRY_REASONS,
  shouldRetry,
  detectInstallKind
};
