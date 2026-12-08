'use strict';

// macOS port: every command here is built and run against fakes. Nothing in
// this file can shut down, sleep, lock, quit apps, pause media or change the
// volume on the machine running the tests.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const mac = require('../macPlatform');
const { createMacSystem, platformCapabilities } = require('../macSystem');
const { createDispatcher, commandForAction } = require('../powerActionDispatcher');
const policy = require('../updaterPolicy');

const root = path.join(__dirname, '..');

// A child process that prints `stdout` and exits with `code`, recording the call.
function fakeSpawn(replies = () => ({ stdout: '', code: 0 })) {
  const calls = [];
  const spawn = (file, args, options) => {
    calls.push({ file, args, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    child.kill = () => {};
    child.unref = () => {};
    const reply = replies(file, args) || {};
    setImmediate(() => {
      child.emit('spawn');
      if (reply.stdout) child.stdout.emit('data', Buffer.from(reply.stdout));
      child.emit('exit', reply.code ?? 0, null);
      child.emit('close', reply.code ?? 0, null);
    });
    return child;
  };
  return { spawn, calls };
}

test('macOS power commands: graceful by default, no root, no hibernate', () => {
  assert.deepEqual(mac.powerCommand('sleep'), { file: '/usr/bin/pmset', args: ['sleepnow'] });
  assert.deepEqual(mac.powerCommand('lock'), { file: '/usr/bin/pmset', args: ['displaysleepnow'] });
  assert.match(mac.powerCommand('shutdown').args[1], /System Events" to shut down$/);
  assert.match(mac.powerCommand('restart').args[1], /System Events" to restart$/);
  assert.match(mac.powerCommand('logout').args[1], /System Events" to log out$/);
  assert.match(mac.powerCommand('shutdown', true).args[1], /loginwindow.*aevtrsdn/);
  assert.equal(mac.powerCommand('hibernate'), null);
  assert.equal(mac.powerCommand('format-disk'), null);
  for (const action of ['shutdown', 'restart', 'logout', 'sleep', 'lock']) {
    const { file, args } = mac.powerCommand(action);
    assert.ok(['/usr/bin/osascript', '/usr/bin/pmset'].includes(file), action);
    assert.ok(!args.some(arg => /sudo|shutdown -h|halt|reboot/.test(arg)), `${action} never asks for root`);
  }
});

test('Windows command mapping is unchanged by the Mac branch', () => {
  assert.deepEqual(commandForAction('shutdown', false, 'win32'), { file: 'shutdown.exe', args: ['/s', '/t', '0'] });
  assert.deepEqual(commandForAction('lock', false, 'win32'), { file: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] });
  assert.equal(commandForAction('sleep', false, 'win32'), null);
});

test('on a Mac, Sleep goes through pmset and never through the Windows suspend helper', async () => {
  const { spawn, calls } = fakeSpawn();
  let suspendCalled = false;
  const events = [];
  const dispatch = createDispatcher({ spawn, platform: 'darwin', suspend: () => { suspendCalled = true; } });
  const result = await dispatch({ action: 'sleep', onEvidence: event => events.push(event.state) });
  assert.equal(suspendCalled, false);
  assert.deepEqual(calls.map(c => [c.file, c.args]), [['/usr/bin/pmset', ['sleepnow']]]);
  assert.equal(result.success, true);
  assert.equal(result.systemOutcome, 'unverified');
  assert.deepEqual(events, ['action_requested', 'command_spawned', 'command_returned_success']);
});

test('on a Mac, Hibernate is blocked with a reason and nothing is spawned', async () => {
  const { spawn, calls } = fakeSpawn();
  const events = [];
  const dispatch = createDispatcher({ spawn, platform: 'darwin' });
  const result = await dispatch({ action: 'hibernate', onEvidence: event => events.push(event) });
  assert.equal(calls.length, 0);
  assert.equal(result.success, false);
  assert.equal(result.reason, 'unsupported-on-macos');
  assert.equal(result.systemOutcome, 'not_requested');
  assert.match(result.error, /Use Sleep/);
  assert.equal(events[0].state, 'blocked');
});

test('battery, power mode, browsers, port owner and default route parse real macOS output', () => {
  assert.equal(mac.parseBatteryPercent("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234)\t87%; discharging; 4:10 remaining present: true"), 87);
  assert.equal(mac.parseBatteryPercent("Now drawing from 'AC Power'"), null);
  assert.equal(mac.parsePowerMode('System-wide power settings:\n lowpowermode         1\n sleep 1'), 'Low Power Mode');
  assert.equal(mac.parsePowerMode(' lowpowermode         0'), 'Default');
  assert.equal(mac.parsePowerMode(''), 'Default');
  assert.deepEqual(mac.browsersFromProcessList('launchd\nGoogle Chrome\nGoogle Chrome Helper\nGoogle Chrome\nSafari\nFinder\n'),
    [{ name: 'Chrome', windowCount: 2 }, { name: 'Safari', windowCount: 1 }]);
  assert.deepEqual(mac.parsePortOwner('p812\ncnode\nf23\n'), { pid: 812, name: 'node', path: null });
  assert.equal(mac.parsePortOwner(''), null);
  assert.equal(mac.portOwnerCommand('80; rm -rf /'), null);
  assert.deepEqual(mac.portOwnerCommand(8765).args, ['-nP', '-iTCP:8765', '-sTCP:LISTEN', '-Fpc']);
  const interfaces = { en0: [{ family: 'IPv6', address: 'fe80::1', internal: false }, { family: 'IPv4', address: '192.168.1.20', internal: false }] };
  assert.equal(mac.lanIpForDefaultRoute('   route to: default\ndestination: default\n    gateway: 192.168.1.1\n  interface: en0\n', interfaces), '192.168.1.20');
  assert.equal(mac.lanIpForDefaultRoute('route: writing to routing socket: not in table', interfaces), '');
});

test('AppleScript app names that could break out of a string literal are dropped', () => {
  assert.deepEqual(mac.safeAppNames(['Discord', 'Steam', 'x" to do shell script "rm', 'a\nb', 42, '']), ['Discord', 'Steam']);
  const command = mac.quitAppsCommand(['Discord', 'evil"']);
  assert.equal(command.file, '/usr/bin/osascript');
  assert.deepEqual(command.args, ['-e', 'if application "Discord" is running then tell application "Discord" to quit']);
  assert.equal(mac.quitAppsCommand(['"']), null);
  assert.equal(mac.resumeMediaCommand(['Finder']), null, 'resume only talks to known players');
});

test('macSystem: wind-down media pause hands back exactly what it paused, and resume replays only that', async () => {
  const { spawn, calls } = fakeSpawn((file, args) => (args.some(a => a.includes('pause')) ? { stdout: 'Spotify\n' } : {}));
  const system = createMacSystem({ spawn });
  const media = system.mediaFacade();
  const paused = await media.pauseAllDetectedMedia();
  assert.deepEqual(paused, { paused: ['Spotify'], count: 1, keySent: true, playbackStatus: 'paused', appId: 'Spotify' });
  const resumed = await media.resumeAllMedia(paused.appId);
  assert.equal(resumed.resumed, true);
  assert.deepEqual(calls[1].args, ['-e', 'if application "Spotify" is running then tell application "Spotify" to play']);
  assert.deepEqual(await media.resumeAllMedia(null), { resumed: false, keySent: false, reason: 'no-app-id' });
});

test('macSystem: nothing playing means nothing is claimed', async () => {
  const { spawn } = fakeSpawn(() => ({ stdout: '' }));
  const result = await createMacSystem({ spawn }).pauseMedia();
  assert.equal(result.count, 0);
  assert.equal(result.appId, null);
});

test('macSystem: system info falls back cleanly on a desktop Mac and when pmset fails', async () => {
  const desktop = createMacSystem({ spawn: fakeSpawn((file, args) => ({ stdout: args[1] === 'batt' ? "Now drawing from 'AC Power'" : ' lowpowermode 0' })).spawn });
  assert.deepEqual(await desktop.systemInfo(), { battery: 'N/A', powerPlan: 'Default' });
  const broken = createMacSystem({ spawn: fakeSpawn(() => ({ code: 1 })).spawn });
  assert.deepEqual(await broken.systemInfo(), { battery: 'N/A', powerPlan: 'Unknown' });
});

test('macSystem requires an explicit executor', () => {
  assert.throws(() => createMacSystem({}), /explicit command executor/);
});

test('platform capabilities name the OS and every Mac gap', () => {
  const winCaps = platformCapabilities('win32');
  assert.equal(winCaps.osName, 'Windows');
  assert.deepEqual(winCaps.unsupported, {});
  const macCaps = platformCapabilities('darwin');
  assert.equal(macCaps.osName, 'macOS');
  assert.equal(macCaps.computerNoun, 'Mac');
  for (const key of ['hibernate', 'nightLight', 'firstLight', 'contentBlocker', 'screenTime', 'wifiAdapter']) {
    assert.ok(macCaps.unsupported[key], key);
  }
});

const dmgName = 'Lights-Out-v11.8.0-mac-arm64.dmg';
const digest = 'B'.repeat(64);
function macTruth(artifacts) {
  return {
    schemaVersion: 1, id: 'lights-out',
    release: { publicVersion: '11.8.0' },
    download: { available: true, url: 'https://downloads.theprooffoundry.com/lights-out/v11.8.0/Lights-Out-Portable-v11.8.0-win-x64.zip', sha256: 'A'.repeat(64) },
    artifacts
  };
}
const dmgArtifact = { filename: dmgName, sizeBytes: 200, sha256: digest, platform: 'macOS', distType: 'macOS DMG (ad-hoc signed)',
  downloadUrl: `https://downloads.theprooffoundry.com/lights-out/v11.8.0/${dmgName}` };

test('updater on a Mac offers only its own disk image, never a Windows file', () => {
  const offered = policy.resolveTruth(macTruth([dmgArtifact]), '11.7.0', { platform: 'darwin', arch: 'arm64' });
  assert.equal(offered.available, true);
  assert.equal(offered.distribution, 'mac-dmg');
  assert.equal(offered.assetName, dmgName);
  assert.equal(offered.installKind, 'mac');

  const intel = policy.resolveTruth(macTruth([dmgArtifact]), '11.7.0', { platform: 'darwin', arch: 'x64' });
  assert.equal(intel.available, false);
  assert.equal(intel.code, 'MISSING_MAC_DMG');

  const windowsOnly = policy.resolveTruth(macTruth([]), '11.7.0', { platform: 'darwin', arch: 'arm64' });
  assert.equal(windowsOnly.available, false);
  assert.equal(windowsOnly.code, 'MISSING_MAC_DMG');
  assert.equal(windowsOnly.downloadUrl, undefined);

  const twice = policy.resolveTruth(macTruth([dmgArtifact, { ...dmgArtifact }]), '11.7.0', { platform: 'darwin', arch: 'arm64' });
  assert.equal(twice.code, 'AMBIGUOUS_MAC_DMG');

  const offHost = policy.resolveTruth(macTruth([{ ...dmgArtifact, downloadUrl: 'https://evil.example/x.dmg' }]), '11.7.0', { platform: 'darwin', arch: 'arm64' });
  assert.equal(offHost.code, 'UNTRUSTED_DOWNLOAD_HOST');

  const noSize = policy.resolveTruth(macTruth([{ ...dmgArtifact, sizeBytes: null }]), '11.7.0', { platform: 'darwin', arch: 'arm64' });
  assert.equal(noSize.code, 'INVALID_ARTIFACT_SIZE');
});

test('Windows update choice is unchanged when no platform is passed', () => {
  const result = policy.resolveTruth(macTruth([dmgArtifact]), '11.7.0');
  assert.notEqual(result.distribution, 'mac-dmg');
});

test('UI hides every Windows-only control on a Mac', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(css, /\.platform-darwin \.windows-only \{ display: none !important; \}/);
  for (const tag of html.match(/<(option|button)[^>]*(value|data-action)="hibernate"[^>]*>/g)) {
    assert.match(tag, /class="[^"]*windows-only/, tag);
  }
  assert.match(html, /<div class="option-group windows-only">\s*<label class="checkbox-label">\s*<input type="checkbox" id="chk-nightlight-dim">/);
  assert.match(html, /class="option-section alarm-section windows-only"/);
  assert.match(html, /class="option-section content-blocker-section windows-only"/);
  assert.match(html, /<option value="adapter" class="windows-only">/);
  const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  assert.match(preload, /root\.classList\.add\(`platform-\$\{PLATFORM\}`\)/);
});

test('the Mac modules ship in every package', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const file of ['macPlatform.js', 'macSystem.js']) assert.ok(pkg.build.files.includes(file), file);
});

test('main.js routes the Mac through macSystem and keeps Windows paths for Windows', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(main, /createDispatcher\(\{ spawn, platform: process\.platform,/);
  assert.match(main, /suspend: IS_MAC \? undefined : require\('\.\/windowsSuspend'\)/);
  assert.match(main, /if \(!IS_MAC && appSettings\.nightLightOnDim === true/);
  assert.match(main, /const unsaved = IS_MAC \? \[\] : await unsavedGuard\.scanUnsavedWork/);
  assert.match(main, /if \(IS_MAC\) return MAC_REFUSAL\('firstLight'\);/);
});

test('mac build manifest: checkable sums, a stable app tree hash, and no Apple trust claimed', () => {
  const os = require('node:os');
  const { appTreeSha256, writeManifest } = require('../scripts/mac-release-manifest');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-mac-manifest-'));
  const app = path.join(out, 'mac-arm64', 'Lights Out.app', 'Contents');
  fs.mkdirSync(path.join(app, 'MacOS'), { recursive: true });
  fs.writeFileSync(path.join(app, 'MacOS', 'Lights Out'), 'binary');
  fs.writeFileSync(path.join(app, 'Info.plist'), 'plist');
  fs.symlinkSync('MacOS', path.join(app, 'Current'));
  fs.writeFileSync(path.join(out, 'Lights-Out-v11.7.0-mac-arm64.dmg'), 'dmg bytes');
  fs.writeFileSync(path.join(out, 'not-a-release.dmg'), 'ignored');
  const manifest = writeManifest(out, '11.7.0', 'arm64');
  assert.equal(manifest.signing.kind, 'ad-hoc');
  assert.equal(manifest.signing.developerId, null);
  assert.equal(manifest.signing.notarized, false);
  assert.deepEqual(manifest.artifacts.map(a => a.filename), ['Lights-Out-v11.7.0-mac-arm64.dmg']);
  const sums = fs.readFileSync(path.join(out, 'SHA256SUMS-mac.txt'), 'utf8');
  assert.match(sums, /^[a-f0-9]{64} {2}Lights-Out-v11\.7\.0-mac-arm64\.dmg\n$/);
  const tree = appTreeSha256(path.join(out, 'mac-arm64', 'Lights Out.app'));
  assert.equal(manifest.appTreeSha256, tree);
  assert.match(fs.readFileSync(path.join(out, 'APP-TREE-SHA256-mac.txt'), 'utf8'), new RegExp(`^${tree} `));
  fs.writeFileSync(path.join(app, 'Info.plist'), 'changed');
  assert.notEqual(appTreeSha256(path.join(out, 'mac-arm64', 'Lights Out.app')), tree, 'any changed file changes the tree hash');
  fs.rmSync(out, { recursive: true, force: true });
});
