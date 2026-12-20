const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, nativeTheme, Notification, globalShortcut, shell, screen, clipboard, session, dialog } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');
// Bind portable storage before importing any settings, receipts or features.
// The installed edition has no portable marker and keeps its existing profile.
try {
  require('./portableStartup').configurePortableProfile({ app, packageInfo: require('./package.json'), appDirectory: __dirname });
} catch {
  dialog.showErrorBox('Lights Out portable startup blocked', 'The portable profile could not be opened safely. Extract the complete folder to a writable location and use Start Lights Out.cmd. This portable cannot open another application profile.');
  process.exit(1);
}
const { spawn } = require('child_process');
const dispatchPowerAction = require('./powerActionDispatcher').createDispatcher({ spawn,
  suspend: require('./windowsSuspend').createSuspendDispatcher({ spawn,
    helperPath: path.join(__dirname, 'native', 'WindowsSuspend.exe') }) });
const probeSuspendCapabilities = require('./windowsSuspend').createSuspendProber({ spawn,
  helperPath: path.join(__dirname, 'native', 'WindowsSuspend.exe') });
const smartLights = require('./smartLights');
const lightCues = require('./lightCues');
const countdownStepsModule = require('./countdownSteps');
const sleepGrid = require('./sleepGrid');
const wizLights = require('./wizLights');
const lightControl = require('./lightControl');
const lightScenes = require('./lightScenes');
const houseModes = require('./houseModes');
const lightRules = require('./lightRules');
const hueBridgeRules = require('./hueBridgeRules');
const sunTimes = require('./sunTimes');
const profiles = require('./profiles');
const profileIdentity = require('./profileIdentity');
const calendar = require('./calendar');
const settingsStore = require('./settings');
const diagnostics = require('./diagnostics');
const lastLight = require('./lastLight');
const streaks = require('./streaks');
const alarm = require('./alarm');
const updater = require('./updater');
const calendarSignIn = require('./calendarSignIn');
const calProviders = require('./calendarProviders');
const companion = require('./companion');
const companionNetwork = require('./companionNetwork');
const companionFirewall = require('./companionFirewall');
const capabilityTruth = require('./capabilityTruth');
const media = require('./media');
const busyGuard = require('./busyGuard');
const volumeFade = require('./volumeFade');
// The wind-down volume fade of the current run (volumeFade.js).
const runVolumeFade = volumeFade.createFade({ executePS: media.executePS, log: (message, data) => writeStartupLog(message, data) });
const unsavedGuard = require('./unsavedGuard');
const lightsOffSecondTry = require('./lightsOffSecondTry');
const family = require('./family');
const remoteControl = require('./remoteControl');
const wifiGuard = require('./wifiGuard');
// Every block and restore goes through these two, so a device that comes back
// under a new private address during a block is noticed (wifiSlipWatch.js).
const slipWatch = require('./wifiSlipWatch').createSlipWatch({
  read: require('./wifiCoverage').createCoverageReader(),
  // Quiet on purpose: this can happen while people are asleep.
  notify: text => showNativeNotification('Wi-Fi Guard', text, { sound: false }),
  log: line => writeStartupLog(line)
});
async function guardBlock(config, hooks) {
  const result = await wifiGuard.blockInternet(config, hooks);
  if (result && result.success && !QA_POWER_LOCK) {
    const names = (settingsStore.getSection('wifiGuard') || {}).deviceNames;
    slipWatch.blocked({ ...config, deviceNames: names }).catch(() => {});
  }
  return result;
}
async function guardUnblock(config) {
  const result = await wifiGuard.unblockInternet(config);
  if (result && result.success) slipWatch.restored(config);
  return result;
}
const wifiTimers = require('./wifiTimers');
// Durable, credential-free record of a timer-owned block (provider + adapter
// GUID), written before any network change and cleared only after a confirmed
// restore, so a crash, forced quit or power loss cannot strand the PC offline.
const wifiRecoveryJournal = require('./wifiGuardLifecycle').createFileJournal({
  getFilePath: () => path.join(app.getPath('userData'), 'wifi-guard-recovery.json')
});
// Wi-Fi timers (wifiTimers.js) own their blocks per device. Set up with the
// Schedule checks below; null until then.
let wifiTimerEngine = null;
// A run's restore never undoes a device a Wi-Fi timer is blocking: the timer
// restores it at its own end (docs/WIFI_TIMERS_V1.md).
function withoutTimerDevices(config) {
  const held = wifiTimerEngine ? wifiTimerEngine.heldMacs() : new Set();
  if (!held.size || !config || config.provider === 'adapter') return config;
  return { ...config, deviceMacs: (config.deviceMacs || []).filter(mac => !held.has(wifiTimers.macKey(mac))) };
}
// Last Wi-Fi Guard state it confirmed; the live tray logo shows a blue dot
// while the internet is blocked. Only a confirmed block or restore moves it.
let wifiBlockedNow = false;
const wifiLifecycle = require('./wifiGuardLifecycle').createLifecycle({
  blockingAllowed: true,
  journal: wifiRecoveryJournal,
  block: (config, hooks) => guardBlock(config, hooks),
  unblock: config => {
    const remaining = withoutTimerDevices(config);
    if (remaining !== config && !remaining.deviceMacs.length) return Promise.resolve({ success: true, heldByTimer: true });
    return guardUnblock(remaining);
  },
  onStatus: status => {
    // Nightly proof: what Wi-Fi Guard confirmed, never the provider's error text.
    if (status && status.success === true && (status.blocked === true || status.blocked === false)) {
      recordProofEvent({ kind: status.blocked ? 'wifi.blocked' : 'wifi.restored', provider: status.provider });
    } else if (status && status.success === false && status.code !== 'WIFI_BLOCKING_UNAVAILABLE') {
      recordProofEvent({ kind: 'wifi.failed', provider: status.provider });
    }
    if (status && status.success === true && (status.blocked === true || status.blocked === false)) {
      wifiBlockedNow = status.blocked;
      try { updateTrayText(); } catch { /* the live logo never breaks Wi-Fi Guard */ }
    }
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wifi-guard-status', status);
    if (status.recoveryRequired) showNativeNotification('Lights Out', status.error);
  }
});
const contentBlocker = require('./contentBlocker');
const accountability = require('./accountability');
const focusSessions = require('./focusSessions');
const screenTime = require('./screenTime');
const sleepDebt = require('./sleepDebt');
const emergencyOverride = require('./emergencyOverride');
const runReceipts = require('./runReceipts');
const historyEraser = require('./historyEraser');
const afterMedia = require('./afterMedia');
const wakeReport = require('./wakeReport');
const wakeFixModule = require('./wakeFix');
const waitFor = require('./waitFor');
const stayAsleepModule = require('./stayAsleep');
const updateGuard = require('./updateGuard');
const wifiCoverage = require('./wifiCoverage');
// Nightly proof timeline (proofTimeline.js, docs/NIGHTLY_PROOF_V1.md): one
// signed, chained receipt per night, sealed after noon. Created once the app
// is ready (it needs userData and safeStorage); events before then are dropped.
const proofTimelineModule = require('./proofTimeline');
let proofTimeline = null;
// Lights Out Pro: a pasted key or the free 14-day trial (proAccess.js). Made
// on first use, once userData (and safeStorage) are ready. Any failure reads
// as "not Pro": a Pro action is refused, nothing else changes.
const proAccessModule = require('./proAccess');
let proAccessInstance = null;
function proAccess() {
  if (proAccessInstance) return proAccessInstance;
  let osProtect = null;
  try {
    const { safeStorage } = require('electron');
    osProtect = safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null;
  } catch { osProtect = null; }
  const store = proAccessModule.createFileStore({
    dir: app.getPath('userData'),
    protect: osProtect ? text => osProtect.encryptString(text) : null,
    unprotect: osProtect ? buffer => osProtect.decryptString(buffer) : null
  });
  // The trial start is also kept outside the data folder, so a reinstall
  // carries on instead of starting again. QA and --user-data-dir launches keep
  // it inside their own folder and never touch this person's.
  const ownFolder = QA_POWER_LOCK || INSTALLER_QA_MODE || app.commandLine.hasSwitch('user-data-dir') || !process.env.LOCALAPPDATA;
  const copies = [proAccessModule.createAnchorFile(ownFolder
    ? path.join(app.getPath('userData'), 'outside', 'pro-trial.json')
    : path.join(process.env.LOCALAPPDATA, 'Lights Out', 'pro-trial.json'))];
  if (!ownFolder && process.platform === 'win32') {
    const { execFileSync } = require('node:child_process');
    const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    copies.push(proAccessModule.createAnchorRegistry(args => execFileSync(reg, args, { encoding: 'utf8', windowsHide: true, timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] })));
  }
  const anchor = proAccessModule.joinAnchorStores(copies);
  proAccessInstance = proAccessModule.createProAccess({
    ...anchor,
    now: () => Date.now(),
    uptime: () => os.uptime() * 1000,
    readRecord: store.readRecord,
    writeRecord: store.writeRecord,
    getSecret: store.getSecret,
    newSecret: store.newSecret,
    // A second mark of "trial used", kept in settings, so deleting the
    // record alone does not offer the trial again.
    readMarker: () => (settingsStore.getSection('proTrial') || {}).startedAt || null,
    writeMarker: iso => settingsStore.updateSection('proTrial', { startedAt: iso }, { requireSave: true })
  });
  return proAccessInstance;
}
function proOn() {
  try { return proAccess().isPro(); } catch { return false; }
}
function proUse(kind) {
  try { proAccess().recordUse(kind); } catch { /* the recap is best-effort */ }
}
// A refusal for a read the window makes on its own (no click): no offer sheet.
function proQuietRefusal(feature) {
  try { return proAccess().refusal(feature); }
  catch { return { success: false, code: 'PRO_REQUIRED', feature, message: 'This is part of Lights Out Pro. Nothing was changed.' }; }
}
function proRefusal(feature) {
  let result;
  try { result = proAccess().refusal(feature); }
  catch { result = { success: false, code: 'PRO_REQUIRED', feature, message: 'This is part of Lights Out Pro. Nothing was changed.' }; }
  // Every refusal comes from something the person just did, so the window
  // offers the way forward (trial, buy, key) instead of a dead-end toast.
  try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('pro-required', { feature: result.feature, message: result.message }); } catch { /* the toast still says it */ }
  return result;
}
// Night guards (Pro): what woke the PC, Stay asleep tonight, the Windows
// Update restart guard and the Wi-Fi coverage check. All read-only except
// Stay asleep, which changes only what its journal can put back.
const wakeReporter = wakeReport.createWakeReporter();
// "Stop it waking this PC" (wakeFix.js): one press, one thing, with undo.
const wakeFix = wakeFixModule.createWakeFix({
  executePS: media.executePS,
  readArmed: async () => wakeReport.parseArmedDevices(await require('./windowsOutcome').runText('powercfg.exe', ['/devicequery', 'wake_armed'])),
  read: () => (settingsStore.getSection('wakeFixes') || {}).fixes,
  write: fixes => settingsStore.updateSection('wakeFixes', { fixes }, { requireSave: true })
});
let stayAsleepInstance = null;
function stayAsleep() {
  if (stayAsleepInstance) return stayAsleepInstance;
  const file = () => path.join(app.getPath('userData'), 'stay-asleep-journal.json');
  const { execFileSync } = require('node:child_process');
  stayAsleepInstance = stayAsleepModule.createStayAsleep({
    run: (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }),
    // Missing means nothing is held; present but unreadable throws on purpose.
    readJournal: () => (fs.existsSync(file()) ? JSON.parse(fs.readFileSync(file(), 'utf8')) : null),
    writeJournal: entry => {
      if (!entry) { try { fs.rmSync(file(), { force: true }); } catch { /* next start retries */ } return; }
      const tmp = file() + '.tmp';
      const fd = fs.openSync(tmp, 'w');
      try { fs.writeFileSync(fd, JSON.stringify(entry), 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file());
    }
  });
  return stayAsleepInstance;
}
function nightGuards() {
  const g = settingsStore.getSection('nightGuards') || {};
  return { stayAsleep: g.stayAsleep === true, updateGuard: g.updateGuard === true };
}
function releaseStayAsleep(reason) {
  if (process.platform !== 'win32') return null;
  try {
    const r = stayAsleep().release();
    if (r.released || !r.success) writeStartupLog(r.success ? 'Stay asleep: settings put back' : 'Stay asleep: settings not put back', { reason, ...r });
    if (!r.success && r.message) showNativeNotification('Lights Out', r.message);
    return r;
  } catch (error) { writeStartupLog('Stay asleep: restore failed', { reason, message: error && error.message }); return null; }
}
// Right before a real Sleep or Hibernate (never Test Mode, never the QA lock).
// First Light is checked first: its alarm is a wake timer, so it must outlive this.
async function holdStayAsleepBeforeSuspend(action) {
  if (process.platform !== 'win32' || (action !== 'sleep' && action !== 'hibernate')) return null;
  const g = nightGuards();
  if (!(g.stayAsleep || g.updateGuard) || !proOn()) return null;
  try {
    const armed = (await wakeReporter.tonight()).armedDevices;
    const { keepTimers } = stayAsleepModule.firstLightGuard(await alarm.getWakeAlarmStatus().catch(() => null));
    const r = stayAsleep().hold({ armedDevices: g.stayAsleep ? armed : [], keepTimers });
    writeStartupLog('Stay asleep: held before suspend', { action, keptForFirstLight: keepTimers, success: r.success, timersHeld: r.timersHeld, devicesHeld: (r.devicesHeld || []).length, devicesNotHeld: (r.devicesNotHeld || []).length });
    return r;
  } catch (error) { writeStartupLog('Stay asleep: hold failed', { message: error && error.message }); return null; }
}
function recordProofEvent(event) {
  try { if (proofTimeline) proofTimeline.record(event); } catch { /* proof never blocks a run */ }
}
function sealProofTimeline() {
  try {
    const result = proofTimeline ? proofTimeline.seal() : { sealed: 0, reason: 'NOT_READY' };
    if (result.reason) writeStartupLog('Nightly proof not sealed', { reason: result.reason });
    return result;
  } catch (error) {
    writeStartupLog('Nightly proof seal failed', { message: error && error.message });
    return { sealed: 0, reason: 'SEAL_FAILED' };
  }
}
const idleDetection = require('./idleDetection');
const stillHere = require('./stillHere');
const weeklyRecap = require('./weeklyRecap');
const bedtimeReminder = require('./bedtimeReminder');
const overrideTax = require('./overrideTax');
const runWatch = require('./runWatch');
const autopilot = require('./autopilot');
const watchdog = require('./watchdog');
const ritualMode = require('./ritualMode');
const profileRitualContext = require('./profileRitualContext');
const statsDashboard = require('./statsDashboard');
const smartSuggestions = require('./smartSuggestions');
const windowGeometry = require('./windowGeometry');
const nightModes = require('./nightModes');
const startDecision = require('./startDecision');
const routineModel = require('./routineModel');
const routineLedger = require('./routineLedger').createFileLedger(() => path.join(app.getPath('userData'), 'routine-outcomes.json'));
// How far the Schedule checks got, for missed rules after a launch (scheduleWatermark.js).
const scheduleWatermark = require('./scheduleWatermark').createFileWatermarkStore(() => path.join(app.getPath('userData'), 'schedule-checked-through.json'));
const routineFiles = require('./routineInterchangeStore').createStore({
  read: () => settingsStore.getSection('calendar'),
  write: calendar => settingsStore.updateSection('calendar', calendar, { requireSave: true }),
  getProfiles: () => profiles.getAll()
});
const releaseGates = require('./releaseGates');
const handoffService = require('./handoffService');
if (releaseGates.HANDOFF_PAIRING) {
  handoffService.configure(() => require('./handoffController').createController({
    identity: require('./handoffIdentityWindows').createIdentity({directory:path.join(app.getPath('userData'),'routine-handoff')}),
    store: routineFiles
  }));
  app.on('before-quit', () => handoffService.close());
}

// Desktop UX Functional Gate & QA power lock: in packaged builds, only
// honoured when the package carries a QA build stamp (.qa-build.json). Dev
// launches (!app.isPackaged) always allow QA isolation flags.
function isQaBuildAllowed() {
  if (!app.isPackaged) return true;
  try {
    const stampPath = path.join(__dirname, '.qa-build.json');
    if (!fs.existsSync(stampPath)) return false;
    const stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8').replace(/^\uFEFF/, ''));
    return Boolean(stamp && stamp.qaBuild === true);
  } catch {
    return false;
  }
}
const QA_BUILD_ALLOWED = isQaBuildAllowed();
const DESKTOP_UX_PROOF = QA_BUILD_ALLOWED && (process.argv.includes('--desktop-ux-proof') || process.env.LIGHTS_OUT_DESKTOP_UX_GATE === '1');
const SUPPRESS_AUTOMATION_TRAY = DESKTOP_UX_PROOF || process.env.LIGHTS_OUT_SUPPRESS_TRAY === '1';
// QA power lock: automated proof/QA launches must never power-cycle the host,
// even if a run reaches executePowerAction with Test Mode off. It can only
// remove capability (block a real action); it never enables one.
const QA_POWER_LOCK = QA_BUILD_ALLOWED && (DESKTOP_UX_PROOF || process.env.LIGHTS_OUT_QA_POWER_LOCK === '1');
const INSTALLER_QA_MODE = QA_BUILD_ALLOWED && process.env.LIGHTS_OUT_INSTALLER_QA === '1';
// Every website block, from any caller, ends in one write to the hosts file.
if (QA_POWER_LOCK || INSTALLER_QA_MODE) contentBlocker.lockRealHosts();
const startInvocationLog = [];
const realPowerActionLog = [];

const APP_ICON = path.join(__dirname, 'assets', 'icon.ico');
// Toasts show the app logo at 48-96px; a .ico path hands them the 32px frame
// to stretch, so notifications get the 256px render of the same mark.
const NOTIFICATION_ICON = path.join(__dirname, 'assets', 'icon-256.png');
const TRAY_ICON = path.join(__dirname, 'assets', 'tray-32.png');

// Pre-built tray icon variants (generated on first use).
let trayIcons = null;

// startup.log is appended synchronously from crash handlers, so it must stay
// bounded: past the cap the current file becomes startup.log.1 (replacing the
// previous one) and a fresh file starts. At most ~2x the cap is kept on disk.
const STARTUP_LOG_MAX_BYTES = 1024 * 1024;

function writeStartupLog(message, extra) {
  try {
    const logPath = path.join(app.getPath('userData'), 'startup.log');
    const line = `[${new Date().toISOString()}] ${message}${extra ? ` ${JSON.stringify(extra)}` : ''}\n`;
    try {
      if (fs.statSync(logPath).size + Buffer.byteLength(line) > STARTUP_LOG_MAX_BYTES) {
        fs.renameSync(logPath, logPath + '.1');
      }
    } catch {
      // Missing log (first write) or a failed rotation: keep appending.
    }
    fs.appendFileSync(logPath, line, 'utf8');
  } catch {
    // Best effort only; startup diagnostics should never block launch.
  }
}

watchdog.setLogger(writeStartupLog);
// Isolated QA/proof/installer-verification launches never touch the per-user
// scheduled task that belongs to the owner's real installation.
watchdog.setEnabled(!(QA_POWER_LOCK || INSTALLER_QA_MODE));

// Keep enough local lifecycle evidence to explain an interrupted unattended run.
// Only timer metadata is written: no settings, window titles or device details.
function writeTimerLifecycle(message) {
  try {
    writeStartupLog(message, {
      pid: process.pid,
      running: timerState.running,
      paused: timerState.paused,
      remainingSeconds: timerState.remainingSeconds,
      endsAt: timerState.endsAt,
      action: timerState.action,
      dryRun: timerState.running || timerState.paused || activeReceiptId ? timerState.dryRun : null,
      qaPowerLock: QA_POWER_LOCK,
      receiptId: activeReceiptId,
      windowVisible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible())
    });
  } catch {
    // Diagnostics must never interrupt a timer or initialize another instance.
  }
}

// Without these, an uncaught exception or unhandled promise rejection anywhere
// in the main process (a timer callback, a fire-and-forget network call, a
// stray `await` outside an IPC handler's own try/catch) crashes the entire
// app with no warning -- silently killing whatever shutdown countdown the
// user had running. Node's default for an unhandled 'uncaughtException' is to
// terminate the process; installing a handler suppresses that default and
// keeps the app alive, trading "might run in a slightly inconsistent state"
// for "definitely doesn't lose the user's active timer over an unrelated bug
// in, say, the calendar-fetch code." Log-and-continue is deliberately chosen
// over log-and-exit for that reason.
process.on('uncaughtException', (err) => {
  writeStartupLog('uncaughtException', { message: err && err.message, stack: err && err.stack });
});
process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  writeStartupLog('unhandledRejection', { message: err.message, stack: err.stack });
});

function getPortableExtractionRoot() {
  const exePath = process.execPath;
  const exeDir = path.dirname(exePath);
  const tmpRoot = path.resolve(os.tmpdir());
  const rel = path.relative(tmpRoot, exeDir);
  const exeName = path.basename(exePath).toLowerCase();
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  if (exeName !== 'lights out.exe') return null;
  if (!fs.existsSync(path.join(exeDir, 'resources', 'app.asar'))) return null;
  return exeDir;
}

function cleanupStalePortableExtracts() {
  const currentRoot = getPortableExtractionRoot();
  if (!currentRoot) return;

  const tmpRoot = path.resolve(os.tmpdir());
  const currentName = path.basename(currentRoot);
  let removed = 0;

  try {
    const entries = fs.readdirSync(tmpRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^3F/i.test(entry.name) || entry.name === currentName) continue;
      const candidate = path.join(tmpRoot, entry.name);
      const candidateExe = path.join(candidate, 'Lights Out.exe');
      const candidateAsar = path.join(candidate, 'resources', 'app.asar');
      if (!fs.existsSync(candidateExe) || !fs.existsSync(candidateAsar)) continue;
      try {
        fs.rmSync(candidate, { recursive: true, force: true });
        removed++;
      } catch (error) {
        writeStartupLog('Failed to remove stale portable extraction', {
          candidate,
          message: error.message
        });
      }
    }
  } catch (error) {
    writeStartupLog('Portable extraction cleanup scan failed', { message: error.message });
    return;
  }

  if (removed > 0) {
    writeStartupLog('Removed stale portable extractions', { removed });
  }
}

async function ensureTrayIcons() {
  if (trayIcons) return trayIcons;
  try {
    const idlePath = path.join(__dirname, 'assets', 'tray-idle-16.png');
    const testPath = path.join(__dirname, 'assets', 'tray-test-16.png');
    const realPath = path.join(__dirname, 'assets', 'tray-real-16.png');
    if (fs.existsSync(idlePath) && fs.existsSync(testPath) && fs.existsSync(realPath)) {
      trayIcons = {
        idle: nativeImage.createFromPath(idlePath),
        test: nativeImage.createFromPath(testPath),
        real: nativeImage.createFromPath(realPath)
      };
      return trayIcons;
    }
    const sharp = require('sharp');
    const base16 = await sharp(TRAY_ICON).resize(16, 16).png().toBuffer();

    async function withDot(color, opacity) {
      const dotSvg = `<svg width="16" height="16"><circle cx="13" cy="13" r="3" fill="${color}" opacity="${opacity || 0.9}"/></svg>`;
      const dotBuf = await sharp(Buffer.from(dotSvg)).png().toBuffer();
      return await sharp(base16).composite([{ input: dotBuf, blend: 'over' }]).png().toBuffer();
    }

    // The dot encodes the truth of the active run, not its phase: amber is a
    // Test Mode run (nothing will power off), red is a REAL power action.
    // Phase and pause live in the tooltip.
    const [idle, test, real] = await Promise.all([
      withDot('#6b7685', 0.5),
      withDot('#f5b83d', 0.95),
      withDot('#ff5c7a', 0.95)
    ]);

    trayIcons = {
      idle: nativeImage.createFromBuffer(idle, { width: 16, height: 16 }),
      test: nativeImage.createFromBuffer(test, { width: 16, height: 16 }),
      real: nativeImage.createFromBuffer(real, { width: 16, height: 16 })
    };
  } catch {
    // Fallback: just use the base icon for all states.
    const base = nativeImage.createFromPath(APP_ICON);
    trayIcons = { idle: base, test: base, real: base };
  }
  return trayIcons;
}

let mainWindow;
let widgetWindow = null;
let tray = null;
// The live logo (liveLogo.js): the tray ring shows the time left, Test Mode
// or REAL, pause, completion and a Wi-Fi Guard block, redrawn only when what
// it shows changes (at most liveLogo.PROGRESS_STEPS times a run).
const liveLogoModule = require('./liveLogo');
let liveTrayLogo = null;

function liveTrayImage(force) {
  try {
    if (!liveTrayLogo) {
      liveTrayLogo = liveLogoModule.createLiveLogo({
        nativeImage,
        // 11.9: the lights-out moment, a few frames the tray shows on its own.
        onFrame: image => { if (tray && !tray.isDestroyed() && image) tray.setImage(image); }
      });
    }
    if (force) liveTrayLogo.reset();
    return liveTrayLogo.update({
      running: timerState.running,
      paused: timerState.paused,
      completing: isCompletionInFlight(),
      dryRun: timerState.running || timerState.paused || isCompletionInFlight()
        ? timerState.dryRun
        : Boolean((settingsStore.getSection('app') || {}).dryRun),
      totalSeconds: timerState.totalSeconds,
      remainingSeconds: timerState.remainingSeconds,
      wifiBlocked: wifiBlockedNow
    });
  } catch (error) {
    writeStartupLog('Live tray logo failed', { message: error && error.message });
    liveTrayLogo = null;
    return undefined;
  }
}

// Sets the tray image from the live logo; falls back to the pre-built dot
// icons if drawing ever fails. null = nothing changed.
function applyTrayImage(fallback, force) {
  if (!tray || tray.isDestroyed()) return;
  const image = liveTrayImage(force);
  if (image) tray.setImage(image);
  else if (image === undefined && fallback) tray.setImage(fallback);
}
let miniMode = false;
let widgetMode = false;
let timerInterval = null;
let lastLifecycleCheckpointAt = 0;
let activeReceiptId = null;
let completionGuardController = null;
let companionFailureDetails = null;
let companionFailureLookupKey = '';
let companionNetworkFailure = null;
let companionNetworkFingerprint = '';
let companionNetworkMonitor = null;
let companionNetworkPollActive = false;
let remoteControlOperation = Promise.resolve();
let companionFirewallState = { configured: false, error: '', guidance: '' };

const launchOptions = parseLaunchOptions(process.argv);
let firstLightRunning = false;
const firstLightModule = require('./firstLightDelivery');
const firstLightDelivery = firstLightModule.createDelivery({
  ready: () => firstLightModule.isWindowReady(mainWindow),
  busy: () => firstLightRunning,
  claim: id => {
    const claimed = settingsStore.getSection('app')?.firstLightRequests || [];
    if (claimed.includes(id)) return false;
    settingsStore.updateSection('app', { firstLightRequests: [...claimed, id].slice(-64) }, { requireSave: true });
    writeStartupLog('First Light request claimed', { requestId: id });
    return true;
  },
  start: id => playFirstLight(id),
  onError: error => {
    writeStartupLog('First Light request blocked', { code: error.code || 'UNKNOWN' });
    showNativeNotification('Lights Out', 'First Light could not start safely. Check or reschedule the alarm.');
  }
});

const timerState = {
  running: false,
  paused: false,
  totalSeconds: 0,
  remainingSeconds: 0,
  action: 'shutdown',
  dryRun: false,
  forceShutdown: false,
  muteSystem: false,
  gracePeriod: 2,
  endsAt: null,
  phase: 'idle',       // idle | focus | dim | lastlight
  origin: 'this-pc',   // display only: where the run was started
  profileId: null,
  profileName: null,
  // This run's Last Light when its profile turns one on; null means the
  // persisted 'lastLight' setting applies (runLastLightSettings).
  lastLight: null,
  nightModeId: null,
  nightModeTitle: null,
  nightModeVersion: null
};

// ─────────────────────────────────────────────────────────────────────────────
// Light cues (lightCues.js). Opt-in (every cue defaults off), skipped in Test
// Mode, only on lights that are already on, restored exactly, and never while
// the countdown is dimming. Created once at startup after the lights config
// loads; every caller guards with lightCueEngine?. and never awaits a cue.
// ─────────────────────────────────────────────────────────────────────────────
let lightCueEngine = null;
// The adapter gives up (and wizLights stops retransmitting) before the
// engine's own 1000 ms call timeout, so a late resend cannot land after the
// restore.
const LIGHT_CUE_WIZ_TIMEOUT_MS = 900;

function createLightCueEngine() {
  return lightCues.createLightCues({
    // Only what the engine needs: never the Hue key or webhook secrets, and
    // never getPublicConfig (it replaces secrets with indicators).
    getConfig: () => {
      const c = smartLights.getConfig();
      return { provider: c.provider, enabled: c.enabled, wizAddresses: c.wizAddresses, cues: c.cues,
        verifiedForSetup: smartLights.isVerifiedForSetup() };
    },
    getAppSettings: () => settingsStore.getSection('app') || {},
    isDimActive: () => lightCues.isRunDimming({ running: timerState.running, paused: timerState.paused,
      dryRun: timerState.dryRun, dimStarted: smartLights.isDrivingLights(timerState.remainingSeconds) }),
    wiz: {
      request: (ip, method, params, opts) => wizLights.request(ip, method, params,
        { timeoutMs: Math.min(Number(opts && opts.timeoutMs) || LIGHT_CUE_WIZ_TIMEOUT_MS, LIGHT_CUE_WIZ_TIMEOUT_MS) }),
      restorePilot: wizLights.restorePilot
    },
    hue: {
      listLightStates: opts => smartLights.listHueCueLights(opts),
      setLightState: (id, state, opts) => smartLights.setHueCueAlert(id, state, opts)
    },
    serialize: (provider, task) => smartLights.runExclusive(provider, task),
    log: (event, r) => writeStartupLog(event === 'light-cue-late' ? 'Light cue finished after its deadline' : 'Light cue', {
      cue: r.cue, provider: r.provider, code: r.code, touched: r.touched, skippedOff: r.skippedOff,
      restored: r.restored, released: r.released, failed: r.failed, restoreFailed: r.restoreFailed,
      preview: r.preview, action: r.action, source: r.source
    })
  });
}

// A phone or family PC paused, snoozed or cancelled tonight's run. Called only
// after the action applied; desktop actions are never a source.
function cueRemoteLight(action, source, dryRun) {
  lightCueEngine?.cue('remote', { action, source, dryRun: dryRun === true });
}

// The same refusal startTimer applies to an Autopilot start (running, paused,
// or an unattended start while a ritual awaits its countdown), so "starts
// soon" never plays for a start that would be refused. Kept textually in
// step with startTimer's guard (smoke-checked).
function autopilotStartWouldBeRefused() {
  return Boolean(timerState.running || timerState.paused
    || (UNATTENDED_RUN_ORIGINS.includes('autopilot') && ritualAwaitingCountdown()));
}

// The countdown's lights are off only just before the power request; this
// bounds that await so a dead bridge cannot hold the shutdown.
const LIGHT_OFF_TIMEOUT_MS = 8000;

// Whether a quit now would leave the room dimmed by a real run that has not
// switched its lights off yet.
function runLightsNeedRestore() {
  const c = smartLights.getConfig();
  return Boolean(!timerState.dryRun && hasCancellableRun() && c.enabled && ['wiz', 'hue'].includes(c.provider)
    && smartLights.isDrivingLights(timerState.remainingSeconds));
}

// Whether a Content Blocker recurring schedule currently has sites blocked --
// tracked so checkContentBlockerSchedules() only calls block/unblock on an
// actual state transition, not every 60s tick.
// null until the first check, which also clears a block an earlier run left.
let contentBlockerScheduleActive = null;

// Wind-down phase boundaries (fraction of total time remaining).
// Focus: 100% → 25%, Dim: 25% → gracePeriod, Last Light: gracePeriod → 0.
function computePhase(remaining, total, gracePeriod) {
  if (remaining <= 0 || total <= 0) return 'lastlight';
  const graceSeconds = Math.max(0, (gracePeriod || 0) * 60);
  if (remaining <= graceSeconds) return 'lastlight';
  if (remaining / total <= 0.25) return 'dim';
  return 'focus';
}

function parseLaunchOptions(argv) {
  const options = {
    minimized: false,
    noAutoStart: false,
    timerMinutes: 0,
    action: 'shutdown',
    wakeAlarm: false,
    firstLight: false,
    quitAfterStart: false
  };

  for (const arg of argv) {
    const lower = String(arg).toLowerCase();
    if (lower === '--minimized' || lower === '--minimized-to-tray') options.minimized = true;
    if (lower === '--no-auto-start') options.noAutoStart = true;
    if (lower.startsWith('--timer=')) options.timerMinutes = Number(lower.split('=')[1]) || 0;
    if (lower.startsWith('--action=')) options.action = lower.split('=')[1] || 'shutdown';
    if (lower === '--wake-alarm' || lower === '--first-light') options.firstLight = true;
    if (lower === '--test-quit-after-start' || lower.startsWith('--test-quit-after-start=')) {
      options.quitAfterStart = lower === '--test-quit-after-start' ? 1000 : Number(lower.split('=')[1]) || 1000;
    }
  }

  return options;
}

function getRestoredWindowState() {
  const saved = settingsStore.getSection('window') || {};
  return {
    bounds: windowGeometry.clampNormalBounds(saved.bounds, screen),
    maximized: Boolean(saved.maximized)
  };
}

// True only for this app's own bundled page (ignoring #hash/?query), so a
// reload stays allowed. Any other file: URL — e.g. a file dragged onto the
// window — must never replace the app, because the preload would expose the
// full electronAPI to it.
function isOwnAppPage(target, fileName) {
  try {
    const own = require('url').pathToFileURL(path.join(__dirname, fileName));
    const next = new URL(target);
    return next.protocol === 'file:' && decodeURIComponent(next.pathname).toLowerCase() === decodeURIComponent(own.pathname).toLowerCase();
  } catch {
    return false;
  }
}

// Never open arbitrary content in-app: external http(s) links go to the
// default browser; every other navigation and window.open is denied.
// The one mail link the app offers: the founder-key request to support.
const FOUNDER_MAILTO = 'mailto:support@theprooffoundry.com?subject=Lights%20Out%20founder%20key';
// The same request with this PC's history line already written in, so the
// person only has to press Send. Built here: the window cannot add to it.
function founderRequestUrl(line) {
  const body = `Please send me a free Lights Out Pro key.\n\nI used Lights Out 11.6.0 or earlier, or I was a beta tester. (Keep the one that fits.)\n\n${line}\n`;
  return `${FOUNDER_MAILTO}&body=${encodeURIComponent(body)}`;
}
function openOutside(url) {
  if (/^https?:\/\//.test(url) || url === FOUNDER_MAILTO) shell.openExternal(url);
}
function guardAppPageNavigation(win, fileName) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isOwnAppPage(url, fileName)) return;
    event.preventDefault();
    openOutside(url);
  });
}

function regionLocaleArg() {
  try {
    const tag = String(app.getSystemLocale() || '');
    return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,4}$/.test(tag) ? tag : '';
  } catch { return ''; }
}

function createWindow() {
  let startupActionsApplied = false;
  let saveWindowStateTimer = null;

  function applyLaunchPresentation(source) {
    if (!mainWindow || mainWindow.isDestroyed() || startupActionsApplied) return;
    startupActionsApplied = true;
    writeStartupLog('Applying launch presentation', { source, minimized: launchOptions.minimized });

    if (launchOptions.minimized) {
      mainWindow.minimize();
      mainWindow.hide();
    } else {
      mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }

    if (launchOptions.timerMinutes > 0 && !launchOptions.noAutoStart) {
      startQuickTimer({ minutes: launchOptions.timerMinutes, action: launchOptions.action, origin: 'launch' });
    }
  }

  const restoredWindowState = miniMode ? { bounds: null, maximized: false } : getRestoredWindowState();
  const windowConfig = miniMode ? {
    width: windowGeometry.MINI_GEOMETRY.width,
    height: windowGeometry.MINI_GEOMETRY.height,
    minWidth: windowGeometry.MINI_GEOMETRY.width,
    minHeight: windowGeometry.MINI_GEOMETRY.height,
    maxWidth: 340,
    maxHeight: 420,
    alwaysOnTop: true,
    resizable: true,
    // UI-R3 Fire 03: the puck's top strip is a drag region, and a Windows
    // double-click on a drag region maximizes -- never for the puck.
    maximizable: false
  } : {
    width: 520,
    height: 800,
    minWidth: windowGeometry.NORMAL_MINIMUM.width,
    minHeight: windowGeometry.NORMAL_MINIMUM.height,
    alwaysOnTop: false,
    resizable: true
  };

  mainWindow = new BrowserWindow({
    ...windowConfig,
    frame: false,
    // Keep the native Windows resize border even though the app draws its own
    // title bar. Without an explicit thick frame, frameless resize handles can
    // be effectively impossible to grab on some Windows configurations.
    thickFrame: true,
    title: 'Lights Out',
    autoHideMenuBar: true,
    show: false,
    // Match the first painted pixels to the night UI so Windows never exposes
    // a bright native surface while Chromium/CSS is still loading.
    backgroundColor: '#0b0f14',
    icon: APP_ICON,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
      // The Windows regional format (not the app language), so the
      // Automatic time format follows the user's region clock. A BCP 47 tag
      // only; anything else is dropped.
      additionalArguments: [`--lo-region-locale=${regionLocaleArg()}`, ...(DESKTOP_UX_PROOF ? ['--lo-qa-proof=1'] : [])]
    }
  });

  mainWindow.miniMode = miniMode;
  mainWindow.restoredBounds = Boolean(restoredWindowState.bounds);
  if (restoredWindowState.bounds) windowGeometry.applyNormalBounds(mainWindow, restoredWindowState.bounds, screen);
  if (restoredWindowState.maximized) mainWindow.maximize();

  const saveWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.miniMode || mainWindow.isFullScreen()) return;
    const maximized = mainWindow.isMaximized();
    const patch = { maximized };
    if (!maximized) patch.bounds = mainWindow.getBounds();
    settingsStore.updateSection('window', patch);
  };
  const scheduleWindowStateSave = () => {
    clearTimeout(saveWindowStateTimer);
    saveWindowStateTimer = setTimeout(saveWindowState, 250);
  };
  mainWindow.on('move', scheduleWindowStateSave);
  mainWindow.on('resize', scheduleWindowStateSave);
  mainWindow.on('maximize', scheduleWindowStateSave);
  mainWindow.on('unmaximize', scheduleWindowStateSave);

  mainWindow.loadFile('index.html').catch(error => {
    writeStartupLog('loadFile failed', { message: error.message });
  });

  guardAppPageNavigation(mainWindow, 'index.html');

  mainWindow.once('ready-to-show', () => applyLaunchPresentation('ready-to-show'));
  // A First Light request from a cold launch is delivered once the page has
  // stopped loading (see firstLightDelivery.flushWhenLoaded).
  firstLightModule.flushWhenLoaded(mainWindow.webContents, firstLightDelivery);
  mainWindow.webContents.once('did-finish-load', () => {
    writeStartupLog('Renderer finished load');
    firstLightDelivery.flush();
    setTimeout(() => applyLaunchPresentation('did-finish-load-fallback'), 150);
  });
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    writeStartupLog('Renderer failed load', { errorCode, errorDescription, validatedURL });
  });
  mainWindow.webContents.on('render-process-gone', (event, details) => {
    writeStartupLog('Renderer process gone', details);
    recoverCrashedWindow(details);
  });
  mainWindow.webContents.on('unresponsive', () => {
    writeStartupLog('Renderer unresponsive');
  });

  setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed() || launchOptions.minimized || startupActionsApplied) return;
    applyLaunchPresentation('startup-timeout-fallback');
  }, 3000);

  mainWindow.on('close', event => {
    if (app.isQuitting) return;
    event.preventDefault();
    mainWindow.hide();
    writeTimerLifecycle('Window hidden to tray');
    refreshTrayMenu();
  });

  // Hiding to the tray removes the taskbar button, and Windows drops its
  // overlay badge and progress with it; the recreated button gets them back.
  mainWindow.on('show', reapplyTaskbarAfterShow);
  mainWindow.on('moved', () => applyTaskbarPresence());

  // Keep the renderer's fullscreen-clock UI state in sync however fullscreen
  // was exited -- our own Esc/exit-button handler, or an OS-level shortcut
  // (e.g. the taskbar, Alt+Tab away and back) that never went through IPC.
  mainWindow.on('enter-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('fullscreen-changed', true);
  });
  mainWindow.on('leave-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('fullscreen-changed', false);
  });

  mainWindow.on('closed', () => {
    clearTimeout(saveWindowStateTimer);
    mainWindow = null;
    if (app.isQuitting) clearTimerInterval();
  });
}

async function createTray() {
  if (SUPPRESS_AUTOMATION_TRAY) return;
  if (tray && !tray.isDestroyed()) return;
  await ensureTrayIcons();
  tray = new Tray(trayIcons.idle);
  refreshTrayMenu();

  updateTrayText(true);
  tray.on('click', toggleMainWindow);
}

function refreshTrayMenu() {
  if (typeof syncRunShortcuts === 'function') syncRunShortcuts();
  if (!tray) return;

  const active = timerState.running || timerState.paused;
  const appDryRun = Boolean((settingsStore.getSection('app') || {}).dryRun);
  const phaseLabel = timerState.phase === 'dim' ? 'Winding Down' : timerState.phase === 'lastlight' ? 'Last Light' : '';
  const statusLine = active
    ? (timerState.paused ? 'Paused' : (phaseLabel || 'Running'))
    : 'Idle';

  const contextMenu = Menu.buildFromTemplate([
    {
      label: `Lights Out  ·  ${statusLine}`,
      enabled: false
    },
    { type: 'separator' },
    {
      label: mainWindow && mainWindow.isVisible() ? 'Hide to Tray' : 'Show Lights Out',
      click: toggleMainWindow
    },
    {
      label: 'Open Settings',
      click: () => {
        if (!mainWindow) return;
        if (!mainWindow.isVisible()) mainWindow.show();
        mainWindow.webContents.send('open-settings');
      }
    },
    { type: 'separator' },
    ...active ? [
      {
        label: timerState.paused ? 'Resume' : 'Pause',
        click: () => (timerState.paused ? resumeTimer() : pauseTimer())
      },
      {
        label: snoozeMenuLabel(),
        click: () => snoozeFromOutside()
      },
      {
        label: 'Cancel Timer',
        click: () => cancelTimer()
      }
    ] : isCompletionInFlight() ? [
      {
        label: 'Cancel pending power action',
        click: () => showNativeNotification('Lights Out', cancelSentence(cancelTimer()))
      }
    ] : [
      {
        label: appDryRun ? 'Test Mode · quick starts won’t power off' : 'Real actions on · quick starts shut down',
        enabled: false
      },
      ...trayHouseModeItems(),
      { label: 'Start 28 min', click: () => startQuickTimer({ minutes: 28, origin: 'tray' }) },
      { label: 'Start 1 hour', click: () => startQuickTimer({ minutes: 60, origin: 'tray' }) }
    ],
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        requestQuit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
}

// One tap from the tray, when a whole-house Mode exists. Never throws into
// the menu build.
function trayHouseModeItems() {
  try {
    const mode = savedHouseModes()[0];
    if (!mode) return [];
    return [{ label: `Put the house to bed · ${String(mode.name).slice(0, 40)}`, click: () => { startHouseModeFromTray(); } }];
  } catch {
    return [];
  }
}

// The tray menu and the taskbar thumbnail toolbar show the same snooze cost.
// The cost of the next snooze, as it will really be charged: nothing in Test
// Mode, and a friend is named only when one is set to hear about snoozes.
function nextSnoozeCost() {
  if (timerState.dryRun) return { allowed: true, cost: 'free', level: 0, consequences: [] };
  const acc = settingsStore.getSection('accountability') || {};
  const partner = acc.enabled && acc.notifyOnSnooze !== false ? (acc.partners || []).find(p => p && p.url) : null;
  return overrideTax.assessSnoozeCost({ friend: partner ? String(partner.name || '').trim() || 'Your friend' : '' });
}

// Snooze from the tray, the taskbar or a shortcut: nobody is looking at the
// window, so the answer is a notification, and it says what really happened.
// A refused snooze leaves the old end time standing.
function snoozeFromOutside() {
  const result = snoozeTimer(300);
  showNativeNotification('Lights Out', result.success
    ? `Snoozed +${Math.max(1, Math.round((result.addedSeconds || 300) / 60))} minutes`
    : `Not snoozed. ${result.error || 'No timer is running.'}${timerState.running && !timerState.paused ? ` ${formatAction(timerState.action)} is still in ${formatTime(timerState.remainingSeconds)}.` : ''}`);
  return result;
}
function snoozeMenuLabel() {
  const cost = nextSnoozeCost();
  if (cost.level === 0) return 'Snooze +5 min';
  if (cost.level === 1) return 'Snooze +5 min (logged)';
  if (cost.level >= 2) return `Snooze +5 min (tomorrow ${cost.tomorrowAfter} min shorter)`;
  return 'Snooze +5 min';
}

function toggleMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  refreshTrayMenu();
}

function showNativeNotification(title, body, { sound = true } = {}) {
  if (!Notification.isSupported()) return null;

  const notification = new Notification({
    title,
    body,
    icon: NOTIFICATION_ICON,
    silent: true,
    timeoutType: 'default'
  });
  notification.show();
  if (sound && mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    mainWindow.webContents.send('play-sound', 'playNotify');
  }
  return notification;
}

function notifyRemoteAction(message) {
  showNativeNotification('Lights Out', message);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('remote-action', { message });
  }
}

let lastTaskbarProgress = null;

function setTaskbarProgress(percent, mode = 'normal') {
  lastTaskbarProgress = { percent, mode };
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mode === 'none') {
    mainWindow.setProgressBar(-1);
    return;
  }
  mainWindow.setProgressBar(Math.max(0, Math.min(1, percent / 100)), { mode });
}

// Taskbar overlay badge (amber = Test Mode, rose = REAL, as the tray dot) and
// thumbnail toolbar (Pause/Resume, Snooze +5 min, Cancel) for an active run;
// only Cancel while completion is still cancellable. Windows only, and never
// throws (see taskbarPresence.js).
const taskbarPresence = require('./taskbarPresence').createTaskbarPresence({
  nativeImage,
  appRoot: __dirname,
  getWindow: () => mainWindow,
  getScaleFactor: win => screen.getDisplayMatching(win.getBounds()).scaleFactor,
  // White glyphs on the dark thumbnail flyout, black on a light system theme.
  useDarkGlyphs: () => nativeTheme.shouldUseDarkColorsForSystemIntegratedUI === false,
  handlers: {
    // The same functions the tray menu calls.
    pauseOrResume: () => (timerState.paused ? resumeTimer() : pauseTimer()),
    snooze: () => (typeof snoozeFromOutside === 'function' ? snoozeFromOutside() : snoozeTimer(300)),
    cancel: cancelFromTaskbar
  },
  log: writeStartupLog
});

// Called from the timer and power-action paths (some in a finally), so a
// failure here is logged and never escapes into them.
function applyTaskbarPresence(options) {
  try {
    const active = timerState.running || timerState.paused;
    taskbarPresence.apply({
      running: timerState.running,
      paused: timerState.paused,
      completing: isCompletionInFlight(),
      dryRun: timerState.dryRun,
      actionLabel: formatAction(timerState.action),
      snoozeLabel: active ? snoozeMenuLabel() : ''
    }, options);
  } catch (error) {
    writeStartupLog('Taskbar presence update failed', { message: error && error.message });
  }
}

// Like the tray: Cancel works for a running or paused countdown and for the
// completion phase until the power request is dispatched.
function cancelFromTaskbar() {
  if (!hasCancellableRun()) return;
  const completing = !timerState.running && !timerState.paused;
  const res = cancelTimer();
  if (completing) showNativeNotification('Lights Out', cancelSentence(res));
}

// Tray menu and taskbar both read isCompletionInFlight(), whose inputs
// (activeReceiptId, completionGuardController) are cleared after a
// transition is emitted. Every path that clears them refreshes both, so
// neither keeps offering "Cancel pending power action" once the run is over.
// Some callers are power-action finally blocks: a refresh failure must never
// replace their result.
function refreshShellSurfaces() {
  try {
    updateTrayText();
    refreshTrayMenu();
  } catch (error) {
    writeStartupLog('Tray menu refresh failed', { message: error && error.message });
  }
  applyTaskbarPresence();
}

// Thumbnail glyph ink follows the system theme; badge size follows display scale.
function watchTaskbarPresenceInputs() {
  if (process.platform !== 'win32') return;
  nativeTheme.on('updated', () => applyTaskbarPresence());
  screen.on('display-metrics-changed', () => applyTaskbarPresence());
}

let taskbarReapplyTimer = null;

function reapplyTaskbarAfterShow() {
  const reapply = () => {
    applyTaskbarPresence({ force: true });
    if (lastTaskbarProgress) setTaskbarProgress(lastTaskbarProgress.percent, lastTaskbarProgress.mode);
  };
  reapply();
  // Explorer creates the new taskbar button asynchronously after the show.
  clearTimeout(taskbarReapplyTimer);
  taskbarReapplyTimer = setTimeout(() => {
    taskbarReapplyTimer = null;
    reapply();
  }, 500);
}

let companionStateRevision = 0;

function bumpCompanionStateRevision() {
  companionStateRevision++;
  companion.setStateRevision(companionStateRevision);
  return companionStateRevision;
}

// A crashed window used to stay blank while the timer kept counting behind it.
// Load it again, a few times at most, and say that the timer is fine.
let windowReloads = [];
function recoverCrashedWindow(details) {
  if (app.isQuitting || (details && details.reason === 'clean-exit')) return;
  const step = runWatch.mayReload(windowReloads, Date.now());
  const run = timerState.running ? ` Your timer is still ${timerState.paused ? 'paused' : 'running'}.` : '';
  if (!step.allowed) {
    showNativeNotification('Lights Out', `The window keeps closing.${run} Use the tray icon to ${run ? 'cancel it or to ' : ''}quit, then open Lights Out again.`);
    return;
  }
  windowReloads = [...step.recent, Date.now()];
  setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed() || app.isQuitting) return;
    mainWindow.webContents.reload();
    if (run) showNativeNotification('Lights Out', `The window had a problem and was opened again.${run}`);
  }, 800);
}

// The final warning has to be seen. A window in the tray or behind a full-screen
// game or film shows nothing, and Windows hides notifications there, so the
// window comes to the front without taking the keyboard, and goes back to
// normal once the warning is answered or the run ends.
let warningRaised = false;
function raiseWindowForWarning() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  warningRaised = true;
  try {
    if (!mainWindow.isVisible() || mainWindow.isMinimized()) mainWindow.showInactive();
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.moveTop();
    mainWindow.flashFrame(true);
  } catch (error) { writeStartupLog('Final warning could not be brought to the front', { message: error && error.message }); }
}
function lowerWindowAfterWarning() {
  if (!warningRaised) return;
  warningRaised = false;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.flashFrame(false);
    mainWindow.setAlwaysOnTop(Boolean(miniMode || windDownChanges.lockoutApplied), 'floating');
  } catch { /* the window is closing */ }
}
ipcMain.on('warning-closed', event => {
  if (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents) lowerWindowAfterWarning();
});

function emitTimerUpdate(type, data = {}) {
  if (type === 'warning' && typeof raiseWindowForWarning === 'function') raiseWindowForWarning();
  else if (['started', 'paused', 'snoozed', 'cancelled', 'dryrun', 'action-status', 'error'].includes(type) && typeof lowerWindowAfterWarning === 'function') lowerWindowAfterWarning();
  if (type !== 'tick') {
    bumpCompanionStateRevision();
    writeTimerLifecycle(`Timer ${type}`);
    if (type === 'started') lastLifecycleCheckpointAt = Date.now();
  } else if (Date.now() - lastLifecycleCheckpointAt >= 30000) {
    // Reuse the existing timer tick; no background polling or extra interval.
    writeTimerLifecycle('Timer progress checkpoint');
    lastLifecycleCheckpointAt = Date.now();
  }
  const payload = {
    type,
    running: timerState.running,
    paused: timerState.paused,
    totalSeconds: timerState.totalSeconds,
    remainingSeconds: timerState.remainingSeconds,
    total: timerState.totalSeconds,
    remaining: timerState.remainingSeconds,
    action: timerState.action,
    dryRun: timerState.dryRun,
    forceShutdown: timerState.forceShutdown,
    gracePeriod: timerState.gracePeriod,
    endsAt: timerState.endsAt,
    phase: timerState.phase,
    origin: timerState.origin,
    ...data
  };

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('timer-update', payload);
  }

  updateWidget();
  updateTrayText();
  // Only rebuild the tray context menu on real state transitions, not every
  // tick. Replacing the menu every second can drop a click on an open menu
  // (e.g. Pause), leaving the timer running and the menu stuck on "Pause".
  if (type !== 'tick') refreshTrayMenu();
  // cancelTimer emits 'cancelled' while its receipt is still open and then
  // refreshes the taskbar itself; applying here would flash the
  // pending-cancel badge and toolbar for a moment.
  if (type !== 'tick' && type !== 'cancelled') applyTaskbarPresence();
}

function updateTrayText(forceImage) {
  if (!tray) return;
  const wifiNote = wifiBlockedNow ? ' · Wi-Fi blocked' : '';

  if (!timerState.running && !timerState.paused) {
    const appDryRun = Boolean((settingsStore.getSection('app') || {}).dryRun);
    tray.setToolTip(`Lights Out - idle · ${appDryRun ? 'Test Mode' : 'Real actions on'}${wifiNote}`);
    applyTrayImage(trayIcons && trayIcons.idle, forceImage);
    return;
  }

  const phaseTag = timerState.phase === 'dim' ? 'Winding Down' : timerState.phase === 'lastlight' ? 'Last Light' : '';
  const prefix = timerState.paused ? 'Paused' : (phaseTag || 'Running');
  tray.setToolTip(`Lights Out - ${prefix}, ${formatTime(timerState.remainingSeconds)} left · ${timerState.dryRun ? 'Test Mode' : 'REAL ' + formatAction(timerState.action)}${wifiNote}`);
  applyTrayImage(trayIcons && (timerState.dryRun ? trayIcons.test : trayIcons.real), forceImage);
}

function clearTimerInterval() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function persistActiveTimer() {
  if (!timerState.running && !timerState.paused) {
    settingsStore.setActiveTimer(null);
    return;
  }
  settingsStore.setActiveTimer({
    action: timerState.action,
    dryRun: timerState.dryRun,
    forceShutdown: timerState.forceShutdown,
    muteSystem: timerState.muteSystem,
    gracePeriod: timerState.gracePeriod,
    totalSeconds: timerState.totalSeconds,
    remainingSeconds: timerState.remainingSeconds,
    paused: timerState.paused,
    endsAt: timerState.endsAt,
    origin: timerState.origin,
    routineOccurrenceKey: timerState.routineOccurrenceKey || null,
    savedAt: new Date().toISOString(),
    // Correlates this recovery snapshot to its run receipt so startup
    // reconciliation can tell a still-recoverable run apart from a truly
    // orphaned one, and so resuming it reuses the same receipt.
    receiptId: activeReceiptId
  });
}

// What the person should know when Lights Out opens: a run cut off by a crash or
// restart, or settings that could not be read. The window shows it too
// (get-app-settings), but a launch with Windows stays in the tray, so it is also
// a notification there.
let lostRun = null;
let startupNotice = null;
async function rememberLostRun() {
  const saved = settingsStore.getActiveTimer();
  const at = { nowMs: Date.now(), bootAtMs: Date.now() - os.uptime() * 1000 };
  lostRun = runWatch.lostRunNotice(saved, at);
  // Windows started again since: was the PC on at the end time? Its log knows.
  // Rare, and never worth holding the window for long.
  if (lostRun && lostRun.unsure) {
    const pcWasOn = await Promise.race([
      require('./windowsOutcome').readPcWasOn(lostRun.endsAt),
      new Promise(resolve => setTimeout(() => resolve(null), 2000))
    ]);
    lostRun = runWatch.lostRunNotice(saved, { ...at, pcWasOn });
  }
  if (lostRun) lostRun.action = saved.action;
}
function announceStartupProblems() {
  if (settingsStore.getLoadProblem() === 'damaged') {
    startupNotice = 'Your settings file was damaged, so Lights Out started fresh, in Test Mode: nothing will power off until you turn Test Mode off. A copy of the old file was kept.';
  } else if (lostRun && lostRun.kind === 'missed') {
    startupNotice = `The ${formatAction(lostRun.action)} set for ${new Date(lostRun.endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} did not run: Lights Out was closed${lostRun.unsure ? ' or this PC was off' : ''} at that time. Start a new timer when you are ready.`;
  }
  const hidden = launchOptions.minimized;
  const message = startupNotice || (hidden && lostRun && lostRun.kind === 'recoverable'
    ? `Your ${lostRun.dryRun ? 'Test Mode ' : ''}${formatAction(lostRun.action)} timer was cut off with about ${lostRun.minutes} min left, and it is not running now. Open Lights Out to resume it.`
    : null);
  if (!message) return;
  writeStartupLog('Startup notice', { kind: startupNotice ? (lostRun?.kind || 'settings') : 'recoverable' });
  const notice = showNativeNotification('Lights Out', message);
  notice?.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
    mainWindow.focus();
  });
}

function getRecoverableTimer() {
  // A window reloaded during a run: the saved run is the one still counting.
  if (timerState.running || timerState.paused) return null;
  const snapshot = settingsStore.getActiveTimer();
  if (!snapshot || !snapshot.endsAt) return null;
  const remainingMs = new Date(snapshot.endsAt).getTime() - Date.now();
  const remainingSeconds = snapshot.paused
    ? Math.max(0, Math.round(snapshot.remainingSeconds || 0))
    : Math.max(0, Math.round(remainingMs / 1000));
  if (remainingSeconds <= 0) {
    settingsStore.setActiveTimer(null);
    return null;
  }
  return { ...snapshot, remainingSeconds };
}

// Timer bounds (MAX_TIMER_SECONDS = 24 h, MAX_SNOOZE_SECONDS = 1 h): the
// longest legitimate run is a 24 h calendar rule (and the phone's own limit);
// one snooze adds at most an hour. normalizeTimerOptions and snoozeTimer
// write them out so each stays self-contained.

function normalizeTimerOptions(input, legacyAction) {
  // Where a run came from, for display only (no behavior depends on it).
  // Inline on purpose: test/test-mode-inheritance.test.js runs this function
  // in a vm context that only provides settingsStore.
  const RUN_ORIGINS = ['this-pc', 'schedule', 'calendar', 'autopilot', 'shortcut', 'tray', 'launch', 'ritual', 'phone', 'family', 'resume'];
  if (typeof input === 'number') {
    // The legacy numeric form follows the same Test Mode rule as an object
    // that omits dryRun: it inherits the persisted setting, never REAL by default.
    const requestedMinutes = Number.isFinite(input) ? input : 1;
    return {
      durationSeconds: Math.min(24 * 60 * 60, Math.max(1, Math.round(requestedMinutes * 60))),
      action: legacyAction || 'shutdown',
      dryRun: Boolean((settingsStore.getSection('app') || {}).dryRun),
      forceShutdown: false,
      origin: 'this-pc'
    };
  }

  const options = input || {};
  const requestedSeconds = Number(options.durationSeconds)
    || (Number(options.minutes) * 60)
    || (Number(options.seconds))
    || 60;
  // Bounded here for every origin (window, import, autopilot, calendar): a
  // huge or non-finite value used to make the end-time ISO conversion throw
  // after the run was marked running, leaving a stuck RUN_ACTIVE.
  const durationSeconds = Number.isFinite(requestedSeconds) ? requestedSeconds : 60;

  return {
    // 24 h = MAX_TIMER_SECONDS, written out so this function stays self-contained.
    durationSeconds: Math.min(24 * 60 * 60, Math.max(1, Math.round(durationSeconds))),
    action: options.action || legacyAction || 'shutdown',
    // An omitted dryRun inherits the user's Test Mode setting. It used to
    // become false, so calendar auto-start, the Schedule "Start" buttons, the
    // tray quick starts, the global quick-start shortcuts and the launch
    // timer armed REAL power actions even with Test Mode on.
    dryRun: options.dryRun === undefined
      ? Boolean((settingsStore.getSection('app') || {}).dryRun)
      : Boolean(options.dryRun),
    forceShutdown: Boolean(options.forceShutdown),
    muteSystem: Boolean(options.muteSystem),
    // An omitted grace stays undefined so beginValidatedCountdown inherits the
    // user's graceMinutes setting (quick starts and calendar auto-start used to
    // get a fixed 2 min here, while Begin Ritual and autopilot honoured it).
    gracePeriod: options.gracePeriod !== undefined && options.gracePeriod !== null && Number.isFinite(Number(options.gracePeriod))
      ? Math.min(60, Math.max(0, Number(options.gracePeriod)))
      : undefined,
    profileId: typeof options.profileId === 'string' ? options.profileId : null,
    source: options.source === 'remote' ? 'remote' : 'local',
    startOrigin: typeof options.startOrigin === 'string' ? options.startOrigin : null,
    nightModeId: typeof options.nightModeId === 'string' ? options.nightModeId : null,
    origin: RUN_ORIGINS.includes(options.origin) ? options.origin : 'this-pc',
    // Set only by resume-recoverable-timer, to reuse the original receipt
    // instead of creating a duplicate for the same run.
    resumeReceiptId: typeof options.resumeReceiptId === 'string' ? options.resumeReceiptId : null
  };
}

function resolveTimerProfileIdentity(profileId, source, origin) {
  const appSettings = settingsStore.getSection('app') || {};
  return profileIdentity.resolveTimerProfileIdentity({
    source,
    requestedProfileId: profileId,
    fallbackProfileId: ['calendar', 'schedule'].includes(origin) ? null : appSettings.lastSelectedProfileId,
    getProfileById: profiles.getById
  });
}

// Delegate to nightModes module (single source of truth for canonical resolution).
// Mode availability can depend on this PC's Wi-Fi timers (School Night).
const resolveNightModeStart = options => nightModes.resolveNightModeStart(options, nightModeContext());

// What Modes with house settings can use on this PC now (nightModes.js).
// Wi-Fi timers are ready when Run Wi-Fi timers is on, Wi-Fi Guard uses a
// router or webhook that can confirm a block, and it has devices.
function nightModeContext() {
  const config = settingsStore.getSection('wifiGuard') || {};
  let problem = null;
  if (config.enabled !== true) problem = 'Wi-Fi Guard is off';
  else if (!houseModes.wifiReady(config)) problem = wifiTimers.setupProblem(config) || 'Wi-Fi Guard needs a Netgear, ASUS or Hitron router or a webhook';
  else if (!(config.deviceMacs || []).some(mac => wifiTimers.macKey(mac))) problem = 'Wi-Fi Guard has no devices';
  else if (config.runTimers !== true) problem = 'off-times are switched off on the Wi-Fi page';
  return { wifiTimersReady: problem === null, wifiProblem: problem };
}

// A Mode's house settings (nightModes.js `house`), applied only after its run
// really started: lights through applyScene with the QA rule, Wi-Fi as a
// one-time Wi-Fi timer until the mode's morning time (it stays on the router
// with the PC off and ends by itself), sites through the content blocker for
// this run. Test Mode and QA launches never change the network or the hosts
// file. Every step is reported, never assumed.
// A Mode with house settings (Quiet House, School Night) applies them only
// once its run really started (startTimer's two success paths).
function afterModeStart(options, nmIdentity) {
  if (!nmIdentity || !nmIdentity.nightModeId) return;
  const dryRun = typeof options.dryRun === 'boolean' ? options.dryRun : undefined;
  const remote = ['phone', 'family', 'remote'].includes(options.origin) || options.source === 'remote';
  applyNightModeHouse(nmIdentity.nightModeId, { dryRun, remote })
    .catch(error => writeStartupLog('Mode house settings failed', { message: error && error.message }));
}

async function applyNightModeHouse(modeId, { dryRun: requestedDryRun, remote = false } = {}) {
  const ctx = nightModeContext();
  const mode = nightModes.getById(modeId, ctx);
  if (!mode || !mode.house || !nightModes.isAvailable(mode)) return null;
  const dryRun = typeof requestedDryRun === 'boolean' ? requestedDryRun : Boolean((settingsStore.getSection('app') || {}).dryRun);
  const qaLaunch = Boolean(QA_POWER_LOCK || INSTALLER_QA_MODE);
  const steps = { lights: { status: 'skipped', reason: 'left as they are' }, wifi: { status: 'skipped', reason: 'left as it is' }, sites: { status: 'skipped', reason: 'left as they are' } };
  if (mode.house.wifiUntil) {
    const config = settingsStore.getSection('wifiGuard') || {};
    if (!ctx.wifiTimersReady) steps.wifi = { status: 'skipped', reason: ctx.wifiProblem };
    else if (qaLaunch) steps.wifi = { status: 'skipped', reason: 'a QA launch never changes the network' };
    else if (dryRun) steps.wifi = { status: 'skipped', reason: 'Test Mode keeps Wi-Fi on' };
    else {
      const planned = nightModes.houseWifiTimer(mode, new Date(), config.deviceMacs || []);
      if (!planned.ok) steps.wifi = { status: 'skipped', reason: planned.reason };
      else {
        const others = wifiTimers.validateTimers(config.timers).timers.filter(timer => timer.id !== planned.timer.id);
        // Never push out one of the owner's own timers to make room.
        const checked = others.length >= wifiTimers.MAX_TIMERS
          ? { ok: false, error: `there are already ${wifiTimers.MAX_TIMERS} Wi-Fi timers` }
          : wifiTimers.checkTimersForSave([...others, planned.timer]);
        if (!checked.ok) steps.wifi = { status: 'failed', reason: checked.error };
        else {
          try {
            settingsStore.updateSection('wifiGuard', { timers: checked.timers }, { requireSave: true });
            steps.wifi = { status: 'scheduled', reason: `blocked from ${planned.timer.start} until ${planned.timer.end} by a Wi-Fi timer` };
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wifi-timer-outcome');
          } catch {
            steps.wifi = { status: 'failed', reason: 'Lights Out could not save the Wi-Fi timer' };
          }
        }
      }
    }
  }
  if (mode.house.contentBlock) {
    if (qaLaunch || dryRun || remote) {
      // The hosts file change can ask for administrator rights on this PC;
      // never pop that up on an unattended PC from the phone.
      steps.sites = { status: 'skipped', reason: qaLaunch ? 'a QA launch never changes the hosts file' : dryRun ? 'Test Mode leaves websites alone' : 'website blocking starts only from this PC' };
    }
    else {
      const cbConfig = settingsStore.getSection('contentBlocker') || {};
      const sites = (cbConfig.useDefault !== false) ? contentBlocker.DEFAULT_BLOCKLIST : (cbConfig.blocklist || []);
      try {
        const result = await contentBlocker.blockSites(sites);
        if (result && result.success) { windDownChanges.modeContentBlock = true; steps.sites = { status: 'done', reason: `${result.sites} sites blocked` }; }
        else steps.sites = { status: 'failed', reason: 'Windows did not let Lights Out change the hosts file' };
      } catch { steps.sites = { status: 'failed', reason: 'the website block failed' }; }
    }
  }
  if (mode.house.lights) {
    const lights = smartLights.getConfig();
    if (!(lights.enabled && lights.provider && lights.provider !== 'none')) steps.lights = { status: 'skipped', reason: 'smart lights are not set up' };
    else {
      try {
        const result = await lightControl.applyScene(mode.house.lights, savedLightScenes(), { realLightsAllowed: !qaLaunch });
        steps.lights = result && (result.success || result.code === 'NOTHING_TO_CHANGE')
          ? { status: 'done', reason: result.message || null }
          : { status: 'failed', reason: (result && result.message) || 'the lights did not confirm' };
      } catch { steps.lights = { status: 'failed', reason: 'the light command failed' }; }
    }
  }
  writeStartupLog('Mode house settings', { mode: mode.id, lights: steps.lights.status, wifi: steps.wifi.status, sites: steps.sites.status });
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('night-mode-house', { id: mode.id, title: mode.title, steps });
  return steps;
}

// A guided ritual counts as an active run only until its timer step hands off
// to a countdown. From then on the countdown itself (timerState) is the run.
// ritualMode keeps the ritual 'active' on its timer and lights steps until
// someone clicks through the overlay, so without this a ritual whose countdown
// had already completed or been cancelled kept refusing autopilot, calendar,
// tray and shortcut starts with a false "already active" message.
function ritualAwaitingCountdown() {
  const ritual = ritualMode.getState() || {};
  if (!ritual.active) return false;
  const currentId = ritual.currentStepInfo && ritual.currentStepInfo.id;
  const passed = [...(ritual.completedSteps || []), ...(ritual.skippedSteps || [])];
  return currentId !== 'timer' && !passed.includes('timer');
}

// One Lights Out run at a time: a countdown (running or paused) or a guided
// ritual that has not reached its timer step yet.
function isRunActive() {
  return Boolean(timerState.running || timerState.paused || ritualAwaitingCountdown() || isCompletionInFlight());
}

// After the countdown reaches zero, completion still has awaited steps (Wi-Fi
// restore, unsaved-work scan and save delay, Last Light, a Sleep/Hibernate
// pre-commit) before the power request. timerState.running is already false
// then, but a cancel still works: completeTimer re-checks ownership after
// every await, and cancelTimer aborts the scan and native pre-commit. Every
// cancel path (tray, Ctrl+Shift+X, phone, family) must honour that window,
// and no new start may silently supersede it.
function isCompletionInFlight() {
  return Boolean((!timerState.running && activeReceiptId) || completionGuardController);
}

function hasCancellableRun() {
  return Boolean(timerState.running || timerState.paused || isCompletionInFlight());
}

const UNATTENDED_RUN_ORIGINS = ['calendar', 'autopilot', 'shortcut', 'tray', 'launch'];

function startTimer(input, legacyAction, routineOccurrenceKey = null) {
  const options = normalizeTimerOptions(input, legacyAction);
  // Internal dispatcher argument only; renderer/remote input cannot attach
  // an arbitrary run to a claimed calendar occurrence.
  options.routineOccurrenceKey = routineOccurrenceKey;
  if (['calendar','schedule'].includes(options.origin) && options.profileId && !profiles.getById(options.profileId)) {
    return { success: false, code: 'PROFILE_UNAVAILABLE', error: 'The scheduled routine is no longer available. Choose another routine.' };
  }
  // Single-run policy: no start may silently replace an active countdown, and
  // an unattended start (calendar, autopilot, shortcut, tray, launch) never
  // replaces a ritual someone is walking through. A person's own local start
  // still supersedes a ritual that has no countdown yet (see below).
  // (Ritual timer steps never come through here: they call
  // beginValidatedCountdown directly, so every caller of startTimer is refused.)
  // A countdown that reached zero is still finishing (unsaved-work scan, Last
  // Light, light-off, Sleep/Hibernate prepare) until Windows is asked to act.
  // No start of any origin (window, phone, family, ritual, routine, autopilot)
  // may silently abort that and replace the bedtime action; cancel it first.
  if (timerState.running || timerState.paused || isCompletionInFlight()
    || (UNATTENDED_RUN_ORIGINS.includes(options.origin) && ritualAwaitingCountdown())) {
    return { success: false, code: 'RUN_ACTIVE', error: 'A Lights Out run is already active. Stop it before starting another.' };
  }
  const identity = resolveTimerProfileIdentity(options.profileId, options.source, options.origin);
  const profile = profiles.getById(identity.profileId);
  const nmIdentity = resolveNightModeStart(options);
  const decision = startDecision.resolveStartDecision({ options, identity, profile, nmIdentity });

  // Standard Ritual Gateway: the canonical Night Mode (or profile fallback)
  // decides the execution path. The selected mode controls 'what happens';
  // the profile only supplies 'who' when no mode is armed.
  if (decision.useRitualGateway) {
    profileRitualContext.clear();
    const runToken = profileRitualContext.createContext({
      durationSeconds: options.durationSeconds,
      action: options.action,
      dryRun: options.dryRun,
      forceShutdown: options.forceShutdown,
      muteSystem: options.muteSystem,
      gracePeriod: options.gracePeriod,
      profileId: identity.profileId,
      profileName: identity.profileName,
      nightModeId: nmIdentity.nightModeId,
      nightModeTitle: nmIdentity.nightModeTitle,
      nightModeVersion: nmIdentity.nightModeVersion,
      origin: options.origin,
      routineOccurrenceKey: options.routineOccurrenceKey
    });
    // Start the standard ritual with run metadata binding the token to this
    // exact run. The ritual's onStep/onComplete callbacks receive the meta.
    // remoteOrigin marks runs with nobody physically at the desktop to click
    // through the guided overlay (every step, including "auto" ones, normally
    // requires a click) -- ritualMode fast-forwards those instead of getting
    // stuck on the first step forever.
    const ritual = ritualMode.startRitual(null, { profileRitualToken: runToken, dryRun: options.dryRun, routineOccurrenceKey, waitForTimedSteps: options.origin === 'calendar',
      remoteOrigin: options.source === 'remote' || options.origin === 'calendar' });
    // UI-R3 Fire 08: a ritual that did not start is an honest failure, never
    // a phantom countdown: the pending context is dropped and the caller
    // hears why. Nothing else in this path (the single-run policy, the direct
    // path) changes.
    // "Started" is judged from evidence, not from the post-call active flag
    // alone: a remote-origin run fast-forwards every step synchronously inside
    // startRitual (its timer step really arms the countdown), so it returns
    // active:false having run. The countdown that is now live proves it.
    const ritualStarted = Boolean(ritual && ritual.active === true)
      || Boolean(timerState.running || timerState.paused);
    if (!ritualStarted) {
      profileRitualContext.clear();
      if (!ritual || ritual.reason === 'disabled') {
        return {
          success: false,
          code: 'RITUAL_DISABLED',
          error: 'The guided ritual is switched off on this PC. Pick a mode that starts directly.'
        };
      }
      return {
        success: false,
        code: 'RITUAL_NOT_STARTED',
        error: 'The guided ritual could not start its countdown. Nothing is running.'
      };
    }
    afterModeStart(options, nmIdentity);
    return { success: true, ritualStarted: true };
  }

  // Direct timer supersession: if a profile ritual is in progress, a genuine
  // non-ritual direct start cancels it and clears pending context.
  // The ritual's own timer step uses beginValidatedCountdown() directly and
  // never reaches this path.
  if (options.source !== 'ritual' && ritualMode.getState().active) {
    ritualMode.cancelRitual();
  }
  if (options.source !== 'ritual') {
    profileRitualContext.clear();
  }

  // Direct countdown: canonical Night Mode (ritualId: none) or no mode at all.
  const begun = beginValidatedCountdown(options, identity, nmIdentity);
  if (begun && begun.success) afterModeStart(options, nmIdentity);
  return begun;
}

// Quick starts with nobody looking at the main window (tray items, global
// shortcuts, the launch timer). They refuse while a run is active and announce
// a start only when it really started, stating Test Mode or the REAL action.
function startQuickTimer({ minutes, action = 'shutdown', origin }) {
  if (isRunActive()) {
    showNativeNotification('Lights Out', 'A Lights Out run is already active. Pause or cancel it first.');
    return { success: false, code: 'RUN_ACTIVE' };
  }
  const result = startTimer({ durationSeconds: minutes * 60, action, origin });
  if (result && result.success) {
    const dryRun = result.state && typeof result.state.dryRun === 'boolean'
      ? result.state.dryRun
      : Boolean((settingsStore.getSection('app') || {}).dryRun);
    showNativeNotification('Lights Out', dryRun
      ? `${minutes} min Test Mode timer started. Nothing will power off.`
      : `${formatAction(action)} in ${minutes} min. Cancel ${globalShortcut.isRegistered('Ctrl+Shift+X') ? 'with Ctrl+Shift+X or ' : 'from '}the tray.`);
  }
  return result;
}

// Internal canonical countdown entry. Used by both startTimer (after gateway
// resolution and supersession) and the ritual timer step (directly, without
// re-entering profile ritual gating or supersession logic).
// nmIdentity: main-resolved { nightModeId, nightModeTitle, nightModeVersion }.
function beginValidatedCountdown(options, identity, nmIdentity) {
  completionGuardController?.abort();
  clearTimerInterval();
  // A new run starts with no dim state left by an earlier one (a completion
  // that stopped before its light-off, for example), so its lights are never
  // switched off a second into the countdown. A room an earlier run had
  // dimmed is restored first, on the provider's own queue, so this run's
  // snapshot records the restored room rather than the dim floor.
  const earlier = smartLights.getConfig();
  if (earlier.enabled && ['wiz', 'hue'].includes(earlier.provider) && smartLights.isDrivingLights(0)) restoreRunLights('replaced');
  else smartLights.resetSmartLightState();

  // Rehearsals do not consume or create debt belonging to real sessions.
  const rehearsal = typeof options.dryRun === 'boolean' ? options.dryRun : Boolean((settingsStore.getSection('app') || {}).dryRun);
  // A run resumed after a crash is the same run: it keeps its snooze count and
  // its length.
  const resuming = options.origin === 'resume';
  if (!rehearsal && !resuming) overrideTax.resetSession();

  // Override Tax: shortening earned on an earlier night. Never on the night it
  // was earned, never on a No PC action timer, and only if it leaves at least
  // 5 min (it then waits for a longer run). The window says it happened.
  let shortenedMinutes = 0;
  if (!rehearsal && !resuming && options.action !== 'none') {
    shortenedMinutes = overrideTax.consumeDebt({ maxMinutes: Math.floor((options.durationSeconds - 301) / 60) });
    options.durationSeconds -= shortenedMinutes * 60;
  }

  timerState.running = true;
  timerState.paused = false;
  timerState.totalSeconds = options.durationSeconds;
  timerState.remainingSeconds = options.durationSeconds;
  timerState.action = options.action;
  // Defense in depth at the single countdown entry: a countdown can never
  // carry a non-boolean dryRun (the renderer ignores one and would keep
  // showing the old mode). Anything not stated inherits Test Mode, and the
  // grace warning falls back to the user's setting.
  const appSettings = settingsStore.getSection('app') || {};
  timerState.dryRun = typeof options.dryRun === 'boolean' ? options.dryRun : Boolean(appSettings.dryRun);
  timerState.forceShutdown = Boolean(options.forceShutdown);
  timerState.muteSystem = Boolean(options.muteSystem);
  if (!windDownChanges.wifiSession || windDownChanges.wifiSession.closed || windDownChanges.wifiSession.dryRun !== timerState.dryRun) {
    windDownChanges.wifiSession = wifiLifecycle.begin({ dryRun: timerState.dryRun });
  }
  const graceOption = options.gracePeriod === undefined || options.gracePeriod === null ? NaN : Number(options.gracePeriod);
  const graceSetting = appSettings.graceMinutes === undefined || appSettings.graceMinutes === null ? NaN : Number(appSettings.graceMinutes);
  timerState.gracePeriod = Number.isFinite(graceOption) ? Math.min(60, Math.max(0, graceOption))
    : Number.isFinite(graceSetting) ? Math.min(60, Math.max(0, graceSetting)) : 2;
  timerState.origin = typeof options.origin === 'string' ? options.origin : 'this-pc';
  timerState.snoozesUsed = 0;
  timerState.stillHereUsed = false;
  timerState.routineOccurrenceKey = options.routineOccurrenceKey || null;
  timerState.profileId = identity.profileId;
  timerState.profileName = identity.profileName;
  timerState.lastLight = profileLastLight(identity.profileId ? profiles.getById(identity.profileId) : null);
  const nm = nmIdentity || { nightModeId: null, nightModeTitle: null, nightModeVersion: null };
  timerState.nightModeId = nm.nightModeId || null;
  timerState.nightModeTitle = nm.nightModeTitle || null;
  timerState.nightModeVersion = nm.nightModeVersion || null;
  timerState.endsAt = new Date(Date.now() + options.durationSeconds * 1000).toISOString();
  timerState.phase = 'focus';

  emitTimerUpdate('started', shortenedMinutes > 0 ? { shortenedMinutes } : {});
  if (shortenedMinutes > 0 && !(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible())) {
    showNativeNotification('Lights Out', `Tonight's timer is ${shortenedMinutes} min shorter because of extra snoozes on an earlier night.`);
  }
  // Create a run receipt for this timer session -- unless this is
  // resume-recoverable-timer resuming a run whose receipt is still
  // 'running' from before a restart, in which case reuse it rather than
  // creating a duplicate receipt for the same run.
  const resumedReceipt = options.resumeReceiptId ? runReceipts.getReceiptById(options.resumeReceiptId) : null;
  // Safety net: the single-run guards should make this unreachable, but a
  // receipt that is still 'running' and is not the one being resumed must be
  // closed honestly rather than left orphaned.
  if (activeReceiptId && (!resumedReceipt || resumedReceipt.id !== activeReceiptId)) {
    const previous = runReceipts.getReceiptById(activeReceiptId);
    if (previous && (previous.result === 'running' || previous.result === 'timer_elapsed')) {
      runReceipts.updateRunReceipt(activeReceiptId, { result: 'cancelled', cancelReason: 'superseded', endedAt: new Date().toISOString() });
    }
    activeReceiptId = null;
  }
  if (resumedReceipt && resumedReceipt.result === 'running') {
    activeReceiptId = resumedReceipt.id;
  } else {
    const receipt = runReceipts.createRunReceipt(timerState);
    activeReceiptId = receipt.id;
  }
  if (timerState.routineOccurrenceKey) {
    try { routineLedger.timerStarted(timerState.routineOccurrenceKey, activeReceiptId); }
    catch (error) { console.error('[routine-timer-correlation]', error); }
  }
  // Send screen time reality check to renderer.
  screenTime.getScreenTimeToday().then(st => {
    const msg = screenTime.getRealityCheckMessage(st);
    if (msg && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('reality-check', { message: msg, screenTime: st });
    }
  }).catch(() => {});
  // Accountability: notify partner that wind-down started.
  sendAccountability('TIMER_STARTED');
  persistActiveTimer();
  setTaskbarProgress(100, 'normal');

  // Countdown steps (countdownSteps.js): light changes at set minutes left.
  try { countdownSteps.start({ totalSeconds: timerState.totalSeconds, dryRun: timerState.dryRun }); } catch { /* steps are optional */ }
  let lastTickAt = Date.now();
  let pausedAt = 0;
  let pauseReminderAt = 0;
  timerInterval = setInterval(() => {
    const tickAt = Date.now();
    const clockShift = typeof runWatch === 'undefined' ? 0 : runWatch.clockBackShift(lastTickAt, tickAt);
    lastTickAt = tickAt;
    if (timerState.running && timerState.paused && typeof runWatch !== 'undefined') {
      if (!pausedAt) pausedAt = tickAt;
      if (runWatch.pausedReminderDue(pausedAt, pauseReminderAt, tickAt)) {
        pauseReminderAt = tickAt;
        showNativeNotification('Lights Out', timerState.dryRun
          ? 'Your Test Mode timer is still paused.'
          : `Your timer is still paused, so this PC stays on. Resume it when you want ${formatAction(timerState.action)} to run.`);
      }
    } else { pausedAt = 0; pauseReminderAt = 0; }
    if (!timerState.running || timerState.paused) return;
    // The PC clock was set back: the run keeps its real length.
    if (clockShift < 0) {
      timerState.endsAt = new Date(new Date(timerState.endsAt).getTime() + clockShift).toISOString();
      writeStartupLog('PC clock went back during a run; the end time moved with it', { shiftMs: clockShift });
      persistActiveTimer();
    }

    const previousRemaining = timerState.remainingSeconds;
    timerState.remainingSeconds = Math.max(0, Math.round((new Date(timerState.endsAt).getTime() - Date.now()) / 1000));
    // First tick after a suspend that outlasted the deadline: missed, never
    // fired. Test Mode never powers off, so its rehearsal still completes.
    if (!timerState.dryRun && timerState.remainingSeconds <= 0 && isCompletionStale(timerState.endsAt)) {
      finishMissedRun();
      return;
    }
    const percent = timerState.totalSeconds > 0
      ? (timerState.remainingSeconds / timerState.totalSeconds) * 100
      : 0;

    // Phase transition detection
    const prevPhase = timerState.phase;
    timerState.phase = computePhase(timerState.remainingSeconds, timerState.totalSeconds, timerState.gracePeriod);
    if (timerState.phase !== prevPhase) {
      emitTimerUpdate('phase', { phase: timerState.phase, from: prevPhase, percent });
      if (typeof runWatch === 'undefined' ? timerState.phase === 'dim' : runWatch.windDownStartsNow(prevPhase, timerState.phase, timerState.remainingSeconds)) applyDimPhase(timerState.remainingSeconds, timerState.totalSeconds);
      updateTrayText();
    }

    // During dim phase, progressively reduce window opacity for a visual wind-down.
    if (timerState.phase === 'dim' && mainWindow && !mainWindow.isDestroyed()) {
      const dimFraction = timerState.remainingSeconds / (timerState.totalSeconds * 0.25);
      // Floor 0.88 (was 0.55): the in-app .env-dark layer does the darkening,
      // so the window never goes see-through behind the truth pill or dialogs.
      // Scaled by the user's own Appearance opacity, never brighter than it.
      const opacity = (0.88 + 0.12 * Math.max(0, Math.min(1, dimFraction))) * userWindowOpacity();
      mainWindow.setOpacity(opacity);
    }
    // Volume fade: one step at most every 30 s (volumeFade.js throttles).
    if (timerState.phase !== 'focus' && !timerState.dryRun && typeof runVolumeFade !== 'undefined' && runVolumeFade.active()) {
      runVolumeFade.step(timerState.remainingSeconds).catch(() => {});
    }

    // Smart Lights integration
    if (!timerState.dryRun && smartLights.shouldStartDim(timerState.remainingSeconds)) {
      smartLights.startSmartLightDim(timerState.remainingSeconds);
    }
    if (!timerState.dryRun && smartLights.getConfig().enabled) {
      smartLights.updateSmartLightTick(timerState.remainingSeconds);
    }

    if (countdownSteps.active()) countdownSteps.tick(timerState.remainingSeconds).catch(() => {});
    emitTimerUpdate('tick', { percent, phase: timerState.phase });
    updateWidget();
    // Red taskbar only for a REAL action; a Test Mode run never turns it red.
    setTaskbarProgress(percent, !timerState.dryRun && percent <= 10 ? 'error' : 'normal');

    // Fire when the countdown CROSSES the grace threshold, so a skipped tick
    // or a fractional grace value cannot silently drop the warning. A run that
    // starts or resumes already inside the window does not warn again.
    const graceSeconds = timerState.gracePeriod * 60;
    // No warning for the No PC action ending: nothing is about to happen to the PC.
    if (timerState.action !== 'none' && timerState.gracePeriod > 0 && previousRemaining > graceSeconds && timerState.remainingSeconds <= graceSeconds && timerState.remainingSeconds > 0) {
      const warningMessage = timerState.dryRun
        ? `Test Mode: ${formatAction(timerState.action)} would run in ${timerState.gracePeriod} min. Nothing will power off.`
        : `${formatAction(timerState.action)} in ${timerState.gracePeriod} minute${timerState.gracePeriod === 1 ? '' : 's'}`;
      emitTimerUpdate('warning', {
        message: warningMessage
      });
      // Cue D (opt-in): a short beacon on the already-dimmed WiZ lights. A
      // Test Mode run never touches the lights.
      if (!timerState.dryRun) smartLights.signalImminentAction(timerState.remainingSeconds);
      // Record warning in receipt.
      if (activeReceiptId) runReceipts.receiptWarning(activeReceiptId);
      // Fire-and-forget browser awareness check.
      getOpenBrowsers().then(browsers => {
        if (browsers.length > 0 && mainWindow && !mainWindow.isDestroyed()) {
          const names = browsers.map(b => `${b.name} (${b.windowCount})`).join(', ');
          mainWindow.webContents.send('browser-warning', { browsers, message: `Open browsers detected: ${names}. Save your work!` });
        }
      }).catch(() => {});
    }

    // "Still here?" pause (opt-in, once per run): you are using the PC as the
    // countdown enters its last minute, so pause instead of ending under you.
    if (maybeStillHerePause(previousRemaining)) return;

    if (timerState.remainingSeconds <= 0) {
      completeTimer();
    }
  }, 1000);

  return { success: true, state: { ...timerState } };
}

function maybeStillHerePause(previousRemaining) {
  if (timerState.stillHereUsed || timerState.remainingSeconds > stillHere.WINDOW_SECONDS) return false;
  const app = settingsStore.getSection('app') || {};
  if (app.stillHerePause !== true) return false;
  const decide = {
    enabled: true, running: timerState.running, paused: timerState.paused, action: timerState.action,
    remainingSeconds: timerState.remainingSeconds, previousRemaining, alreadyUsed: timerState.stillHereUsed
  };
  // Cheap checks first; read the OS idle time only when everything else agrees.
  if (!stillHere.shouldPause({ ...decide, idleSeconds: 0 })) return false;
  const idleSeconds = idleDetection.getIdleSecondsSync();
  if (idleSeconds === null || !stillHere.shouldPause({ ...decide, idleSeconds })) return false;
  timerState.stillHereUsed = true;
  const result = pauseTimer();
  if (!result.success) return false;
  if (activeReceiptId) runReceipts.updateRunReceipt(activeReceiptId, { stillHerePaused: true, notes: stillHere.RECEIPT_NOTE });
  const message = stillHere.pauseMessage({ dryRun: timerState.dryRun });
  emitTimerUpdate('still-here', { message, idleSeconds });
  try { showNativeNotification('Still here?', message); } catch { /* best effort */ }
  return true;
}

function pauseTimer() {
  if (!timerState.running || timerState.paused) return { success: false };
  timerState.paused = true;
  if (activeReceiptId) runReceipts.receiptPaused(activeReceiptId);
  emitTimerUpdate('paused');
  persistActiveTimer();
  setTaskbarProgress(
    timerState.totalSeconds > 0 ? (timerState.remainingSeconds / timerState.totalSeconds) * 100 : 0,
    'paused'
  );
  return { success: true, state: { ...timerState } };
}

function resumeTimer() {
  if (!timerState.running || !timerState.paused) return { success: false };
  timerState.paused = false;
  timerState.endsAt = new Date(Date.now() + timerState.remainingSeconds * 1000).toISOString();
  if (activeReceiptId) runReceipts.updateRunReceipt(activeReceiptId, { notes: 'Resumed' });
  emitTimerUpdate('resumed');
  persistActiveTimer();
  return { success: true, state: { ...timerState } };
}

// app.snoozeLimit: whole snoozes per run, 0 (no limit) to 10.
function clampSnoozeLimit(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10) : 0;
}

function snoozeTimer(seconds = 300, reason) {
  if (!timerState.running && !timerState.paused) return { success: false };
  const requested = Number(seconds);
  // Bounded like a start: at most one hour per snooze, and never past the
  // 24 h ceiling in total, so the end time always stays representable.
  // 1 h = MAX_SNOOZE_SECONDS, 24 h = MAX_TIMER_SECONDS (written out so this
  // function stays self-contained).
  const addSeconds = Math.min(60 * 60, 24 * 60 * 60 - Math.max(0, timerState.remainingSeconds),
    Math.max(1, Math.round(Number.isFinite(requested) && requested > 0 ? requested : 300)));
  if (addSeconds < 1) return { success: false, code: 'SNOOZE_LIMIT', error: 'This run already ends at the 24-hour limit.' };
  // Opt-in snooze cap (app.snoozeLimit, 0 = none), counted per run from the
  // run's receipt so a crash-resume keeps the count. Applies in Test Mode too,
  // so a rehearsal shows the real limit. Cancel is never limited.
  const snoozeLimit = clampSnoozeLimit((settingsStore.getSection('app') || {}).snoozeLimit);
  const used = Math.max(Number(timerState.snoozesUsed) || 0,
    activeReceiptId ? Number(runReceipts.getReceiptById(activeReceiptId)?.snoozeCount) || 0 : 0);
  if (snoozeLimit > 0 && used >= snoozeLimit) {
    return { success: false, code: 'SNOOZE_CAP', error: `You set a limit of ${snoozeLimit} snooze${snoozeLimit === 1 ? '' : 's'} per run. Cancel still works.` };
  }

  // Override Tax: record snooze and apply escalating costs.
  const taxResult = timerState.dryRun ? { allowed: true, cost: 'free', level: 0, consequences: [] } : overrideTax.recordSnooze(reason);

  timerState.totalSeconds += addSeconds;
  timerState.remainingSeconds += addSeconds;
  timerState.endsAt = new Date(Date.now() + timerState.remainingSeconds * 1000).toISOString();
  timerState.snoozesUsed = used + 1;
  persistActiveTimer();
  emitTimerUpdate('snoozed', { addedSeconds: addSeconds, tax: taxResult });
  if (activeReceiptId) runReceipts.receiptSnoozed(activeReceiptId);

  // Override Tax: notify accountability partner on escalated snoozes.
  if (taxResult.level >= 1) {
    sendAccountability('TIMER_SNOOZED', { addedSeconds: addSeconds, snoozeNumber: taxResult.snoozeNumber, taxLevel: taxResult.level });
  } else {
    sendAccountability('TIMER_SNOOZED', { addedSeconds: addSeconds });
  }

  return { success: true, state: { ...timerState }, tax: taxResult, addedSeconds: addSeconds };
}

// A countdown whose deadline passed while the PC was asleep (or the app was not
// ticking for any other reason) must never fire its power action on wake: the
// user is opening the PC, not going to bed. Same bound autopilot applies to a
// slept-through bedtime (MAX_FIRE_LATENESS_MS). A forward clock jump fails in
// the safe direction (missed, nothing powers off).
const LATE_COMPLETION_LIMIT_MS = autopilot.MAX_FIRE_LATENESS_MS;

function isCompletionStale(endsAt) {
  const endsAtMs = Date.parse(endsAt);
  return Number.isFinite(endsAtMs) && Date.now() - endsAtMs > LATE_COMPLETION_LIMIT_MS;
}

function missedRunMessage(action) {
  if (action === 'none') return 'Lights Out: the timer\u2019s end passed while this PC was asleep or its clock was changed. Nothing was run; start a new timer when you are ready.';
  return `Lights Out: the ${formatAction(action)} time passed while this PC was asleep or its clock was changed. Nothing was run; start a new timer when you are ready.`;
}

// The countdown itself reached its deadline late: end it like a cancel
// (lights, Wi-Fi and wind-down restored, no media restart, no partner
// "cancelled" message) and keep an honest 'missed' receipt.
function finishMissedRun() {
  const action = timerState.action;
  const endsAt = timerState.endsAt;
  const message = missedRunMessage(action);
  writeStartupLog('Timer deadline missed while suspended', { receiptId: activeReceiptId, endsAt });
  cancelTimer({
    result: 'missed',
    restoreReason: 'missed',
    notes: `Deadline ${endsAt} passed while the PC was asleep or the app was not running its countdown; no power action was requested.`,
    accountabilityEvent: null,
    message
  });
  showNativeNotification('Lights Out', message);
}

// True from the moment Windows is asked to sleep, shut down and so on until
// that request has been observed: a Cancel in here cannot call it back.
let powerRequested = false;

// What Cancel really did, for the surfaces that say it out loud.
function cancelSentence(res) {
  if (res && res.tooLate) return 'Cancel came too late: Windows had already been asked. Proof shows what happened.';
  return res && res.stopped === false ? 'Nothing to cancel: no timer is running.' : 'Timer cancelled';
}

function cancelTimer({ result = 'cancelled', restoreReason = 'cancel', notes = null, accountabilityEvent = 'TIMER_CANCELLED', message = null } = {}) {
  // Read before anything resets: a cancel with no run (a phone or Esc press
  // after the run ended) still tidies up, but tells no partner it cancelled.
  const hadRun = hasCancellableRun();
  const tooLate = typeof powerRequested !== 'undefined' && powerRequested === true;
  // The receipt keeps how much was left; the reset below would say none.
  const remainingAtCancel = timerState.remainingSeconds;
  completionGuardController?.abort();
  clearTimerInterval();
  timerState.running = false;
  timerState.paused = false;
  timerState.remainingSeconds = 0;
  timerState.endsAt = null;
  timerState.phase = 'idle';
  setTaskbarProgress(0, 'none');
  if (!timerState.dryRun && smartLights.getConfig().enabled && smartLights.getConfig().provider === 'wiz') {
    smartLights.restoreWizOriginalState().then(res => {
      if (!res.success) reportLightsNotRestored(res.code);
    }).catch(() => reportLightsNotRestored('FAILED'));
  }
  // Cancellation restores the Hue state captured at dim start (desktop or
  // phone cancel alike — they converge here). Failure is surfaced, not fatal.
  if (!timerState.dryRun && smartLights.getConfig().enabled && smartLights.getConfig().provider === 'hue') {
    smartLights.restoreHueOriginalState().then(res => {
      if (!res.success) reportLightsNotRestored(res.code);
    }).catch(() => reportLightsNotRestored('FAILED'));
  }
  smartLights.resetSmartLightState();
  persistActiveTimer();
  restoreAfterTimer({ reason: restoreReason });
  emitTimerUpdate('cancelled', result === 'cancelled' ? {} : { reason: result, message });
  // Update receipt: cancelled (or missed, for a slept-through deadline).
  if (activeReceiptId) {
    runReceipts.updateRunReceipt(activeReceiptId, {
      endedAt: new Date().toISOString(),
      remainingSeconds: remainingAtCancel,
      result,
      ...(notes ? { notes } : {})
    });
    activeReceiptId = null;
  }
  // 'cancelled' was emitted while the receipt was still open.
  refreshShellSurfaces();
  if (accountabilityEvent && hadRun) sendAccountability(accountabilityEvent);
  return { success: true, stopped: hadRun && !tooLate, tooLate };
}

async function completeTimer() {
  const completionOptions = { ...timerState };
  const completingReceiptId = activeReceiptId;
  const elapsedAt = new Date().toISOString();
  clearTimerInterval();
  timerState.running = false;
  timerState.paused = false;
  timerState.remainingSeconds = 0;
  timerState.endsAt = null;
  timerState.phase = 'idle';
  setTaskbarProgress(0, 'none');
  persistActiveTimer();
  // The countdown is over, so Pause and Snooze no longer apply; through the
  // awaited steps below the tray and taskbar offer only Cancel.
  refreshShellSurfaces();
  const restoration = restoreAfterTimer({ reason: 'complete' });

  if (completingReceiptId) {
    runReceipts.recordActionEvent(completingReceiptId, { state: 'timer_elapsed', at: elapsedAt });
  }

  // Await the matching Wi-Fi restore, including a block still in flight.
  const wifiResult = await restoration;
  if (completingReceiptId && activeReceiptId !== completingReceiptId) return;
  if (!completionOptions.dryRun && wifiResult?.success === false) {
    const receipt = completingReceiptId ? runReceipts.recordActionEvent(completingReceiptId, {
      state: 'blocked', at: new Date().toISOString(), reason: 'wifi-restoration-unconfirmed'
    }) : null;
    if (activeReceiptId === completingReceiptId) activeReceiptId = null;
    windDownChanges.mediaPause = null;
    // The run is over and nothing will switch the lights off: put a dimmed
    // room back (each light is read live first, so none is powered on).
    if (smartLights.getConfig().enabled) restoreRunLights('blocked');
    const message = 'Power action blocked: Wi-Fi Guard restoration is unconfirmed. Turn the internet back on from the Wi-Fi page, then try again.';
    emitTimerUpdate('action-status', { receiptId: completingReceiptId, actionStatus: 'blocked', proofSaved: receipt?.persistence?.saved === true, message });
    showNativeNotification('Lights Out', message);
    return;
  }

  // A cancel or replacement during an awaited completion step owns the result.
  // (The smart lights stay as the countdown left them until just before the
  // power request, so a cancel during the steps below still restores them.)
  if (completingReceiptId && activeReceiptId !== completingReceiptId) return;
  // finishing: a real action still has cancellable steps (Last Light, light-off,
  // Sleep/Hibernate prepare) before dispatch. The window keeps Cancel until an
  // action-status, cancelled or started event ends it.
  emitTimerUpdate('complete', { message: 'Timer complete', finishing: !completionOptions.dryRun });
  const noPcAction = completionOptions.action === 'none';
  showNativeNotification('Lights Out', completionOptions.dryRun
    ? (noPcAction ? 'Test Mode complete: the timer ended.' : `Test Mode complete: ${formatAction(completionOptions.action)} skipped.`)
    : noPcAction ? 'Timer finished. No PC action.'
      : `Timer finished. Preparing ${formatAction(completionOptions.action)} request; Windows outcome is unverified.`);

  let rec = null;
  try { rec = activeReceiptId ? runReceipts.getReceiptById(activeReceiptId) : null; } catch { /* best-effort */ }
  // Record a streak event for the completed ritual.
  // Preserve the existing non-Test ritual calculation (timer endings here,
  // emergency overrides in emergencyOverride.js, plus historical entries).
  // These events do not verify a Windows power action or measure sleep.
  // A No PC action timer (e.g. a lights timer) is not a night's ending:
  // it adds no streak event and no bedtime estimate.
  if (!completionOptions.dryRun && !noPcAction) {
    try { streaks.recordEvent(null, completionOptions.action, Boolean(rec && rec.snoozeCount > 0)); } catch (e) {
      console.error('Failed to record streak event:', e);
    }
    // Record an app-timer estimate only; this is not measured sleep.
    try {
      // The wake time the Proof card sets (set-wake-time writes sleepDebt's
      // own store); nothing writes an app.wakeTime.
      const wakeTime = sleepDebt.getWakeTime();
      const bedTime = new Date().toTimeString().slice(0, 5);
      const estimated = sleepDebt.estimateSleepHours(bedTime, wakeTime);
      sleepDebt.recordNight(bedTime, wakeTime, estimated);
    } catch (e) {
      console.error('Failed to record the estimated sleep debt:', e);
    }
  }
  // Update receipt: completing.
  if (activeReceiptId) {
    runReceipts.updateRunReceipt(activeReceiptId, {
      endedAt: new Date().toISOString(),
      remainingSeconds: 0,
      timerElapsedAt: elapsedAt,
      result: completionOptions.dryRun ? 'dry_run_completed' : 'timer_elapsed',
      lastLightSequence: (completionOptions.lastLight || settingsStore.getSection('lastLight'))?.sequence || null
    });
  }
  sendAccountability('TIMER_COMPLETE');

  // Unsaved work guardian: check for unsaved work before power action.
  // No PC action closes nothing, so there is nothing to scan for.
  if (!completionOptions.dryRun && !noPcAction) {
    const guardController = new globalThis.AbortController();
    completionGuardController = guardController;
    try {
      const unsaved = await unsavedGuard.scanUnsavedWork({ signal: guardController.signal });
      if (completingReceiptId && activeReceiptId !== completingReceiptId) return;
      if (unsaved.length > 0) {
        const titles = unsaved.map(w => `"${w.title}" (${w.process})`).join(', ');
        showNativeNotification('Lights Out', `Unsaved work detected: ${titles}. Save before shutdown!`);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('unsaved-work-warning', { warnings: unsaved });
        }
        // Delay the power action by 10 seconds to give the user time to save.
        await new Promise(resolve => setTimeout(resolve, 10000));
      }
    } catch (error) {
      if (guardController.signal.aborted || (completingReceiptId && activeReceiptId !== completingReceiptId)) return;
      const message = `Power action blocked: unsaved-work scan unavailable (${error.code || 'UNKNOWN'}). No Windows action was requested.`;
      const receipt = completingReceiptId ? runReceipts.recordActionEvent(completingReceiptId, {
        state: 'blocked', at: new Date().toISOString(), reason: 'unsaved-scan-unavailable', errorCode: error.code || 'UNKNOWN'
      }) : null;
      if (activeReceiptId === completingReceiptId) activeReceiptId = null;
      windDownChanges.mediaPause = null;
      if (smartLights.getConfig().enabled) restoreRunLights('blocked');
      writeStartupLog('Power action blocked by unsaved-work guard', { receiptId: completingReceiptId, errorCode: error.code || 'UNKNOWN' });
      emitTimerUpdate('action-status', { receiptId: completingReceiptId, actionStatus: 'blocked', proofSaved: receipt?.persistence?.saved === true, message });
      showNativeNotification('Lights Out', message);
      return;
    } finally {
      if (completionGuardController === guardController) completionGuardController = null;
      // A cancel during the scan emitted while this guard was still set.
      refreshShellSurfaces();
    }
  }

  // Busy guard (busyGuard.js, off by default): a download, upload or heavy
  // job still running delays the power request, checked every 5 minutes up to
  // the user's limit. It only delays; cancel works throughout.
  if (completingReceiptId && activeReceiptId !== completingReceiptId) return;
  const busySettings = typeof busyGuard !== 'undefined' ? busyGuard.normalizeSettings(settingsStore.getSection('app')) : { enabled: false };
  if (busySettings.enabled && !completionOptions.dryRun && !noPcAction && process.platform === 'win32' && !QA_POWER_LOCK && !INSTALLER_QA_MODE) {
    const guardController = new globalThis.AbortController();
    completionGuardController = guardController;
    let waited = null;
    try {
      waited = await busyGuard.waitWhileBusy({
        check: busyGuard.createReader(media.executePS, { ignoreFullScreen: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()) }),
        maxMinutes: busySettings.maxMinutes,
        signal: guardController.signal,
        onWait: ({ reason, waitedMs }) => {
          const message = `Lights Out is waiting: ${reason}. It checks again in 5 minutes (waited ${Math.round(waitedMs / 60000)} of ${busySettings.maxMinutes} min). Cancel stops the run.`;
          showNativeNotification('Lights Out', message);
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('busy-wait', { reason, waitedMs, maxMinutes: busySettings.maxMinutes });
        }
      });
    } finally {
      if (completionGuardController === guardController) completionGuardController = null;
      refreshShellSurfaces();
    }
    if (!waited || waited.aborted || (completingReceiptId && activeReceiptId !== completingReceiptId)) return;
    if (waited.waits > 0) {
      // The deadline moves by the wait the guard meant to spend, so a PC that
      // slept inside the wait still ends as missed.
      const endsAtMs = Date.parse(completionOptions.endsAt);
      if (Number.isFinite(endsAtMs)) completionOptions.endsAt = new Date(endsAtMs + waited.plannedMs).toISOString();
      const minutes = Math.round(waited.plannedMs / 60000);
      const note = `Waited ${minutes} min because ${waited.reasons.join(', then ')}${waited.gaveUp ? `; went ahead at the ${busySettings.maxMinutes}-minute limit` : ''}.`;
      recordProofEvent({ kind: 'power.waited', minutes, reason: waited.reasons[0], gaveUp: waited.gaveUp === true });
      writeStartupLog('Busy guard delayed the power request', { receiptId: completingReceiptId, minutes, gaveUp: waited.gaveUp === true });
      if (completingReceiptId) {
        try {
          const receipt = runReceipts.getReceiptById(completingReceiptId);
          runReceipts.updateRunReceipt(completingReceiptId, { busyWait: { minutes, reasons: waited.reasons, gaveUp: waited.gaveUp === true },
            notes: [receipt && receipt.notes, note].filter(Boolean).join(' ') });
        } catch { /* the receipt note never blocks the power request */ }
      }
    } else if (waited.gaveUp) {
      writeStartupLog('Busy guard: busy, but the limit is shorter than one check; going ahead', { receiptId: completingReceiptId });
    }
  }

  if (completingReceiptId && activeReceiptId !== completingReceiptId) return;
  await playLastLightRitual(completionOptions.dryRun, completionOptions.lastLight);
  if (completingReceiptId && activeReceiptId !== completingReceiptId) return;
  // The run is ending without a cancel: never restart paused media now.
  windDownChanges.mediaPause = null;
  // A real action whose deadline passed more than the grace period ago (the PC
  // slept through a final step) ends as `missed` and never fires on wake.
  const endIfStale = () => {
    if (completionOptions.dryRun || !isCompletionStale(completionOptions.endsAt)) return false;
    const message = missedRunMessage(completionOptions.action);
    if (completingReceiptId) {
      runReceipts.updateRunReceipt(completingReceiptId, { result: 'missed',
        notes: 'The PC slept during the final steps and woke after the deadline; no power action was requested.' });
    }
    if (activeReceiptId === completingReceiptId) activeReceiptId = null;
    writeStartupLog('Power action skipped: completion resumed after the deadline', { receiptId: completingReceiptId });
    // The user is waking the PC, not going to bed: put the dimmed lights back
    // (like a cancel; a light switched off by hand stays off).
    if (smartLights.getConfig().enabled) restoreRunLights('missed');
    if (typeof runVolumeFade !== 'undefined') runVolumeFade.giveBack('missed').catch(() => {});
    emitTimerUpdate('action-status', { receiptId: completingReceiptId, actionStatus: 'missed', message });
    showNativeNotification('Lights Out', message);
    return true;
  };
  if (endIfStale()) return;
  // Volume fade: Sleep, Hibernate, Shut down and Restart get the volume back
  // first so the PC does not wake up quiet; Lock and No PC action keep it low.
  if (typeof runVolumeFade !== 'undefined') {
    if (completionOptions.dryRun || volumeFade.KEEP_LOW_ACTIONS.has(completionOptions.action)) runVolumeFade.forget();
    else await runVolumeFade.giveBack('power-action').catch(() => {});
  }
  if (completingReceiptId && activeReceiptId !== completingReceiptId) return;
  // Lights off now, after every still-cancellable step and the stale check,
  // just before the power request. Bounded, so a dead bridge cannot hold the
  // shutdown. A light that did not confirm gets one second try
  // (lightsOffSecondTry.js; never after a timeout), then is recorded.
  if (quitRequested) return;
  if (!completionOptions.dryRun && smartLights.getConfig().enabled) {
    const offPass = await lightsOffSecondTry.lightsOffWithSecondTry(() => switchRunLightsOff(),
      { stillCurrent: () => !quitRequested && (!completingReceiptId || activeReceiptId === completingReceiptId) });
    const lightsOff = offPass.result;
    smartLights.resetSmartLightState();
    recordProofEvent({ kind: 'lights.off', source: 'timer', confirmed: Boolean(lightsOff && lightsOff.success === true),
      code: lightsOff && lightsOff.success === true ? null : (lightsOff && lightsOff.code) || 'UNKNOWN', attempts: offPass.attempts });
    if (!lightsOff || lightsOff.success !== true) recordLightsOffShortfall(completingReceiptId, lightsOff, offPass);
    else if (offPass.attempts === 2) recordLightsOffSecondTry(completingReceiptId, offPass);
    if (completingReceiptId && activeReceiptId !== completingReceiptId) return;
  }
  if (quitRequested) return;
  // Re-checked right before dispatch: the light-off above can wait up to
  // LIGHT_OFF_TIMEOUT_MS, and the PC may have slept inside that wait.
  if (endIfStale()) return;
  await executePowerAction({ ...completionOptions, receiptId: completingReceiptId });
}

// The No PC action ending: the run is complete and Windows is never asked to
// do anything. Called from executePowerAction, so no path can dispatch it.
function finishWithoutPowerAction(action, receiptId) {
  const message = 'Timer finished. No PC action.';
  let saved = null;
  if (receiptId) {
    const receipt = runReceipts.updateRunReceipt(receiptId, {
      result: 'completed',
      endedAt: new Date().toISOString(),
      notes: 'No PC action: the timer ended; Windows was not asked to do anything.'
    });
    saved = receipt?.persistence?.saved;
  }
  if (activeReceiptId === receiptId) activeReceiptId = null;
  emitTimerUpdate('action-status', { receiptId, actionStatus: 'completed', proofSaved: saved !== false, message });
  refreshShellSurfaces();
  return { success: true, noPowerAction: true };
}

// The final light-off, bounded by LIGHT_OFF_TIMEOUT_MS. Never rejects.
function switchRunLightsOff() {
  let timer = null;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve({ success: false, code: 'TIMEOUT', timedOut: true,
      message: `The lights did not confirm off within ${LIGHT_OFF_TIMEOUT_MS / 1000} s.` }), LIGHT_OFF_TIMEOUT_MS);
  });
  const off = Promise.resolve().then(() => smartLights.invokeSmartLightOff())
    .catch(error => ({ success: false, code: 'ERROR', message: error && error.message ? String(error.message) : 'Light-off failed.' }));
  return Promise.race([off, timeout]).finally(() => clearTimeout(timer));
}

// Every light confirmed off, but only on the second try: the run receipt says
// so, so a light that keeps missing the first command shows up over time.
function recordLightsOffSecondTry(receiptId, pass) {
  const firstCode = pass && typeof pass.firstCode === 'string' ? pass.firstCode : 'UNKNOWN';
  writeStartupLog('Smart lights off confirmed on the second try', { receiptId, firstCode });
  if (!receiptId) return;
  try {
    const receipt = runReceipts.getReceiptById(receiptId);
    runReceipts.updateRunReceipt(receiptId, {
      lightsOff: { confirmed: true, attempts: 2, firstCode },
      notes: [receipt && receipt.notes, `Lights: confirmed off on the second try (first try: ${firstCode}).`].filter(Boolean).join(' ')
    });
  } catch { /* the receipt note never blocks the power request */ }
}

// A light-off that did not fully confirm (PARTIAL, timeout, bridge error) is
// written to startup.log and the run receipt. It never blocks or delays the
// power request beyond the bound above. Messages carry counts, never
// addresses or credentials.
function recordLightsOffShortfall(receiptId, res, pass = { attempts: 1 }) {
  const r = res && typeof res === 'object' ? res : {};
  const code = typeof r.code === 'string' ? r.code.slice(0, 40) : 'UNKNOWN';
  const detail = typeof r.message === 'string' ? r.message.replace(/\s+/g, ' ').slice(0, 160) : '';
  const tries = pass && pass.attempts === 2 ? ' after a second try' : '';
  const note = `Lights: not every light confirmed off${tries} (${code}${detail ? `: ${detail}` : ''}).`;
  writeStartupLog('Smart lights off not fully confirmed', { receiptId, provider: r.provider || smartLights.getConfig().provider, code, timedOut: r.timedOut === true });
  if (!receiptId) return;
  try {
    const receipt = runReceipts.getReceiptById(receiptId);
    runReceipts.updateRunReceipt(receiptId, {
      lightsOff: { confirmed: false, code, attempts: pass && pass.attempts === 2 ? 2 : 1 },
      notes: [receipt && receipt.notes, note].filter(Boolean).join(' ')
    });
  } catch { /* best-effort: the receipt never blocks the power request */ }
}

// Restore the lights a run dimmed, from its snapshot (cancel semantics: a
// light switched off by hand is left off), then forget the run's light state.
// "Stopped" only means the countdown stopped. Lights that did not confirm they
// are back are said separately, on the PC and in its Proof.
function reportLightsNotRestored(code) {
  writeStartupLog('Smart lights restore incomplete', { reason: 'cancel', code: code || 'UNKNOWN' });
  recordProofEvent({ kind: 'lights.restore', source: 'cancel', confirmed: false, code: code || 'UNKNOWN' });
  showNativeNotification('Lights Out', 'The timer is stopped, but some lights did not confirm they are back as they were. Check the Lights page.');
}

function restoreRunLights(reason) {
  const c = smartLights.getConfig();
  const restore = c.provider === 'wiz' ? smartLights.restoreWizOriginalState()
    : c.provider === 'hue' ? smartLights.restoreHueOriginalState() : Promise.resolve(null);
  smartLights.resetSmartLightState();
  return Promise.resolve(restore).then(res => {
    if (res && res.success === false) writeStartupLog('Smart lights restore incomplete', { reason, code: res.code || 'UNKNOWN' });
    return res;
  }).catch(() => { writeStartupLog('Smart lights restore failed', { reason }); return null; });
}

// Plays the Last Light finale in the renderer before the power action fires.
// Only delays when enabled and the window is visible, so a hidden/idle app
// never holds up the shutdown.
// A profile carries its own Last Light only when it turns one on (every
// stored profile has lastLightEnabled, false by default, so "off" in a
// profile means "no opinion" and the persisted setting applies). Main is the
// authority: the renderer never copies a profile's choice into the setting.
function profileLastLight(profile) {
  if (!profile || profile.lastLightEnabled !== true) return null;
  return {
    enabled: true,
    sequence: lastLight.normalizeId(profile.lastLightSequence),
    sound: typeof profile.lastLightSound === 'string' ? profile.lastLightSound : 'Off'
  };
}

function runLastLightSettings(runLastLight) {
  return runLastLight && typeof runLastLight === 'object' ? runLastLight : (settingsStore.getSection('lastLight') || {});
}

function playLastLightRitual(dryRun, runLastLight = null) {
  const cfg = runLastLightSettings(runLastLight);
  if (!cfg.enabled) return Promise.resolve();
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return Promise.resolve();

  const sequence = lastLight.normalizeId(cfg.sequence);
  const durationMs = lastLight.getDurationMs(sequence, Boolean(dryRun));
  // action/forceShutdown let the finale state the real consequence
  // ("REAL ACTION · Shutdown when this ends") instead of guessing.
  mainWindow.webContents.send('play-last-light', {
    sequence,
    dryRun: Boolean(dryRun),
    sound: cfg.sound,
    action: timerState.action,
    forceShutdown: Boolean(timerState.forceShutdown)
  });
  return new Promise(resolve => setTimeout(resolve, durationMs + 300));
}

// What this run's wind-down actually changed, so restoreAfterTimer undoes only
// that. The media key is a play/pause TOGGLE: restoreAfterTimer used to send it
// on every stop, cancel and completion, so when Lights Out had paused nothing
// it paused whatever the user was playing. Removing the Night Light value when
// this app never set it could likewise switch off the user's own Night Light.
// mediaPause holds this run's pause attempt (resolves to { count }).
const windDownChanges = { mediaPause: null, nightLightAttempt: null, wifiSession: null, lockoutApplied: false, modeContentBlock: false };

// Appearance > Opacity (customization.opacity), the value a run's end and
// First Light return the window to, instead of a hard-coded 1.
function userWindowOpacity() {
  const v = Number((settingsStore.getSection('customization') || {}).opacity);
  return Number.isFinite(v) ? Math.max(0.5, Math.min(1, v)) : 1;
}

// Windows Night Light (blue-light filter), when the setting is on. Never in Test
// Mode; restoreAfterTimer puts the person's own value back.
function applyNightLight({ dryRun = timerState.dryRun } = {}) {
  if (dryRun || (settingsStore.getSection('app') || {}).nightLightOnDim !== true || windDownChanges.nightLightAttempt) return;
  // Enable Windows Night Light (blue-light filter) during dim phase using a
  // single-quoted PowerShell path (so $windows is never expanded) and capture
  // any pre-existing Data bytes so restoreAfterTimer puts them back rather than
  // deleting the user's prior value.
  const nightLightRegPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\DefaultAccount\\Current\\default$windows.data.bluelightreduction\\windows.data.bluelightreduction.bluelightreductionstate';
  windDownChanges.nightLightAttempt = executePowerShell(
    `$p = '${nightLightRegPath}'; if (-not (Test-Path -LiteralPath $p)) { throw 'NIGHT_LIGHT_UNAVAILABLE' }; $prev = (Get-ItemProperty -LiteralPath $p -Name 'Data' -ErrorAction SilentlyContinue).Data; Set-ItemProperty -LiteralPath $p -Name 'Data' -Value ([byte[]](2,0,0,0)) -ErrorAction Stop; if ($null -ne $prev -and $prev.Length -gt 0) { 'PREV:' + [Convert]::ToBase64String([byte[]]$prev) } else { 'NONE' }`
  ).then(out => {
    const trimmed = String(out || '').trim();
    if (trimmed === 'UNAVAILABLE') return { applied: false };
    if (trimmed.startsWith('PREV:')) {
      const b64 = trimmed.slice(5).trim();
      if (/^[A-Za-z0-9+/=]+$/.test(b64)) {
        return { applied: true, hadPrior: true, priorBase64: b64 };
      }
    }
    return { applied: true, hadPrior: false, priorBase64: null };
  }).catch(() => ({ applied: false }));
}

// Applies the dim-phase visual wind-down.
// Enables Windows Night Light (blue-light filter) via registry if the
// customization setting is on, and tells the renderer to warm the UI.
function applyDimPhase(remainingSeconds, totalSeconds, { dryRun = typeof timerState !== 'undefined' ? timerState.dryRun : false } = {}) {
  if (dryRun) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('dim-phase-started', { remainingSeconds, totalSeconds });
    return;
  }
  const appSettings = settingsStore.getSection('app') || {};
  applyNightLight({ dryRun });
  // Focus mode: close distracting apps during dim phase.
  applyFocusMode(true);
  // Media auto-pause: pause detected media players during dim phase.
  if (appSettings.pauseMediaOnDim === true && !windDownChanges.mediaPause) {
    windDownChanges.mediaPause = media.pauseAllDetectedMedia().then(result => {
      if (result.count > 0 && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('media-paused', { players: result.paused });
      }
      return result;
    }).catch(() => ({ count: 0 }));
  }
  // Volume fade: step the PC volume down to 30% through the dim phase. QA
  // launches never touch the volume; Test Mode returned above.
  if (appSettings.fadeVolumeOnDim === true && process.platform === 'win32' && !QA_POWER_LOCK && !INSTALLER_QA_MODE && typeof runVolumeFade !== 'undefined' && !runVolumeFade.active()) {
    runVolumeFade.begin(remainingSeconds).catch(() => {});
  }
  // WiFi Guard: block internet for kids during dim phase.
  const wifiConfig = settingsStore.getSection('wifiGuard');
  if (wifiConfig && wifiConfig.enabled && wifiConfig.blockOnDim !== false) {
    if (!windDownChanges.wifiSession || windDownChanges.wifiSession.closed) {
      windDownChanges.wifiSession = wifiLifecycle.begin({ dryRun });
    }
    // A Wi-Fi timer already blocking these devices owns them: the run neither
    // blocks nor restores them (docs/WIFI_TIMERS_V1.md).
    const runConfig = withoutTimerDevices(wifiConfig);
    if (runConfig !== wifiConfig && !runConfig.deviceMacs.length) {
      writeStartupLog('Wi-Fi Guard: devices held by a Wi-Fi timer; the run leaves them to it');
    } else {
      wifiLifecycle.block(windDownChanges.wifiSession, runConfig).catch(() => {});
    }
  }
  // Content Blocker: block distracting websites during dim phase.
  const cbConfig = settingsStore.getSection('contentBlocker');
  if (cbConfig && cbConfig.enabled && cbConfig.blockOnDim !== false) {
    const sites = (cbConfig.useDefault !== false) ? contentBlocker.DEFAULT_BLOCKLIST : (cbConfig.blocklist || []);
    contentBlocker.blockSites(sites).then(result => {
      if (!result.success) websitesNotChanged('block');
      else if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('content-blocked', { sites: result.sites, blocked: true });
      }
    }).catch(() => websitesNotChanged('block'));
  }
  // Progressive screen lockout: make window always-on-top and hide menu during dim.
  if (appSettings.lockoutOnDim === true && mainWindow && !mainWindow.isDestroyed()) {
    windDownChanges.lockoutApplied = true;
    mainWindow.setAlwaysOnTop(true, 'floating');
    mainWindow.setMenuBarVisibility(false);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('dim-phase-started', { remainingSeconds, totalSeconds });
  }
}

// Focus mode: close configurable distracting apps during wind-down.
function applyFocusMode(enable) {
  const appSettings = settingsStore.getSection('app') || {};
  const blocklist = appSettings.focusBlocklist || [];
  if (!blocklist.length) return;

  if (enable) {
    // Gracefully close each blocked app. Process names are interpolated into a
    // PowerShell string, and the blocklist can arrive via imported config, so
    // restrict each entry to safe process-name characters to prevent injection.
    const safe = blocklist
      .filter(proc => typeof proc === 'string' && /^[A-Za-z0-9 ._-]+$/.test(proc));
    if (!safe.length) return;
    const cmd = safe.map(proc =>
      `Get-Process -Name '${proc}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -ne '' } | ForEach-Object { $_.CloseMainWindow() | Out-Null }`
    ).join('; ');
    executePowerShell(cmd).catch(() => {});
  }
  // On disable, we don't restart the apps (the user will reopen what they need).
}

function restoreAfterTimer({ reason = 'cancel' } = {}) {
  // Restore window opacity to the user's own setting.
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setOpacity(userWindowOpacity());
  // Tell renderer to end dim phase.
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('dim-phase-ended');
  // Restore Windows Night Light only if this run's wind-down confirmed it wrote it,
  // restoring any prior Data bytes when present rather than deleting the user's value.
  const nightLightAttempt = windDownChanges.nightLightAttempt;
  windDownChanges.nightLightAttempt = null;
  if (nightLightAttempt) {
    const nightLightRegPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\DefaultAccount\\Current\\default$windows.data.bluelightreduction\\windows.data.bluelightreduction.bluelightreductionstate';
    nightLightAttempt.then(state => {
      if (!state || !state.applied) return;
      if (state.hadPrior && state.priorBase64 && /^[A-Za-z0-9+/=]+$/.test(state.priorBase64)) {
        return executePowerShell(
          `$p = '${nightLightRegPath}'; if (Test-Path -LiteralPath $p) { Set-ItemProperty -LiteralPath $p -Name 'Data' -Value ([Convert]::FromBase64String('${state.priorBase64}')) -ErrorAction SilentlyContinue }`
        );
      }
      return executePowerShell(
        `$p = '${nightLightRegPath}'; if (Test-Path -LiteralPath $p) { Remove-ItemProperty -LiteralPath $p -Name 'Data' -ErrorAction SilentlyContinue }`
      );
    }).catch(() => {});
  }
  // Resume media only if this run's wind-down actually paused a player, and
  // only when the user is staying up (cancel). On completion the play/pause
  // toggle would restart music right before Sleep/Lock, so the pause is kept
  // for a cancel that still arrives during the completion steps and dropped
  // once the power request is dispatched (completeTimer). A missed run (PC
  // slept through the deadline) never restarts music on wake. The pause may
  // still be in flight (cancel right after dim starts), so wait for it.
  // Volume fade: a cancel, missed or blocked run gives the volume back (only
  // while it is still the one Lights Out set). A completion decides just
  // before the power request (completeTimer).
  if (reason !== 'complete' && typeof runVolumeFade !== 'undefined') runVolumeFade.giveBack(reason).catch(() => {});
  if (reason === 'cancel') {
    const mediaPause = windDownChanges.mediaPause;
    windDownChanges.mediaPause = null;
    if (mediaPause) {
      // Resume only the session this wind-down paused (media.js checks it is
      // still that app and still paused), never a toggle on whatever is current.
      mediaPause.then(result => (result && result.count > 0 ? media.resumeAllMedia(result.appId) : null)).catch(() => {});
    }
  } else if (reason === 'missed') {
    windDownChanges.mediaPause = null;
  }
  // Use the captured provider/config and wait behind its in-flight block.
  const wifiRestore = typeof wifiLifecycle !== 'undefined'
    ? wifiLifecycle.finish(windDownChanges.wifiSession, { reason })
    : Promise.resolve({ success: true });
  // Unblock distracting websites -- but not if a recurring schedule
  // (independent of this timer) still wants them blocked right now.
  const cbConfig = settingsStore.getSection('contentBlocker');
  const modeBlocked = windDownChanges.modeContentBlock === true;
  windDownChanges.modeContentBlock = false;
  if (!(typeof timerState !== 'undefined' && timerState.dryRun) && ((cbConfig && cbConfig.enabled && cbConfig.unblockOnComplete !== false) || modeBlocked)) {
    if (!contentBlocker.isAnyScheduleActive((cbConfig && cbConfig.schedules) || [], new Date())) {
      contentBlocker.unblockSites().then(result => { if (!result.success) websitesNotChanged('unblock'); }).catch(() => {});
    }
  }
  // Undo progressive lockout: restore normal window behavior. The window is
  // created with autoHideMenuBar:true, so re-show the bar (Alt-accessible) here
  // rather than leaving it force-hidden from the dim-phase lockout.
  // Only when this run's lockout applied them: otherwise mini mode's
  // always-on-top puck would drop behind other windows after every run.
  if (windDownChanges.lockoutApplied) {
    windDownChanges.lockoutApplied = false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (miniMode) mainWindow.setAlwaysOnTop(true, 'floating');
      else mainWindow.setAlwaysOnTop(false);
      mainWindow.setMenuBarVisibility(true);
    }
  }
  return wifiRestore;
}

// First Light: the morning bookend to Last Light.
// Gradually increases window opacity from 0 to 1 over FIRST_LIGHT_DURATION
// seconds, simulating a sunrise. Called when the app launches via the
// --first-light scheduled task.
const FIRST_LIGHT_DURATION = 60; // 60 seconds of gradual brightening

function playFirstLight(requestId) {
  if (firstLightRunning || !mainWindow || mainWindow.isDestroyed()) return;
  firstLightRunning = true;
  mainWindow.show();
  mainWindow.setOpacity(0);
  mainWindow.webContents.send('first-light-started');

  // Smart Light Sunrise: gradually brighten room lights during First Light.
  const slConfig = smartLights.getConfig();
  if (slConfig.enabled) {
    const sunriseTickSeconds = 5;
    const totalSunriseSteps = Math.max(1, Math.ceil(FIRST_LIGHT_DURATION / sunriseTickSeconds));
    let sunriseStep = 0;
    const sunriseManualOff = new Set();
    const slInterval = setInterval(() => {
      sunriseStep++;
      const progress = Math.min(1, sunriseStep / totalSunriseSteps);
      const brightness = Math.round(progress * 254);
      const colorTemp = Math.round(500 - (progress * 250));
      smartLights.invokeSmartLightAction({
        on: true,
        brightness,
        colorTemp,
        preservePower: sunriseStep > 1,
        released: sunriseManualOff,
        transitionTime: sunriseTickSeconds * 10
      }).catch(() => {});
      if (sunriseStep >= totalSunriseSteps) clearInterval(slInterval);
    }, sunriseTickSeconds * 1000);
  }

  // Morning Routine: send briefing data to renderer.
  setTimeout(async () => {
    try {
      const calSettings = settingsStore.getSection('calendar') || {};
      const events = await calProviders.fetchAllEvents(calSettings, new Date(), 1);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('morning-briefing', {
          events: (events || []).slice(0, 5),
          sleepDebt: sleepDebt.getDebtSummary(),
          streaks: streaks.getSummary()
        });
      }
    } catch (e) {
      console.error('Failed to send morning briefing:', e);
    }
  }, 5000);

  let elapsed = 0;
  const interval = setInterval(() => {
    elapsed++;
    const progress = Math.min(1, elapsed / FIRST_LIGHT_DURATION);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(progress * userWindowOpacity());
      mainWindow.webContents.send('first-light-tick', { progress, elapsed });
    }
    if (elapsed >= FIRST_LIGHT_DURATION) {
      clearInterval(interval);
      firstLightRunning = false;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setOpacity(userWindowOpacity());
        mainWindow.webContents.send('first-light-ended');
      }
      // Clean up the scheduled task after it fires.
      if (!firstLightHostIsolated()) alarm.removeWakeAlarm(requestId).catch(() => {});
      firstLightDelivery.flush();
    }
  }, 1000);
}

function formatAction(action) {
  const labels = {
    shutdown: 'Shutdown',
    restart: 'Restart',
    sleep: 'Sleep',
    hibernate: 'Hibernate',
    lock: 'Lock',
    logout: 'Log out',
    // The timer just ends: lights still dim and switch off if set up, and
    // nothing is asked of Windows.
    none: 'No PC action'
  };
  return labels[action] || 'Power action';
}

// ─────────────────────────────────────────────────────────────────────────────
// Accountability Partner: notify on timer events
// ─────────────────────────────────────────────────────────────────────────────

function sendAccountability(eventType, extra = {}) {
  if (timerState.dryRun) return;
  const accConfig = settingsStore.getSection('accountability');
  if (!accConfig || !accConfig.enabled) return;
  // Only send for events the user has enabled.
  const eventMap = {
    'TIMER_STARTED': accConfig.notifyOnStart,
    'TIMER_SNOOZED': accConfig.notifyOnSnooze,
    'TIMER_CANCELLED': accConfig.notifyOnCancel,
    'TIMER_COMPLETE': accConfig.notifyOnComplete
  };
  if (eventMap[eventType] === false) return;
  const appSettings = settingsStore.getSection('app') || {};
  accountability.notifyPartner(eventType, {
    config: accConfig,
    timerName: appSettings.timerName || 'Last Call',
    remainingSeconds: timerState.remainingSeconds,
    phase: timerState.phase,
    // Partners must never read a Test Mode run as a real completion.
    testMode: timerState.dryRun === true,
    ...extra
  }).catch(() => {}); // best-effort, never block
}

// ─────────────────────────────────────────────────────────────────────────────
// Calendar Auto-Start: zero-friction timer from calendar events.
// ─────────────────────────────────────────────────────────────────────────────

// Only auto-start for events that are clearly Lights Out / bedtime events.
// Matches title containing these keywords (case-insensitive).
const AUTO_START_KEYWORDS = ['lights out', 'bedtime', 'wind down', 'shutdown', 'sleep timer', 'goodnight', 'lights off'];

function getEventTitle(event) {
  return String(event?.summary || event?.title || '').trim();
}

function isBedtimeEvent(event) {
  const title = getEventTitle(event).toLowerCase();
  // Must contain a keyword to qualify.
  return AUTO_START_KEYWORDS.some(kw => title.includes(kw));
}

// Content Blocker recurring schedules: independent of the shutdown timer's
// own dim-phase blocking, so this can (for example) keep social media
// blocked all night whether or not a Lights Out timer happens to be
// running. Only calls block/unblock on an actual on/off transition.
// Windows lets only an administrator change the hosts file, so a block or an
// unblock can be refused. Said once per hour and kind, never silently.
const websiteFailureSaidAt = { block: 0, unblock: 0 };
function websitesNotChanged(kind) {
  if (Date.now() - websiteFailureSaidAt[kind] < 3600000) return;
  websiteFailureSaidAt[kind] = Date.now();
  const message = kind === 'block'
    ? 'Websites were not blocked. Windows allows it only while Lights Out runs as administrator.'
    : 'Websites are still blocked. Windows lets Lights Out unblock them only while it runs as administrator.';
  writeStartupLog('Website change refused', { kind });
  showNativeNotification('Lights Out', message);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('content-blocked', { failed: kind, message });
}

function checkContentBlockerSchedules() {
  const cbConfig = settingsStore.getSection('contentBlocker') || {};
  const scheduleWantsBlock = Boolean(cbConfig.enabled) && contentBlocker.isAnyScheduleActive(cbConfig.schedules, new Date());
  if (scheduleWantsBlock === contentBlockerScheduleActive) return;
  const firstCheck = contentBlockerScheduleActive === null;
  contentBlockerScheduleActive = scheduleWantsBlock;
  // Nothing to undo at launch unless a crash, a restart or a quit left a block.
  if (firstCheck && !scheduleWantsBlock && (QA_POWER_LOCK || INSTALLER_QA_MODE || !contentBlocker.isBlocked())) return;

  if (scheduleWantsBlock) {
    const sites = (cbConfig.useDefault !== false) ? contentBlocker.DEFAULT_BLOCKLIST : (cbConfig.blocklist || []);
    contentBlocker.blockSites(sites).then(result => {
      if (!result.success) websitesNotChanged('block');
      else if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('content-blocked', { sites: result.sites, blocked: true, source: 'schedule' });
      }
    }).catch(() => websitesNotChanged('block'));
  } else {
    // Schedule window just ended -- don't unblock if the shutdown timer's
    // own dim-phase blocking still wants it blocked right now.
    const timerAlsoWantsBlock = timerState.running && !timerState.paused &&
      (timerState.phase === 'dim' || timerState.phase === 'lastlight') &&
      cbConfig.blockOnDim !== false;
    if (!timerAlsoWantsBlock) {
      contentBlocker.unblockSites().then(result => {
        if (!result.success) websitesNotChanged('unblock');
        else if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('content-blocked', { blocked: false, source: 'schedule' });
        }
      }).catch(() => {});
    }
  }
}

let calendarAutoStartBusy = false;
const calendarStartedOccurrences = new Set();
// Watermark: the instant the last completed calendar check reached. A slow
// provider fetch, a skipped (busy) poll or a short stall must not drop an
// event that started between two checks, so each check looks back to the
// watermark (at least the usual minute, at most a day).
// - A rule more than 5 minutes late (the PC slept through it) is missed, not
//   started on wake. So is a rule due before this launch: Lights Out was not
//   running. A missed rule is recorded as missed in Recent routine outcomes.
// - The watermark is saved (scheduleWatermark.js) while Auto-start is on, so
//   the next launch can record what came due while the app was closed.
// - It moves past a rule only once that rule is claimed: a history write that
//   fails starts nothing, and the next check tries that rule again.
let calendarCheckedThrough = null;
const CALENDAR_START_MAX_LATENESS_MS = 5 * 60 * 1000;
const CALENDAR_MISSED_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const calendarLaunchedAt = Date.now();

async function checkCalendarAutoStart() {
  const calSettings = settingsStore.getSection('calendar') || {};
  if (!calSettings.enabled || !calSettings.autoStartFromEvents) {
    // While Auto-start is off, nothing is due and nothing is missed.
    calendarCheckedThrough = Date.now();
    return;
  }
  if (calendarAutoStartBusy) return;
  calendarAutoStartBusy = true;

  try {
    const now = new Date();
    const nowMs = now.getTime();
    // Look back to the last completed check: at least the last minute, at
    // most a day. A launch with nothing saved looks back one minute.
    const from = Math.max(nowMs - CALENDAR_MISSED_LOOKBACK_MS,
      Math.min(calendarCheckedThrough ?? nowMs - 60000, nowMs - 60000));
    // Older than this is missed, never started.
    const notRunningBefore = calendarLaunchedAt - 60000;
    const startFloor = Math.max(nowMs - CALENDAR_START_MAX_LATENESS_MS, notRunningBefore);
    // An imported calendar can start its countdown up to an hour after an
    // event starts (importedEventPolicy offsetMinutes), so look back that far.
    const fetchFrom = from - (calProviders.MAX_IMPORTED_OFFSET_MINUTES || 0) * 60000;
    const events = await calProviders.fetchAllEvents(calSettings, new Date(fetchFrom), 1);
    let reached = nowMs;
    let recorded = false;
    const localDay = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;

    for (const event of events || []) {
      // Events from the built-in schedule (source: 'builtin') are rules the
      // user explicitly configured in the Schedule tab -- e.g. a "Movie
      // Night" rule whose label has no bedtime keyword in it -- so they skip
      // the keyword filter. That filter exists only to keep auto-start from
      // firing on random, unrelated entries pulled in from an *imported*
      // external calendar (Google/Outlook/iCal), where intent is ambiguous.
      if (event.source !== 'builtin' && !isBedtimeEvent(event)) continue;
      // An imported event whose TZID could not be resolved has no trustworthy
      // start instant: it is listed, never auto-started.
      if (!calProviders.eventTimeIsTrusted(event)) continue;
      // An imported calendar's own choice (calProviders.importedEventPolicy):
      // a Test Mode countdown unless the user chose a real one, or listed only.
      const imported = event.source === 'builtin' ? null : calProviders.importedEventPolicy(calSettings, event.source);
      if (imported && imported.mode === 'list') continue;
      const start = new Date(event.start);
      if (!Number.isFinite(start.getTime())) continue;
      // When this event's countdown starts: the event start, moved by the
      // imported calendar's offset (a rule has none). The occurrence and the
      // end stay the event's own.
      const fireAt = start.getTime() + (imported ? imported.offsetMinutes : 0) * 60000;
      if (fireAt <= from || fireAt > nowMs) continue;
      const end = event.end ? new Date(event.end) : new Date(start.getTime() + 60 * 60 * 1000);
      const occurrence = `${event.uid || ''}@${start.toISOString()}`;
      if (calendarStartedOccurrences.has(occurrence) || (calSettings.lastStartedOccurrences || []).includes(occurrence)) continue;
      const usable = event.routinePlan ? routineModel.availability(event.routinePlan, 'windows').available : true;
      if (!usable) continue;

      if (fireAt < startFloor) {
        // Missed: recorded for a rule (an imported event has no history here).
        if (!event.routinePlan) continue;
        let missed;
        try { missed = routineLedger.claim(event.routinePlan, localDay(start), start.toISOString()); }
        catch { reached = fireAt - 1; break; }
        if (!missed) continue;
        routineLedger.update(missed.occurrenceKey, { status: 'missed',
          reason: start.getTime() < notRunningBefore ? 'missed-not-running' : 'missed-late', finishedAt: now.toISOString(),
          actions: missed.actions.map(a => ({ ...a, status: 'missed' })) });
        recorded = true;
        continue;
      }

      const duration = Math.max(300, Math.round((end - now) / 1000));
      const action = imported ? imported.action : (event.action || calSettings.builtin?.action || 'shutdown');
      // Test Mode is read from the app section at fire time, like autopilot.
      const appSettings = settingsStore.getSection('app') || {};
      const profile = event.profileId ? profiles.getById(event.profileId) : null;
      // Claim the local day before dispatch. A failed write blocks execution;
      // a claimed-but-interrupted dispatch is never silently retried.
      let claimed = null;
      if (event.routinePlan) {
        try { claimed = routineLedger.claim(event.routinePlan, localDay(start), start.toISOString()); }
        catch { reached = fireAt - 1; break; }
        if (!claimed) continue;
        // Every rule due in this check is handled: one that finds a run
        // already going (another rule's, at the same minute) is skipped.
        if (isRunActive() || (event.profileId && !profile)) {
          routineLedger.update(claimed.occurrenceKey, { status: 'skipped', reason: isRunActive() ? 'timer-active' : 'routine-unavailable',
            actions: claimed.actions.map(a => ({ ...a, status: 'skipped' })) });
          recorded = true;
          continue;
        }
      } else if (isRunActive()) continue;
      // A removed saved routine must not silently fall back to another one.
      if (event.profileId && !profile) continue;
      const result = startTimer({ durationSeconds: duration, action,
        profileId: profile?.id || null, dryRun: Boolean(appSettings.dryRun || profile?.dryRun || event.testMode || imported?.mode === 'test'),
        forceShutdown: false, muteSystem: Boolean(profile?.muteSystem),
        gracePeriod: profile?.gracePeriod, startOrigin: 'calendar', origin: 'calendar' }, undefined, claimed?.occurrenceKey || null);
      if (claimed) {
        routineLedger.dispatchResult(claimed.occurrenceKey, result,
          result?.success && timerState.running ? activeReceiptId : null);
        recorded = true;
      }
      if (result && result.success) {
        calendarStartedOccurrences.add(occurrence);
        if (calendarStartedOccurrences.size > 128) calendarStartedOccurrences.delete(calendarStartedOccurrences.values().next().value);
        const recent = [...(calSettings.lastStartedOccurrences || []), occurrence].slice(-128);
        settingsStore.updateSection('calendar', { lastStartedOccurrences: recent });
        showNativeNotification('Lights Out', `Auto-started from calendar: ${getEventTitle(event) || 'untitled event'}`);
      }
    }
    calendarCheckedThrough = reached;
    if (recorded) notifyRoutineOutcome();
  } catch { /* best effort - calendar offline does not crash app */ }
  finally { calendarAutoStartBusy = false; }
}

// Tells an open Schedule page that Recent routine outcomes changed.
function notifyRoutineOutcome() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('routine-outcome');
}

// The one-minute Schedule check: timer rules, then saving how far it got, so
// the next launch can record what came due while Lights Out was closed.
// While Auto-start is off, nothing is saved (null: nothing to catch up).
let calendarWatermarkRestored = false;
async function runScheduleCheck() {
  if (!calendarWatermarkRestored) {
    calendarWatermarkRestored = true;
    const saved = scheduleWatermark.get('timer');
    if (calendarCheckedThrough === null && Number.isFinite(saved) && saved < Date.now()) calendarCheckedThrough = saved;
  }
  await checkCalendarAutoStart();
  const cal = settingsStore.getSection('calendar') || {};
  scheduleWatermark.set('timer', cal.enabled && cal.autoStartFromEvents ? calendarCheckedThrough : null);
}

// Light rules (lightRules.js, docs/LIGHT_CONTROL_V1.md): Schedule rules that
// change lights. They run only while "Run light rules" is on, never start a
// timer and never touch power. Each occurrence is claimed in the routine
// ledger first; one more than 5 minutes late is recorded as missed. A run
// that is changing the lights owns them: the rule is skipped. QA, proof and
// installer-verification launches reach only loopback lights.
const lightRuleRunner = lightRules.createRunner({
  now: () => Date.now(),
  getCalendar: () => settingsStore.getSection('calendar') || {},
  ledger: routineLedger,
  lightControl,
  getScenes: () => savedLightScenes(),
  realLightsAllowed: () => !(QA_POWER_LOCK || INSTALLER_QA_MODE),
  runHoldsLights: () => smartLights.isRunHoldingLights(),
  sunAllowed: () => proOn(),
  onOutcome: () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('light-rule-outcome');
  },
  // Rules due while Lights Out was closed are recorded as missed.
  launchedAt: calendarLaunchedAt,
  savedCheckedThrough: () => scheduleWatermark.get('lights'),
  saveCheckedThrough: value => scheduleWatermark.set('lights', value)
});
async function checkLightRules() {
  try { await lightRuleRunner.check(); }
  catch (error) { writeStartupLog('Light rules check failed', { message: error && error.message }); }
}
// Slow fades step every 15 seconds while one is in progress (lightRules.js).
async function tickLightFades() {
  if (!lightRuleRunner.activeFades()) return;
  try { await lightRuleRunner.tickFades(); }
  catch (error) { writeStartupLog('Light fade step failed', { message: error && error.message }); }
}

// Wi-Fi timers (wifiTimers.js, docs/WIFI_TIMERS_V1.md): block chosen devices
// for a window, then give Wi-Fi back. They run only while Run Wi-Fi timers is
// on, never start a countdown and never touch power or lights. A start the PC
// slept through blocks at the next check for the rest of its window only
// (11.9); ends always happen, at the next check if the PC was asleep or
// Lights Out was closed. Their recovery record is separate from the run's, so
// a run's power gate never waits on a timer. QA launches never change the
// network.
const wifiTimerJournal = wifiTimers.createFileJournal({
  getFilePath: () => path.join(app.getPath('userData'), 'wifi-timer-recovery.json')
});
let wifiTimerRestoreNotified = false;
wifiTimerEngine = wifiTimers.createEngine({
  now: () => Date.now(),
  getWifiGuard: () => settingsStore.getSection('wifiGuard') || {},
  ledger: routineLedger,
  journal: wifiTimerJournal,
  block: config => guardBlock(config),
  unblock: config => guardUnblock(config),
  // QA, proof and installer launches reach only a loopback webhook.
  networkAllowed: config => !(QA_POWER_LOCK || INSTALLER_QA_MODE) || wifiTimers.isLoopbackWebhook(config),
  runHeldMacs: () => new Set(wifiLifecycle.heldConfigs().filter(c => c.provider !== 'adapter').flatMap(c => c.deviceMacs || [])),
  startsAllowed: () => proOn(),
  onBlocked: () => proUse('wifiBlocks'),
  onChange: event => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wifi-timer-outcome');
    if (event && event.type === 'restore-failed' && !wifiTimerRestoreNotified) {
      wifiTimerRestoreNotified = true;
      showNativeNotification('Lights Out', `The ${event.label || 'Wi-Fi'} timer could not give Wi-Fi back. Lights Out tries again every minute; the Wi-Fi page does it now.`);
    }
    if (event && event.type === 'restored') wifiTimerRestoreNotified = false;
  },
  launchedAt: calendarLaunchedAt,
  savedCheckedThrough: () => scheduleWatermark.get('wifi'),
  saveCheckedThrough: value => scheduleWatermark.set('wifi', value)
});
async function checkWifiTimers() {
  try { await wifiTimerEngine.check(); }
  catch (error) { writeStartupLog('Wi-Fi timers check failed', { message: error && error.message }); }
}

// ─────────────────────────────────────────────────────────────────────────────
// Companion PWA message handling
// ─────────────────────────────────────────────────────────────────────────────

function handleCompanionMessage(msg, client, v3Context = null) {
  if (!msg || !msg.action) return;

  const rcMod = typeof remoteControl !== 'undefined' ? remoteControl : null;
  const ACK = rcMod ? rcMod.ACK_STATUSES : { COMPLETED: 'completed', REJECTED: 'rejected' };
  const REASON = rcMod ? rcMod.REJECTION_REASONS : {};
  // Power actions a phone may ever start (AGENTS.md: never hibernate/log out).
  const REMOTE_ACTIONS = rcMod ? rcMod.ALLOWED_ACTIONS : ['shutdown', 'sleep', 'restart'];
  const currentRev = () => (typeof companionStateRevision === 'number' ? companionStateRevision : 0);
  const revBefore = currentRev();
  const ensureRevisionBumped = () => {
    if (typeof bumpCompanionStateRevision === 'function' && currentRev() === revBefore) {
      bumpCompanionStateRevision();
    }
    return currentRev();
  };
  const resolveV3Completed = () => {
    if (!v3Context) return;
    const rev = ensureRevisionBumped();
    if (typeof broadcastCompanionState === 'function') broadcastCompanionState();
    v3Context.resolve({ status: ACK.COMPLETED, stateRevision: rev });
  };
  const resolveV3Rejected = (reason) => {
    if (v3Context) v3Context.resolve({ status: ACK.REJECTED, reason, stateRevision: currentRev() });
  };

  try {
    // Hard safety: if companion mode is OFF, reject all messages even if they reached here.
    const rc = settingsStore.getSection('remoteControl') || {};
    if (!rc.mode || rc.mode === 'off') {
      resolveV3Rejected(REASON.NOT_AUTHENTICATED);
      return;
    }

    switch (msg.action) {
      case 'start': {
        const ritualActive = ritualMode.getState().active;
        if (timerState.running || timerState.paused || ritualActive) {
          if (client) {
            companion.sendToClient(client, {
              type: 'commandResult',
              action: 'start',
              success: false,
              code: 'RUN_ACTIVE',
              message: 'A Lights Out run is already active. Stop it before starting another.',
              state: {
                running: timerState.running,
                paused: timerState.paused,
                ritualActive,
                remainingSeconds: timerState.remainingSeconds,
                totalSeconds: timerState.totalSeconds,
                action: timerState.action,
                dryRun: timerState.dryRun,
                nightModeId: timerState.nightModeId,
                nightModeTitle: timerState.nightModeTitle
              }
            });
          }
          resolveV3Rejected(ritualActive ? REASON.RITUAL_ACTIVE : REASON.NOT_IDLE);
          break;
        }
        // Desktop remains authoritative over Dry Run: the phone protocol never
        // carries a dryRun field (validateCompanionMessage/V3 strips it), so this
        // reads the desktop's own persisted setting rather than trusting the client.
        const appSettings = settingsStore.getSection('app') || {};
        const durationSeconds = msg.durationSeconds || 1800;
        const timerAction = msg.timerAction || 'shutdown';
        const result = startTimer({
          durationSeconds,
          action: timerAction,
          forceShutdown: false,
          source: 'remote',
          origin: 'phone',
          dryRun: Boolean(appSettings.dryRun)
        });
        if (result.success) {
          notifyRemoteAction(`${formatAction(timerAction)} started from your phone (${Math.round(durationSeconds / 60)} min)${appSettings.dryRun ? ' · Test Mode, nothing will power off' : ' · REAL'}`);
          resolveV3Completed();
        } else {
          if (client) {
            companion.sendToClient(client, {
              type: 'commandResult',
              action: 'start',
              success: false,
              code: result.code || 'START_REJECTED',
              message: result.error || 'The desktop rejected the start request.'
            });
          }
          resolveV3Rejected(result.code === 'RUN_ACTIVE' ? REASON.NOT_IDLE : REASON.INTERNAL_ERROR);
        }
        break;
      }
      case 'startNightMode': {
        const ritualActive = ritualMode.getState().active;
        if (timerState.running || timerState.paused || ritualActive) {
          if (client) {
            companion.sendToClient(client, {
              type: 'commandResult',
              action: 'startNightMode',
              success: false,
              code: 'RUN_ACTIVE',
              message: 'A Lights Out run is already active. Stop it before starting another.',
              state: {
                running: timerState.running,
                paused: timerState.paused,
                ritualActive,
                remainingSeconds: timerState.remainingSeconds,
                totalSeconds: timerState.totalSeconds,
                action: timerState.action,
                dryRun: timerState.dryRun,
                nightModeId: timerState.nightModeId,
                nightModeTitle: timerState.nightModeTitle
              }
            });
          }
          resolveV3Rejected(ritualActive ? REASON.RITUAL_ACTIVE : REASON.NOT_IDLE);
          break;
        }
        const resolution = nightModes.resolveForExecution(msg.nightModeId, nightModeContext());
        if (!resolution.success) {
          const exists = Boolean(nightModes.getById(msg.nightModeId));
          resolveV3Rejected(exists ? REASON.MODE_UNAVAILABLE : REASON.MODE_UNKNOWN);
          break;
        }
        // The catalogue may declare hibernate/lock/logout modes, but remote
        // control may only ever start the same actions a direct phone timer can
        // (AGENTS.md: never hibernate or log out from a remote).
        if (!REMOTE_ACTIONS.includes(resolution.resolved.action)) {
          if (client) {
            companion.sendToClient(client, {
              type: 'commandResult',
              action: 'startNightMode',
              success: false,
              code: 'ACTION_NOT_REMOTE',
              message: 'This mode can only be started on the PC.'
            });
          }
          resolveV3Rejected(REASON.MODE_UNAVAILABLE);
          break;
        }
        // Desktop remains authoritative over Dry Run (see note above) — the phone
        // supplies only the canonical nightModeId; policy comes from settingsStore.
        const appSettings = settingsStore.getSection('app') || {};
        const result = startTimer({
          ...resolution.resolved,
          forceShutdown: false,
          source: 'remote',
          startOrigin: 'companion-night-mode',
          origin: 'phone',
          dryRun: Boolean(appSettings.dryRun)
        });
        if (result.success) {
          notifyRemoteAction(`${resolution.resolved.nightModeTitle} started from your phone (${Math.round(resolution.resolved.durationSeconds / 60)} min)${appSettings.dryRun ? ' · Test Mode, nothing will power off' : ' · REAL'}`);
          resolveV3Completed();
        } else if (client) {
          // UI-R3 Fire 08: the same commandResult the RUN_ACTIVE branch above
          // sends (no new command, no new field), so the phone shows why --
          // e.g. a ritual mode while the ritual is turned off.
          companion.sendToClient(client, {
            type: 'commandResult',
            action: 'startNightMode',
            success: false,
            code: result.code || 'START_REJECTED',
            message: result.error || 'The desktop rejected the start request.'
          });
          resolveV3Rejected(
            result.code === 'RUN_ACTIVE'
              ? REASON.NOT_IDLE
              : result.code === 'RITUAL_DISABLED'
                ? REASON.MODE_UNAVAILABLE
                : REASON.INTERNAL_ERROR
          );
        } else {
          resolveV3Rejected(
            result.code === 'RUN_ACTIVE'
              ? REASON.NOT_IDLE
              : result.code === 'RITUAL_DISABLED'
                ? REASON.MODE_UNAVAILABLE
                : REASON.INTERNAL_ERROR
          );
        }
        break;
      }
      case 'getNightModes':
        if (client) {
          const nmCatalogue = nightModes.getCatalogue(nightModeContext());
          if (msg.correlationId) {
            companion.sendToClient(client, { type: 'nightModes', modes: nmCatalogue, correlationId: msg.correlationId });
          } else {
            companion.sendToClient(client, { type: 'nightModes', modes: nmCatalogue });
          }
        }
        return;
      case 'pause':
        if (!timerState.running && !timerState.paused) {
          resolveV3Rejected(REASON.NO_ACTIVE_TIMER);
        } else if (timerState.paused) {
          resolveV3Rejected(REASON.ALREADY_PAUSED);
        } else if (pauseTimer().success) {
          notifyRemoteAction('Timer paused from your phone');
          cueRemoteLight('pause', 'phone', timerState.dryRun);
          resolveV3Completed();
        } else {
          resolveV3Rejected(REASON.INTERNAL_ERROR);
        }
        break;
      case 'resume':
        if (!timerState.running && !timerState.paused) {
          resolveV3Rejected(REASON.NO_ACTIVE_TIMER);
        } else if (!timerState.paused) {
          resolveV3Rejected(REASON.ALREADY_RUNNING);
        } else if (resumeTimer().success) {
          notifyRemoteAction('Timer resumed from your phone');
          resolveV3Completed();
        } else {
          resolveV3Rejected(REASON.INTERNAL_ERROR);
        }
        break;
      case 'togglePause':
        if (!timerState.running && !timerState.paused) {
          resolveV3Rejected(REASON.NO_ACTIVE_TIMER);
        } else if (timerState.paused) {
          if (resumeTimer().success) {
            notifyRemoteAction('Timer resumed from your phone');
            resolveV3Completed();
          } else {
            resolveV3Rejected(REASON.INTERNAL_ERROR);
          }
        } else if (timerState.running) {
          if (pauseTimer().success) {
            notifyRemoteAction('Timer paused from your phone');
            cueRemoteLight('pause', 'phone', timerState.dryRun);
            resolveV3Completed();
          } else {
            resolveV3Rejected(REASON.INTERNAL_ERROR);
          }
        }
        break;
      case 'snooze': {
        if (!timerState.running && !timerState.paused) {
          resolveV3Rejected(REASON.NO_ACTIVE_TIMER);
          break;
        }
        const snoozed = snoozeTimer(msg.seconds || 300);
        if (snoozed.success) {
          notifyRemoteAction(`Timer snoozed from your phone (+${Math.max(1, Math.round(snoozed.addedSeconds / 60))} min)`);
          cueRemoteLight('snooze', 'phone', timerState.dryRun);
          resolveV3Completed();
        } else {
          resolveV3Rejected(snoozed.code === 'SNOOZE_CAP' || snoozed.code === 'SNOOZE_LIMIT' ? REASON.SNOOZE_REFUSED : REASON.NO_ACTIVE_TIMER);
        }
        break;
      }
      case 'cancel': {
        const wasActive = hasCancellableRun();
        // Read before the cancel resets the run.
        const cancelledDryRun = timerState.dryRun;
        const stopped = cancelTimer();
        if (stopped && stopped.tooLate) {
          notifyRemoteAction(cancelSentence(stopped));
          resolveV3Rejected(REASON.NO_ACTIVE_TIMER);
        } else if (wasActive) {
          notifyRemoteAction('Timer cancelled from your phone');
          // Queued behind the cancel's own light restore, so it plays on the
          // restored room.
          cueRemoteLight('cancel', 'phone', cancelledDryRun);
          resolveV3Completed();
        } else {
          resolveV3Rejected(REASON.NO_ACTIVE_TIMER);
        }
        break;
      }
      default:
        resolveV3Rejected(REASON.UNSUPPORTED_ACTION);
        break;
    }
    // Immediately broadcast updated state after action (legacy follow-up tick).
    setTimeout(broadcastCompanionState, 300);
  } catch (err) {
    console.error('Companion message handler error:', err && err.message ? err.message : err);
    resolveV3Rejected(REASON.INTERNAL_ERROR);
  } finally {
    if (v3Context && !v3Context.isSettled()) {
      resolveV3Rejected(REASON.INTERNAL_ERROR);
    }
  }
}

// One shared refresh: concurrent callers (the 2 s companion broadcast and the
// renderer's get-system-info) wait on the same two queries instead of each
// spawning their own. A failure is cached for the TTL too, so a broken WMI is
// retried every 15 s, not every tick.
let systemInfoRefresh = null;
function refreshSystemInfo() {
  if (systemInfoCache && Date.now() - systemInfoCachedAt < SYSTEM_INFO_TTL_MS) {
    return Promise.resolve(systemInfoCache);
  }
  if (systemInfoRefresh) return systemInfoRefresh;
  systemInfoRefresh = (async () => {
    let info;
    try {
      const battery = await executePowerShell('(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue).EstimatedChargeRemaining', { timeoutMs: 10000 });
      const powerPlan = await executePowerShell('(Get-CimInstance -Namespace "root\\cimv2\\power" -ClassName Win32_PowerPlan | Where-Object { $_.IsActive }).ElementName', { timeoutMs: 10000 });
      info = { battery: battery || 'N/A', powerPlan: powerPlan || 'Unknown' };
    } catch {
      info = { battery: 'N/A', powerPlan: 'Unknown' };
    }
    systemInfoCache = info;
    systemInfoCachedAt = Date.now();
    return info;
  })().finally(() => { systemInfoRefresh = null; });
  return systemInfoRefresh;
}

// The companion broadcast only needs battery/power plan while a phone is
// actually connected; with Companion off or no phone, nothing is spawned.
function updateSystemInfoCacheAsync() {
  const companionStatus = companion.getStatus ? companion.getStatus() : null;
  if (!companionStatus || !(companionStatus.clients > 0)) return;
  void refreshSystemInfo();
}

function broadcastCompanionState() {
  updateSystemInfoCacheAsync();
  const appSettings = settingsStore.getSection('app') || {};
  const taxStats = overrideTax.getStats();
  companion.broadcast({
    type: 'state',
    stateRevision: companionStateRevision,
    running: timerState.running,
    paused: timerState.paused,
    remainingSeconds: timerState.remainingSeconds,
    totalSeconds: timerState.totalSeconds,
    action: timerState.action,
    phase: timerState.phase,
    timerName: appSettings.timerName || 'Last Call',
    pcName: require('os').hostname(),
    dryRun: timerState.dryRun,
    // Authoritative Dry Run policy, independent of whether a timer is active —
    // lets the phone UI show correct DRY RUN / REAL ACTION copy before starting.
    dryRunPolicy: Boolean(appSettings.dryRun),
    nightModeId: timerState.nightModeId,
    nightModeTitle: timerState.nightModeTitle,
    nightModeVersion: timerState.nightModeVersion,
    profileId: timerState.profileId,
    profileName: timerState.profileName,
    systemInfo: {
      battery: systemInfoCache ? systemInfoCache.battery : 'N/A',
      powerPlan: systemInfoCache ? systemInfoCache.powerPlan : 'Unknown'
    },
    overrideTax: {
      sessionSnoozeCount: taxStats.sessionSnoozeCount,
      tomorrowDebt: taxStats.tomorrowDebt,
      nextSnoozeCost: nextSnoozeCost()
    },
    stats: {
      sleepScore: streaks.getSleepScore(),
      sleepDebt: sleepDebt.getDebtSummary(),
      streak: (streaks.getSummary() || {}).streak || 0,
      tomorrowDebt: taxStats.tomorrowDebt,
      autopilotEnabled: (appSettings.autopilotEnabled === true)
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Remote control gating (companion PWA + family LAN). OFF by default: no network
// listener binds unless the user explicitly enables it AND a pairing token exists.
// Every inbound command is token-authenticated and validated before dispatch.
// ─────────────────────────────────────────────────────────────────────────────

function familyCommandHandler(cmd) {
  if (!cmd || !cmd.command) return { success: false, code: 'INVALID', error: 'Empty command' };
  switch (cmd.command) {
    case 'start': {
      // Same safety authority as the phone path: an active run cannot be
      // superseded, and Dry Run policy comes from desktop settings — the LAN
      // client is never authoritative over it.
      if (timerState.running || timerState.paused || ritualMode.getState().active) {
        return { success: false, code: 'RUN_ACTIVE', error: 'A Lights Out run is already active. Stop it before starting another.' };
      }
      const appSettings = settingsStore.getSection('app') || {};
      const r = startTimer({
        durationSeconds: cmd.durationSeconds || 1800,
        action: cmd.action || 'shutdown',
        source: 'remote',
        origin: 'family',
        dryRun: Boolean(appSettings.dryRun)
      });
      return r.success
        ? { success: true, code: 'STARTED' }
        : { success: false, code: 'START_REJECTED', error: r.error || 'The desktop rejected the start request.' };
    }
    case 'pause':
      if (!timerState.running || timerState.paused) return { success: false, code: 'NOT_RUNNING', error: 'No running timer to pause' };
      if (!pauseTimer().success) return { success: false, code: 'NOT_RUNNING', error: 'No running timer to pause' };
      cueRemoteLight('pause', 'family', timerState.dryRun);
      return { success: true, code: 'PAUSED' };
    case 'resume':
      if (!timerState.running || !timerState.paused) return { success: false, code: 'NOT_PAUSED', error: 'No paused timer to resume' };
      resumeTimer();
      return { success: true, code: 'RESUMED' };
    case 'snooze': {
      if (!timerState.running) return { success: false, code: 'NOT_RUNNING', error: 'No running timer to snooze' };
      const snoozed = snoozeTimer(cmd.seconds || 300);
      if (!snoozed.success) return { success: false, code: snoozed.code || 'NOT_RUNNING', error: snoozed.error || 'No running timer to snooze' };
      cueRemoteLight('snooze', 'family', timerState.dryRun);
      return { success: true, code: 'SNOOZED' };
    }
    case 'cancel':
      if (!hasCancellableRun()) return { success: false, code: 'NOT_RUNNING', error: 'No running timer to cancel' };
      cancelTimer();
      // cancelTimer keeps timerState.dryRun; the cue queues behind the
      // cancel's own light restore.
      cueRemoteLight('cancel', 'family', timerState.dryRun);
      return { success: true, code: 'CANCELLED' };
    default:
      return { success: false, code: 'UNKNOWN_COMMAND', error: `Unsupported command: ${cmd.command}` };
  }
}

// The mode the companion actually runs in. QA runs (power lock or installer
// QA) never listen on the LAN, open firewall rules or join Family LAN, so a
// saved Same Wi-Fi runs as This PC only. startRemoteControl and the state the
// window shows both read it here, so the status, link and firewall check
// describe the listener that is really running.
function effectiveCompanionMode(rc) {
  const savedMode = rc.mode || (rc.enabled ? 'wifi' : 'off');
  const qaNoLan = Boolean(QA_POWER_LOCK || (typeof INSTALLER_QA_MODE === 'boolean' ? INSTALLER_QA_MODE : process.env.LIGHTS_OUT_INSTALLER_QA === '1'));
  return qaNoLan && savedMode === 'wifi' ? 'local' : savedMode;
}

function getRemoteControlState() {
  const rc = settingsStore.getSection('remoteControl') || {};
  const network = companionNetwork.selectLanIp(family.getLocalIPs(), rc.lanIp);
  const ips = network.candidates;
  const lanIp = network.lanIp;
  const mode = effectiveCompanionMode(rc);
  const pcName = os.hostname();
  const port = normalizeCompanionPort(rc.port);
  const status = companion.getStatus();
  const connected = status.connected && status.clients > 0;
  const ready = Boolean(status.ready && status.running && !status.failed && !companionNetworkFailure);
  const failed = Boolean(status.failed || companionNetworkFailure);

  // The pairing link carries the derived phone key, never the master token,
  // and carries it in the #fragment: browsers and the Android app never send
  // a fragment over the network, so the key is not in any request line.
  let url = '';
  const phoneKey = rc.token ? remoteControl.derivePhoneKey(rc.token) : '';
  if (ready && mode === 'wifi' && phoneKey) {
    // Include the desktop host as a separate parameter so packaged Android
    // companions (which load the UI locally) know where to open the WebSocket.
    url = `http://${lanIp}:${port}/?host=${encodeURIComponent(`${lanIp}:${port}`)}#k=${phoneKey}`;
  } else if (ready && mode === 'local' && phoneKey) {
    url = `http://127.0.0.1:${port}/#k=${phoneKey}`;
  }
  // The short code is its own random value that expires after 10 minutes or
  // one pairing; it is never a slice of a long-term secret.
  const pairingCode = ready && phoneKey ? companion.getPairingCode() : { code: '', expiresAt: 0 };

  return {
    enabled: mode !== 'off',
    mode,
    shortCode: pairingCode.code,
    shortCodeExpiresAt: pairingCode.expiresAt,
    legacyPhoneLink: Boolean(status.legacyLinkSeen),
    port,
    lanIp,
    candidateIps: ips,
    url,
    pcName,
    clients: status.clients || 0,
    connected,
    ready,
    running: Boolean(status.running),
    failed,
    statusLabel: getCompanionStatusLabel(mode, status),
    errorCode: companionNetworkFailure?.errorCode || status.errorCode || '',
    errorMessage: companionNetworkFailure?.errorMessage || status.errorMessage || '',
    failureDetails: failed ? companionFailureDetails : null,
    firewall: { ...companionFirewallState },
    failedAttempts: status.failedAttempts || 0,
    lastFailedIp: status.lastFailedIp || ''
  };
}

function normalizeCompanionPort(value) {
  const port = Number(value || companion.PWA_PORT);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : companion.PWA_PORT;
}

function getCompanionStatusLabel(mode, status) {
  if (mode === 'off') return 'Off';
  if (status.failed || companionNetworkFailure) return 'Connection failed';
  if (!status.ready || !status.running) return 'Starting companion';
  // Listener is up but phones may still be blocked: surface the firewall gap
  // as a real status instead of a console warning only.
  if (mode === 'wifi' && companionFirewallState && companionFirewallState.configured === false) {
    return 'Firewall action required';
  }
  if (status.connected || status.clients > 0) return 'Phone connected';
  if (mode === 'local') return 'Ready on this PC only';
  return 'Desktop endpoint ready — waiting for phone';
}

function broadcastRemoteControlState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('remote-control-status', getRemoteControlState());
}

// True only while THIS process has opened the app-owned firewall rules.
// Removal is gated on it: a launch or quit with Phone Companion off must never
// run a firewall change, and one Lights Out instance (e.g. a dev build) must
// never delete rules another instance (e.g. the installed app) opened.
// companionFirewall also scopes creation, rollback and removal to one rule
// pair named per executable path, replaced in place on every configure, so a
// pair leaked by a killed process is overwritten rather than accumulated.
// Two live instances of the SAME exe share that pair; the single-instance lock
// is per userData, so that only happens in QA runs with an isolated userData.
let firewallRulesOpenedByThisProcess = false;

async function configureFirewallRules(open, port = companion.PWA_PORT) {
  try {
    if (open) {
      await executePowerShell(companionFirewall.configureOwnedRulesCommand(process.execPath, normalizeCompanionPort(port)));
      firewallRulesOpenedByThisProcess = true;
    } else {
      await executePowerShell(companionFirewall.removeOwnedRulesCommand());
      firewallRulesOpenedByThisProcess = false;
    }
    companionFirewallState = { configured: open, error: '', guidance: '' };
    return { ...companionFirewallState };
  } catch (err) {
    console.warn('Windows Firewall configuration skipped or failed:', err.message);
    companionFirewallState = {
      configured: false,
      error: err.message || 'Firewall configuration failed',
      guidance: open
        ? `Windows did not allow Lights Out to create its private-network rule for ${process.execPath}. Allow that exact app on Private networks, then retry. Lights Out did not request elevation.`
        : 'Lights Out could not remove its app-owned firewall rules. Remove rules in the “Lights Out Companion” group from Windows Firewall if needed.'
    };
    return { ...companionFirewallState };
  }
}

async function stopRemoteControl() {
  try { await companion.stop(); } catch {}
  try { family.stop(); } catch {}
  if (firewallRulesOpenedByThisProcess) await configureFirewallRules(false);
}

async function findCompanionPortOwner(port) {
  const safePort = normalizeCompanionPort(port);
  try {
    const raw = await executePowerShell(
      `$connection = Get-NetTCPConnection -LocalPort ${safePort} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($connection) { $process = Get-Process -Id $connection.OwningProcess -ErrorAction SilentlyContinue; [pscustomobject]@{ pid = $connection.OwningProcess; name = $process.ProcessName; path = $process.Path } | ConvertTo-Json -Compress }`
    );
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function enrichCompanionFailure(status) {
  if (!status.failed || status.errorCode !== 'EADDRINUSE') return;
  const key = `${status.errorCode}:${status.port}`;
  if (companionFailureLookupKey === key) return;
  companionFailureLookupKey = key;
  companionFailureDetails = await findCompanionPortOwner(status.port);
  broadcastRemoteControlState();
}

// Off until two PCs can pair with each other (family.js answers every command
// with PAIRING_REQUIRED).
const PC_TO_PC_PAIRING = false;
async function startRemoteControl() {
  // Always rebuild from a clean state so token changes take effect.
  await stopRemoteControl();
  companionFailureDetails = null;
  companionFailureLookupKey = '';
  companionNetworkFailure = null;
  const rc = settingsStore.getSection('remoteControl') || {};
  // QA runs never listen on the LAN: see effectiveCompanionMode.
  const mode = effectiveCompanionMode(rc);
  const port = normalizeCompanionPort(rc.port);
  const assignedIps = family.getLocalIPs();
  // Route-table truth, not an Internet probe: no packet is emitted, and an
  // isolated LAN with no default route simply yields no hint — the LAN
  // candidates still apply.
  const routedIp = await companionNetwork.getDefaultRouteLanIp();
  const network = companionNetwork.selectLanIp(assignedIps, rc.lanIp, routedIp);
  const lanIp = network.lanIp;
  companionNetworkFingerprint = companionNetwork.networkFingerprint(assignedIps, routedIp);
  
  if (mode === 'off' || !rc.token) return getRemoteControlState();
  
  if (mode === 'wifi') {
    if (!network.hasLanIp) {
      companionNetworkFailure = {
        errorCode: 'NO_LAN_ADDRESS',
        errorMessage: 'No usable LAN address is available. Reconnect Wi-Fi, then retry.'
      };
      broadcastRemoteControlState();
      return getRemoteControlState();
    }
    if (rc.lanIp !== lanIp) settingsStore.updateSection('remoteControl', { lanIp });
    const firewall = await configureFirewallRules(true, port);
    // Bind only the selected LAN interface + nothing else: the advertised URL,
    // the listener, and the firewall-scoped Private-network surface all agree.
    const result = await companion.start({ token: rc.token, host: lanIp, port, probeHost: lanIp });
    // Only the phone page listens. PC-to-PC control (family.js) waits for real
    // pairing: until then its two ports and name broadcast would be open for
    // nothing.
    if (PC_TO_PC_PAIRING && result.ready) {
      family.start({ enabled: true, familyKey: remoteControl.deriveFamilyKey(rc.token), peerName: os.hostname(), bindHost: lanIp }, familyCommandHandler);
    }
    if (!firewall.configured && result.ready) {
      console.warn(`Companion is locally ready, but the firewall rule could not be verified: ${firewall.error}`);
    }
  } else if (mode === 'local') {
    await companion.start({ token: rc.token, host: '127.0.0.1', port });
    // Family mode (LAN discovery) is disabled in "This PC only" mode. Any
    // rules this process had opened were already removed by stopRemoteControl.
    if (firewallRulesOpenedByThisProcess) await configureFirewallRules(false);
  }

  return getRemoteControlState();
}

function queueRemoteControlRestart() {
  const operation = remoteControlOperation.then(() => startRemoteControl());
  remoteControlOperation = operation.catch(() => {});
  return operation;
}

function startCompanionNetworkMonitor() {
  if (companionNetworkMonitor) return;
  companionNetworkMonitor = setInterval(async () => {
    if (companionNetworkPollActive) return;
    companionNetworkPollActive = true;
    try {
      const rc = settingsStore.getSection('remoteControl') || {};
      const mode = effectiveCompanionMode(rc);
      const assignedIps = family.getLocalIPs();
      // Fingerprint on interface truth only; route-table flaps (VPN metric
      // churn without an address change) must not churn the listener.
      const nextFingerprint = companionNetwork.networkFingerprint(assignedIps);
      if (nextFingerprint === companionNetworkFingerprint) return;
      companionNetworkFingerprint = nextFingerprint;
      if (mode !== 'wifi') return;

      // A changed route invalidates every previously rendered pairing URL.
      // stop() immediately clears readiness and causes the renderer to hide the
      // QR while the serialized restart re-selects and re-probes the endpoint.
      companionNetworkFailure = null;
      await companion.stop();
      broadcastRemoteControlState();
      await queueRemoteControlRestart();
    } catch (err) {
      console.warn('Companion network-change recovery failed:', err.message);
    } finally {
      companionNetworkPollActive = false;
    }
  }, 3000);
}

function formatTime(totalSeconds) {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

// Every ad-hoc PowerShell call is bounded: a hidden window, a deadline that
// kills the child, and an output cap. A stalled WMI or firewall query used to
// hang its caller forever (and, for the companion restart queue, everything
// queued behind it). The rejection keeps PowerShell's own error text.
const POWERSHELL_TIMEOUT_MS = 20000;
const POWERSHELL_MAX_OUTPUT = 1024 * 1024;
async function executePowerShell(command, { timeoutMs = POWERSHELL_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let deadline = null;
    let ps = null;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (error) reject(error); else resolve(value);
    };
    const kill = () => { try { ps?.kill(); } catch { /* settling never waits on teardown */ } };
    try {
      ps = spawn('powershell.exe', [
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-Command', command
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      finish(error);
      return;
    }
    deadline = setTimeout(() => {
      finish(Object.assign(new Error(`PowerShell did not finish within ${Math.round(timeoutMs / 1000)} s`), { code: 'POWERSHELL_TIMEOUT' }));
      kill();
    }, timeoutMs);

    let output = '';
    let error = '';
    const capped = () => {
      if (output.length + error.length <= POWERSHELL_MAX_OUTPUT) return false;
      finish(Object.assign(new Error('PowerShell output exceeded its limit'), { code: 'POWERSHELL_OUTPUT_LIMIT' }));
      kill();
      return true;
    };
    ps.stdout.on('data', data => {
      if (settled) return;
      output += data.toString();
      capped();
    });
    ps.stderr.on('data', data => {
      if (settled) return;
      error += data.toString();
      capped();
    });
    ps.on('error', finish);
    ps.on('close', code => {
      if (code === 0) finish(null, output.trim());
      else finish(new Error(error.trim() || `PowerShell exited with code ${code}`));
    });
  });
}

// Detect running browsers that may have unsaved work.
// Returns an array of { name, windowCount } for each detected browser.
async function getOpenBrowsers() {
  const browsers = [
    { process: 'chrome', name: 'Chrome' },
    { process: 'msedge', name: 'Edge' },
    { process: 'firefox', name: 'Firefox' },
    { process: 'brave', name: 'Brave' },
    { process: 'opera', name: 'Opera' },
    { process: 'vivaldi', name: 'Vivaldi' }
  ];
  const results = [];
  const cmd = browsers.map(b =>
    `$p = Get-Process -Name '${b.process}' -ErrorAction SilentlyContinue; if ($p) { '${b.name}:' + $p.Count }`
  ).join('; ');
  try {
    const raw = await executePowerShell(cmd);
    if (!raw) return [];
    for (const part of raw.split(';').map(s => s.trim()).filter(Boolean)) {
      const [name, count] = part.split(':');
      if (name && count && parseInt(count) > 0) {
        results.push({ name, windowCount: parseInt(count) });
      }
    }
  } catch { /* best-effort */ }
  return results;
}

async function executePowerAction(options = {}) {
  const action = options.action || 'shutdown';
  const dryRun = Boolean(options.dryRun);
  const forceShutdown = Boolean(options.forceShutdown);
  const muteSystem = Boolean(options.muteSystem);
  const receiptId = options.receiptId || activeReceiptId;

  if (dryRun) {
    emitTimerUpdate('dryrun', { action, message: `Test Mode: ${formatAction(action)} skipped` });
    // Update receipt: dry run completed.
    if (activeReceiptId) {
      runReceipts.updateRunReceipt(activeReceiptId, {
        result: 'dry_run_completed',
        endedAt: new Date().toISOString(),
        notes: 'Test Mode - no power action executed'
      });
      activeReceiptId = null;
    }
    refreshShellSurfaces();
    return { success: true, dryRun: true };
  }

  // No PC action never reaches the dispatcher, whatever path called this.
  if (action === 'none') return finishWithoutPowerAction(action, receiptId);

  if (DESKTOP_UX_PROOF) {
    realPowerActionLog.push({
      at: Date.now(),
      action,
      forceShutdown,
      muteSystem
    });
  }

  if (QA_POWER_LOCK) {
    emitTimerUpdate('dryrun', { action, message: `QA power lock: ${formatAction(action)} blocked` });
    if (activeReceiptId) {
      runReceipts.updateRunReceipt(activeReceiptId, {
        result: 'blocked',
        endedAt: new Date().toISOString(),
        notes: 'QA power lock - no power action executed'
      });
      activeReceiptId = null;
    }
    refreshShellSurfaces();
    return { success: false, blocked: true, error: 'QA power lock' };
  }

  // Capture ownership before the asynchronous child events: a subsequent run
  // must never receive this run's command evidence.
  const powerController = action === 'sleep' || action === 'hibernate' ? new globalThis.AbortController() : null;
  if (powerController) completionGuardController = powerController;
  if (activeReceiptId === receiptId) activeReceiptId = null;
  let asleep = false;
  try {
    // typeof: the power-path tests run this function alone in a sandbox.
    if (typeof holdStayAsleepBeforeSuspend === 'function') await holdStayAsleepBeforeSuspend(action);
    const outcome = await dispatchPowerAction({ action, forceShutdown, signal: options.signal || powerController?.signal,
    onDiagnostic: detail => writeStartupLog('Power proof unavailable', detail),
    onEvidence: event => {
      if (event.state === 'action_requested') powerRequested = true;
      const receipt = receiptId ? runReceipts.recordActionEvent(receiptId, event) : null;
      writeStartupLog('Power command evidence', { receiptId, ...event, proofSaved: receipt?.persistence?.saved === true });
      const messages = {
        action_requested: `${formatAction(action)} requested; Windows outcome unverified.`,
        command_spawned: `${formatAction(action)} command started; Windows outcome unverified.`,
        command_returned_success: event.api === 'SetSuspendState'
          ? `Windows accepted the ${formatAction(action)} API request; physical power state unverified.`
          : `${formatAction(action)} command returned code 0; Windows outcome unverified.`,
        command_returned_failure: event.api === 'SetSuspendState'
          ? `${formatAction(action)} API request failed (Windows error ${event.errorCode}); power state unverified.`
          : `${formatAction(action)} command returned code ${event.exitCode}; Windows outcome unverified.`,
        spawn_failed: `${formatAction(action)} command could not start (${event.errorCode}).`,
        outcome_unverified: `${formatAction(action)} outcome unknown; inspect the receipt for the last observed event.`,
        cancelled: 'Power request cancelled before dispatch.',
        blocked: `${formatAction(action)} blocked (${event.reason || 'unavailable'}${event.errorCode ? `; Windows error ${event.errorCode}` : ''}); no native power request was made.`
      };
      const proofSaved = receipt?.persistence?.saved === true;
      emitTimerUpdate('action-status', { receiptId, actionStatus: event.state, proofSaved,
        message: (messages[event.state] || 'Windows outcome unverified.') + (proofSaved ? '' : ' Receipt save unavailable.') });
      if (event.state === 'blocked' || event.state === 'spawn_failed' || event.state === 'command_returned_failure') {
        showNativeNotification('Lights Out', messages[event.state]);
      }
    }
  });
    asleep = outcome?.success === true;
    return outcome;
  } finally {
    powerRequested = false;
    // A sleep that was cancelled, blocked or failed leaves nothing held.
    if (powerController && !asleep && typeof releaseStayAsleep === 'function') releaseStayAsleep('no-suspend');
    if (powerController && completionGuardController === powerController) completionGuardController = null;
    refreshShellSurfaces();
  }
}

// The Run entry is written with these args, and Windows' openAtLogin only
// matches an entry whose args are the same, so read it back with them too
// (without them a correctly written entry reads as off and the next Settings
// Save deletes it).
const LOGIN_ITEM_ARGS = Object.freeze(['--minimized', '--no-auto-start']);

function getLoginSettings() {
  const loginSettings = app.getLoginItemSettings({ path: process.execPath, args: [...LOGIN_ITEM_ARGS] });
  return {
    runAtLogin: Boolean(loginSettings.openAtLogin),
    startupBehavior: 'Starts minimized and idle'
  };
}

function setRunAtLogin(enabled) {
  // Every packaged copy writes the same per-user Run value name
  // ('electron.app.Lights Out'), whatever exe it points at. An isolated QA,
  // proof or installer-verification launch must never add or delete the
  // owner's login item, so it only reports the current state.
  if (QA_POWER_LOCK || (typeof INSTALLER_QA_MODE === 'boolean' ? INSTALLER_QA_MODE : process.env.LIGHTS_OUT_INSTALLER_QA === '1')) return getLoginSettings();
  app.setLoginItemSettings({
    openAtLogin: Boolean(enabled),
    openAsHidden: false,
    args: [...LOGIN_ITEM_ARGS]
  });
  return getLoginSettings();
}

ipcMain.handle('start-timer', async (event, options, legacyAction) => {
  const invokedAt = Date.now();
  const result = await startTimer(options, legacyAction);
  if (DESKTOP_UX_PROOF) {
    startInvocationLog.push({
      at: invokedAt,
      options: JSON.parse(JSON.stringify(options || null)),
      legacyAction: legacyAction || null,
      result: JSON.parse(JSON.stringify(result || null)),
      senderId: event.sender.id
    });
  }
  return result;
});
ipcMain.handle('get-start-invocations', async () => (DESKTOP_UX_PROOF ? startInvocationLog.slice() : []));
ipcMain.handle('clear-start-invocations', async () => { if (DESKTOP_UX_PROOF) startInvocationLog.length = 0; return true; });
ipcMain.handle('get-real-power-actions', async () => (DESKTOP_UX_PROOF ? realPowerActionLog.slice() : []));
ipcMain.handle('cancel-timer', async () => cancelTimer());

// "After this video" (afterMedia.js): wait for the media playing now to stop,
// then start a short ordinary timer with the Timer page's ending and Test
// Mode. Primary window only. QA and proof launches never read real media.
const waitForReader = waitFor.createReader(media.executePS);
// While a wait is on, this PC must not fall asleep by itself half way through
// the download. The screen may still turn off. Let go when the wait ends.
let waitAwakeId = null;
let waitAwakeTimer = null;
function holdAwakeForWait(on, forSeconds = 0) {
  const { powerSaveBlocker } = require('electron');
  clearTimeout(waitAwakeTimer);
  if (on && waitAwakeId === null) waitAwakeId = powerSaveBlocker.start('prevent-app-suspension');
  if (on && forSeconds > 0) { waitAwakeTimer = setTimeout(() => holdAwakeForWait(false), forSeconds * 1000); waitAwakeTimer.unref?.(); }
  if (!on && waitAwakeId !== null) { try { powerSaveBlocker.stop(waitAwakeId); } catch { /* already gone */ } waitAwakeId = null; }
}
const afterMediaWatcher = afterMedia.createWatcher({
  readState: (kind, target) => (QA_POWER_LOCK || INSTALLER_QA_MODE || process.platform !== 'win32'
    ? Promise.resolve({ status: 'unknown', appId: '' }) : kind === 'video' ? media.readMediaSessionState() : waitForReader.state(kind, target)),
  onStop: async ({ options, graceSeconds, kind, label }) => {
    const ended = kind === 'download' ? 'Your download finished' : kind === 'app' ? `${label || 'The app'} closed` : 'Your video ended';
    // Nobody is at the keyboard, so Windows' own idle sleep must not beat the timer.
    holdAwakeForWait(true, graceSeconds + 60);
    if (isRunActive()) {
      showNativeNotification('Lights Out', `${ended}, but a run was already active. Nothing new was started.`);
      return;
    }
    const result = await startTimer({ ...options, durationSeconds: graceSeconds, origin: 'this-pc', startOrigin: 'after-media' });
    if (result && result.success) showNativeNotification('Lights Out', `${ended}. The timer is running: ${Math.round(graceSeconds / 60)} min.`);
    else showNativeNotification('Lights Out', `${ended}, but the timer could not start.`);
  },
  onExpire: was => showNativeNotification('Lights Out', was.kind === 'video' ? 'Stopped waiting for your video after 4 hours. Nothing was started.' : `Stopped waiting for ${was.kind === 'download' ? 'your download' : was.label || 'the app'} after 12 hours. Nothing was started.`),
  onChange: status => {
    holdAwakeForWait(status.armed);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('after-media', status);
  }
});
ipcMain.handle('arm-after-media', async (event, request = {}) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WINDOW_REFUSED', message: 'Use the main Lights Out window.' };
  const r = request && typeof request === 'object' ? request : {};
  const kind = r.kind === undefined ? 'video' : r.kind;
  if (!waitFor.KINDS.includes(kind) || (kind === 'app' && !waitFor.validName(r.target))) return { success: false, code: 'INVALID_REQUEST', message: 'Choose what to wait for.' };
  // Waiting for a download or an app is free; only the video is Pro.
  if (kind === 'video' && !proOn()) return proRefusal('afterMedia');
  if (isRunActive()) return { success: false, code: 'RUN_ACTIVE', message: 'A Lights Out run is already active. Stop it first.' };
  const options = {
    action: typeof r.action === 'string' ? r.action : undefined,
    dryRun: r.dryRun === true,
    forceShutdown: r.forceShutdown === true,
    muteSystem: r.muteSystem === true,
    gracePeriod: r.gracePeriod,
    profileId: typeof r.profileId === 'string' ? r.profileId : null
  };
  return afterMediaWatcher.arm({ options, kind, target: kind === 'app' ? r.target : '', label: kind === 'app' && waitFor.validName(r.label) ? r.label : '', graceSeconds: Number(r.graceSeconds) || afterMedia.DEFAULT_GRACE_SECONDS });
});
ipcMain.handle('cancel-after-media', async (event) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WINDOW_REFUSED' };
  return afterMediaWatcher.cancel();
});
ipcMain.handle('get-after-media', async () => afterMediaWatcher.status());
ipcMain.handle('wait-for-apps', async (event) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WINDOW_REFUSED' };
  const apps = QA_POWER_LOCK || INSTALLER_QA_MODE || process.platform !== 'win32' ? null : await waitForReader.choices();
  return apps ? { success: true, apps } : { success: false, message: 'Lights Out could not list the open apps.' };
});
function pollAfterMedia() {
  if (afterMediaWatcher.isArmed()) afterMediaWatcher.poll().catch(() => {});
}
ipcMain.handle('pause-timer', async () => pauseTimer());
ipcMain.handle('resume-timer', async () => resumeTimer());
ipcMain.handle('snooze-timer', async (event, seconds, reason) => snoozeTimer(seconds, reason));

let systemInfoCache = null;
let systemInfoCachedAt = 0;
const SYSTEM_INFO_TTL_MS = 15000;

let suspendCapsCache = null;
let suspendCapsCachedAt = 0;
let suspendCapsRefresh = null;
const SUSPEND_CAPS_TTL_MS = 15000;

function refreshSuspendCapabilities({ force = false } = {}) {
  if (!force && suspendCapsCache?.known && Date.now() - suspendCapsCachedAt < SUSPEND_CAPS_TTL_MS) {
    return Promise.resolve(suspendCapsCache);
  }
  if (suspendCapsRefresh) return suspendCapsRefresh;
  suspendCapsRefresh = (async () => {
    const result = await probeSuspendCapabilities();
    if (result?.known) {
      suspendCapsCache = result;
      suspendCapsCachedAt = Date.now();
    } else {
      suspendCapsCache = null;
      suspendCapsCachedAt = 0;
    }
    return result;
  })().finally(() => { suspendCapsRefresh = null; });
  return suspendCapsRefresh;
}

ipcMain.handle('get-system-info', () => refreshSystemInfo());
ipcMain.handle('get-suspend-capabilities', (event, options) =>
  refreshSuspendCapabilities(options && typeof options === 'object' ? { force: options.force === true } : {})
);

ipcMain.on('set-window-opacity', (event, value) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const v = Math.max(0.5, Math.min(1, Number(value) || 1));
  mainWindow.setOpacity(v);
});

ipcMain.handle('get-app-settings', async () => ({
  ...getLoginSettings(),
  app: settingsStore.getSection('app'),
  customization: settingsStore.getSection('customization'),
  lastLight: settingsStore.getSection('lastLight'),
  calendar: settingsStore.getSection('calendar'),
  recoverableTimer: getRecoverableTimer(),
  startupNotice
}));
ipcMain.on('startup-notice-seen', () => { startupNotice = null; });
ipcMain.handle('save-app-settings', async (event, settings = {}) => {
  if (typeof settings.runAtLogin === 'boolean') setRunAtLogin(settings.runAtLogin);
  if (settings.app) {
    // User-initiated: a failed write (Test Mode, Force) must reject so the UI
    // says so, instead of silently reverting at the next launch.
    settingsStore.updateSection('app', settings.app, { requireSave: true });
    if (Object.prototype.hasOwnProperty.call(settings.app, 'autoUpdateCheck')) applyAutoUpdateCheck();
    if (Object.prototype.hasOwnProperty.call(settings.app, 'globalWindowShortcuts')) applyGlobalShortcuts();
    // A Test Mode toggle reaches the tray and the desktop widget immediately.
    updateTrayText();
    refreshTrayMenu();
    updateWidget();
  }
  if (settings.customization) settingsStore.updateSection('customization', settings.customization);
  if (settings.lastLight) settingsStore.updateSection('lastLight', settings.lastLight);
  if (settings.calendar && typeof settings.calendar === 'object') {
    // Light rules and their switch change only through their own checked calls.
    const { lightRules: _rules, runLightRules: _run, hueBridgeRules: _bridge, ...calendarPatch } = settings.calendar;
    if (Object.prototype.hasOwnProperty.call(calendarPatch, 'importedEvents')) calendarPatch.importedEvents = calProviders.sanitizeImportedEvents(calendarPatch.importedEvents);
    settingsStore.updateSection('calendar', calendarPatch);
  }
  if (settings.wifiGuard && typeof settings.wifiGuard === 'object') {
    // Wi-Fi timers and their switch change only through their own checked calls.
    const { timers: _timers, runTimers: _runTimers, ...wifiPatch } = settings.wifiGuard;
    settingsStore.updateSection('wifiGuard', capabilityTruth.sanitizeWifiGuard(wifiPatch));
  }
  if (settings.contentBlocker) settingsStore.updateSection('contentBlocker', mergedContentBlockerSettings(settings.contentBlocker));
  if (settings.accountability) settingsStore.updateSection('accountability', capabilityTruth.sanitizeAccountability(settings.accountability));
  return {
    ...getLoginSettings(),
    app: settingsStore.getSection('app'),
    customization: settingsStore.getSection('customization'),
    lastLight: settingsStore.getSection('lastLight'),
    calendar: settingsStore.getSection('calendar'),
    wifiGuard: { ...settingsStore.getSection('wifiGuard'), blockingAvailable: wifiLifecycle.blockingAvailable },
    contentBlocker: settingsStore.getSection('contentBlocker'),
    accountability: settingsStore.getSection('accountability')
  };
});
ipcMain.handle('discard-recoverable-timer', async () => {
  // Finalize the abandoned receipt honestly instead of leaving it stuck at
  // result:'running' forever once the user has explicitly said not to
  // resume it.
  const snapshot = settingsStore.getActiveTimer();
  if (snapshot && snapshot.receiptId) {
    const receipt = runReceipts.getReceiptById(snapshot.receiptId);
    if (receipt && receipt.result === 'running') {
      const now = new Date().toISOString();
      runReceipts.updateRunReceipt(snapshot.receiptId, {
        result: 'interrupted',
        endedAt: now,
        reconciliationReason: 'discarded-by-user',
        reconciledAt: now
      });
    }
  }
  settingsStore.setActiveTimer(null);
  return { success: true };
});
ipcMain.handle('get-streaks', async () => {
  try { return streaks.getSummary(); } catch { return { streak: 0, bestStreak: 0, totalNights: 0, achievements: [], weekAvg: '--:--', weekOnTime: 0, weekDays: [] }; }
});
ipcMain.handle('get-achievements-catalog', async () => {
  try { return streaks.getAchievementCatalog(); } catch { return []; }
});
// The Routine report plus the weekly recap (missed runs, light schedules,
// snoozes, Still here? pauses), from receipts and the routine ledger.
function buildWeeklyReport(receipts) {
  let entries = [];
  try { entries = routineLedger.list(); } catch { /* recap still counts receipts */ }
  return streaks.getWeeklyReport({
    receipts,
    recap: win => weeklyRecap.summarize({ receipts, entries, ...win }),
    recapLines: weeklyRecap.recapLines
  });
}

// Opt-in (app.weeklyRecapNotify): one native notification a week, Sunday
// from 10:00, with the week's headline. Checked with the bedtime reminder's
// half-hourly cadence; never in QA or installer-verification launches.
let weeklyRecapInterval = null;
function localDayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function startWeeklyRecapChecks() {
  if (weeklyRecapInterval) clearInterval(weeklyRecapInterval);
  weeklyRecapInterval = setInterval(() => checkWeeklyRecapNotification(), 30 * 60 * 1000);
  setTimeout(() => checkWeeklyRecapNotification(), 60 * 1000);
}
function checkWeeklyRecapNotification(now = new Date()) {
  try {
    if (QA_POWER_LOCK || INSTALLER_QA_MODE) return;
    const appSettings = settingsStore.getSection('app') || {};
    const today = localDayKey(now);
    if (!weeklyRecap.notificationDue({ enabled: appSettings.weeklyRecapNotify === true, now, today,
      lastSentDay: appSettings.weeklyRecapLastSent || null })) return;
    let receipts = [];
    try { receipts = runReceipts.getAllReceiptsForExport(); } catch { /* counts what it can */ }
    const report = buildWeeklyReport(receipts);
    if (!report) return;
    settingsStore.updateSection('app', { weeklyRecapLastSent: today });
    showNativeNotification('Your week in Lights Out', weeklyRecap.headline(report, report.recap));
  } catch (error) {
    writeStartupLog('Weekly recap notification failed', { message: error && error.message });
  }
}

ipcMain.handle('get-weekly-report', async () => {
  // Receipts let the report acknowledge Test Mode runs that never count.
  try {
    let receipts = [];
    try { receipts = runReceipts.getAllReceiptsForExport(); } catch { /* report still works without them */ }
    return buildWeeklyReport(receipts);
  } catch { return null; }
});
ipcMain.handle('get-sleep-score', async () => {
  try { return streaks.getSleepScore(); } catch { return { score: null, label: 'Error', breakdown: {} }; }
});
ipcMain.handle('get-streaks-history', async () => {
  try { return streaks.getHistory30(); } catch { return []; }
});
ipcMain.handle('get-streaks-trend', async (event, granularity) => {
  try { return streaks.getTrend(granularity); } catch { return []; }
});
ipcMain.handle('add-custom-sequence', async (event, seq) => {
  const entry = lastLight.addCustomSequence(seq);
  if (entry) {
    const ll = settingsStore.getSection('lastLight') || {};
    ll.customSequences = lastLight.getCustomSequences();
    settingsStore.updateSection('lastLight', ll);
  }
  return entry;
});
ipcMain.handle('remove-custom-sequence', async (event, id) => {
  lastLight.removeCustomSequence(id);
  const ll = settingsStore.getSection('lastLight') || {};
  ll.customSequences = lastLight.getCustomSequences();
  settingsStore.updateSection('lastLight', ll);
  return { success: true };
});
ipcMain.handle('get-open-browsers', async () => {
  try { return await getOpenBrowsers(); } catch { return []; }
});

// Wake-up alarm IPC
// First Light owns one per-user scheduled task (LightsOut_FirstLight), like
// the autopilot watchdog and the login item. QA, proof and installer
// verification launches never create, replace or delete it: it belongs to
// the owner's real installation.
const FIRST_LIGHT_QA_REFUSAL = Object.freeze({ success: false, code: 'QA_LAUNCH', error: 'First Light is not changed from a QA launch.' });
function firstLightHostIsolated() {
  return QA_POWER_LOCK || INSTALLER_QA_MODE;
}
ipcMain.handle('schedule-wake-alarm', async (event, alarmTime) => {
  if (firstLightHostIsolated()) return { ...FIRST_LIGHT_QA_REFUSAL };
  const appExePath = process.execPath;
  // An alarm set while wake timers are still held would never fire.
  releaseStayAsleep('alarm-set');
  return alarm.scheduleWakeAlarm(alarmTime, appExePath, app.getPath('userData'));
});
ipcMain.handle('remove-wake-alarm', async () => {
  if (firstLightHostIsolated()) return { ...FIRST_LIGHT_QA_REFUSAL };
  return alarm.removeWakeAlarm();
});
ipcMain.handle('get-wake-alarm-status', async () => {
  return alarm.getWakeAlarmStatus();
});

// Auto-update checker. Settings › App & Pro can turn the automatic
// check (launch + every 4 hours) off; Check for updates still works then.
let withdrawnNoticeShown = false;
function onUpdateFound(result) {
  if (result.currentWithdrawn && !withdrawnNoticeShown) {
    withdrawnNoticeShown = true;
    showNativeNotification('Lights Out', `This version (v${result.currentVersion}) was withdrawn. Open About to see what to do.`);
  }
  if (!result.available && !result.currentWithdrawn) return;
  if (result.available) showNativeNotification('Lights Out Update', `v${result.latestVersion} available. Click to download.`);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-available', result);
  }
}
let autoUpdateCheckRunning = false;
function applyAutoUpdateCheck() {
  const wanted = settingsStore.getSection('app').autoUpdateCheck !== false;
  if (wanted && !autoUpdateCheckRunning) {
    updater.startPeriodicCheck(onUpdateFound);
    autoUpdateCheckRunning = true;
  } else if (!wanted && autoUpdateCheckRunning) {
    updater.stopPeriodicCheck();
    autoUpdateCheckRunning = false;
  }
}
ipcMain.handle('check-for-update', async () => {
  return updater.checkForUpdate();
});
ipcMain.handle('get-update-status', async () => {
  return updater.getLastCheckResult();
});
// Saves the verified installer or ZIP to Downloads and selects it in Explorer.
// Lights Out never opens or runs what it downloads; the user does.
ipcMain.handle('download-verified-update', async () => {
  const result = await updater.downloadVerifiedUpdate(app.getPath('downloads'));
  if (result.success && result.filePath) shell.showItemInFolder(result.filePath);
  return result;
});

// App version. Single source of truth is electron/package.json (via updater.currentVersion)
// so the UI never carries a second, driftable copy of the version string.
ipcMain.handle('get-app-version', async () => updater.currentVersion);

// Bug reports without tracking: build an allow-listed diagnostics block and put
// it on the clipboard. Nothing is sent; the user pastes it into an issue.
ipcMain.handle('copy-diagnostics', async () => {
  try {
    const receipt = runReceipts.getLatestReceipt();
    const text = diagnostics.buildDiagnostics({
      appVersion: updater.currentVersion,
      versions: process.versions,
      platform: process.platform,
      osRelease: os.release(),
      arch: process.arch,
      locale: app.getLocale(),
      packaged: app.isPackaged,
      settings: {
        app: settingsStore.getSection('app'),
        smartLights: settingsStore.getSection('smartLights'),
        wifiGuard: settingsStore.getSection('wifiGuard'),
        remoteControl: settingsStore.getSection('remoteControl'),
        contentBlocker: settingsStore.getSection('contentBlocker'),
        accountability: settingsStore.getSection('accountability'),
        lastLight: settingsStore.getSection('lastLight')
      },
      lastRun: receipt ? { outcome: receipt.result, action: receipt.action, testMode: receipt.dryRun === true, code: receipt.errorCode || receipt.code, endedAt: receipt.endedAt } : null
    });
    clipboard.writeText(text);
    return { success: true, text };
  } catch (error) {
    return { success: false, code: 'DIAGNOSTICS_FAILED', message: error?.message || String(error) };
  }
});

// Every Copy button. The pages are denied all web permissions, and that
// includes navigator.clipboard, so a copy goes through here. Write only: no
// page can read the clipboard. It rejects, so a button never says Copied
// when nothing was.
ipcMain.handle('copy-text', async (event, text) => {
  if (!fromPrimaryWindow(event) || typeof text !== 'string' || !text || text.length > 2000000) throw new Error('Nothing was copied.');
  clipboard.writeText(text);
  return { success: true };
});

// Opens the fixed bug-report form on GitHub; no data rides in the URL.
ipcMain.on('open-bug-report', () => {
  shell.openExternal(diagnostics.NEW_ISSUE_URL);
});

// Data export/import
ipcMain.handle('export-all-data', async () => {
  try {
    // The backup is a plaintext file in Downloads: credentials, the pairing
    // token and any in-flight timer are left out (settingsStore.exportSnapshot).
    const snapshot = settingsStore.exportSnapshot();
    const data = {
      version: updater.currentVersion,
      exportedAt: new Date().toISOString(),
      credentialsIncluded: false,
      settings: snapshot.settings,
      streaks: streaks.exportData(),
      profiles: profiles.getAll()
    };
    return { success: true, data, redactedCredentials: snapshot.redactedCredentials };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
// After an import, the main-process caches follow the imported settings at
// once, so a Save before restart cannot write the old values back. This never
// starts a timer or the phone listener (importableRemoteControl restores only
// the port), and each step is best-effort so one failure does not undo the
// import that already landed.
function rehydrateAfterImport() {
  const steps = [
    () => smartLights.loadConfig(settingsStore.getSection('smartLights')),
    () => lastLight.loadCustomSequences((settingsStore.getSection('lastLight') || {}).customSequences || []),
    () => {
      const a = settingsStore.getSection('app') || {};
      bedtimeReminder.setMinutesBefore(a.bedtimeReminderEnabled === false ? 0 : (a.bedtimeReminderMinutes || 15));
      idleDetection.setThreshold(a.idleDetectionEnabled === false ? 0 : (a.idleThresholdSeconds || 300));
    },
    // schedule() itself cancels when autopilot is off.
    () => autopilot.schedule(startTimer, mainWindow),
    () => checkContentBlockerSchedules(),
    () => { updateTrayText(); refreshTrayMenu(); updateWidget(); }
  ];
  for (const step of steps) {
    try { step(); } catch (error) { writeStartupLog('Import rehydrate step failed', { message: error?.message || String(error) }); }
  }
}

function rollbackImportChanges({ settingsChanged = false, priorSettingsSnapshot = null, persistedSettingsSections = [], priorSettings = {}, profilesChanged = false, priorProfiles = null, stageLabel, message }) {
  const stillPersisted = [];
  if (profilesChanged && priorProfiles !== null) {
    const restoredProfiles = profiles.import(JSON.stringify(priorProfiles));
    if (!restoredProfiles || !restoredProfiles.success) {
      stillPersisted.push('modes');
    }
  }
  if (settingsChanged) {
    if (priorSettingsSnapshot && typeof settingsStore.restoreRollbackSnapshot === 'function') {
      try {
        settingsStore.restoreRollbackSnapshot(priorSettingsSnapshot, { requireSave: true });
      } catch {
        stillPersisted.push('settings');
      }
    } else {
      for (const section of [...persistedSettingsSections].reverse()) {
        try {
          settingsStore.updateSection(section, priorSettings[section], { requireSave: true });
        } catch {
          stillPersisted.push(`settings.${section}`);
        }
      }
    }
  }
  rehydrateAfterImport();
  if (stillPersisted.length > 0) {
    return {
      success: false,
      partialPersist: true,
      rehydrated: true,
      persisted: stillPersisted,
      error: `${stageLabel} (${message}). Note: earlier changes to ${stillPersisted.join(', ')} could not be rolled back.`
    };
  }
  return {
    success: false,
    rolledBack: true,
    rehydrated: true,
    persisted: [],
    error: `${stageLabel}: ${message}`
  };
}

ipcMain.handle('import-all-data', async (event, jsonData, options = {}) => {
  const priorSettingsSnapshot = typeof settingsStore.captureRollbackSnapshot === 'function'
    ? settingsStore.captureRollbackSnapshot()
    : null;
  const persistedSettingsSections = [];
  const priorSettings = {};
  let settingsChanged = false;
  let priorProfiles = null;
  let profilesChanged = false;
  const rollbackOpts = (stageLabel, message) => ({
    settingsChanged,
    priorSettingsSnapshot,
    persistedSettingsSections,
    priorSettings,
    profilesChanged,
    priorProfiles,
    stageLabel,
    message
  });
  try {
    const parsed = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
    if (!parsed || typeof parsed !== 'object') return { success: false, error: 'Invalid data format' };
    const mergeProfiles = Boolean(options && options.mergeProfiles === true);
    if (parsed.settings) {
      const ALLOWED_SECTIONS = new Set([
        'window', 'app', 'calendar', 'smartLights', 'customization', 'lastLight',
        'wifiGuard', 'contentBlocker', 'accountability', 'remoteControl', 'ritual', 'lightScenes'
      ]);
      for (const [section, raw] of Object.entries(parsed.settings)) {
        // A backup never restores an in-flight timer: resuming a stale run
        // from a file would be a start the user did not ask for.
        if (section === 'activeTimer' || raw === undefined || !ALLOWED_SECTIONS.has(section)) continue;
        // Credentials and the pairing token never come from a file; fields
        // the backup omits keep this PC's current values.
        const value = settingsStore.importableSection(section, raw);
        priorSettings[section] = settingsStore.getSection(section);
        // Credential-bearing destinations go through the same sanitizers as
        // the save paths, applied to the merged result so a redacted backup
        // cannot disable a configured provider.
        try {
          if (section === 'wifiGuard') {
            // Imported Wi-Fi timers come in checked, with Run Wi-Fi timers off.
            const timerImport = { runTimers: false };
            if (Object.prototype.hasOwnProperty.call(value, 'timers')) timerImport.timers = wifiTimers.validateTimers(value.timers).timers;
            settingsStore.updateSection(section, capabilityTruth.sanitizeWifiGuard({ ...settingsStore.getSection(section), ...value, ...timerImport }), { requireSave: true });
          } else if (section === 'accountability') {
            settingsStore.updateSection(section, capabilityTruth.sanitizeAccountability({ ...settingsStore.getSection(section), ...value }), { requireSave: true });
          } else {
            settingsStore.updateSection(section, value, { requireSave: true });
          }
          persistedSettingsSections.push(section);
          settingsChanged = true;
        } catch (err) {
          return rollbackImportChanges(rollbackOpts('Failed to save imported settings', err?.message || String(err)));
        }
      }
    }
    if (parsed.profiles && Array.isArray(parsed.profiles)) {
      priorProfiles = profiles.getAll();
      const importedProfiles = profiles.import(JSON.stringify(parsed.profiles), mergeProfiles ? { merge: true } : undefined);
      if (!importedProfiles.success) {
        return rollbackImportChanges(rollbackOpts('Failed to save imported modes', importedProfiles.error || 'Unknown error'));
      }
      profilesChanged = true;
      const beforeSelected = (settingsStore.getSection('app') || {}).lastSelectedProfileId ?? null;
      const remapped = settingsStore.remapProfileReferences(profiles.getIdMigrations());
      const afterSelected = profileIdentity.reconcilePersistedSelection(settingsStore, profiles);
      if (remapped > 0 || afterSelected !== beforeSelected) settingsChanged = true;
    }
    if (parsed.streaks && typeof parsed.streaks === 'object') streaks.replaceAll(parsed.streaks);
    if (parsed.streaks && typeof parsed.streaks === 'object' && typeof streaks.lastSaveSucceeded === 'function' && !streaks.lastSaveSucceeded()) {
      return rollbackImportChanges(rollbackOpts('Failed to save imported streaks', 'Could not write streaks.json'));
    }
    rehydrateAfterImport();
    return { success: true };
  } catch (err) {
    return rollbackImportChanges(rollbackOpts('Import failed', err?.message || String(err)));
  }
});

// Calendar providers
ipcMain.handle('get-calendar-providers', async () => {
  return calProviders.getProviders();
});
ipcMain.handle('fetch-calendar-events', async (event, withinDays) => {
  try {
    const calConfig = settingsStore.getSection('calendar') || {};
    // recordStatus: this renderer-initiated fetch records whether each feed
    // answered (getLastFetchStatus); the 1-day background fetches never do.
    const events = await calProviders.fetchAllEvents(calConfig, new Date(), withinDays || 14, { recordStatus: true });
    return events.map(e => ({
      uid: e.uid,
      summary: e.summary,
      start: e.start.toISOString(),
      end: e.end?.toISOString() || null,
      location: e.location || '',
      source: e.source,
      // The same ending and Test Mode checkCalendarAutoStart would use: a
      // rule's own (its Test Mode, its saved routine's), or an imported
      // calendar's choice (calProviders.importedEventPolicy). The global
      // Test Mode is added by the page.
      ...calendarEventTruth(e, calConfig),
      // The same rule checkCalendarAutoStart applies, so Schedule can say
      // "Will auto-start" vs "Listed only" from main's own logic.
      autoStartEligible: e.source === 'builtin' || calProviders.importedEventPolicy(calConfig, e.source).mode !== 'list' && isBedtimeEvent(e) && calProviders.eventTimeIsTrusted(e)
    }));
  } catch (err) {
    return [];
  }
});
function calendarEventTruth(e, calConfig) {
  if (e.source !== 'builtin') {
    const policy = calProviders.importedEventPolicy(calConfig, e.source);
    return { action: policy.action, testMode: policy.mode === 'test', importMode: policy.mode, startOffsetMinutes: policy.offsetMinutes };
  }
  // A rule's saved routine too, so the hero's manual Start runs as that
  // routine (or refuses a removed one), like Auto-start.
  const profile = e.profileId ? profiles.getById(e.profileId) : null;
  return { action: e.action || calConfig.builtin?.action || 'shutdown', testMode: Boolean(e.testMode || profile?.dryRun), profileId: e.profileId || null };
}
// UI-R3 Fire 09: additive, read-only, argument-free. Per configured provider,
// whether the last Schedule fetch reached it ({ ok, at } or { ok:false, reason,
// at }); the reason is a fixed category, never error text, a URL or a token.
ipcMain.handle('get-calendar-fetch-status', () => calProviders.getLastFetchStatus());

// Calendar sign-in (calendarSignIn.js): Google and Outlook with OAuth PKCE in
// the person's own browser, a loopback redirect, and the refresh token kept
// only in this PC's protected storage (calendar-sign-in.json, encrypted by
// safeStorage). Client IDs come from oauth-clients.json beside the app.
// QA, proof and installer launches never open a browser or a sign-in.
let calendarSignInInstance = null;
function calendarSignInService() {
  if (calendarSignInInstance) return calendarSignInInstance;
  let clients = {};
  for (const file of [path.join(__dirname, 'oauth-clients.json'), path.join(app.getPath('userData'), 'oauth-clients.json')]) {
    try { clients = { ...clients, ...calendarSignIn.cleanClients(JSON.parse(fs.readFileSync(file, 'utf8'))) }; } catch { /* absent or not valid */ }
  }
  const { safeStorage } = require('electron');
  calendarSignInInstance = calendarSignIn.createSignIn({
    clients,
    store: calendarSignIn.createTokenStore({ filePath: () => path.join(app.getPath('userData'), 'calendar-sign-in.json'), safeStorage }),
    openExternal: url => shell.openExternal(url)
  });
  return calendarSignInInstance;
}
const SIGN_IN_PROVIDERS = ['google', 'outlook'];
ipcMain.handle('calendar-sign-in-status', async (event) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  const service = calendarSignInService();
  return { success: true, providers: Object.fromEntries(SIGN_IN_PROVIDERS.map(id => [id, service.status(id)])) };
});
ipcMain.handle('calendar-sign-in', async (event, provider) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  if (!SIGN_IN_PROVIDERS.includes(provider)) return { success: false, code: 'UNKNOWN_PROVIDER', message: 'Unknown calendar.' };
  if (QA_POWER_LOCK || INSTALLER_QA_MODE) return { success: false, code: 'QA_LAUNCH', message: 'A QA launch never opens a sign-in.' };
  const result = await calendarSignInService().signIn(provider);
  if (mainWindow && !mainWindow.isDestroyed()) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  writeStartupLog('Calendar sign-in', { provider, success: result.success, code: result.code });
  return result;
});
ipcMain.handle('calendar-sign-in-cancel', async (event, provider) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  if (SIGN_IN_PROVIDERS.includes(provider)) calendarSignInService().cancel(provider);
  return { success: true };
});
ipcMain.handle('calendar-sign-out', async (event, provider) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  if (!SIGN_IN_PROVIDERS.includes(provider)) return { success: false, code: 'UNKNOWN_PROVIDER' };
  return calendarSignInService().signOut(provider);
});
ipcMain.handle('save-calendar-settings', async (event, calSettings) => {
  const patch = { ...calSettings };
  // Light rules and their switch change only through their own checked calls.
  delete patch.lightRules;
  delete patch.runLightRules;
  delete patch.hueBridgeRules;
  delete patch.lightRuleSun;
  delete patch.sunLocation;
  delete patch.lightRuleFade;
  // An imported calendar's choice: known calendars and values only.
  if (Object.prototype.hasOwnProperty.call(patch, 'importedEvents')) patch.importedEvents = calProviders.sanitizeImportedEvents(patch.importedEvents);
  if (Array.isArray(calSettings?.builtin?.rules)) {
    patch.builtin = { ...calSettings.builtin, rules: calSettings.builtin.rules.map(rule => ({ ...rule, plan: routineModel.fromWindowsRule(rule) })) };
  }
  settingsStore.updateSection('calendar', patch, { requireSave: true });
  return { success: true };
});
ipcMain.handle('get-calendar-settings', async () => {
  let routineOutcomes = [];
  try { routineOutcomes = routineLedger.list(id => runReceipts.getReceiptById(id), key => runReceipts.getReceiptByOccurrence(key)).slice(0, 12); }
  catch { routineOutcomes = [{ name: 'Routine history', status: 'unavailable', reason: 'History could not be read; new calendar dispatch is blocked until storage is repaired.' }]; }
  return { ...settingsStore.getSection('calendar'), routineOutcomes };
});
ipcMain.handle('routine-file-list', () => routineFiles.list());
ipcMain.handle('handoff-action', (event, action, options) => {
  if (!releaseGates.HANDOFF_PAIRING) return { ok: false, error: releaseGates.HANDOFF_UNAVAILABLE_MESSAGE };
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return {ok:false,error:'Pairing controls are available only in the primary local app window.'};
  if (typeof action !== 'string' || action.length > 32 || !options || typeof options !== 'object' || Array.isArray(options) || JSON.stringify(options).length > 16384) return {ok:false,error:'Invalid pairing request.'};
  return handoffService.get().handle(action, options);
});
ipcMain.handle('routine-file-preview', (event, text) => routineFiles.preview(text));
ipcMain.handle('routine-file-import', (event, text, policy) => routineFiles.import(text, policy));
ipcMain.handle('routine-file-adopt', (event, options) => routineFiles.adopt(options));
ipcMain.handle('routine-file-start', (event, id) => startTimer(routineFiles.timerOptions(id)));
ipcMain.handle('routine-file-open', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { title: 'Open routine file', properties: ['openFile'], filters: [{ name: 'Routine JSON', extensions: ['json'] }] });
  if (result.canceled || result.filePaths.length !== 1) return { cancelled: true };
  const file = result.filePaths[0], info = fs.statSync(file);
  if (!info.isFile() || info.size > routineModel.interchange.maxBytes) throw Error('Choose a JSON routine file up to 256 KiB');
  const bytes = fs.readFileSync(file);
  if (bytes.length > routineModel.interchange.maxBytes) throw Error('Routine file grew beyond 256 KiB');
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw Error('Routine files must use UTF-8 text'); }
  routineFiles.preview(text); return { text };
});
ipcMain.handle('routine-file-export', async (event, selection) => {
  const text = JSON.stringify(routineFiles.export(selection), null, 2);
  const result = await dialog.showSaveDialog(mainWindow, { title: 'Export routine file', defaultPath: 'lights-out-routines.json', filters: [{ name: 'Routine JSON', extensions: ['json'] }] });
  if (result.canceled || !result.filePath) return { cancelled: true };
  if (!require('./durableJsonStore').writeTmpVerifyRename(result.filePath, text)) throw Error('Could not save the routine file');
  return { saved: true };
});
// Studio Store (docs/STORE_V1.md): custom clock and timer faces, timer
// presets, signed sharing and the catalog. Validated again in storeService;
// installing never starts a timer. The network is used only on Check for new.
require('./storeService').createStoreService({
  getUserDataPath: () => app.getPath('userData'),
  nativeImage,
  safeStorage: require('electron').safeStorage,
  profiles,
  settingsStore,
  fetch: (url, options) => require('electron').net.fetch(url, options)
}).register(ipcMain, { dialog, getWindow: () => mainWindow, clipboard });
// Light faces stay light: Studio faces redraw less on battery. Main only
// reports the power source; it reads nothing else and changes nothing.
ipcMain.handle('studio-power-state', () => ({ onBattery: Boolean(require('electron').powerMonitor.isOnBatteryPower()) }));
app.whenReady().then(() => {
  const { powerMonitor } = require('electron');
  const tell = onBattery => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('studio-power-changed', { onBattery }); };
  powerMonitor.on('on-battery', () => tell(true));
  powerMonitor.on('on-ac', () => tell(false));
});
// Clock Studio faces (v1 step 6). Every face that crosses this boundary is
// validated by clockFaces.js: a face is appearance only and can never reach
// timer, power, lights or settings code. Files are read only after a size
// check, and written only to a path the user picked in the save dialog.
const clockFaces = require('./clockFaces');
ipcMain.handle('clock-face-parse', (event, text) => {
  if (typeof text !== 'string') return { ok: false, error: 'NOT_TEXT' };
  return clockFaces.parseFaceText(text);
});
ipcMain.handle('clock-face-open', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { title: 'Open a clock face', properties: ['openFile'], filters: [{ name: 'Lights Out face', extensions: ['json'] }] });
  if (result.canceled || result.filePaths.length !== 1) return { ok: false, cancelled: true };
  const file = result.filePaths[0];
  const info = fs.statSync(file);
  if (!info.isFile() || info.size > clockFaces.MAX_IMPORT_BYTES) return { ok: false, error: 'TOO_LARGE' };
  const bytes = fs.readFileSync(file);
  if (bytes.length > clockFaces.MAX_IMPORT_BYTES) return { ok: false, error: 'TOO_LARGE' };
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return { ok: false, error: 'NOT_TEXT' }; }
  return clockFaces.parseFaceText(text);
});
ipcMain.handle('clock-face-export', async (event, face) => {
  const checked = clockFaces.validateFace(face);
  if (!checked.ok) return { ok: false, error: checked.error };
  const base = checked.face.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'clock-face';
  const result = await dialog.showSaveDialog(mainWindow, { title: 'Export clock face', defaultPath: `${base}.lightsout-face.json`, filters: [{ name: 'Lights Out face', extensions: ['json'] }] });
  if (result.canceled || !result.filePath) return { ok: false, cancelled: true };
  if (!require('./durableJsonStore').writeTmpVerifyRename(result.filePath, JSON.stringify(checked.face, null, 2))) return { ok: false, error: 'WRITE_FAILED' };
  return { ok: true };
});
ipcMain.handle('get-companion-status', async () => {
  return companion.getStatus();
});
ipcMain.handle('get-remote-control', async () => {
  return getRemoteControlState();
});
// Render the companion pairing URL as a scannable QR data URL so the phone can
// pair by camera instead of typing a long URL + token. Returns '' on failure
// (the URL + code are still shown as text as a fallback).
ipcMain.handle('generate-qr', async (e, text) => {
  const state = getRemoteControlState();
  if (!state.ready || typeof text !== 'string' || !text || text !== state.url) return '';
  try {
    const QRCode = require('qrcode');
    return await QRCode.toDataURL(text, {
      margin: 1,
      width: 220,
      color: { dark: '#0d0e11ff', light: '#ffffffff' }
    });
  } catch (err) {
    console.warn('QR generation failed:', err && err.message);
    return '';
  }
});
ipcMain.handle('set-remote-control-mode', async (e, mode) => {
  if (!['off', 'local', 'wifi'].includes(mode)) throw new Error('Invalid companion mode');
  const rc = settingsStore.getSection('remoteControl') || {};
  const patch = { mode, enabled: mode !== 'off' };
  // Generate a pairing token the first time remote control is turned on.
  if (mode !== 'off' && !rc.token) patch.token = remoteControl.generateToken();
  settingsStore.updateSection('remoteControl', patch);
  const state = await queueRemoteControlRestart();
  broadcastRemoteControlState();
  return state;
});
ipcMain.handle('regenerate-remote-token', async () => {
  const previous = settingsStore.getSection('remoteControl') || {};
  const previousToken = String(previous.token || '');
  await companion.revokeClients();
  settingsStore.updateSection('remoteControl', { token: remoteControl.generateToken() });
  if (previousToken) {
    try {
      const copied = clipboard.readText();
      if (copied.includes(previousToken) || copied.includes(remoteControl.derivePhoneKey(previousToken))) clipboard.clear();
    } catch { /* clipboard access is best effort */ }
  }
  const state = await queueRemoteControlRestart();
  broadcastRemoteControlState();
  return state;
});
ipcMain.handle('set-remote-control-port', async (e, requestedPort) => {
  const port = Number(requestedPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Port must be a whole number from 1024 to 65535');
  }
  settingsStore.updateSection('remoteControl', { port });
  const state = await queueRemoteControlRestart();
  broadcastRemoteControlState();
  return state;
});
ipcMain.handle('retry-remote-control', async () => {
  const state = await queueRemoteControlRestart();
  broadcastRemoteControlState();
  return state;
});
ipcMain.handle('get-family-peers', async () => {
  return family.getPeers();
});
// The pairing token travels with every family command, so a command is only
// ever sent to an address that announced itself on this network (and has not
// expired). Any other address is refused here, before anything is sent.
const UNKNOWN_FAMILY_PEER = Object.freeze({ success: false, error: 'unknown peer' });
ipcMain.handle('family-remote-start', async (e, ip, durationSeconds, action) => {
  if (!family.isKnownPeer(ip)) return { ...UNKNOWN_FAMILY_PEER };
  return family.remoteStart(ip, durationSeconds, action);
});
ipcMain.handle('family-remote-pause', async (e, ip) => {
  if (!family.isKnownPeer(ip)) return { ...UNKNOWN_FAMILY_PEER };
  return family.remotePause(ip);
});
ipcMain.handle('family-remote-resume', async (e, ip) => {
  if (!family.isKnownPeer(ip)) return { ...UNKNOWN_FAMILY_PEER };
  return family.remoteResume(ip);
});
ipcMain.handle('family-remote-cancel', async (e, ip) => {
  if (!family.isKnownPeer(ip)) return { ...UNKNOWN_FAMILY_PEER };
  return family.remoteCancel(ip);
});
ipcMain.handle('family-remote-snooze', async (e, ip, seconds) => {
  if (!family.isKnownPeer(ip)) return { ...UNKNOWN_FAMILY_PEER };
  return family.remoteSnooze(ip, seconds || 300);
});
ipcMain.handle('get-media-sessions', async () => {
  try { return await media.detectMediaSessions(); } catch { return []; }
});
// Startup half of the Wi-Fi Guard recovery record (see wifiRecoveryJournal).
async function recoverInterruptedWifiBlock() {
  const entry = wifiRecoveryJournal.read();
  if (!entry) return { recovered: false };
  // The adapter GUID is recorded before the adapter is disabled, so a record
  // without one means the disable never ran: nothing to restore.
  if (entry.provider === 'adapter' && !entry.adapterId) {
    wifiRecoveryJournal.clear();
    return { recovered: false };
  }
  wifiLifecycle.adopt(entry, settingsStore.getSection('wifiGuard') || {});
  writeStartupLog('Wi-Fi Guard block left by a previous session', { provider: entry.provider, retainedByChoice: entry.retainedByChoice, recordedAt: entry.recordedAt });
  if (entry.retainedByChoice) {
    showNativeNotification('Lights Out', 'Wi-Fi Guard is still blocking internet from your last session, as you chose. Turn it back on from the Wi-Fi page when you want it.');
    return { recovered: false, retained: true };
  }
  const result = await wifiLifecycle.restorePending();
  showNativeNotification('Lights Out', result.success
    ? 'Wi-Fi Guard restored internet that the previous session left blocked.'
    : 'Wi-Fi Guard could not restore internet left blocked by the previous session. Use the Wi-Fi page to turn it back on.');
  return { recovered: result.success };
}

ipcMain.handle('wifi-guard-scan', async () => {
  // A QA launch reads Windows' own list only; it sends nothing on the network.
  try { return await wifiGuard.scanDevices({ wake: !(QA_POWER_LOCK || INSTALLER_QA_MODE) }); } catch { return []; }
});
// This PC's gateway, to fill in the router address. Reads Windows only.
ipcMain.handle('wifi-guard-find-router', async () => {
  try { return { success: true, ip: await wifiGuard.findRouter() }; } catch { return { success: false, ip: '' }; }
});
ipcMain.handle('wifi-guard-block', async () => {
  const config = settingsStore.getSection('wifiGuard');
  if (!config || !config.enabled) return { success: false, error: 'WiFi Guard not enabled' };
  if (!timerState.running && activeReceiptId) return { success: false, error: 'A power action is being prepared. Restore internet or cancel that action first.' };
  windDownChanges.wifiSession = wifiLifecycle.begin({ dryRun: false });
  return wifiLifecycle.block(windDownChanges.wifiSession, config);
});
// What Wi-Fi Guard last confirmed, for a window that opened or reloaded later.
ipcMain.handle('wifi-guard-live', async () => ({ blocked: wifiBlockedNow, held: wifiBlockedNow || wifiLifecycle.hasPending() }));
ipcMain.handle('wifi-guard-unblock', async () => {
  const config = settingsStore.getSection('wifiGuard');
  if (!config) return { success: false };
  // Restored by hand during a run: it stays on for the rest of that run.
  if (isRunActive()) wifiLifecycle.leaveOn(windDownChanges.wifiSession);
  // Restore internet ends every Wi-Fi timer window now, too.
  const timers = wifiTimerEngine.held().length ? await wifiTimerEngine.restoreAll({ why: 'restored-by-user' }) : { success: true };
  if (wifiLifecycle.hasPending()) {
    const run = await wifiLifecycle.restorePending();
    return { ...run, success: run.success && timers.success };
  }
  if (!timers.success) return { success: false, error: 'A Wi-Fi timer could not give Wi-Fi back. Lights Out tries again every minute.' };
  return guardUnblock(config);
});
// Check router: signs in to the router and reads its settings, changes
// nothing. A QA launch never sends the router password anywhere.
ipcMain.handle('wifi-guard-check-router', async () => {
  if (QA_POWER_LOCK || INSTALLER_QA_MODE) return { success: false, error: 'A QA launch never contacts the router.' };
  const config = settingsStore.getSection('wifiGuard');
  if (!config) return { success: false, error: 'Set up Wi-Fi Guard first.' };
  try { return await wifiGuard.probeRouter(config); } catch { return { success: false, error: 'Check router failed. Nothing was changed.' }; }
});
ipcMain.handle('save-wifi-guard-settings', async (e, wifiSettings) => {
  // Wi-Fi timers and their switch change only through their own checked calls.
  const { timers: _timers, runTimers: _runTimers, ...wifiPatch } = wifiSettings && typeof wifiSettings === 'object' ? wifiSettings : {};
  const sanitized = capabilityTruth.sanitizeWifiGuard(wifiPatch);
  settingsStore.updateSection('wifiGuard', sanitized);
  return { saved: true, settings: { ...sanitized, blockingAvailable: wifiLifecycle.blockingAvailable } };
});
ipcMain.handle('get-wifi-guard-settings', async () => {
  return { ...settingsStore.getSection('wifiGuard'), blockingAvailable: wifiLifecycle.blockingAvailable };
});
ipcMain.handle('content-block', async (e, blocklist) => {
  return contentBlocker.blockSites(blocklist);
});
ipcMain.handle('content-unblock', async () => {
  return contentBlocker.unblockSites();
});
ipcMain.handle('content-block-status', async () => {
  return { blocked: contentBlocker.isBlocked(), sites: contentBlocker.getActiveBlocklist() };
});
// A save may carry only part of the section (the Schedules editor sends just
// { schedules }), so it is merged onto the stored section before sanitizing:
// sanitizing the bare patch would read enabled as false and the blocklist as
// empty, switching the blocker off and wiping the custom list.
function mergedContentBlockerSettings(patch) {
  const current = settingsStore.getSection('contentBlocker') || {};
  return capabilityTruth.sanitizeContentBlocker({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) });
}
ipcMain.handle('save-content-blocker-settings', async (e, s) => {
  const sanitized = mergedContentBlockerSettings(s);
  settingsStore.updateSection('contentBlocker', sanitized);
  checkContentBlockerSchedules(); // re-evaluate immediately, don't wait up to 60s
  return { saved: true, settings: sanitized };
});
ipcMain.handle('get-content-blocker-settings', async () => {
  return settingsStore.getSection('contentBlocker');
});
ipcMain.handle('save-accountability-settings', async (e, s) => {
  const sanitized = capabilityTruth.sanitizeAccountability(s);
  settingsStore.updateSection('accountability', sanitized);
  return { saved: true, settings: sanitized };
});
ipcMain.handle('get-accountability-settings', async () => {
  return settingsStore.getSection('accountability');
});
ipcMain.handle('test-accountability-partner', async (e, partner) => {
  return accountability.testPartner(partner);
});

// Focus Sessions IPC.
ipcMain.handle('focus-start', async (e, preset, customConfig) => {
  return focusSessions.startFocusSession(preset, customConfig);
});
ipcMain.handle('focus-pause', async () => {
  return focusSessions.pauseFocusSession();
});
ipcMain.handle('focus-resume', async () => {
  return focusSessions.resumeFocusSession();
});
ipcMain.handle('focus-stop', async () => {
  return focusSessions.stopFocusSession();
});
ipcMain.handle('focus-state', async () => {
  return focusSessions.getFocusState();
});

// Screen Time IPC.
ipcMain.handle('get-screen-time', async () => {
  try { return await screenTime.getScreenTimeToday(); } catch { return null; }
});
ipcMain.handle('get-reality-check', async () => {
  try {
    const st = await screenTime.getScreenTimeToday();
    return screenTime.getRealityCheckMessage(st);
  } catch { return null; }
});

// Legacy IPC name retained for compatibility; payload is an estimated sleep debt (timer history, not measured sleep).
ipcMain.handle('get-sleep-debt', async () => {
  try { return sleepDebt.getDebtSummary(); } catch { return null; }
});
ipcMain.handle('set-sleep-target', async (e, hours) => {
  return sleepDebt.setTargetHours(hours);
});
ipcMain.handle('set-wake-time', async (e, time) => {
  return sleepDebt.setWakeTime(time);
});

// Emergency Override IPC.
ipcMain.handle('get-override-consequences', async () => {
  return emergencyOverride.getOverrideConsequences(timerState);
});
ipcMain.handle('execute-override', async (e, reason) => {
  // Overriding means "stay up" — authoritatively stop the timer and its pending
  // power action here in the main process, rather than depending on the renderer
  // to also call cancel. Cancel FIRST: partner notifications can take seconds
  // (sequential webhooks with timeouts), and the countdown must not reach its
  // power action while they are in flight. The pre-cancel snapshot drives the
  // override record and is returned so the UI can show what was overridden.
  const overridden = { ...timerState };
  // hasCancellableRun() also covers the Sleep/Hibernate prepare step, where the
  // receipt id is already cleared but the native pre-commit can still abort.
  if (hasCancellableRun()) cancelTimer();
  const result = await emergencyOverride.executeOverride(reason, overridden);
  return { ...result, timerState: overridden };
});

// Windows outcome check for receipts (see windowsOutcome.js). Never runs a
// power action, never needs the network, and is safe in a QA launch.
let windowsOutcomeTimer = null;
function scheduleWindowsOutcomeCheck(delayMs) {
  if (windowsOutcomeTimer) clearTimeout(windowsOutcomeTimer);
  windowsOutcomeTimer = setTimeout(async () => {
    windowsOutcomeTimer = null;
    if (process.env.LIGHTS_OUT_SKIP_OUTCOME_CHECK === '1') return;
    try {
      const result = await runReceipts.verifyWithWindows();
      if (result.checked) {
        writeStartupLog('Windows outcome check', result);
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('receipts-changed', result);
      }
    } catch (error) {
      writeStartupLog('Windows outcome check failed', { message: error && error.message });
    }
    scheduleWindowsOutcomeCheck(3 * 3600 * 1000);
  }, delayMs);
  if (windowsOutcomeTimer.unref) windowsOutcomeTimer.unref();
}

// Run Receipts IPC.
ipcMain.handle('get-latest-receipt', async () => {
  return runReceipts.getLatestReceipt();
});
ipcMain.handle('list-receipts', async (e, limit) => {
  return runReceipts.listReceipts(limit || 20);
});
ipcMain.handle('export-receipts', async () => {
  return runReceipts.getAllReceiptsForExport();
});
ipcMain.handle('clear-receipts', async () => {
  return runReceipts.clearReceipts();
});
// Settings › App & Pro › Erase history (historyEraser.js). Refused while a
// timer is running or paused.
ipcMain.handle('erase-history', async (event, options = {}) => {
  return historyEraser.eraseHistory({
    includeProof: Boolean(options && options.includeProof === true),
    timerActive: Boolean(timerState.running || timerState.paused || activeReceiptId),
    parts: { runReceipts, streaks, overrideTax, routineLedger, proofTimeline }
  });
});
ipcMain.handle('get-receipt-stats', async () => {
  return runReceipts.getReceiptStats();
});
// Nightly proof IPC. Read-only apart from sealing finished nights and saving
// an export the user chose a path for. The private key never crosses IPC.
// What Windows says about each listed night, from the same rule as the
// 30-night grid, so the list and the grid cannot disagree. Display only: the
// sealed record is not touched.
function withNightOutcomes(listed) {
  let states = {};
  try {
    states = sleepGrid.statesByNight(runReceipts.getAllReceiptsForExport(), at => proofTimelineModule.nightKeyFor(at.getTime()));
  } catch { /* the list then says what ran, and claims nothing about Windows */ }
  return { ...listed, nights: (listed.nights || []).map(night => ({ ...night, outcome: states[night.night] || 'none' })) };
}
ipcMain.handle('proof-timeline-list', async (e, limit) => {
  if (!proofTimeline) return { available: false };
  sealProofTimeline();
  // Every night is still sealed and kept; without Pro the list shows the
  // last 7 (proofLimited says so). Buying Pro shows the whole history.
  if (!proOn()) {
    const n = Math.min(Number.isInteger(limit) && limit > 0 ? limit : 14, proAccessModule.FREE_PROOF_NIGHTS);
    return { available: true, ...withNightOutcomes(proofTimeline.list(n)), proofLimited: proAccessModule.FREE_PROOF_NIGHTS };
  }
  return { available: true, ...withNightOutcomes(proofTimeline.list(limit)) };
});
ipcMain.handle('proof-timeline-verify', async () => {
  if (!proofTimeline) return { ok: false, reason: 'NOT_READY', nights: [] };
  return proofTimeline.verifyAll();
});
ipcMain.handle('proof-timeline-export', async () => {
  if (!proofTimeline) return { success: false, code: 'NOT_READY' };
  if (!proOn()) return proRefusal('proofHistory');
  // Pro trial: the export is previewed in the app (proof-timeline-export-
  // preview); saving the signed file needs a key.
  try { if (proAccess().previewOnly('proofExport')) return proAccess().keyRequired('proofExport'); } catch { return proRefusal('proofHistory'); }
  const bundle = proofTimeline.exportBundle();
  if (!bundle.receipts.length) return { success: false, code: 'EMPTY' };
  const result = await dialog.showSaveDialog(mainWindow, { title: 'Export nightly proof',
    defaultPath: `lights-out-night-proof-${bundle.receipts[bundle.receipts.length - 1].body.night}.json`,
    filters: [{ name: 'Nightly proof JSON', extensions: ['json'] }] });
  if (result.canceled || !result.filePath) return { success: false, code: 'CANCELLED' };
  try {
    fs.writeFileSync(result.filePath, JSON.stringify(bundle, null, 2), 'utf8');
    proUse('proofExports');
    return { success: true, count: bundle.receipts.length, fingerprint: bundle.fingerprint };
  } catch { return { success: false, code: 'WRITE_FAILED' }; }
});
// The 30-night grid (sleepGrid.js): free for everyone, because it only shows
// the person's own receipts (PRICING.md rule 4). Export and history older
// than that stay Pro. True states only; never "missed".
ipcMain.handle('proof-grid', async () => {
  try {
    const grid = sleepGrid.buildGrid(runReceipts.getAllReceiptsForExport(), { today: streaks.nightKey(new Date()), nightKey: streaks.nightKey, shiftKey: streaks.shiftKey });
    return { success: true, ...grid, labels: sleepGrid.LABELS };
  } catch { return { success: false, code: 'UNREADABLE', message: 'The night grid could not be read.' }; }
});
// What an export would hold, without writing anything: the trial's preview.
ipcMain.handle('proof-timeline-export-preview', async () => {
  if (!proofTimeline) return { success: false, code: 'NOT_READY' };
  if (!proOn()) return proRefusal('proofHistory');
  const bundle = proofTimeline.exportBundle();
  const nights = bundle.receipts.map(r => r.body && r.body.night).filter(Boolean);
  return { success: true, count: bundle.receipts.length, first: nights[0] || null, last: nights[nights.length - 1] || null,
    fingerprint: bundle.fingerprint, previewOnly: (() => { try { return proAccess().previewOnly('proofExport'); } catch { return true; } })() };
});
// Lights Out Pro IPC (proAccess.js): status, the free trial, a pasted key,
// and the once-only end-of-trial recap. All local; nothing goes online.
function proStatusForUi() {
  try { return { success: true, ...proAccess().status() }; }
  catch { return { success: false, code: 'NOT_READY', edition: 'free', pro: false }; }
}
function notifyProChanged() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('pro-status-changed', proStatusForUi());
}
ipcMain.handle('pro-status', async () => proStatusForUi());

// Night guards IPC (Pro).
function latestSleepRun() {
  let list = [];
  try { list = runReceipts.listReceipts(50) || []; } catch { list = []; }
  const real = list.filter(r => r && !r.dryRun && (r.action === 'sleep' || r.action === 'hibernate'))
    .map(r => ({ id: r.id, action: r.action, requestedAt: windowsOutcomeTime(r), outcome: r.powerEvidence?.systemOutcome || null }))
    .filter(r => r.requestedAt);
  real.sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt));
  return real[0] || null;
}
function windowsOutcomeTime(r) {
  try { const t = require('./windowsOutcome').requestTime(r); return t ? new Date(t).toISOString() : null; } catch { return null; }
}
// Free: the time it woke and nothing about the cause, which stays in main.
async function freeWakeView() {
  const run = latestSleepRun();
  return wakeReport.freeWakeView(run ? (await lastNightWake(run)).wake : null);
}
async function lastNightWake(run = latestSleepRun()) {
  const since = run ? new Date(run.requestedAt).getTime() - 10 * 60 * 1000 : Date.now() - 2 * 86400000;
  const wakes = await wakeReporter.wakesSince(since);
  return { run, wakes, wake: run && wakes ? wakeReport.wakeForRun(run, wakes) : null };
}
ipcMain.handle('night-wake-report', async () => {
  if (!proOn()) return { ...proQuietRefusal('wakeReport'), passive: true, free: await freeWakeView() };
  const [{ run, wakes, wake }, tonight] = await Promise.all([lastNightWake(), wakeReporter.tonight()]);
  return { success: true, available: wakes !== null, run, wake, sentence: run && wakes === null ? 'What woke this PC: Unknown. Lights Out could not read the Windows sleep log.' : wakeReport.wakeSentence(wake), timers: tonight.timers, timersUnread: wakeReport.wakeTimersUnread(tonight), armedDevices: tonight.armedDevices, held: stayAsleep().status(),
    stoppable: wakeFixModule.targetForWake(wake, tonight.armedDevices, { ownTask: alarm.TASK_NAME })?.label || '' };
});
// "Stop it waking this PC" (Pro) and its undo (always free). The window only
// says which: last night's cause, or a device from Windows' own list.
ipcMain.handle('wake-fixes-get', async () => ({ success: true, fixes: wakeFix.list() }));
ipcMain.handle('wake-fix-stop', async (event, request = {}) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WINDOW_REFUSED' };
  if (!proOn()) return proRefusal('wakeReport');
  if (QA_POWER_LOCK || INSTALLER_QA_MODE || process.platform !== 'win32') return { success: false, code: 'QA_LOCKED', message: 'Not available in this copy. Nothing was changed.' };
  // While Stay asleep holds devices, its own list puts them back later.
  if (stayAsleep().status().held) return { success: false, code: 'HELD', message: 'Stay asleep is still holding last night’s settings. Restart Lights Out, then try again.' };
  const { armedDevices } = await wakeReporter.tonight();
  const name = request && typeof request === 'object' ? request.device : undefined;
  const target = name === undefined ? wakeFixModule.targetForWake((await lastNightWake()).wake, armedDevices, { ownTask: alarm.TASK_NAME })
    : armedDevices.includes(name) ? { type: 'device', names: [name], label: name } : null;
  if (!target) return { success: false, code: 'NOT_FOUND', message: 'Windows no longer lists that. Nothing was changed.' };
  const result = await wakeFix.stop(target);
  writeStartupLog('Wake fix', { type: target.type, code: result.code || (result.already ? 'ALREADY' : 'STOPPED') });
  return result;
});
ipcMain.handle('wake-fix-undo', async (event, id) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WINDOW_REFUSED' };
  if (QA_POWER_LOCK || INSTALLER_QA_MODE || process.platform !== 'win32') return { success: false, code: 'QA_LOCKED', message: 'Not available in this copy. Nothing was changed.' };
  return wakeFix.undo(String(id || ''));
});
// A one-line, human-checkable summary of how long this PC has used Lights Out,
// for a founder-key request. Read-only; nothing leaves the PC unless the
// person pastes it somewhere.
function founderEvidence() {
  try {
    const all = runReceipts.getAllReceiptsForExport();
    const real = all.filter(r => r && !r.dryRun);
    const first = all.map(r => Date.parse(r.requestedAt || r.createdAt || r.startedAt || '')).filter(Number.isFinite).sort((a, b) => a - b)[0];
    if (!Number.isFinite(first)) return { success: false };
    const day = new Date(first).toISOString().slice(0, 10);
    return { success: true, line: `Lights Out ${app.getVersion()} on this PC: first night ${day}, ${all.length} run${all.length === 1 ? '' : 's'} recorded (${real.length} real).` };
  } catch { return { success: false }; }
}
ipcMain.handle('pro-founder-evidence', async () => founderEvidence());
// Opens the person's own mail app with the request written. They press Send.
ipcMain.handle('pro-founder-request', async () => {
  const ev = founderEvidence();
  try {
    await shell.openExternal(founderRequestUrl(ev.success ? ev.line : 'No runs recorded on this PC yet.'));
    return { success: true, line: ev.line || '' };
  } catch { return { success: false, line: ev.line || '', message: 'No mail app opened. Write to support@theprooffoundry.com and paste your history line.' }; }
});

// Countdown steps: light changes at set minutes left on the timer. Saving
// is the primary window only; a run that is going keeps the steps it began with.
const countdownSteps = countdownStepsModule.createCountdownSteps({
  getSteps: () => (settingsStore.getSection('countdownSteps') || {}).steps || [],
  apply: request => lightControl.setLights(request, { realLightsAllowed: !(QA_POWER_LOCK || INSTALLER_QA_MODE) }),
  log: line => { try { writeStartupLog('Countdown steps', { line }); } catch { /* logging is best-effort */ } }
});
ipcMain.handle('countdown-steps-get', async () => {
  const v = countdownStepsModule.validateSteps((settingsStore.getSection('countdownSteps') || {}).steps || []);
  return { success: true, steps: v.success ? v.steps : [], run: countdownSteps.summary() };
});
ipcMain.handle('countdown-steps-set', async (event, input) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW', message: 'Countdown steps are changed from the main window.' };
  const v = countdownStepsModule.validateSteps(input);
  if (!v.success) return v;
  settingsStore.updateSection('countdownSteps', { steps: v.steps }, { requireSave: true });
  return { success: true, steps: v.steps, note: timerState.running ? 'Saved. Tonight\'s timer keeps the steps it started with; these apply from the next run.' : '' };
});

ipcMain.handle('night-guards-get', async () => ({ success: true, ...nightGuards(), pro: proOn(), held: process.platform === 'win32' ? stayAsleep().status() : { held: false } }));
// Whether First Light keeps tonight's wake timers on (null: could not check).
ipcMain.handle('night-guards-alarm', async () => {
  const g = stayAsleepModule.firstLightGuard(await alarm.getWakeAlarmStatus().catch(() => null));
  return { success: true, set: g.set, at: g.at };
});
ipcMain.handle('night-guards-set', async (event, patch = {}) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WINDOW_REFUSED' };
  const p = patch && typeof patch === 'object' ? patch : {};
  const next = {};
  for (const k of ['stayAsleep', 'updateGuard']) if (typeof p[k] === 'boolean') next[k] = p[k];
  if (Object.values(next).some(v => v === true) && !proOn()) return proRefusal(next.stayAsleep ? 'stayAsleep' : 'updateGuard');
  settingsStore.updateSection('nightGuards', next, { requireSave: true });
  return { success: true, ...nightGuards() };
});
ipcMain.handle('night-update-guard', async () => {
  if (!proOn()) return { ...proQuietRefusal('updateGuard'), passive: true };
  const [tonight, readKey] = await Promise.all([wakeReporter.tonight(), updateGuard.readPendingKeys()]);
  const status = updateGuard.guardStatus({ readKey, timers: tonight.timers, unread: wakeReport.wakeTimersUnread(tonight) });
  return { success: true, ...status, on: nightGuards().updateGuard };
});
ipcMain.handle('wifi-coverage-check', async () => {
  if (!proOn()) return proRefusal('wifiCoverage');
  const { arp, gateways } = await wifiCoverage.createCoverageReader()();
  return { success: true, ...wifiCoverage.coverage({ settings: settingsStore.getSection('wifiGuard') || {}, arp, gateways }) };
});
ipcMain.handle('pro-start-trial', async (event) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  let result;
  try { result = proAccess().startTrial(); } catch { result = { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not start the trial. Nothing was changed.' }; }
  if (result.success) notifyProChanged();
  return result;
});
ipcMain.handle('pro-enter-key', async (event, text) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  if (typeof text !== 'string' || text.length > 2048) return { success: false, code: 'BAD_KEY', message: 'That is not a valid Lights Out Pro key. Nothing was changed.' };
  let result;
  try { result = proAccess().enterKey(text); } catch { result = { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save the key. Nothing was changed.' }; }
  if (result.success) notifyProChanged();
  return result;
});
// What the trial was used for. Nights come from the nightly proof itself.
ipcMain.handle('pro-trial-recap', async () => {
  let access;
  try { access = proAccess(); } catch { return { success: false, code: 'NOT_READY' }; }
  const base = access.recap();
  if (!base) return { success: false, code: 'NO_TRIAL' };
  let nightsProven = 0;
  try {
    if (proofTimeline) {
      const from = base.startedAt.slice(0, 10);
      const to = base.endsAt.slice(0, 10);
      nightsProven = (proofTimeline.list(400).nights || []).filter(n => n.night >= from && n.night <= to).length;
    }
  } catch { nightsProven = 0; }
  const calendar = settingsStore.getSection('calendar') || {};
  const sunsetRules = Object.keys(calendar.lightRuleSun || {}).length;
  return { success: true, ...base, nightsProven, sunsetRules };
});
ipcMain.handle('pro-reminder-seen', async (event, which) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  try { return { success: proAccess().markReminderShown(String(which || '')) }; } catch { return { success: false }; }
});
ipcMain.handle('pro-recap-seen', async () => {
  try { return { success: proAccess().markRecapShown() }; } catch { return { success: false }; }
});

// Night Modes IPC.
ipcMain.handle('get-night-modes-catalogue', async () => {
  return nightModes.getCatalogue(nightModeContext());
});
ipcMain.handle('get-night-mode', async (e, id) => {
  return nightModes.getById(id, nightModeContext());
});
ipcMain.handle('resolve-night-mode', async (e, nightModeId) => {
  return nightModes.resolveForExecution(nightModeId, nightModeContext());
});
// "Use Tonight" — resolves the mode and returns canonical timer options
// without starting anything. The renderer loads these into the lobby.
ipcMain.handle('use-night-mode-tonight', async (e, nightModeId) => {
  const resolution = nightModes.resolveForExecution(nightModeId, nightModeContext());
  if (!resolution.success) return resolution;
  // Return resolved options for the renderer to display in lobby.
  // The timer is NOT started here — selection remains inert.
  return {
    success: true,
    nightModeId: resolution.resolved.nightModeId,
    nightModeTitle: resolution.resolved.nightModeTitle,
    nightModeVersion: resolution.resolved.nightModeVersion,
    durationSeconds: resolution.resolved.durationSeconds,
    action: resolution.resolved.action,
    ritualId: resolution.resolved.ritualId
  };
});

// Whole-house Modes (houseModes.js): one tap starts the timer, then sets the
// lights and Wi-Fi Guard for that run. The run is the owner: nothing else
// changes unless the run really started, and the run's end restores Wi-Fi.
function savedHouseModes() {
  return houseModes.validateLibrary(settingsStore.getSection(houseModes.SETTINGS_SECTION));
}
function houseModeContext() {
  const lights = smartLights.getConfig();
  return {
    wifiConfig: settingsStore.getSection('wifiGuard'),
    lightsReady: Boolean(lights.enabled && lights.provider && lights.provider !== 'none'),
    dryRun: Boolean((settingsStore.getSection('app') || {}).dryRun),
    qaLaunch: Boolean(QA_POWER_LOCK || INSTALLER_QA_MODE)
  };
}
ipcMain.handle('list-house-modes', async (event) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW', modes: [] };
  const ctx = houseModeContext();
  const sceneNames = Object.fromEntries(savedLightScenes().map(scene => [scene.id, scene.name]));
  return {
    success: true,
    modes: savedHouseModes().map(mode => ({ ...mode, summary: houseModes.describe(mode, sceneNames), plan: houseModes.planStart(mode, ctx), lightIds: houseModes.sceneLightIds(mode.lights, savedLightScenes()) })),
    wifiDevices: houseModes.wifiDevices(ctx.wifiConfig),
    wifiReady: houseModes.wifiReady(ctx.wifiConfig),
    lightsReady: ctx.lightsReady,
    dryRun: ctx.dryRun,
    max: houseModes.MAX_MODES
  };
});
ipcMain.handle('save-house-modes', async (event, modes) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  const checked = houseModes.checkForSave(modes);
  if (!checked.ok) return { success: false, code: 'INVALID', message: checked.error };
  try {
    settingsStore.updateSection(houseModes.SETTINGS_SECTION, { modes: checked.modes }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save your house modes. Nothing was changed.' };
  }
  return { success: true, modes: checked.modes };
});
ipcMain.handle('start-house-mode', async (event, id, tonight) => {
  if (!fromPrimaryWindow(event)) return { success: false, code: 'WRONG_WINDOW' };
  return startHouseModeNow(id, 'this-pc', tonight);
});

// The tray's "Put the house to bed": the first whole-house Mode, the same
// one the home screen's one-tap button runs, through the same path. It says
// what really happened in a notification, Test Mode included.
async function startHouseModeFromTray() {
  const mode = savedHouseModes()[0];
  if (!mode) return;
  try {
    const res = await startHouseModeNow(mode.id, 'tray');
    if (res && res.success) {
      showNativeNotification('Lights Out', res.dryRun
        ? `${mode.name}: Test Mode run started. Nothing will power off.`
        : `${mode.name}: the house is winding down. Cancel from the tray.`);
    } else {
      showNativeNotification('Lights Out', (res && res.message) || 'The house did not start winding down. Nothing was changed.');
    }
  } catch (error) {
    writeStartupLog('Tray house mode failed', { message: error && error.message });
    showNativeNotification('Lights Out', 'The house did not start winding down. Nothing was changed.');
  }
}

async function startHouseModeNow(id, origin, tonight) {
  const saved = savedHouseModes().find(item => item.id === id);
  if (!saved) return { success: false, code: 'UNKNOWN_MODE', message: 'That house mode no longer exists. Nothing was changed.' };
  const asked = houseModes.forTonight(saved, tonight);
  if (!asked.ok) return { success: false, code: 'BAD_PLAN', message: asked.error };
  const mode = asked.mode;
  if (isRunActive()) return { success: false, code: 'RUN_ACTIVE', message: 'A Lights Out run is already active. Stop it before starting another.' };
  const ctx = houseModeContext();
  // A real whole-house run is Pro; rehearsing it in Test Mode stays free.
  if (!ctx.dryRun && !proOn()) return proRefusal('houseModes');
  const plan = houseModes.planStart(mode, ctx);
  // 1. The timer first: a refused start changes nothing else.
  const started = startTimer({ ...plan.timer, origin: origin === 'tray' ? 'tray' : 'this-pc', startOrigin: 'house-mode' });
  if (!started || !started.success) {
    return { success: false, code: (started && started.code) || 'NOT_STARTED', message: (started && (started.error || started.message)) || 'The timer did not start. Nothing was changed.' };
  }
  const steps = { timer: { status: 'done' }, lights: { status: 'skipped', reason: plan.lights.reason }, wifi: { status: 'skipped', reason: plan.wifi.reason } };
  // 2. Wi-Fi on the run's own session, so the run's end restores it. A run
  // that began with a guided ritual has no countdown yet; its dim phase still
  // blocks as Wi-Fi Guard is set up to.
  if (plan.wifi.run) {
    const session = windDownChanges.wifiSession;
    if (timerState.running && session && !session.closed && !session.dryRun) {
      steps.wifi = { status: 'pending' };
      wifiLifecycle.block(session, settingsStore.getSection('wifiGuard')).then(result => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('house-mode-wifi', { id: mode.id, success: Boolean(result && result.success), skipped: Boolean(result && result.skipped) });
        }
      }).catch(() => {});
    } else {
      steps.wifi = { status: 'skipped', reason: 'the run has not reached its countdown yet' };
    }
  }
  // 3. Lights, with the usual QA rule.
  if (plan.lights.run) {
    try {
      const result = await lightControl.applyScene(plan.lights.ref, savedLightScenes(), { realLightsAllowed: !ctx.qaLaunch });
      steps.lights = result && (result.success || result.code === 'NOTHING_TO_CHANGE')
        ? { status: 'done', reason: result.message || null }
        : { status: 'failed', reason: (result && result.message) || 'the lights did not confirm' };
    } catch {
      steps.lights = { status: 'failed', reason: 'the light command failed' };
    }
    // A Mode that turns the house lights off is part of tonight's proof, the
    // same as a timer's final lights-off. Only a real light change counts: a
    // QA launch never reaches a real light.
    if (!ctx.qaLaunch && houseModes.sceneTurnsLightsOff(plan.lights.ref, savedLightScenes())) {
      const confirmed = steps.lights.status === 'done';
      recordProofEvent({ kind: 'lights.off', source: 'house-mode', confirmed, code: confirmed ? null : 'NOT_CONFIRMED' });
    }
  }
  if (!ctx.dryRun) proUse('houseModes');
  return { success: true, id: mode.id, name: mode.name, dryRun: ctx.dryRun, steps };
}

// Override Tax IPC.
ipcMain.handle('assess-snooze-cost', async () => {
  return nextSnoozeCost();
});
ipcMain.handle('get-override-tax-stats', async () => {
  return overrideTax.getStats();
});
ipcMain.handle('get-override-tax-config', async () => {
  return overrideTax.getConfig();
});
ipcMain.handle('update-override-tax-config', async (e, updates) => {
  return overrideTax.updateConfig(updates);
});

// Autopilot Bedtime IPC.
ipcMain.handle('get-autopilot-status', async () => {
  return autopilot.getStatus();
});
ipcMain.handle('get-learned-bedtime', async () => {
  return autopilot.learnBedtime();
});
ipcMain.handle('enable-autopilot', async (e, enabled) => {
  const app = settingsStore.getSection('app') || {};
  settingsStore.updateSection('app', { ...app, autopilotEnabled: Boolean(enabled) });
  if (enabled) autopilot.schedule(startTimer, mainWindow);
  else autopilot.cancel();
  return autopilot.getStatus();
});

// Ritual Mode IPC.
ipcMain.handle('ritual-start', async (e, customSteps) => {
  // Manual Begin Ritual clears any pending profile-sourced context so it cannot
  // leak into this independently triggered ritual (unconditional clear).
  profileRitualContext.clear();
  // One run at a time: Begin Ritual never replaces an active countdown.
  if (timerState.running || timerState.paused) return { active: false, reason: 'run-active' };
  return ritualMode.startRitual(customSteps, { dryRun: Boolean((settingsStore.getSection('app') || {}).dryRun) });
});
ipcMain.handle('ritual-advance', async () => {
  return ritualMode.advanceStep(false);
});
ipcMain.handle('ritual-skip', async () => {
  return ritualMode.skipStep();
});
ipcMain.handle('ritual-cancel', async () => {
  // User-initiated cancel: unconditional clear (no stale context left behind).
  profileRitualContext.clear();
  return ritualMode.cancelRitual();
});
ipcMain.handle('ritual-state', async () => {
  return ritualMode.getState();
});
ipcMain.handle('ritual-config', async () => {
  return ritualMode.getConfig();
});

// Stats Dashboard IPC.
ipcMain.handle('get-full-dashboard', async () => {
  return statsDashboard.getFullDashboard();
});

// Smart Suggestions IPC.
ipcMain.handle('get-suggestions', async () => {
  return smartSuggestions.getSuggestions();
});

ipcMain.handle('get-idle-seconds', async () => {
  try { return await idleDetection.getIdleSeconds(); } catch { return 0; }
});
ipcMain.handle('set-idle-threshold', async (e, sec) => {
  idleDetection.setThreshold(sec);
  return { threshold: idleDetection.getThreshold() };
});
ipcMain.handle('set-bedtime-reminder', async (e, min) => {
  bedtimeReminder.setMinutesBefore(min);
  return { minutesBefore: bedtimeReminder.getMinutesBefore() };
});
ipcMain.handle('set-calendar-auto-start', async (e, enabled) => {
  // Write only this key: echoing the whole section back could disturb
  // credentials that are locked (undecryptable) on this account.
  settingsStore.updateSection('calendar', { autoStartFromEvents: !!enabled });
  return { autoStartFromEvents: !!enabled };
});
ipcMain.handle('resume-recoverable-timer', async () => {
  const snapshot = getRecoverableTimer();
  if (!snapshot) return { success: false };
  // Same pre-upgrade fallback as the startup reconciliation pass: a
  // snapshot saved before receiptId existed can't name its receipt
  // directly, so fall back to the most recently running one.
  const resumeReceiptId = snapshot.receiptId || runReceipts.getMostRecentRunningReceiptId();
  const result = startTimer({
    // A real action never follows a Resume click by seconds.
    durationSeconds: snapshot.dryRun ? snapshot.remainingSeconds : Math.max(60, snapshot.remainingSeconds),
    action: snapshot.action,
    dryRun: snapshot.dryRun,
    forceShutdown: snapshot.forceShutdown,
    muteSystem: snapshot.muteSystem,
    gracePeriod: snapshot.gracePeriod,
    origin: 'resume',
    resumeReceiptId
  }, undefined, snapshot.routineOccurrenceKey || runReceipts.getReceiptById(resumeReceiptId)?.routineOccurrenceKey || null);
  return result;
});

// Smart Lights IPC handlers
ipcMain.handle('get-smartlight-config', async () => smartLights.getPublicConfig());
ipcMain.handle('save-smartlight-config', async (event, settings) => {
  // The Hue certificate pin is set only by main's own pairing flow, never by
  // the renderer (import strips it the same way).
  const { hueCertFingerprint: _pin, ...fromRenderer } = settings || {};
  smartLights.loadConfig(fromRenderer);
  const merged = smartLights.getConfig();
  settingsStore.updateSection('smartLights', merged);
  return smartLights.getPublicConfig();
});
ipcMain.handle('test-smartlight-connection', async () => smartLights.verifySmartLightConnection());
ipcMain.handle('test-smartlight-action', async () => smartLights.testSmartLightAction());
// The Lights panel (lightControl.js). Only the primary app window may read or
// change lights. A change is explicit intent, so it works in Test Mode and may
// switch a light on; it never touches the timer, power, Wi-Fi or settings.
// QA, proof and installer-verification launches change only loopback lights.
const LIGHTS_WINDOW_REFUSAL = Object.freeze({ success: false, code: 'NOT_PRIMARY_WINDOW',
  message: 'Lights can be read and changed only from the main Lights Out window.' });
function fromPrimaryWindow(event) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents
    && event.senderFrame === mainWindow.webContents.mainFrame);
}
ipcMain.handle('list-lights', async (event) => fromPrimaryWindow(event)
  ? lightControl.listLights() : { ...LIGHTS_WINDOW_REFUSAL, ready: false, lights: [], rooms: [] });
ipcMain.handle('set-lights', async (event, request) => fromPrimaryWindow(event)
  ? lightControl.setLights(request, { realLightsAllowed: !(QA_POWER_LOCK || INSTALLER_QA_MODE) })
  : { ...LIGHTS_WINDOW_REFUSAL });
// Light scenes (lightScenes.js). Saved scenes live in their own settings
// section and are validated on every read, so a hand-edited file never
// reaches a light. Saving, renaming and deleting run one at a time, so two
// quick saves cannot drop each other.
function savedLightScenes() {
  return lightScenes.validateLibrary((settingsStore.getSection('lightScenes') || {}).scenes);
}
let lightSceneWrites = Promise.resolve();
function writeLightScenes(task) {
  const run = lightSceneWrites.then(task, task);
  lightSceneWrites = run.catch(() => {});
  return run;
}
function storeLightScenes(library, message, scene) {
  try {
    settingsStore.updateSection('lightScenes', { scenes: lightScenes.validateLibrary(library) }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save your scenes. Nothing was changed.' };
  }
  return { success: true, code: 'OK', message, scene: scene ? { id: scene.id, name: scene.name } : null };
}
ipcMain.handle('list-light-scenes', async (event) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL, builtIn: [], saved: [], max: lightScenes.MAX_SCENES };
  const provider = smartLights.getConfig().provider;
  return { success: true, code: 'OK', provider, ...lightScenes.describeScenes(savedLightScenes(), provider) };
});
ipcMain.handle('apply-light-scene', async (event, ref) => fromPrimaryWindow(event)
  ? lightControl.applyScene(ref, savedLightScenes(), { realLightsAllowed: !(QA_POWER_LOCK || INSTALLER_QA_MODE) })
  : { ...LIGHTS_WINDOW_REFUSAL });
ipcMain.handle('save-light-scene', async (event, request) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  return writeLightScenes(async () => {
    const made = await lightControl.captureScene(request, savedLightScenes());
    if (!made.success) return made;
    return storeLightScenes(made.library, made.message, made.scene);
  });
});
// Studio light looks (lightLooks.js): save a portable look as a scene for the
// lights set up here. Reads the configured light list only; it never sends a
// command to a light. The scene is applied later from Lights or a Mode.
ipcMain.handle('studio-look-to-scene', async (event, look, name) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  return writeLightScenes(async () => {
    const known = await lightControl.knownLightIds();
    if (!known.success) return known;
    const made = require('./lightLooks').sceneFromLook({ look, name, provider: known.provider, ids: known.ids, library: savedLightScenes(), scenes: lightScenes });
    if (!made.ok) return { success: false, code: made.error, message: made.message };
    return storeLightScenes(made.library, `Saved ${made.scene.name} as a light scene for ${made.scene.lights.length} light${made.scene.lights.length === 1 ? '' : 's'}. Apply it from the Lights page or a Mode.`, made.scene);
  });
});
ipcMain.handle('update-light-scene', async (event, request) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  return writeLightScenes(async () => {
    const { id, ...patch } = request && typeof request === 'object' && !Array.isArray(request) ? request : {};
    const changed = lightScenes.updateScene(savedLightScenes(), id, patch);
    if (!changed.ok) return { success: false, code: changed.error, message: `${changed.message} Nothing was changed.` };
    return storeLightScenes(changed.library, `Saved ${changed.scene.name}.`, changed.scene);
  });
});
// Light rules: read, save (every rule valid, or nothing is saved) and the
// Run light rules switch. Primary window only.
ipcMain.handle('get-light-rules', async (event) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL, rules: [], runLightRules: false, max: lightRules.MAX_RULES };
  const calendar = settingsStore.getSection('calendar') || {};
  const { rules, dropped } = lightRules.validateRules(calendar.lightRules);
  const sun = lightRules.validateSunMap(calendar.lightRuleSun, rules);
  const fade = lightRules.validateFadeMap(calendar.lightRuleFade, rules);
  return { success: true, code: 'OK', rules: rules.map(rule => withSunAndFade(rule, sun, fade)), dropped,
    runLightRules: calendar.runLightRules === true, max: lightRules.MAX_RULES, ...sunLocationFacts(calendar) };
});
// A rule as the editor sees it: its sunset timing and fade travel with it.
function withSunAndFade(rule, sun, fade) {
  const out = sun[rule.id] ? { ...rule, sun: sun[rule.id] } : { ...rule };
  if (fade[rule.id]) out.fade = fade[rule.id];
  return out;
}
// Where sunset is computed, and today's times there, for the Schedule page.
function sunLocationFacts(calendar) {
  const location = lightRules.effectiveLocation(calendar);
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const events = location ? sunTimes.sunEvents(day, location) : null;
  return { sunLocation: location, sunToday: events ? { sunrise: events.sunrise, sunset: events.sunset } : null };
}
ipcMain.handle('save-sun-location', async (event, location) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  const clean = location === null ? null : lightRules.validateLocation(location);
  if (location !== null && !clean) return { success: false, code: 'INVALID_REQUEST', message: 'Enter a latitude from -90 to 90 and a longitude from -180 to 180. Nothing was changed.' };
  try {
    settingsStore.updateSection('calendar', { sunLocation: clean }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save that. Nothing was changed.' };
  }
  return { success: true, code: 'OK', ...sunLocationFacts(settingsStore.getSection('calendar') || {}) };
});
ipcMain.handle('save-light-rules', async (event, rules) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  // Sunset timing travels with each rule from the editor and is stored
  // beside the rules (calendar.lightRuleSun), so older builds keep the rule.
  const checked = lightRules.splitSunForSave(rules);
  if (!checked.ok) return { success: false, code: 'INVALID_RULES', message: checked.error };
  if (!proOn() && proAccessModule.addsOrChangesSun((settingsStore.getSection('calendar') || {}).lightRuleSun, checked.sun)) {
    return proRefusal('sunsetRules');
  }
  try {
    // The whole map is replaced: deepMerge would keep a removed rule's entry.
    // settings.js replaces lightRuleSun whole, so a removed rule's entry goes.
    // lightRuleFade (slow fades) is replaced whole the same way.
    settingsStore.updateSection('calendar', { lightRules: checked.rules, lightRuleSun: checked.sun, lightRuleFade: checked.fade }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save your light rules. Nothing was changed.' };
  }
  queueHueBridgeSync('rules-saved');
  return { success: true, code: 'OK', rules: checked.rules.map(rule => withSunAndFade(rule, checked.sun, checked.fade)) };
});

// Hue Bridge rules (hueBridgeRules.js): light rules also kept on the Hue
// Bridge as its own schedules, so they run with this PC off. Only while both
// Run light rules and "Also on the Hue Bridge" are on; turning either off
// takes Lights Out's schedules off the bridge (the owner's own stay). QA,
// proof and installer launches reach only a loopback bridge. Syncs run one
// at a time; the last result is kept for the Schedule page.
let hueBridgeStatus = null;
let hueBridgeTail = Promise.resolve();
function hueBridgeAllowed() {
  const identity = smartLights.hueBridgeIdentity();
  if (!identity) return { ok: false, message: 'Set up a Hue Bridge in Settings › Lights first.' };
  if ((QA_POWER_LOCK || INSTALLER_QA_MODE) && !/^(127\.|\[?::1\]?)/.test(identity.bridgeIp)) {
    return { ok: false, message: 'A QA launch never changes a real Hue Bridge.' };
  }
  return { ok: true, identity };
}
function queueHueBridgeSync(why) {
  const run = hueBridgeTail.then(async () => {
    const calendar = settingsStore.getSection('calendar') || {};
    const wanted = calendar.hueBridgeRules === true && calendar.runLightRules === true;
    const allowed = hueBridgeAllowed();
    if (!allowed.ok) {
      hueBridgeStatus = wanted ? { success: false, code: 'NOT_AVAILABLE', message: allowed.message, at: Date.now() } : null;
      return hueBridgeStatus;
    }
    const deps = {
      call: (method, subpath, body) => smartLights.hueBridgeCall(method, subpath, body),
      username: allowed.identity.username,
      pcTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      now: new Date()
    };
    let result;
    if (wanted) {
      const { rules } = lightRules.validateRules(calendar.lightRules);
      result = await hueBridgeRules.sync(rules, lightRules.validateSunMap(calendar.lightRuleSun, rules), deps);
    } else {
      result = await hueBridgeRules.removeAll(deps);
      result = { ...result, removedOnly: true };
    }
    hueBridgeStatus = { ...result, at: Date.now() };
    writeStartupLog('Hue Bridge rules sync', { why, success: result.success, code: result.code || null, onBridge: result.onBridge || 0 });
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('hue-bridge-rules-status', hueBridgeStatus);
    return hueBridgeStatus;
  });
  hueBridgeTail = run.catch(() => {});
  return run;
}
ipcMain.handle('get-hue-bridge-rules', async (event) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  const calendar = settingsStore.getSection('calendar') || {};
  return { success: true, code: 'OK', enabled: calendar.hueBridgeRules === true, hueReady: Boolean(smartLights.hueBridgeIdentity()), status: hueBridgeStatus };
});
ipcMain.handle('set-hue-bridge-rules', async (event, enabled) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  if (typeof enabled !== 'boolean') return { success: false, code: 'INVALID_REQUEST', message: 'The switch value is not valid. Nothing was changed.' };
  if (enabled && !smartLights.hueBridgeIdentity()) return { success: false, code: 'HUE_NOT_SET_UP', message: 'Set up a Hue Bridge in Settings › Lights first. Nothing was changed.' };
  try {
    settingsStore.updateSection('calendar', { hueBridgeRules: enabled }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save that. Nothing was changed.' };
  }
  const status = await queueHueBridgeSync(enabled ? 'switched-on' : 'switched-off');
  return { success: true, code: 'OK', enabled, hueReady: true, status };
});
ipcMain.handle('sync-hue-bridge-rules', async (event) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  const status = await queueHueBridgeSync('sync-now');
  return { success: true, code: 'OK', status };
});
ipcMain.handle('set-run-light-rules', async (event, enabled) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  if (typeof enabled !== 'boolean') return { success: false, code: 'INVALID_REQUEST', message: 'The switch value is not valid. Nothing was changed.' };
  try {
    settingsStore.updateSection('calendar', { runLightRules: enabled }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save that. Nothing was changed.' };
  }
  if ((settingsStore.getSection('calendar') || {}).hueBridgeRules === true) queueHueBridgeSync(enabled ? 'rules-on' : 'rules-off');
  return { success: true, code: 'OK', runLightRules: enabled };
});
// Wi-Fi timers: read, save (every timer valid, or nothing is saved) and the
// Run Wi-Fi timers switch. Primary window only.
function wifiTimersView() {
  const config = settingsStore.getSection('wifiGuard') || {};
  const { timers, dropped } = wifiTimers.validateTimers(config.timers);
  const devices = (config.deviceMacs || []).map(mac => wifiTimers.macKey(mac)).filter(Boolean);
  return {
    success: true, code: 'OK', timers, dropped, runTimers: config.runTimers === true, max: wifiTimers.MAX_TIMERS,
    setupProblem: wifiTimers.setupProblem(config), provider: config.provider || null,
    devices,
    deviceNames: wifiTimers.validateDeviceNames(config.deviceNames, config.deviceMacs || []),
    held: wifiTimerEngine.held().map(w => ({ key: w.key, timerId: w.timerId, label: w.label, endsAt: w.endsAt, devices: w.macs.length, restoreFailed: w.restoreFailed })),
    qaLaunch: Boolean(QA_POWER_LOCK || INSTALLER_QA_MODE)
  };
}
ipcMain.handle('get-wifi-timers', async (event) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL, timers: [], runTimers: false, max: wifiTimers.MAX_TIMERS };
  return wifiTimersView();
});
// Names for Wi-Fi Guard devices, shown in the By device list. Display only.
ipcMain.handle('save-wifi-device-names', async (event, names) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  const config = settingsStore.getSection('wifiGuard') || {};
  const clean = wifiTimers.validateDeviceNames(names, config.deviceMacs || []);
  try {
    // Set to null first: deepMerge would keep a cleared name.
    settingsStore.updateSection('wifiGuard', { deviceNames: null }, { requireSave: true });
    settingsStore.updateSection('wifiGuard', { deviceNames: clean }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save the device names. Nothing was changed.' };
  }
  return wifiTimersView();
});
ipcMain.handle('save-wifi-timers', async (event, timers) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  const checked = wifiTimers.checkTimersForSave(timers);
  if (!checked.ok) return { success: false, code: 'INVALID_TIMERS', message: checked.error };
  // Without Pro, Wi-Fi off-times can be removed but not added or changed.
  if (!proOn() && proAccessModule.addsOrChangesTimers((settingsStore.getSection('wifiGuard') || {}).timers, checked.timers)) {
    return proRefusal('wifiTimers');
  }
  // Only devices set up in Wi-Fi Guard can be chosen.
  const config = settingsStore.getSection('wifiGuard') || {};
  const known = new Set((config.deviceMacs || []).map(mac => wifiTimers.macKey(mac)).filter(Boolean));
  if (checked.timers.some(timer => timer.devices.some(mac => !known.has(mac)))) {
    return { success: false, code: 'UNKNOWN_DEVICE', message: 'A chosen device is not set up in Wi-Fi Guard. Nothing was saved.' };
  }
  try {
    // An array replaces whole (deepMerge), so a removed timer is gone.
    settingsStore.updateSection('wifiGuard', { timers: checked.timers }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save your Wi-Fi timers. Nothing was changed.' };
  }
  return wifiTimersView();
});
ipcMain.handle('set-run-wifi-timers', async (event, enabled) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  if (typeof enabled !== 'boolean') return { success: false, code: 'INVALID_REQUEST', message: 'The switch value is not valid. Nothing was changed.' };
  if (enabled && !proOn()) return proRefusal('wifiTimers');
  try {
    settingsStore.updateSection('wifiGuard', { runTimers: enabled }, { requireSave: true });
  } catch {
    return { success: false, code: 'SAVE_FAILED', message: 'Lights Out could not save that. Nothing was changed.' };
  }
  // Turning the switch off gives Wi-Fi back at once.
  if (!enabled && wifiTimerEngine.held().length) await wifiTimerEngine.restoreAll({ why: 'restored-switch-off' });
  return wifiTimersView();
});
ipcMain.handle('delete-light-scene', async (event, request) => {
  if (!fromPrimaryWindow(event)) return { ...LIGHTS_WINDOW_REFUSAL };
  return writeLightScenes(async () => {
    const removed = lightScenes.removeScene(savedLightScenes(), request && request.id);
    if (!removed.ok) return { success: false, code: removed.error, message: `${removed.message} Nothing was changed.` };
    return storeLightScenes(removed.library, `Deleted ${removed.scene.name}.`, removed.scene);
  });
});
ipcMain.handle('discover-hue-bridge', async () => smartLights.findHueBridge());
ipcMain.handle('discover-wiz-lights', async () => smartLights.discoverWizLights());
ipcMain.handle('register-hue-bridge', async (event, bridgeIp) => smartLights.registerHueBridge(bridgeIp));
// The renderer never holds the saved Hue key, so a blank argument falls back
// to the saved setup. The saved key is only ever sent to the bridge address
// it was saved with, never to a different address typed in the form.
function hueLookupTarget(bridgeIp, username) {
  const c = smartLights.getConfig();
  const typedIp = typeof bridgeIp === 'string' ? bridgeIp.trim() : '';
  const ip = typedIp || c.hueBridgeIp || '';
  const typedKey = typeof username === 'string' ? username.trim() : '';
  const key = typedKey || (ip && ip === c.hueBridgeIp ? c.hueUsername : '');
  return { ip, key };
}
function hueLookup(bridgeIp, username, read) {
  const { ip, key } = hueLookupTarget(bridgeIp, username);
  if (!ip) return { success: false, code: 'NOT_CONFIGURED', message: 'Enter the Hue Bridge IP first.' };
  if (!key) return { success: false, code: 'NOT_CONFIGURED', message: 'Register the Hue Bridge first (or save it), then try again.' };
  return read(ip, key);
}
ipcMain.handle('get-hue-lights', async (event, bridgeIp, username) => hueLookup(bridgeIp, username, smartLights.getHueLights));
ipcMain.handle('get-hue-groups', async (event, bridgeIp, username) => hueLookup(bridgeIp, username, smartLights.getHueGroups));
// Settings › Lights › Preview: an explicit action, so it plays in Test Mode
// and is not rate limited, but it is still single-flight, never wakes a dark
// light, always restores and yields to a countdown that is dimming.
ipcMain.handle('preview-light-cue', async (event, name, action) => {
  if (!lightCues.CUE_NAMES.includes(name)) return { cue: String(name).slice(0, 40), code: 'SKIPPED_UNKNOWN_CUE', preview: true };
  const context = name === 'remote' ? { action: lightCues.REMOTE_ACTIONS.includes(action) ? action : 'pause', source: 'phone' } : undefined;
  return lightCueEngine ? lightCueEngine.preview(name, context) : { cue: name, code: 'SKIPPED_NOT_CONFIGURED', preview: true };
});

// Profiles IPC handlers
ipcMain.handle('profiles-get-all', async () => profiles.getAll());
ipcMain.handle('profiles-get-by-id', async (event, id) => profiles.getById(id));
ipcMain.handle('profiles-create', async (event, data) => profiles.create(data));
ipcMain.handle('profiles-update', async (event, id, data) => profiles.update(id, data));
ipcMain.handle('profiles-delete', async (event, id) => {
  const result = profiles.delete(id);
  if (result.success) profileIdentity.reconcilePersistedSelection(settingsStore, profiles);
  return result;
});
ipcMain.handle('profiles-reorder', async (event, orderedIds) => profiles.reorder(orderedIds));
ipcMain.handle('profiles-apply', async (event, id) => {
  const result = profiles.apply(id);
  if (result.success) {
    const updated = profiles.markUsed(id);
    if (updated) result.profile = updated;
  }
  return result;
});
ipcMain.handle('profiles-get-hint', async (event, profile) => profiles.getHint(profile));
ipcMain.handle('profiles-export', async () => profiles.export());
ipcMain.handle('profiles-import', async (event, jsonString) => {
  const result = profiles.import(jsonString);
  if (result.success) {
    settingsStore.remapProfileReferences(profiles.getIdMigrations());
    profileIdentity.reconcilePersistedSelection(settingsStore, profiles);
  }
  return result;
});
ipcMain.handle('profiles-create-defaults', async () => profiles.createDefaults());

// Calendar IPC handlers
ipcMain.handle('calendar-parse-text', async (event, text) => {
  try {
    const result = calendar.importIcsFromText(text);
    // Convert Date objects to ISO strings for IPC serialization
    result.events = result.events.map(e => ({
      ...e,
      start: e.start ? e.start.toISOString() : null,
      end: e.end ? e.end.toISOString() : null
    }));
    return { success: true, ...result };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('calendar-import-url', async (event, url) => {
  try {
    const result = await calendar.importIcsFromUrl(url);
    // Convert Date objects to ISO strings for IPC serialization
    result.events = result.events.map(e => ({
      ...e,
      start: e.start ? e.start.toISOString() : null,
      end: e.end ? e.end.toISOString() : null
    }));
    return { success: true, ...result };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('calendar-test-url', async (event, url) => calendar.testCalendarFeedUrl(url));

ipcMain.handle('calendar-get-upcoming', async (event, events, from, withinDays, maxCount) => {
  // Convert ISO strings back to Date objects
  const parsedEvents = events.map(e => ({
    ...e,
    start: e.start ? new Date(e.start) : null,
    end: e.end ? new Date(e.end) : null
  }));
  const fromDate = from ? new Date(from) : new Date();
  const upcoming = calendar.getUpcomingEvents(parsedEvents, fromDate, withinDays, maxCount);
  return upcoming.map(e => ({
    ...e,
    start: e.start ? e.start.toISOString() : null,
    end: e.end ? e.end.toISOString() : null
  }));
});

ipcMain.handle('calendar-create-timer', async (event, evt, action, options) => {
  try {
    // Convert ISO strings back to Date objects
    const eventObj = {
      ...evt,
      start: evt.start ? new Date(evt.start) : null,
      end: evt.end ? new Date(evt.end) : null
    };
    const result = calendar.createTimerFromEvent(eventObj, action, options);
    return result;
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('calendar-format-time', async (event, isoString) => calendar.formatEventTime(isoString ? new Date(isoString) : null));

ipcMain.on('minimize-window', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('toggle-maximize-window', () => {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.miniMode) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});

ipcMain.on('toggle-mini-mode', () => {
  if (!mainWindow) return;
  const enteringMiniMode = !miniMode;
  if (enteringMiniMode) windowGeometry.enterMiniMode(mainWindow);

  miniMode = enteringMiniMode;
  mainWindow.miniMode = miniMode;

  if (miniMode) {
    mainWindow.setAlwaysOnTop(true, 'floating');
  } else {
    mainWindow.setAlwaysOnTop(false);
    windowGeometry.exitMiniMode(mainWindow, screen);
  }

  mainWindow.webContents.send('mini-mode-changed', miniMode);
});

// Desktop widget: tiny always-on-top "bed in N min" clock.
function persistWidgetVisibility(visible) {
  settingsStore.updateSection('app', { widgetVisible: Boolean(visible) });
}

async function createWidgetWindow() {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.show();
    updateWidget();
    const visible = widgetWindow.isVisible();
    if (visible) persistWidgetVisibility(true);
    return visible;
  }
  widgetWindow = new BrowserWindow({
    // Wide enough for the static Test Mode / REAL line ('REAL · HIBERNATE AT
    // END', 'REAL · FORCED SHUTDOWN') next to the ring and the close button.
    width: 232,
    height: 52,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    // Alt+Tab and Task Manager show the brand mark, never Electron's default.
    icon: APP_ICON,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'widget-preload.js')
    }
  });
  guardAppPageNavigation(widgetWindow, 'widget.html');
  widgetWindow.setVisibleOnAllWorkspaces(true);
  const size = widgetWindow.getBounds();
  const place = runWatch.widgetPlace((settingsStore.getSection('app') || {}).widgetPlace, screen.getAllDisplays().map(d => d.workArea), size);
  widgetWindow.setPosition(place.x, place.y); // where it was left, else top-left
  widgetWindow.on('moved', () => {
    if (!widgetWindow || widgetWindow.isDestroyed()) return;
    const [x, y] = widgetWindow.getPosition();
    settingsStore.updateSection('app', { widgetPlace: { x, y } });
  });
  widgetWindow.on('closed', () => {
    widgetWindow = null;
    widgetMode = false;
    if (!app.isQuitting) persistWidgetVisibility(false);
  });
  try {
    await widgetWindow.loadFile('widget.html');
    if (!widgetWindow || widgetWindow.isDestroyed()) return false;
    widgetMode = true;
    updateWidget();
    widgetWindow.show();
    const visible = widgetWindow.isVisible();
    if (visible) persistWidgetVisibility(true);
    return visible;
  } catch (err) {
    console.error('Desktop widget failed to load:', err.message);
    closeWidgetWindow();
    return false;
  }
}

function closeWidgetWindow() {
  if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.close();
  widgetWindow = null;
  widgetMode = false;
  if (!app.isQuitting) persistWidgetVisibility(false);
  return false;
}

function updateWidget() {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  const running = timerState.running || timerState.paused;
  const remaining = running ? formatTime(timerState.remainingSeconds) : '';
  const phase = timerState.phase || 'idle';
  // The run's own mode while a run is active; the setting while idle.
  const dryRun = running ? Boolean(timerState.dryRun) : Boolean((settingsStore.getSection('app') || {}).dryRun);
  const ratio = running && timerState.totalSeconds > 0
    ? Math.max(0, Math.min(1, timerState.remainingSeconds / timerState.totalSeconds))
    : 0;
  widgetWindow.webContents.send('widget-update', {
    running,
    paused: timerState.paused,
    remaining,
    phase,
    action: timerState.action,
    dryRun,
    forceShutdown: Boolean(timerState.forceShutdown),
    ratio
  });
}

ipcMain.handle('toggle-widget', async () => {
  if (widgetMode) return { success: true, visible: closeWidgetWindow() };
  const visible = await createWidgetWindow();
  return { success: visible, visible };
});

ipcMain.on('close-widget', () => {
  closeWidgetWindow();
});

ipcMain.on('show-notification', (event, title, body) => {
  showNativeNotification(title, body);
});

ipcMain.on('play-sound', (event, soundType) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('play-sound', soundType);
  }
});

ipcMain.on('set-progress', (event, percent, mode) => {
  setTaskbarProgress(percent, mode);
});

ipcMain.on('close-window', () => {
  if (mainWindow) mainWindow.hide();
  writeTimerLifecycle('Window hidden to tray');
  refreshTrayMenu();
});

// Quit from the tray or Ctrl+Q. A real run ends with the app, so it asks first;
// "Keep the timer" is the default. Windows shutting down never comes here.
let quitQuestionOpen = false;
async function requestQuit() {
  if (hasCancellableRun() && !timerState.dryRun) {
    if (quitQuestionOpen) return;
    quitQuestionOpen = true;
    const options = {
      type: 'question',
      title: 'Quit Lights Out?',
      message: `Quitting stops the timer. ${formatAction(timerState.action)} will not run.`,
      buttons: ['Keep the timer', 'Quit and stop it'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    };
    const parent = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? [mainWindow, options] : [options];
    try {
      const { response } = await dialog.showMessageBox(...parent);
      if (response !== 1) return;
    } finally { quitQuestionOpen = false; }
  }
  // Stopped on purpose: the next launch must not offer it as "cut off".
  if (hasCancellableRun()) cancelTimer();
  app.isQuitting = true;
  app.quit();
}
ipcMain.on('quit-app', () => { void requestQuit(); });

ipcMain.on('open-external', (event, url) => {
  if (typeof url === 'string' && /^https?:\/\//.test(url)) {
    shell.openExternal(url);
  }
});

// Auto-fit the window height to the renderer's content (idle/full view only),
// clamped to a sensible floor and the current display's work area.
ipcMain.on('fit-window-height', (event, contentHeight) => {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.miniMode) return;
  if (mainWindow.restoredBounds) return;
  if (mainWindow.isMaximized() || mainWindow.isFullScreen()) return;
  const desired = Math.round(Number(contentHeight) || 0);
  if (desired < 200) return;
  const [w, curH] = mainWindow.getContentSize();
  const work = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
  const maxH = Math.max(600, work.height - 48);
  const target = Math.max(600, Math.min(desired, maxH));
  if (Math.abs(curH - target) > 2) mainWindow.setContentSize(w, target);
});

// Full-screen clock mode: reuses the existing main window (no new
// BrowserWindow, no multi-monitor picker) -- the renderer hides all other
// chrome and enlarges the analog clock via CSS. Disabled in mini mode,
// where the window is deliberately small and always-on-top instead.
ipcMain.handle('set-fullscreen-clock', (event, flag) => {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.miniMode) return { fullScreen: false };
  mainWindow.setFullScreen(!!flag);
  return { fullScreen: mainWindow.isFullScreen() };
});

// The only --timer= values a second instance may start (the tasks below).
const JUMP_LIST_TIMER_MINUTES = Object.freeze([5, 15, 30]);

function setupJumpList() {
  if (!app.setUserTasks) return;

  app.setUserTasks([
    {
      program: process.execPath,
      arguments: '--timer=5',
      iconPath: process.execPath,
      iconIndex: 0,
      title: 'Start 5 min timer',
      description: 'Start a 5 minute shutdown timer'
    },
    {
      program: process.execPath,
      arguments: '--timer=15',
      iconPath: process.execPath,
      iconIndex: 0,
      title: 'Start 15 min timer',
      description: 'Start a 15 minute shutdown timer'
    },
    {
      program: process.execPath,
      arguments: '--timer=30',
      iconPath: process.execPath,
      iconIndex: 0,
      title: 'Start 30 min timer',
      description: 'Start a 30 minute shutdown timer'
    }
  ]);
}

// Quick-start hotkeys arm a power-action timer from inside any other app, and
// as global shortcuts they swallow Ctrl+Shift+L / Ctrl+Shift+1..4 from Excel
// and others. They are off unless app.globalQuickStartShortcuts is true. The
// shortcuts that only act on an existing run (cancel, pause, snooze) or show
// the window stay registered.
function registerQuickStartShortcuts() {
  // Ctrl+Shift+L: Quick 15-min timer
  globalShortcut.register('Ctrl+Shift+L', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
      startQuickTimer({ minutes: 15, origin: 'shortcut' });
    }
  });

  // Ctrl+Shift+1: 30-min timer
  globalShortcut.register('Ctrl+Shift+1', () => {
    startQuickTimer({ minutes: 30, origin: 'shortcut' });
  });

  // Ctrl+Shift+2: 45-min timer
  globalShortcut.register('Ctrl+Shift+2', () => {
    startQuickTimer({ minutes: 45, origin: 'shortcut' });
  });

  // Ctrl+Shift+3: 60-min timer
  globalShortcut.register('Ctrl+Shift+3', () => {
    startQuickTimer({ minutes: 60, origin: 'shortcut' });
  });

  // Ctrl+Shift+4: 90-min timer
  globalShortcut.register('Ctrl+Shift+4', () => {
    startQuickTimer({ minutes: 90, origin: 'shortcut' });
  });
}

// A global shortcut takes the key from every other program for as long as it is
// registered (Ctrl+Shift+P, S, W and Z are common ones), so:
//   always            nothing
//   while a run counts  Ctrl+Shift+X, Z and Space (syncRunShortcuts)
//   opted in, Settings  Ctrl+Shift+S, P and W
const RUN_SHORTCUTS = ['Ctrl+Shift+X', 'Ctrl+Shift+Z', 'Ctrl+Shift+Space'];
function syncRunShortcuts() {
  if (!app.isReady()) return;
  const wanted = hasCancellableRun();
  if (wanted === RUN_SHORTCUTS.some(key => globalShortcut.isRegistered(key))) return;
  if (wanted) registerRunShortcuts();
  else RUN_SHORTCUTS.forEach(key => globalShortcut.unregister(key));
}
function applyGlobalShortcuts() {
  globalShortcut.unregisterAll();
  registerGlobalShortcuts();
  syncRunShortcuts();
}
function registerGlobalShortcuts() {
  const appSettings = settingsStore.getSection('app') || {};
  if (appSettings.globalQuickStartShortcuts === true) registerQuickStartShortcuts();
  if (appSettings.globalWindowShortcuts === true) registerWindowShortcuts();
}
function registerWindowShortcuts() {
  // Ctrl+Shift+S: Show/hide window
  globalShortcut.register('Ctrl+Shift+S', toggleMainWindow);

  // Ctrl+Shift+P: Preview Last Light
  globalShortcut.register('Ctrl+Shift+P', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
      const cfg = settingsStore.getSection('lastLight') || {};
      const appCfg = settingsStore.getSection('app') || {};
      mainWindow.webContents.send('play-last-light', {
        sequence: lastLight.normalizeId(cfg.sequence),
        dryRun: true,
        sound: cfg.sound || 'Off',
        // Preview only (still dryRun): the facts panel names the configured ending.
        action: typeof appCfg.action === 'string' ? appCfg.action : undefined
      });
    }
  });

  // Ctrl+Shift+W: Toggle widget
  globalShortcut.register('Ctrl+Shift+W', () => {
    if (widgetMode) closeWidgetWindow();
    else createWidgetWindow();
  });
}
function registerRunShortcuts() {
  // Ctrl+Shift+Space: Pause/Resume toggle
  globalShortcut.register('Ctrl+Shift+Space', () => {
    if (timerState.paused) {
      resumeTimer();
      showNativeNotification('Lights Out', 'Timer resumed');
    } else if (timerState.running) {
      pauseTimer();
      showNativeNotification('Lights Out', 'Timer paused');
    }
  });

  // Ctrl+Shift+Z: Snooze +5 min
  globalShortcut.register('Ctrl+Shift+Z', () => {
    if (timerState.running || timerState.paused) snoozeFromOutside();
  });

  // Ctrl+Shift+X: Cancel timer
  globalShortcut.register('Ctrl+Shift+X', () => {
    if (hasCancellableRun()) {
      const cancelled = cancelTimer();
      showNativeNotification('Lights Out', cancelSentence(cancelled));
    }
  });

  // No Ctrl+Shift+A: it sent a message nothing listened to, and a global
  // registration takes the key from every other app (browser tab search,
  // chat apps) for as long as Lights Out runs. First Light is set in
  // Settings > Automatic.
}

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (event, argv = []) => {
    const quietRelaunch = typeof watchdog !== 'undefined' && Array.isArray(argv) && argv.includes(watchdog.RELAUNCH_ARG);
    firstLightDelivery.request(argv);
    if (!app.isReady()) return;
    // Jump-list "Start N min timer" reaches a running app as a second instance.
    // Honour only the jump-list presets, always through the idle-only quick
    // start (Test Mode from settings, never forced); anything else is ignored.
    const timerArg = Array.isArray(argv) ? argv.find(arg => /^--timer=\d+$/i.test(String(arg))) : null;
    if (timerArg && !quietRelaunch && !argv.includes('--no-auto-start')) {
      const minutes = Number(String(timerArg).split('=')[1]);
      if (JUMP_LIST_TIMER_MINUTES.includes(minutes)) startQuickTimer({ minutes, origin: 'launch' });
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      writeStartupLog('Second instance requested window recreation');
      createWindow();
      return;
    }
    if (!quietRelaunch) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    refreshTrayMenu();
  });
}

function setupRitualCallbacks() {
  // Register before the renderer becomes interactive. Previously these were
  // installed only after remote-control startup and several other async
  // services, leaving a launch window where Use Tonight could start a ritual
  // whose timer step had no side-effect handler.
  ritualMode.onStep((step, state, runMeta, runId) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ritual-step', { step, state });
    }
    const runToken = runMeta && runMeta.profileRitualToken ? runMeta.profileRitualToken : null;
    const rehearsal = typeof runMeta?.dryRun === 'boolean' ? runMeta.dryRun : Boolean((settingsStore.getSection('app') || {}).dryRun);
    try {
      if (step.id === 'block') {
        const cbConfig = settingsStore.getSection('contentBlocker');
        if (!rehearsal && cbConfig && cbConfig.enabled) {
          const sites = contentBlocker.DEFAULT_BLOCKLIST;
          contentBlocker.blockSites(sites).then(result => { if (!result.success) websitesNotChanged('block'); }).catch(() => websitesNotChanged('block'));
        }
      } else if (step.id === 'dim') {
        const appSettings = settingsStore.getSection('app') || {};
        // Night Light only. The rest of the wind-down (volume, Wi-Fi, closing
        // apps) belongs to the countdown's own dim phase, which has the time left.
        if (appSettings.nightLightOnDim) applyNightLight({ dryRun: rehearsal });
      } else if (step.id === 'timer') {
        const ctx = profileRitualContext.consume(runToken);
        if (runToken && !ctx) throw Error('Ritual timer context is unavailable');
        if (ctx) {
          beginValidatedCountdown(
            { durationSeconds: ctx.durationSeconds, action: ctx.action, dryRun: ctx.dryRun,
              forceShutdown: ctx.forceShutdown, muteSystem: ctx.muteSystem, gracePeriod: ctx.gracePeriod,
              source: 'ritual', origin: ctx.origin || 'ritual', routineOccurrenceKey: ctx.routineOccurrenceKey },
            { profileId: ctx.profileId, profileName: ctx.profileName },
            { nightModeId: ctx.nightModeId || null, nightModeTitle: ctx.nightModeTitle || null, nightModeVersion: ctx.nightModeVersion || null }
          );
        } else {
          const app = settingsStore.getSection('app') || {};
          const config = ritualMode.getConfig();
          beginValidatedCountdown(
            { durationSeconds: config.timerDuration, action: config.timerAction, source: 'ritual',
              dryRun: Boolean(app.dryRun), forceShutdown: false, muteSystem: false,
              gracePeriod: Number.isFinite(Number(app.graceMinutes)) ? Number(app.graceMinutes) : 2, origin: 'ritual' },
            { profileId: null, profileName: null },
            null
          );
        }
      } else if (step.id === 'lights') {
        const lightsConfig = settingsStore.getSection('smartLights');
        if (!rehearsal && lightsConfig && lightsConfig.enabled) {
          smartLights.applyScene('night').catch(() => {});
        }
      }
    } catch (err) {
      if (runMeta?.routineOccurrenceKey) {
        try { routineLedger.finishPending(runMeta.routineOccurrenceKey, 'failed', 'ritual-step-failed'); } catch { /* history unavailable */ }
      }
      if (runToken) profileRitualContext.clearIfOwned(runToken);
      ritualMode.cancelIfCurrent(runId);
      console.error('[ritual-step-error]', err);
    }
  });
  ritualMode.onComplete((state, runMeta) => {
    if (runMeta?.routineOccurrenceKey) {
      try { routineLedger.finishPending(runMeta.routineOccurrenceKey, 'failed', 'ritual-ended-without-timer'); } catch { /* history unavailable */ }
    }
    const runToken = runMeta && runMeta.profileRitualToken ? runMeta.profileRitualToken : null;
    if (runToken) profileRitualContext.clearIfOwned(runToken);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ritual-complete', state);
    }
  });
  ritualMode.onCancel?.((state, runMeta) => {
    if (!timerState.running) restoreAfterTimer();
    if (runMeta?.profileRitualToken) profileRitualContext.clearIfOwned(runMeta.profileRitualToken);
    if (runMeta?.routineOccurrenceKey) {
      try { routineLedger.finishPending(runMeta.routineOccurrenceKey, 'cancelled', 'ritual-cancelled'); } catch { /* history unavailable */ }
    }
  });
}

app.whenReady().then(async () => {
  // Stay asleep tonight: anything still held from the night is put back on
  // every start and every wake (stayAsleep.js journal).
  if (typeof releaseStayAsleep === 'function') {
    releaseStayAsleep('start');
    try { require('electron').powerMonitor.on('resume', () => releaseStayAsleep('resume')); } catch { /* best-effort */ }
  }
  // Readiness may already be queued when a secondary instance calls quit.
  if (!gotTheLock) return;

  cleanupStalePortableExtracts();

  // Deny all browser permissions by default. Lights Out loads only local
  // content and does not require camera, microphone, geolocation, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  // Load persisted settings and rehydrate the smart-lights module.
  settingsStore.load();
  const lightsLoad = smartLights.loadConfig(settingsStore.getSection('smartLights'));
  // A pre-11.3 verification key held the Hue key / webhook URL in plaintext.
  // loadConfig converted it to the digest form; persist that now (replacing
  // the backup too) so the plaintext leaves settings.json and .bak while the
  // user stays verified.
  if (lightsLoad && lightsLoad.migrated) {
    try { settingsStore.updateSection('smartLights', { verifiedConfigKey: smartLights.getConfig().verifiedConfigKey }, { replaceBackup: true }); }
    catch (error) { writeStartupLog('Smart-lights key migration save failed', { message: error && error.message }); }
  }
  // A Hue certificate pinned on first use (a setup verified before pinning
  // existed) is saved at once, not only on the next Settings save. The patch
  // only ever carries { hueCertFingerprint }.
  smartLights.setConfigPersistence(patch => {
    try { settingsStore.updateSection('smartLights', patch); }
    catch (error) { writeStartupLog('Hue pin save failed', { message: error && error.message }); }
  });
  lightCueEngine = createLightCueEngine();
  writeTimerLifecycle('Runtime ready');

  // Finalize any run receipt left at result:'running' by a process that
  // ended (crash, force-kill, power loss) before it reached a terminal
  // update. The one still-recoverable timer (if any) stays protected until
  // the user resumes, discards, or it plays out via the recovery banner.
  {
    // Read before getRecoverableTimer() drops a run whose end has passed.
    if (typeof rememberLostRun === 'function') await rememberLostRun();
    const recoverable = getRecoverableTimer();
    // A snapshot persisted by a pre-upgrade build won't carry receiptId --
    // fall back to correlating by "most recently running" so a genuinely
    // still-recoverable run isn't wrongly finalized as orphaned.
    const protectedReceiptId = recoverable
      ? (recoverable.receiptId || runReceipts.getMostRecentRunningReceiptId())
      : null;
    runReceipts.reconcileOrphanedRunningReceipts(protectedReceiptId);
    try { routineLedger.interruptPending(); } catch (error) { console.error('[routine-history-recovery]', error); }
    // One time: nights in the streak record older than the oldest receipt
    // (pruned by builds before 11.8.0) come back as summary-only entries,
    // labelled reconstructed.
    try {
      const rebuilt = runReceipts.reconstructFromStreaks((streaks.exportData() || {}).events,
        { nightOf: streaks.nightOfEvent, nightKeyOf: streaks.nightKey, instantOf: streaks.eventInstant });
      if (rebuilt.created) writeStartupLog('Receipts reconstructed from streaks', rebuilt);
    } catch (error) { writeStartupLog('Receipt reconstruction failed', { message: error && error.message }); }
  }
  // Ask the Windows System event log what really happened to each real run
  // still marked unverified (read-only; windowsOutcome.js). Deferred so it
  // never slows startup; repeated every few hours for a PC left on.
  if (typeof scheduleWindowsOutcomeCheck === 'function') scheduleWindowsOutcomeCheck(8000);

  // A previous process that ended with internet still blocked hands its
  // restore to this one (never blocks startup).
  recoverInterruptedWifiBlock().catch(error => writeStartupLog('Wi-Fi Guard recovery failed', { message: error && error.message }));
  // A Wi-Fi timer window whose end passed while Lights Out was closed is
  // restored now (never blocks startup).
  checkWifiTimers();

  // Load custom Last Light sequences from settings.
  const llSettings = settingsStore.getSection('lastLight') || {};
  if (llSettings.customSequences) lastLight.loadCustomSequences(llSettings.customSequences);

  // Initialize profiles module
  const profileCount = profiles.initialize();
  // Profiles with ids an older build accepted get a stable path-safe id;
  // point calendar rules and the saved selection at it.
  settingsStore.remapProfileReferences(profiles.getIdMigrations());
  console.log(`Loaded ${profileCount} profiles`);

  setupRitualCallbacks();
  createWindow();
  await createTray();
  if (typeof announceStartupProblems === 'function') announceStartupProblems();
  setupJumpList();
  watchTaskbarPresenceInputs();
  registerGlobalShortcuts();

  if (settingsStore.getSection('app')?.widgetVisible) {
    await createWidgetWindow();
  }

  // Test-only: clean deterministic exit for automated packaging/uninstall proofs.
  if (launchOptions.quitAfterStart && Number.isFinite(launchOptions.quitAfterStart)) {
    setTimeout(() => {
      writeStartupLog(`test-quit-after-start triggered after ${launchOptions.quitAfterStart}ms`);
      app.quit();
    }, Math.max(1, Number(launchOptions.quitAfterStart)));
  }

  // If launched via --first-light, run the First Light sunrise sequence.
  if (launchOptions.firstLight) firstLightDelivery.request(process.argv);

  // Start the periodic update checker, unless the user turned it off.
  applyAutoUpdateCheck();

  // Companion + family remote control. Listeners are registered once; the
  // servers only bind when the user explicitly enables remote control.
  companion.onMessage((msg, client, v3Context) => {
    handleCompanionMessage(msg, client, v3Context);
  });
  companion.onConnect(() => {
    // Send initial state + streaks on connect.
    setTimeout(() => {
      broadcastCompanionState();
      try {
        const summary = streaks.getSummary();
        companion.broadcast({ type: 'streaks', streak: summary.streak || 0, bestStreak: summary.bestStreak || 0 });
      } catch (e) {
        console.error('Failed to broadcast streaks to companion:', e);
      }
    }, 500);
  });
  companion.onStatus((status) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('remote-control-status', getRemoteControlState());
    }
    enrichCompanionFailure(status);
  });

  // Broadcast timer state to connected companion clients periodically.
  setInterval(broadcastCompanionState, 2000);

  // Start remote control only if enabled in settings (off by default).
  await queueRemoteControlRestart();
  startCompanionNetworkMonitor();

  // Focus Sessions: forward ticks and phase changes to renderer.
  focusSessions.onTick((fs) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('focus-tick', fs);
    }
  });
  focusSessions.onPhase((phase, fs) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('focus-phase', { phase, ...fs });
    }
    // Play sound on phase transitions.
    if (phase === 'break' || phase === 'longbreak') {
      showNativeNotification('Focus Session', 'Break time! Rest your eyes.');
    } else if (phase === 'focus') {
      showNativeNotification('Focus Session', 'Focus time! Get back to work.');
    }
  });
  focusSessions.onComplete((fs) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('focus-complete', fs);
    }
    showNativeNotification('Focus Session', `All cycles done! ${Math.round(fs.totalFocusTime / 60)} min of deep work.`);
  });

  // Idle Detection: nudge when user walks away during wind-down.
  const appSettings = settingsStore.getSection('app') || {};
  idleDetection.startMonitoring({
    thresholdSeconds: appSettings.idleDetectionEnabled === false ? 0 : (appSettings.idleThresholdSeconds || 300),
    onIdle: (idleSec) => {
      const currentApp = settingsStore.getSection('app') || {};
      if (currentApp.idleDetectionEnabled === false) return;
      if (timerState.running && !timerState.paused) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('idle-detected', { idleSeconds: idleSec });
        }
      }
    },
    onReturn: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('user-returned');
      }
    }
  });

  // Weekly recap notification (opt-in): checked every 30 minutes.
  startWeeklyRecapChecks();

  // Bedtime Reminder: gentle nudge 15 min before bedtime.
  bedtimeReminder.startReminder({
    minutesBefore: appSettings.bedtimeReminderEnabled === false ? 0 : (appSettings.bedtimeReminderMinutes || 15),
    isRunActive: () => isRunActive() || ritualMode.getState().active,
    onReminder: (data) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('bedtime-reminder', data);
      }
      // A run or a ritual already under way owns the evening: no heads-up on
      // top of it. Opt-in, never awaited.
      if (!isRunActive() && !ritualMode.getState().active) lightCueEngine?.cue('bedtime', { minutesUntil: data && data.minutesUntil });
    }
  });

  // "Autopilot starts soon" light cue, once per armed fire time (a disarmed
  // autopilot clears its warning, so it never cues). Never for a start
  // startTimer would refuse.
  autopilot.onWarning(({ fireAt }) => {
    if (autopilotStartWouldBeRefused()) return;
    lightCueEngine?.cue('autopilotSoon', { fireAt });
  });

  // Autopilot Bedtime: schedule learned bedtime auto-start.
  autopilot.schedule(startTimer, mainWindow);
  // Keep that start on the wall clock. A one-minute check re-arms it when
  // the clock moved away from the timers' clock (sleep, a clock change) and
  // re-plans it after a time zone change. No powerMonitor listener needed.
  setInterval(() => autopilot.resync('tick'), 60000);

  // Calendar Auto-Start: check for upcoming events and auto-start timer.
  setInterval(runScheduleCheck, 60000);

  // Nightly proof: the key is made on first seal, wrapped by Windows (DPAPI
  // via safeStorage) when available. Sealing waits two minutes so the
  // Schedule check can first record what came due while Lights Out was closed.
  try {
    const { safeStorage } = require('electron');
    const osProtect = safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null;
    proofTimeline = proofTimelineModule.createProofTimeline({
      dir: app.getPath('userData'),
      appVersion: app.getVersion(),
      keyStore: proofTimelineModule.createKeyStore({
        file: path.join(app.getPath('userData'), 'proof-key', 'night-signing-key.json'),
        protect: osProtect ? text => osProtect.encryptString(text) : null,
        unprotect: osProtect ? buffer => osProtect.decryptString(buffer) : null
      }),
      sources: () => ({
        receipts: runReceipts.getAllReceiptsForExport(),
        ledger: routineLedger.list()
      })
    });
    recordProofEvent({ kind: 'app.started' });
    setTimeout(sealProofTimeline, 2 * 60 * 1000);
    setInterval(sealProofTimeline, 60 * 60 * 1000);
  } catch (error) {
    writeStartupLog('Nightly proof unavailable', { message: error && error.message });
  }

  // Calendar sign-in: every calendar fetch (Schedule, Auto-start, morning
  // briefing) uses a Google or Outlook sign-in when there is one.
  try { calProviders.setSignIn(calendarSignInService()); }
  catch (error) { writeStartupLog('Calendar sign-in unavailable', { message: error && error.message }); }

  // Light rules: the same one-minute check, only while Run light rules is on.
  setInterval(checkLightRules, 60000);
  setInterval(tickLightFades, 15 * 1000); // lightRules.FADE_STEP_MS
  // After this video: one read every 15 s, only while it is waiting.
  setInterval(pollAfterMedia, 15 * 1000); // afterMedia.POLL_MS

  // Hue Bridge rules: bring the bridge in line once after launch (a rule
  // edited by an import or an older build), when the owner turned it on.
  if ((settingsStore.getSection('calendar') || {}).hueBridgeRules === true) {
    setTimeout(() => { queueHueBridgeSync('startup').catch(() => {}); }, 20000);
  }

  // Wi-Fi timers: the same one-minute check. Ends run even while Run Wi-Fi
  // timers is off; starts only while it is on.
  setInterval(checkWifiTimers, 60000);

  // Content Blocker recurring schedules: check every minute, plus once
  // immediately so a schedule that's already active doesn't wait up to a
  // minute after launch to take effect.
  setInterval(checkContentBlockerSchedules, 60000);
  checkContentBlockerSchedules();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

app.on('window-all-closed', () => {
  // Keep running in tray.
});

// Quitting while a timer-owned Wi-Fi block is active restores it first
// (bounded, once); a block the user chose to keep stays recorded instead.
const QUIT_WIFI_RESTORE_TIMEOUT_MS = 8000;
let quitWifiRestoreAttempted = false;
// A running cue's stop() restores within one frame plus two bounded
// read/write attempts per bulb (about 4.5 s worst case); a run's dim restore
// gets 3 s, like a cancel that the quit cuts short.
const QUIT_LIGHT_CUE_STOP_TIMEOUT_MS = 5000;
const QUIT_LIGHT_RESTORE_TIMEOUT_MS = 3000;
let quitLightsAttempted = false;
// Removing this process's firewall pair is one PowerShell call (seconds).
const QUIT_FIREWALL_CLEANUP_TIMEOUT_MS = 8000;
let quitFirewallCleanupAttempted = false;
const QUIT_WEBSITES_TIMEOUT_MS = 8000;
let quitWebsitesAttempted = false;
let quitRequested = false;

app.on('before-quit', (event) => {
  // Quitting ends a completion that has not dispatched its power request:
  // abort the unsaved-work scan now (not after the bounded Wi-Fi or light
  // restores below) and make completeTimer stop before the light-off and the
  // power action.
  quitRequested = true;
  completionGuardController?.abort();
  // A Wi-Fi timer's block is kept on quit, on purpose (decisions 1 and 4 in
  // docs/WIFI_TIMERS_V1.md): its record stays, and the next launch or wake
  // gives Wi-Fi back once the window has ended.
  if (!quitWifiRestoreAttempted && wifiLifecycle.hasUnretainedPending()) {
    quitWifiRestoreAttempted = true;
    event.preventDefault();
    writeStartupLog('Restoring Wi-Fi Guard block before quit');
    Promise.race([
      wifiLifecycle.restoreForQuit(),
      new Promise(resolve => setTimeout(() => resolve({ success: false, timedOut: true }), QUIT_WIFI_RESTORE_TIMEOUT_MS))
    ]).then(result => {
      if (!result || !result.success) writeStartupLog('Wi-Fi Guard restore before quit unconfirmed; the next launch will retry', { timedOut: Boolean(result && result.timedOut) });
    }).catch(() => {}).finally(() => app.quit());
    return;
  }
  // Never leave a bulb in a cue colour, or a room dimmed by a real run that
  // had not switched its lights off yet. Bounded, once.
  if (!quitLightsAttempted && (lightCueEngine?.isBusy() || runLightsNeedRestore())) {
    quitLightsAttempted = true;
    event.preventDefault();
    const bounded = (work, ms) => Promise.race([
      Promise.resolve().then(work).catch(() => null),
      new Promise(resolve => setTimeout(() => resolve({ success: false, timedOut: true }), ms))
    ]);
    const restoreRun = runLightsNeedRestore();
    // The app is quitting: no further tick may dim the room again while the
    // restore runs (the persisted timer is still offered on the next launch).
    if (restoreRun) clearTimerInterval();
    (async () => {
      if (lightCueEngine?.isBusy()) await bounded(() => lightCueEngine.stop(), QUIT_LIGHT_CUE_STOP_TIMEOUT_MS);
      if (restoreRun) {
        writeStartupLog('Restoring smart lights before quit');
        const res = await bounded(() => restoreRunLights('quit'), QUIT_LIGHT_RESTORE_TIMEOUT_MS);
        if (res && res.timedOut) writeStartupLog('Smart lights restore before quit timed out');
      }
    })().catch(() => {}).finally(() => app.quit());
    return;
  }
  // Websites blocked by this app stay blocked for every browser until something
  // unblocks them, and after a quit nothing would. Bounded, once; the next
  // launch tries again.
  if (!quitWebsitesAttempted && typeof contentBlocker !== 'undefined' && !QA_POWER_LOCK && !INSTALLER_QA_MODE && contentBlocker.isBlocked()) {
    quitWebsitesAttempted = true;
    event.preventDefault();
    Promise.race([
      contentBlocker.unblockSites(),
      new Promise(resolve => setTimeout(() => resolve({ success: false, timedOut: true }), QUIT_WEBSITES_TIMEOUT_MS))
    ]).then(result => {
      if (!result || !result.success) writeStartupLog('Websites still blocked at quit; the next launch tries again', { timedOut: Boolean(result && result.timedOut) });
    }).catch(() => {}).finally(() => app.quit());
    return;
  }
  // This process's own firewall rule pair is removed only by this process.
  // stopRemoteControl() awaits the server close before the removal starts, so
  // an un-awaited call below let Electron exit first and leak the pair on
  // every quit. Hold the quit for it, bounded and once.
  if (!quitFirewallCleanupAttempted && firewallRulesOpenedByThisProcess) {
    quitFirewallCleanupAttempted = true;
    event.preventDefault();
    Promise.race([
      stopRemoteControl().then(() => ({ success: !firewallRulesOpenedByThisProcess })),
      new Promise(resolve => setTimeout(() => resolve({ success: false, timedOut: true }), QUIT_FIREWALL_CLEANUP_TIMEOUT_MS))
    ]).then(result => {
      if (!result || !result.success) writeStartupLog('Companion firewall rules not removed before quit; the next Same Wi-Fi start replaces them', { timedOut: Boolean(result && result.timedOut) });
    }).catch(() => {}).finally(() => app.quit());
    return;
  }
  completionGuardController?.abort();
  writeTimerLifecycle('App quitting');
  app.isQuitting = true;
  if (tray && !tray.isDestroyed()) tray.destroy();
  tray = null;
  if (companionNetworkMonitor) {
    clearInterval(companionNetworkMonitor);
    companionNetworkMonitor = null;
  }
  clearTimerInterval();
  profileRitualContext.clear();
  globalShortcut.unregisterAll();
  stopRemoteControl();
  idleDetection.stopMonitoring();
  if (weeklyRecapInterval) { clearInterval(weeklyRecapInterval); weeklyRecapInterval = null; }
  bedtimeReminder.stopReminder();
});
