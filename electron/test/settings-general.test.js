'use strict';

// F2: Settings › App & Pro is a real page built only from features that exist.
//
// - Run at login stays first; a truthful Startup note sits under it and its
//   claims are pinned to the code (login passes --no-auto-start, launch only
//   auto-starts with an explicit --timer=, Schedule auto-start and Autopilot
//   default off).
// - "Show current time when idle" (#chk-clock-mode) and Time Format
//   (#cz-clock-format) moved here from Appearance, ids kept.
// - #chk-clock-mode used to have no change handler and collectAppSettings()
//   saved state.clockMode, so toggling it said "Unsaved changes" but Save
//   never persisted or applied it. It is now live (data-live), like its clock
//   neighbours: the real listener runs here in a vm sandbox.
// - About & updates reuses the existing version source and the same updater
//   check as About, with its own ids.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const rendererJs = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
const settingsJs = fs.readFileSync(path.join(root, 'renderer-settings.js'), 'utf8');
const updaterJs = fs.readFileSync(path.join(root, 'renderer-onboarding-updater.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

function blockFrom(source, startIndex) {
  let i = source.indexOf('{', startIndex);
  let depth = 0;
  for (; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) break;
  }
  return source.slice(startIndex, i + 1);
}

function extractFunction(source, name) {
  const match = source.match(new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`));
  if (!match) throw new Error(`function ${name} not found`);
  return blockFrom(source, match.index);
}

test('countdown ring replaces the former hybrid default while an explicit analog preference survives', () => {
  const normalize = vm.runInNewContext('(' + extractFunction(settingsJs, 'normalizeClockFace') + ')');
  assert.equal(normalize('analog'), 'analog');
  for (const value of [undefined, null, '', 'hybrid', 'digital', 'unknown']) assert.equal(normalize(value), 'digital');
});

test('v11.8: Hybrid counts only when picked in v11.8 (clockHybrid), so the retired hybrid default stays Digital', () => {
  const normalize = vm.runInNewContext('(' + extractFunction(settingsJs, 'normalizeClockFace') + ')');
  assert.equal(normalize('hybrid', true), 'hybrid');
  assert.equal(normalize('hybrid', false), 'digital');
  assert.equal(normalize('hybrid', 'true'), 'digital');
  assert.equal(normalize('analog', true), 'analog');
  assert.match(settingsJs, /clockHybrid: \(state\.clockFace \|\| els\.czClockFace\?\.value\) === 'hybrid',/);
  assert.match(settingsJs, /state\.clockFace = normalizeClockFace\(app\.clockFace, app\.clockHybrid\);/);
});

function settingsSection(category) {
  const sections = [];
  const re = /<div class="option-section[^"]*" data-settings-category="([^"]+)">/g;
  let m;
  while ((m = re.exec(html))) sections.push({ category: m[1], at: m.index });
  const out = [];
  sections.forEach((s, idx) => {
    if (s.category !== category) return;
    const end = idx + 1 < sections.length ? sections[idx + 1].at : html.indexOf('<footer class="app-footer">', s.at);
    out.push(html.slice(s.at, end));
  });
  return out.join('\n');
}

test('each Settings page holds what its name says', () => {
  const holds = {
    bedtime: ['chk-dryrun', 'sel-action', 'grace-minutes', 'chk-busy-guard', 'chk-still-here', 'chk-forceshutdown', 'chk-fadevolume-dim', 'focus-blocklist', 'snooze-limit', 'chk-override-tax', 'chk-lastlight'],
    automatic: ['chk-run-login', 'chk-calendar-autostart', 'chk-autopilot', 'set-startup-note', 'ng-stay-asleep', 'ng-update-guard', 'chk-alarm', 'chk-bedtime-reminder', 'chk-idle-detect', 'chk-weekly-recap'],
    lighting: ['sel-light-provider', 'chk-smart-lights', 'btn-test-lights'],
    phone: ['btn-mode-wifi', 'btn-family-scan', 'chk-accountability'],
    blocking: ['btn-set-open-wifi', 'chk-content-blocker'],
    look: ['cz-theme', 'cz-accent', 'cz-clockface', 'cz-clock-format', 'cz-clock-date', 'btn-open-clock-studio', 'cz-volume', 'btn-reset-customize'],
    app: ['pro-panel', 'set-app-version', 'set-updater-status', 'btn-set-check-update', 'set-data-note', 'btn-erase-history', 'btn-copy-diagnostics', 'btn-set-shortcuts']
  };
  for (const [page, ids] of Object.entries(holds)) {
    const section = settingsSection(page);
    for (const id of ids) assert.ok(section.includes(`id="${id}"`), `${id} is on ${page}`);
  }
  assert.ok(settingsSection('bedtime').indexOf('<input') === settingsSection('bedtime').indexOf('<input type="checkbox" id="chk-dryrun"'), 'Test Mode is the first switch');
  assert.doesNotMatch(html, /id="chk-clock-mode"/, 'the obsolete clock-hiding toggle is not offered');
  assert.match(html, /<select id="cz-clock-format" data-live="1">/, '#cz-clock-format stays live');
});

test('settings read as one line each: a name, then the control', () => {
  const rows = [...html.matchAll(/<div class="option-group set-row[^"]*"[^>]*>/g)];
  assert.ok(rows.length > 45, `${rows.length} one-line settings`);
  for (const m of html.matchAll(/<label class="checkbox-label[^"]*"[^>]*>\s*<input type="checkbox" id="((?:chk|ng)-[^"]+)"/g)) {
    assert.ok(/^chk-hue-bridge/.test(m[1]), `${m[1]} still puts the box before its words`);
  }
});


test('every id in the document is unique (General does not duplicate About ids)', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual([...new Set(dupes)], []);
  for (const id of ['updater-status', 'updater-status-text', 'btn-check-update', 'about-version']) {
    assert.equal(ids.filter(x => x === id).length, 1, `#${id} exists once (About)`);
  }
  // UI-R3 Fire 03: About states the version once, as a chip.
  assert.match(html, /<span class="about-version-chip" id="about-version">v\d+\.\d+\.\d+<\/span>/);
});

test('the startup note is true to the launch, login, schedule and autopilot code', () => {
  const note = (html.match(/<p class="help-text" id="set-startup-note">([\s\S]*?)<\/p>/) || [])[1] || '';
  assert.match(note, /never starts a countdown by itself/);
  assert.match(note, /Schedule auto-start and Autopilot/);
  assert.match(note, /jump list/);
  // Login: minimized, and --no-auto-start blocks any --timer= launch start.
  assert.match(mainJs, /const LOGIN_ITEM_ARGS = Object\.freeze\(\['--minimized', '--no-auto-start'\]\);/);
  assert.match(mainJs, /args: \[\.\.\.LOGIN_ITEM_ARGS\]/);
  assert.match(mainJs, /if \(launchOptions\.timerMinutes > 0 && !launchOptions\.noAutoStart\) \{/);
  // The only launch-time start paths are the explicit --timer= jump-list tasks.
  assert.deepEqual([...mainJs.matchAll(/arguments: '(--[^']+)'/g)].map(m => m[1]), ['--timer=5', '--timer=15', '--timer=30']);
  // Schedule auto-start and Autopilot are opt-in and default off.
  assert.match(mainJs, /if \(!calSettings\.enabled \|\| !calSettings\.autoStartFromEvents\) \{\s*\/\/ While Auto-start is off, nothing is due and nothing is missed\.\s*calendarCheckedThrough = Date\.now\(\);\s*return;\s*\}/);
  assert.match(fs.readFileSync(path.join(root, 'autopilot.js'), 'utf8'), /if \(!appSettings\.autopilotEnabled\) return \{ missedReceiptId \};/);
  const defaults = fs.readFileSync(path.join(root, 'settings.js'), 'utf8');
  assert.match(defaults, /autopilotEnabled: false,/);
  assert.match(defaults, /autoStartFromEvents: false,/);
});

test('the data note is true: receipts export from Proof › Full ledger', () => {
  assert.match(html, /id="set-data-note">Settings and run receipts are stored only on this PC\. No account, no cloud sync\. Copy your receipts from Proof › Full ledger\.</);
  const stats = html.slice(html.indexOf('id="ns-panel-stats"'), html.indexOf('id="ns-panel-set"'));
  assert.match(stats, /id="btn-stats-view-ledger">Full ledger/);
  assert.match(html, /<div class="modal" id="receipts-modal"[\s\S]*?id="btn-export-receipts"/);
  assert.match(rendererJs, /els\.btnExportReceipts\.addEventListener\('click'/);
});

function runClockModeListener({ checked, dismissed = false, failWrite = false }) {
  const at = rendererJs.indexOf('if (els.chkClockMode) {');
  assert.ok(at > 0, 'the #chk-clock-mode listener exists');
  const listeners = {};
  const box = {
    sent: [],
    notes: [],
    renders: 0,
    state: { clockMode: !checked, _clockDismissedByProfile: dismissed },
    els: { chkClockMode: { checked, addEventListener: (type, fn) => { listeners[type] = fn; } } },
    api: {},
    render: () => { box.renders++; },
    notify: msg => box.notes.push(msg)
  };
  box.api.saveAppSettings = async payload => {
    if (failWrite) throw new Error('disk full');
    box.sent.push(payload);
    return {};
  };
  vm.createContext(box);
  vm.runInContext(blockFrom(rendererJs, at), box);
  assert.equal(typeof listeners.change, 'function', 'a change listener is wired');
  return { box, fire: () => listeners.change() };
}

test('toggling #chk-clock-mode applies at once and persists only clockMode', async () => {
  const off = runClockModeListener({ checked: false });
  await off.fire();
  assert.equal(off.box.state.clockMode, false, 'the idle clock reads the new value');
  assert.ok(off.box.renders >= 1, 'render() runs, so the idle clock reflects it now');
  assert.equal(JSON.stringify(off.box.sent), JSON.stringify([{ app: { clockMode: false } }]), 'only clockMode is written');

  const on = runClockModeListener({ checked: true, dismissed: true });
  await on.fire();
  assert.equal(on.box.state.clockMode, true);
  assert.equal(on.box.state._clockDismissedByProfile, false, 'an explicit choice clears a profile dismissal');
  assert.equal(JSON.stringify(on.box.sent), JSON.stringify([{ app: { clockMode: true } }]));

  const failed = runClockModeListener({ checked: false, failWrite: true });
  await failed.fire();
  assert.ok(failed.box.notes.some(n => /not saved/.test(n)), 'a failed write is said out loud');
});

test('the honest-save footer never marks #chk-clock-mode or #cz-clock-format as unsaved', () => {
  // The delegated dirty listener skips anything inside [data-live].
  assert.match(rendererJs, /const isStagedSettingsEdit = target => Boolean\(target\?\.closest\)\s*&& !target\.closest\('\[data-live\], \[data-action-scoped\], \[data-preview-only\]'\);/);
  for (const id of ['cz-clock-format']) {
    const tag = (html.match(new RegExp(`<[a-z]+ [^>]*id="${id}"[^>]*>`)) || [''])[0];
    assert.match(tag, /data-live="1"/, `#${id} is data-live`);
  }
});

function collectClockMode(state, checkboxChecked) {
  const box = {
    state: { clockFace: 'hybrid', clockStyle: 'modern', clockDial: 'bars', clockFormat: '24h', clockScale: 1, ...state },
    els: { chkClockMode: { checked: checkboxChecked }, timerName: { textContent: 'Last Call' } },
    document: { querySelector: () => null },
    settingsReturnTab: 'lib'
  };
  vm.createContext(box);
  vm.runInContext(`${extractFunction(settingsJs, 'sanitizeClockSecondColor')} const CLOCK_SECOND_SHAPES = ['needle', 'lollipop', 'counterweight', 'none']; ${extractFunction(settingsJs, 'sanitizeClockSecondShape')} ${extractFunction(settingsJs, 'collectAppSettings')} this.out = collectAppSettings();`, box);
  return box.out.clockMode;
}

test('Save persists the clock preference, never a profile\'s temporary dismissal', () => {
  assert.equal(collectClockMode({ clockMode: false }, false), false, 'off is saved as off');
  assert.equal(collectClockMode({ clockMode: true }, true), true, 'on is saved as on');
  assert.equal(collectClockMode({ clockMode: false, _clockDismissedByProfile: true }, true), true, 'a profile hiding the clock is not saved as off');
});

function updaterBox() {
  const el = () => ({ dataset: {}, textContent: '', disabled: false, style: {} });
  const box = {
    els: {
      updaterStatus: el(), updaterStatusText: el(), btnCheckUpdate: el(), updaterDownload: el(),
      setUpdaterStatus: el(), setUpdaterStatusText: el(), setBtnCheckUpdate: el(),
      version: el(), aboutVersion: el(), setAppVersion: el()
    },
    api: { checks: 0 }
  };
  box.api.checkForUpdate = async () => {
    box.api.checks++;
    box.disabledDuring = [box.els.btnCheckUpdate.disabled, box.els.setBtnCheckUpdate.disabled];
    return { available: false, currentVersion: '11.1.3' };
  };
  box.api.getAppVersion = async () => '11.1.3';
  vm.createContext(box);
  vm.runInContext(['writeUpdaterLine', 'updateDownloadOffer', 'installedStaysNote', 'withdrawnNote', 'renderUpdaterStatus', 'runUpdateCheck', 'applyAppVersion']
    .map(name => extractFunction(updaterJs, name)).join('\n') + '\nthis.check = runUpdateCheck; this.render = renderUpdaterStatus; this.version = applyAppVersion;', box);
  return box;
}

test('General runs the same update check as About and shows the same result', async () => {
  const box = updaterBox();
  await box.check();
  assert.equal(box.api.checks, 1, 'one check through the existing api.checkForUpdate');
  assert.deepEqual(box.disabledDuring, [true, true], 'both buttons wait for the check');
  assert.equal(box.els.btnCheckUpdate.disabled, false);
  assert.equal(box.els.setBtnCheckUpdate.disabled, false);
  assert.equal(box.els.setUpdaterStatus.dataset.state, 'uptodate');
  assert.equal(box.els.setUpdaterStatusText.textContent, "You're on the latest version (v11.1.3)");
  assert.equal(box.els.updaterStatusText.textContent, box.els.setUpdaterStatusText.textContent);

  box.render({ available: true, latestVersion: '11.2.0', distribution: 'portable-zip', downloadUrl: 'x' });
  assert.equal(box.els.updaterStatusText.textContent, 'Update available: v11.2.0');
  assert.equal(box.els.setUpdaterStatusText.textContent, 'Update available: v11.2.0. Download it from About.', 'General points at the download that lives in About');

  await box.version();
  assert.equal(box.els.setAppVersion.textContent, 'v11.1.3', 'General shows the same version as the footer');
  assert.equal(box.els.aboutVersion.textContent, 'v11.1.3', 'the About chip uses the same v-prefixed version');
  assert.equal(box.els.version.textContent, 'v11.1.3');

  assert.match(rendererJs, /els\.setBtnCheckUpdate\?\.addEventListener\('click', runUpdateCheck\);/);
  assert.match(rendererJs, /els\.setBtnShortcuts\?\.addEventListener\('click', \(\) => \{\s*openHelpPanel\(els\.setBtnShortcuts\);/, 'Keyboard shortcuts opens the existing About panel');
});
