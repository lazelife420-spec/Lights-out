'use strict';

// "Copy diagnostics" for bug reports. Nothing is sent anywhere: this builds a
// short plain-text block that the user copies and pastes into a GitHub issue
// themselves, so they can read every line before it leaves the PC.
//
// Allow-list only. Each line is a fixed label and a value picked from a known
// field, never a whole settings section, so a new setting can never leak into
// a report by accident. No IP or MAC addresses, Hue keys, webhook URLs, router
// logins, pairing codes, calendar data, app or device names, file paths or
// user names. Free text that could still carry a path (an error code from a
// receipt) is reduced to a short token.

const SAFE_TOKEN_RE = /^[A-Za-z0-9_.:-]{1,48}$/;

function token(value, fallback = 'unknown') {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value);
  return SAFE_TOKEN_RE.test(text) ? text : 'redacted';
}

function onOff(value) {
  return value === true ? 'on' : 'off';
}

function section(settings, name) {
  const value = settings && typeof settings === 'object' ? settings[name] : null;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

// facts: { appVersion, versions: {electron, chrome, node}, platform, osRelease,
//   arch, locale, packaged, settings: {app, smartLights, ...},
//   lastRun: {outcome, action, testMode, code, endedAt}, now }
function buildDiagnostics(facts = {}) {
  const versions = facts.versions && typeof facts.versions === 'object' ? facts.versions : {};
  const settings = facts.settings && typeof facts.settings === 'object' ? facts.settings : {};
  const app = section(settings, 'app');
  const lights = section(settings, 'smartLights');
  const wifi = section(settings, 'wifiGuard');
  const remote = section(settings, 'remoteControl');
  const blocker = section(settings, 'contentBlocker');
  const partner = section(settings, 'accountability');
  const lastLight = section(settings, 'lastLight');
  const run = facts.lastRun && typeof facts.lastRun === 'object' ? facts.lastRun : null;
  const now = facts.now instanceof Date && !Number.isNaN(facts.now.getTime()) ? facts.now : new Date();

  const lines = [
    'Lights Out diagnostics (copied by you; nothing was sent)',
    `Generated: ${now.toISOString()}`,
    '',
    `App: v${token(facts.appVersion)} (${facts.packaged === true ? 'packaged' : 'source'})`,
    `Electron: ${token(versions.electron)} · Chrome: ${token(versions.chrome)} · Node: ${token(versions.node)}`,
    `OS: ${token(facts.platform)} ${token(facts.osRelease)} ${token(facts.arch)}`,
    `Locale: ${token(facts.locale)}`,
    '',
    `Test Mode: ${onOff(app.dryRun)}`,
    `Timer ending: ${token(app.action)}${app.forceShutdown === true ? ' (force on)' : ''}`,
    `Smart lights: ${onOff(lights.enabled)} (provider ${token(lights.provider, 'none')})`,
    `Wi-Fi Guard: ${onOff(wifi.enabled)} (provider ${token(wifi.provider, 'none')})`,
    `Phone companion: ${onOff(remote.enabled)} (mode ${token(remote.mode, 'off')})`,
    `Content blocker: ${onOff(blocker.enabled)}`,
    `Accountability partner: ${onOff(partner.enabled)}`,
    `Last Light finale: ${onOff(lastLight.enabled)}`
  ];

  if (run) {
    lines.push('', `Last run: ${token(run.outcome)} · ending ${token(run.action)} · ${run.testMode === true ? 'Test Mode' : 'real'}${run.code ? ` · code ${token(run.code)}` : ''}${run.endedAt ? ` · ${token(run.endedAt)}` : ''}`);
  } else {
    lines.push('', 'Last run: none recorded');
  }

  lines.push('', 'Not included: addresses, keys, logins, pairing codes, calendars, app and device names, file paths.');
  return lines.join('\n');
}

const NEW_ISSUE_URL = 'https://github.com/lazelife420-spec/Lights-out/issues/new?template=bug_report.yml';

module.exports = { buildDiagnostics, NEW_ISSUE_URL, token };
