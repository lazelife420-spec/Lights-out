'use strict';

// macOS system calls for the Electron main process. Every call is bounded
// (boundedProcess) and the executor is injected, so tests run it with a fake
// and never touch the real Mac. Builders and parsers live in macPlatform.js.

const { runBounded } = require('./boundedProcess');
const mac = require('./macPlatform');

function createMacSystem({ spawn, interfaces } = {}) {
  if (typeof spawn !== 'function') throw new TypeError('An explicit command executor is required');
  const run = (command, { timeoutMs = 8000, errorPrefix = 'MAC' } = {}) =>
    runBounded({ spawn, file: command.file, args: command.args, timeoutMs, errorPrefix, maxBytes: 256 * 1024 });

  async function systemInfo() {
    let battery = 'N/A', powerPlan = 'Unknown';
    try {
      const percent = mac.parseBatteryPercent(await run({ file: mac.PMSET, args: ['-g', 'batt'] }, { errorPrefix: 'MAC_BATTERY' }));
      if (percent !== null) battery = String(percent);
    } catch { /* desktop Macs have no battery */ }
    try { powerPlan = mac.parsePowerMode(await run({ file: mac.PMSET, args: ['-g'] }, { errorPrefix: 'MAC_POWER' })); }
    catch { /* keep Unknown */ }
    return { battery, powerPlan };
  }

  async function openBrowsers() {
    try { return mac.browsersFromProcessList(await run(mac.processListCommand(), { errorPrefix: 'MAC_PS' })); }
    catch { return []; }
  }

  async function quitApps(names) {
    const command = mac.quitAppsCommand(names);
    if (!command) return { requested: 0 };
    await run(command, { timeoutMs: 15000, errorPrefix: 'MAC_FOCUS' });
    return { requested: mac.safeAppNames(names).length };
  }

  async function pauseMedia() {
    let raw = '';
    try { raw = await run(mac.pauseMediaCommand(), { errorPrefix: 'MAC_MEDIA' }); }
    catch { return { paused: [], count: 0, keySent: false, playbackStatus: 'unknown', appId: null }; }
    const paused = mac.parsePausedPlayers(raw);
    // appId carries the paused players so a cancel resumes exactly those.
    return paused.length
      ? { paused, count: paused.length, keySent: true, playbackStatus: 'paused', appId: paused.join(',') }
      : { paused: [], count: 0, keySent: false, playbackStatus: 'none', appId: null };
  }

  async function resumeMedia(appId) {
    const players = mac.parsePausedPlayers(appId);
    const command = mac.resumeMediaCommand(players);
    if (!command) return { resumed: false, keySent: false, reason: 'no-app-id' };
    try { await run(command, { errorPrefix: 'MAC_MEDIA' }); return { resumed: true, keySent: true, reason: null }; }
    catch { return { resumed: false, keySent: null, reason: 'unknown' }; }
  }

  async function setVolume(options) {
    try { await run(mac.volumeCommand(options), { errorPrefix: 'MAC_VOLUME' }); return true; }
    catch { return false; }
  }

  async function portOwner(port) {
    const command = mac.portOwnerCommand(port);
    if (!command) return null;
    try { return mac.parsePortOwner(await run(command, { errorPrefix: 'MAC_LSOF' })); }
    catch { return null; }
  }

  async function defaultRouteLanIp() {
    try { return mac.lanIpForDefaultRoute(await run(mac.defaultRouteCommand(), { errorPrefix: 'MAC_ROUTE' }), interfaces); }
    catch { return ''; }
  }

  // The slice of media.js the wind-down uses, with the same result shapes.
  function mediaFacade() {
    return {
      detectMediaSessions: async () => [],
      pauseAllDetectedMedia: pauseMedia,
      resumeAllMedia: resumeMedia,
      muteSystemVolume: () => setVolume({ muted: true }),
      unmuteSystemVolume: () => setVolume({ muted: false }),
      setSystemVolume: percent => setVolume({ percent })
    };
  }

  return { systemInfo, openBrowsers, quitApps, pauseMedia, resumeMedia, setVolume, portOwner, defaultRouteLanIp, mediaFacade };
}

// What this build can do on each OS. The renderer hides what is missing and
// main refuses it, so nothing quietly fails on a Mac.
const MAC_UNSUPPORTED = Object.freeze({
  hibernate: 'Hibernate is not offered on a Mac. Use Sleep.',
  nightLight: 'Night Shift has no public switch apps can use, so Lights Out leaves it to System Settings.',
  firstLight: 'First Light wake alarms are Windows-only for now. A Mac needs administrator rights to schedule a wake.',
  contentBlocker: 'The website blocker is Windows-only for now.',
  screenTime: 'Screen time reading is Windows-only for now.',
  wifiAdapter: 'Turning this computer\'s Wi-Fi off is Windows-only for now. Router and webhook blocking work on a Mac.',
  autopilotWatchdog: 'Autopilot reopening Lights Out while it is closed is Windows-only for now.',
  routineHandoff: 'Sending routines between computers needs Windows protected storage today.'
});

function platformCapabilities(platform = process.platform) {
  const isMac = platform === 'darwin';
  const unsupported = isMac ? { ...MAC_UNSUPPORTED } : {};
  return {
    platform,
    osName: isMac ? 'macOS' : platform === 'win32' ? 'Windows' : 'this OS',
    computerNoun: isMac ? 'Mac' : 'PC',
    unsupported
  };
}

module.exports = { createMacSystem, platformCapabilities, MAC_UNSUPPORTED };
