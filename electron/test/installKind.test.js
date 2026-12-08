'use strict';
// A copy is 'installed' only on proof: a packaged Windows build whose exe
// folder holds Uninstall.exe and is the InstallLocation Setup registered.
// Everything else is 'portable', which keeps the ZIP update path.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const kind = require('../installKind');

const DIR = 'C:\\Users\\Ada\\AppData\\Local\\Programs\\Lights Out';
const EXE = `${DIR}\\Lights Out.exe`;
const proven = { platform: 'win32', isPackaged: true, execPath: EXE, uninstallerPresent: true, installLocation: DIR };

test('a packaged copy in its registered folder, with Uninstall.exe, is installed', () => {
  assert.deepEqual(kind.classifyInstall(proven), { kind: 'installed', reason: 'registered-install' });
});

test('every missing proof answers portable, with its reason', () => {
  const cases = [
    [{ platform: 'linux' }, 'not-windows'],
    [{ isPackaged: false }, 'not-packaged'],
    [{ isPackaged: undefined }, 'not-packaged'],
    [{ execPath: 'Lights Out.exe' }, 'invalid-exe-path'],
    [{ uninstallerPresent: false }, 'no-uninstaller'],
    [{ installLocation: null }, 'not-registered'],
    [{ installLocation: 'C:\\Users\\Ada\\Downloads\\Lights Out' }, 'location-mismatch'],
    [{ installLocation: 'C:\\Users\\Ada\\AppData\\Local\\Programs' }, 'location-mismatch'],
    [{ installLocation: `${DIR}\\Lights Out.exe` }, 'location-mismatch'],
    [{ installLocation: `"${DIR}"` }, 'invalid-install-location'],
    [{ installLocation: 'Programs\\Lights Out' }, 'invalid-install-location'],
    [{ installLocation: '' }, 'invalid-install-location'],
    [{ installLocation: `\\\\?\\${DIR}` }, 'invalid-install-location'],
    [{ installLocation: 42 }, 'invalid-install-location']
  ];
  for (const [change, reason] of cases) {
    assert.deepEqual(kind.classifyInstall({ ...proven, ...change }), { kind: 'portable', reason }, JSON.stringify(change));
  }
});

test('folder comparison ignores case, slash style and a trailing separator, nothing more', () => {
  for (const installLocation of [DIR.toUpperCase(), `${DIR}\\`, DIR.replace(/\\/g, '/'), 'c:\\users\\ada\\appdata\\local\\programs\\lights out']) {
    assert.equal(kind.classifyInstall({ ...proven, installLocation }).kind, 'installed', installLocation);
  }
  assert.equal(kind.classifyInstall({ ...proven, installLocation: `${DIR} ` }).kind, 'portable', 'a trailing space is a different folder');
  assert.equal(kind.classifyInstall({ ...proven, installLocation: `${DIR}\\..\\Lights Out` }).kind, 'installed', 'a path that resolves to the folder is the folder');
  // A non-ASCII user folder round-trips.
  const accented = 'C:\\Users\\José\\AppData\\Local\\Programs\\Lights Out';
  assert.equal(kind.classifyInstall({ ...proven, execPath: `${accented}\\Lights Out.exe`, installLocation: accented }).kind, 'installed');
});

test('a UNC install is compared like any other folder', () => {
  const unc = '\\\\server\\share\\Lights Out';
  assert.equal(kind.classifyInstall({ ...proven, execPath: `${unc}\\Lights Out.exe`, installLocation: unc }).kind, 'installed');
  assert.equal(kind.classifyInstall({ ...proven, execPath: `${unc}\\Lights Out.exe`, installLocation: DIR }).kind, 'portable');
});

test('the registry answer parses only the three forms the script prints', () => {
  const b64 = value => Buffer.from(value, 'utf8').toString('base64');
  assert.deepEqual(kind.parseRegistryAnswer('NONE\r\n'), { ok: true, installLocation: null });
  assert.deepEqual(kind.parseRegistryAnswer(`SZ:${b64(DIR)}\r\n`), { ok: true, installLocation: DIR });
  assert.deepEqual(kind.parseRegistryAnswer(`SZ:${b64('C:\\Users\\José\\Lights Out')}`), { ok: true, installLocation: 'C:\\Users\\José\\Lights Out' });
  assert.deepEqual(kind.parseRegistryAnswer('KIND'), { ok: false, reason: 'install-location-not-string' });
  for (const junk of ['', 'garbage', `SZ:${b64(DIR)}\nNONE`, 'SZ:not base64!', `InstallLocation REG_SZ ${DIR}`]) {
    assert.equal(kind.parseRegistryAnswer(junk).ok, false, JSON.stringify(junk));
  }
});

test('the registry script reads HKCU only, the Setup key, and accepts only REG_SZ', () => {
  const script = kind.registryScript();
  assert.match(script, /Get-Item -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LightsOut'/);
  assert.doesNotMatch(script, /HKLM|Set-Item|New-Item|Remove-Item|Set-ItemProperty/i, 'read-only, current user only');
  assert.match(script, /GetValueKind\('InstallLocation'\) -ne \[Microsoft\.Win32\.RegistryValueKind\]::String/);
  assert.match(script, /ToBase64String\(\[Text\.Encoding\]::UTF8\.GetBytes/);
  assert.doesNotMatch(script, /["\r\n]/, 'one line with no double quotes, so it reaches -Command as one argument');
  assert.equal(kind.powershellPath({ SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'PowerShell by full path, not PATH');
});

test('the key and value match what Setup writes', () => {
  const nsi = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'windows-installer.nsi'), 'utf8');
  const key = kind.UNINSTALL_KEY_PATH.replace(/\\/g, '\\\\');
  assert.match(nsi, new RegExp(`WriteRegStr HKCU "${key}" "InstallLocation" "\\$INSTDIR"`));
  assert.match(nsi, /WriteUninstaller "\$INSTDIR\\Uninstall\.exe"/);
  assert.equal(kind.UNINSTALLER_NAME, 'Uninstall.exe');
});

function fakeFs(files) {
  return {
    statSync(target) {
      if (!files.has(target)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return { isFile: () => files.get(target) === 'file' };
    }
  };
}

test('detection reads the registry only when Uninstall.exe is beside the exe', async () => {
  let reads = 0;
  const readLocation = async () => { reads++; return { ok: true, installLocation: DIR }; };
  const base = { isPackaged: true, execPath: EXE, platform: 'win32', readLocation };

  assert.deepEqual(await kind.detectInstallKind({ ...base, fs: fakeFs(new Map()) }), { kind: 'portable', reason: 'no-uninstaller' });
  assert.deepEqual(await kind.detectInstallKind({ ...base, fs: fakeFs(new Map([[`${DIR}\\Uninstall.exe`, 'dir']])) }), { kind: 'portable', reason: 'no-uninstaller' });
  assert.deepEqual(await kind.detectInstallKind({ ...base, isPackaged: false, fs: fakeFs(new Map([[`${DIR}\\Uninstall.exe`, 'file']])) }), { kind: 'portable', reason: 'not-packaged' });
  assert.equal(reads, 0, 'no registry read without an uninstaller and a packaged build');

  assert.deepEqual(await kind.detectInstallKind({ ...base, fs: fakeFs(new Map([[`${DIR}\\Uninstall.exe`, 'file']])) }), { kind: 'installed', reason: 'registered-install' });
  assert.equal(reads, 1);
});

test('a failed, odd or absent registry answer is portable, never installed', async () => {
  const files = fakeFs(new Map([[`${DIR}\\Uninstall.exe`, 'file']]));
  const run = readLocation => kind.detectInstallKind({ isPackaged: true, execPath: EXE, platform: 'win32', fs: files, readLocation });
  assert.deepEqual(await run(async () => { throw new Error('timeout'); }), { kind: 'portable', reason: 'registry-unreadable' });
  assert.deepEqual(await run(async () => ({ ok: false, reason: 'install-location-not-string' })), { kind: 'portable', reason: 'install-location-not-string' });
  assert.deepEqual(await run(async () => undefined), { kind: 'portable', reason: 'registry-unreadable' });
  assert.deepEqual(await run(async () => ({ ok: true, installLocation: null })), { kind: 'portable', reason: 'not-registered' });
  assert.deepEqual(await run(async () => ({ ok: true, installLocation: 'D:\\Other\\Lights Out' })), { kind: 'portable', reason: 'location-mismatch' });
});

function fakeSpawn(stdout, exitCode = 0) {
  const calls = [];
  const spawn = (file, args, options) => {
    calls.push({ file, args, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.emit('data', Buffer.from(stdout));
      child.emit('close', exitCode, null);
    });
    return child;
  };
  return { spawn, calls };
}

test('readInstallLocation runs the script as plain -Command, hidden and bounded, and parses its answer', async () => {
  const { spawn, calls } = fakeSpawn(`SZ:${Buffer.from(DIR, 'utf8').toString('base64')}\r\n`);
  assert.deepEqual(await kind.readInstallLocation({ spawn, env: { SystemRoot: 'C:\\Windows' } }), { ok: true, installLocation: DIR });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(calls[0].options.windowsHide, true);
  // No -EncodedCommand (antivirus tools flag it from a hidden process) and no
  // -ExecutionPolicy (it governs script files, not a -Command string).
  assert.deepEqual(calls[0].args, ['-NoProfile', '-NonInteractive', '-Command', kind.registryScript()]);

  const failed = fakeSpawn('', 1);
  await assert.rejects(kind.readInstallLocation({ spawn: failed.spawn, env: {} }), { code: 'INSTALL_KIND_REGISTRY_FAILED' });
});

test('only a failed or unreadable registry read is worth trying again', () => {
  assert.equal(kind.shouldRetry({ kind: 'portable', reason: 'registry-unreadable' }), true);
  assert.equal(kind.shouldRetry({ kind: 'portable', reason: 'registry-answer-unreadable' }), true);
  for (const reason of ['registered-install', 'not-windows', 'not-packaged', 'invalid-exe-path', 'no-uninstaller',
    'not-registered', 'invalid-install-location', 'location-mismatch', 'install-location-not-string']) {
    assert.equal(kind.shouldRetry({ kind: 'portable', reason }), false, reason);
  }
  assert.equal(kind.shouldRetry(undefined), false);
});

test('no PowerShell call in the app passes an encoded command', () => {
  // -e, -ec, -enc and -EncodedCommand are the same switch to powershell.exe.
  const dir = path.join(__dirname, '..');
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    // osascript's -e (macPlatform.js) is a plain script line, not PowerShell;
    // a file that never names PowerShell cannot hand it an encoded command.
    if (!/powershell/i.test(source)) continue;
    assert.doesNotMatch(source, /['"`]-(e|ec|enc|encodedcommand)['"`]/i, file);
  }
});
