'use strict';

// macOS building blocks: command builders and output parsers only.
// Nothing here launches a process. Callers supply the executor (boundedProcess
// or the power dispatcher), so tests can prove what would run without running it.
// See docs/MACOS.md for what each piece does on a real Mac and what it cannot do.

const os = require('node:os');

const OSASCRIPT = '/usr/bin/osascript';
const PMSET = '/usr/bin/pmset';
const PS = '/bin/ps';
const LSOF = '/usr/sbin/lsof';
const ROUTE = '/sbin/route';

// Power actions. macOS has no user-level "force" shutdown without root, so the
// forced variants send loginwindow's "really" events: no confirmation dialog,
// but an app with unsaved work can still stop it. Lock has no public command;
// pmset displaysleepnow turns the display off, which locks only when the Mac
// asks for the password immediately after the display sleeps.
function powerCommand(action, forceShutdown = false) {
  const appleScript = script => ({ file: OSASCRIPT, args: ['-e', script] });
  switch (action) {
    case 'shutdown': return forceShutdown
      ? appleScript('tell application "loginwindow" to «event aevtrsdn»')
      : appleScript('tell application "System Events" to shut down');
    case 'restart': return forceShutdown
      ? appleScript('tell application "loginwindow" to «event aevtrrst»')
      : appleScript('tell application "System Events" to restart');
    case 'logout': return forceShutdown
      ? appleScript('tell application "loginwindow" to «event aevtrlgo»')
      : appleScript('tell application "System Events" to log out');
    case 'sleep': return { file: PMSET, args: ['sleepnow'] };
    case 'lock': return { file: PMSET, args: ['displaysleepnow'] };
    // Hibernate needs root (pmset hibernatemode); Lights Out never asks for it.
    case 'hibernate':
    default: return null;
  }
}

const UNSUPPORTED_POWER_ACTIONS = Object.freeze({
  hibernate: 'macOS hibernation needs administrator settings (pmset hibernatemode). Use Sleep on a Mac.'
});

// `pmset -g batt` -> " -InternalBattery-0 (id=...)	87%; discharging; 4:10 remaining"
function parseBatteryPercent(output) {
  const match = /(\d{1,3})%;/.exec(String(output || ''));
  if (!match) return null;
  const value = Number(match[1]);
  return value >= 0 && value <= 100 ? value : null;
}

// `pmset -g` lists " lowpowermode         1" on Macs that support Low Power Mode.
function parsePowerMode(output) {
  const match = /^\s*lowpowermode\s+(\d)/m.exec(String(output || ''));
  if (!match) return 'Default';
  return match[1] === '1' ? 'Low Power Mode' : 'Default';
}

// Browser processes as `ps -axco comm=` prints them (executable names).
const MAC_BROWSERS = Object.freeze([
  { process: 'Google Chrome', name: 'Chrome' },
  { process: 'Microsoft Edge', name: 'Edge' },
  { process: 'firefox', name: 'Firefox' },
  { process: 'Brave Browser', name: 'Brave' },
  { process: 'Opera', name: 'Opera' },
  { process: 'Vivaldi', name: 'Vivaldi' },
  { process: 'Safari', name: 'Safari' },
  { process: 'Arc', name: 'Arc' }
]);

const processListCommand = () => ({ file: PS, args: ['-axco', 'comm='] });

function browsersFromProcessList(output) {
  const counts = new Map();
  for (const line of String(output || '').split(/\r?\n/)) {
    const name = line.trim();
    const browser = MAC_BROWSERS.find(b => b.process === name);
    if (browser) counts.set(browser.name, (counts.get(browser.name) || 0) + 1);
  }
  return [...counts].map(([name, windowCount]) => ({ name, windowCount }));
}

// App names reach AppleScript as string literals; anything outside this set
// could close the literal, so it is dropped rather than escaped.
const SAFE_APP_NAME = /^[A-Za-z0-9 ._-]{1,64}$/;
const safeAppNames = names => (Array.isArray(names) ? names : [])
  .filter(name => typeof name === 'string' && SAFE_APP_NAME.test(name));

// Focus mode: ask each running app to quit, the way Cmd+Q would. An app with
// unsaved work shows its own save prompt; nothing is force-killed.
function quitAppsCommand(names) {
  const safe = safeAppNames(names);
  if (!safe.length) return null;
  const lines = safe.map(name => `if application "${name}" is running then tell application "${name}" to quit`);
  return { file: OSASCRIPT, args: lines.flatMap(line => ['-e', line]) };
}

// Media: macOS has no public API for "every app's now playing", so Lights Out
// talks to the players that publish an AppleScript dictionary.
const MAC_MEDIA_PLAYERS = Object.freeze(['Music', 'Spotify', 'TV', 'Podcasts']);

function pauseMediaCommand(players = MAC_MEDIA_PLAYERS) {
  const safe = safeAppNames(players);
  const lines = ['set paused to {}'];
  for (const name of safe) {
    lines.push(`if application "${name}" is running then`,
      `try`,
      `tell application "${name}" to if player state is playing then`,
      `pause`,
      `set end of paused to "${name}"`,
      `end if`,
      `end try`,
      `end if`);
  }
  lines.push(`set AppleScript's text item delimiters to ","`, 'return paused as text');
  return { file: OSASCRIPT, args: lines.flatMap(line => ['-e', line]) };
}

function resumeMediaCommand(players) {
  const safe = safeAppNames(players).filter(name => MAC_MEDIA_PLAYERS.includes(name));
  if (!safe.length) return null;
  const lines = safe.map(name => `if application "${name}" is running then tell application "${name}" to play`);
  return { file: OSASCRIPT, args: lines.flatMap(line => ['-e', line]) };
}

const parsePausedPlayers = output => String(output || '').split(',').map(s => s.trim())
  .filter(name => MAC_MEDIA_PLAYERS.includes(name));

function volumeCommand({ muted, percent } = {}) {
  if (typeof muted === 'boolean') return { file: OSASCRIPT, args: ['-e', `set volume output muted ${muted}`] };
  const numeric = Number(percent);
  const value = Number.isFinite(numeric) ? Math.round(Math.max(0, Math.min(100, numeric))) : 0;
  return { file: OSASCRIPT, args: ['-e', `set volume output volume ${value}`] };
}

// Who is listening on the companion port: `lsof -nP -iTCP:<port> -sTCP:LISTEN -Fpcn`.
function portOwnerCommand(port) {
  const safe = Number(port);
  if (!Number.isInteger(safe) || safe < 1 || safe > 65535) return null;
  return { file: LSOF, args: ['-nP', `-iTCP:${safe}`, '-sTCP:LISTEN', '-Fpc'] };
}

function parsePortOwner(output) {
  let pid = null, name = null;
  for (const line of String(output || '').split(/\r?\n/)) {
    if (line.startsWith('p') && pid === null) pid = Number(line.slice(1)) || null;
    else if (line.startsWith('c') && name === null) name = line.slice(1).trim() || null;
  }
  return pid ? { pid, name, path: null } : null;
}

// Default route: `route -n get default` names the interface; its IPv4 comes
// from os.networkInterfaces(), so nothing is sent on the network.
const defaultRouteCommand = () => ({ file: ROUTE, args: ['-n', 'get', 'default'] });

function lanIpForDefaultRoute(output, interfaces = os.networkInterfaces()) {
  const match = /^\s*interface:\s*(\S+)/m.exec(String(output || ''));
  if (!match) return '';
  const entries = interfaces[match[1]] || [];
  const v4 = entries.find(entry => (entry.family === 'IPv4' || entry.family === 4) && !entry.internal &&
    !/^(127\.|169\.254\.)/.test(entry.address));
  return v4 ? v4.address : '';
}

module.exports = {
  OSASCRIPT, PMSET,
  powerCommand,
  UNSUPPORTED_POWER_ACTIONS,
  parseBatteryPercent,
  parsePowerMode,
  MAC_BROWSERS,
  processListCommand,
  browsersFromProcessList,
  safeAppNames,
  quitAppsCommand,
  MAC_MEDIA_PLAYERS,
  pauseMediaCommand,
  resumeMediaCommand,
  parsePausedPlayers,
  volumeCommand,
  portOwnerCommand,
  parsePortOwner,
  defaultRouteCommand,
  lanIpForDefaultRoute
};
