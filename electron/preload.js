const { contextBridge, ipcRenderer } = require('electron');

// Must match main.js exactly: main only engages its QA power lock for '1' or
// the flag, so the renderer must never act as proof mode on any other value.
const DESKTOP_UX_PROOF = process.argv.includes('--lo-qa-proof=1') && (process.argv.includes('--desktop-ux-proof') || process.env.LIGHTS_OUT_DESKTOP_UX_GATE === '1');

// The Windows regional format main passed in (validated BCP 47, or '').
const REGION_LOCALE = ((process.argv.find(a => a.startsWith('--lo-region-locale=')) || '').slice('--lo-region-locale='.length).match(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,4}$/) || [''])[0];

// Secure IPC bridge
contextBridge.exposeInMainWorld('electronAPI', {
  regionLocale: REGION_LOCALE,
  // Timer control
  startTimer: (options, action) => ipcRenderer.invoke('start-timer', options, action),
  cancelTimer: () => ipcRenderer.invoke('cancel-timer'),
  pauseTimer: () => ipcRenderer.invoke('pause-timer'),
  resumeTimer: () => ipcRenderer.invoke('resume-timer'),
  snoozeTimer: (seconds, reason) => ipcRenderer.invoke('snooze-timer', seconds, reason),

  // Override Tax
  assessSnoozeCost: () => ipcRenderer.invoke('assess-snooze-cost'),
  getOverrideTaxStats: () => ipcRenderer.invoke('get-override-tax-stats'),
  getOverrideTaxConfig: () => ipcRenderer.invoke('get-override-tax-config'),
  updateOverrideTaxConfig: (updates) => ipcRenderer.invoke('update-override-tax-config', updates),
  
  // Autopilot Bedtime
  getAutopilotStatus: () => ipcRenderer.invoke('get-autopilot-status'),
  getLearnedBedtime: () => ipcRenderer.invoke('get-learned-bedtime'),
  enableAutopilot: (enabled) => ipcRenderer.invoke('enable-autopilot', enabled),
  
  // Ritual Mode
  ritualStart: (steps) => ipcRenderer.invoke('ritual-start', steps),
  ritualAdvance: () => ipcRenderer.invoke('ritual-advance'),
  ritualSkip: () => ipcRenderer.invoke('ritual-skip'),
  ritualCancel: () => ipcRenderer.invoke('ritual-cancel'),
  ritualState: () => ipcRenderer.invoke('ritual-state'),
  ritualConfig: () => ipcRenderer.invoke('ritual-config'),
  onRitualStep: (cb) => ipcRenderer.on('ritual-step', (_, d) => cb(d)),
  onRitualComplete: (cb) => ipcRenderer.on('ritual-complete', (_, d) => cb(d)),
  
  // Stats Dashboard
  getFullDashboard: () => ipcRenderer.invoke('get-full-dashboard'),
  getSuggestions: () => ipcRenderer.invoke('get-suggestions'),
  
  // Autopilot events
  onAutopilotWarning: (cb) => ipcRenderer.on('autopilot-warning', (_, d) => cb(d)),
  onAutopilotStarted: (cb) => ipcRenderer.on('autopilot-started', (_, d) => cb(d)),
  
  // System info
  getSystemInfo: () => ipcRenderer.invoke('get-system-info'),
  getSuspendCapabilities: (options) => ipcRenderer.invoke('get-suspend-capabilities', options),
  getAppSettings: () => ipcRenderer.invoke('get-app-settings'),
  saveAppSettings: (settings) => ipcRenderer.invoke('save-app-settings', settings),
  // Clock Studio faces: validated in main (clockFaces.js), appearance only.
  clockFaceParse: (text) => ipcRenderer.invoke('clock-face-parse', text),
  clockFaceOpen: () => ipcRenderer.invoke('clock-face-open'),
  clockFaceExport: (face) => ipcRenderer.invoke('clock-face-export', face),
  // Studio Store (storeService.js): every value is validated again in main.
  studio: {
    customGet: () => ipcRenderer.invoke('studio-custom-get'),
    customSave: (face, id) => ipcRenderer.invoke('studio-custom-save', face, id),
    customDelete: (id) => ipcRenderer.invoke('studio-custom-delete', id),
    customUse: (target, id) => ipcRenderer.invoke('studio-custom-use', target, id),
    pickPicture: () => ipcRenderer.invoke('studio-picture-pick'),
    backdropGet: place => ipcRenderer.invoke('studio-backdrop-get', place),
    backdropPick: place => ipcRenderer.invoke('studio-backdrop-pick', place),
    presetFromMode: (id) => ipcRenderer.invoke('studio-timer-preset-from-mode', id),
    saveMode: (preset) => ipcRenderer.invoke('studio-mode-save', preset),
    shareParse: (text) => ipcRenderer.invoke('studio-share-parse', text),
    watchFaceOpen: () => ipcRenderer.invoke('studio-watchface-open'),
    shareOpen: () => ipcRenderer.invoke('studio-share-open'),
    maker: () => ipcRenderer.invoke('studio-maker'),
    publish: (kind, item, options) => ipcRenderer.invoke('studio-publish', kind, item, options),
    catalogGet: () => ipcRenderer.invoke('studio-catalog-get'),
    catalogRefresh: (url) => ipcRenderer.invoke('studio-catalog-refresh', url),
    catalogSetUrl: (url) => ipcRenderer.invoke('studio-catalog-set-url', url),
    install: (input) => ipcRenderer.invoke('studio-install', input),
    looksGet: () => ipcRenderer.invoke('studio-looks-get'),
    lookSave: (look, id) => ipcRenderer.invoke('studio-look-save', look, id),
    lookDelete: (id) => ipcRenderer.invoke('studio-look-delete', id),
    lookToScene: (look, name) => ipcRenderer.invoke('studio-look-to-scene', look, name),
    powerState: () => ipcRenderer.invoke('studio-power-state'),
    onPowerChange: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, info) => callback({ onBattery: Boolean(info && info.onBattery) });
      ipcRenderer.on('studio-power-changed', listener);
      return () => ipcRenderer.removeListener('studio-power-changed', listener);
    }
  },
  resumeRecoverableTimer: () => ipcRenderer.invoke('resume-recoverable-timer'),
  discardRecoverableTimer: () => ipcRenderer.invoke('discard-recoverable-timer'),
  
  // Window control
  minimizeWindow: () => ipcRenderer.send('minimize-window'),
  toggleMaximizeWindow: () => ipcRenderer.send('toggle-maximize-window'),
  closeWindow: () => ipcRenderer.send('close-window'),
  quitApp: () => ipcRenderer.send('quit-app'),
  warningClosed: () => ipcRenderer.send('warning-closed'),
  startupNoticeSeen: () => ipcRenderer.send('startup-notice-seen'),
  toggleMiniMode: () => ipcRenderer.send('toggle-mini-mode'),
  setWindowOpacity: (value) => ipcRenderer.send('set-window-opacity', value),
  fitWindowHeight: (height) => ipcRenderer.send('fit-window-height', height),
  setFullScreenClock: (flag) => ipcRenderer.invoke('set-fullscreen-clock', flag),
  onFullScreenChanged: (cb) => ipcRenderer.on('fullscreen-changed', (e, isFullScreen) => cb(isFullScreen)),
  
  // Notifications & sounds
  showNotification: (title, body) => ipcRenderer.send('show-notification', title, body),
  playSound: (soundType) => ipcRenderer.send('play-sound', soundType),
  setProgress: (percent, mode) => ipcRenderer.send('set-progress', percent, mode),
  
  // Timer events from backend
  onTimerUpdate: (callback) => {
    ipcRenderer.on('timer-update', (event, data) => callback(data));
  },
  
  // Mini mode changes
  onMiniModeChanged: (callback) => {
    ipcRenderer.on('mini-mode-changed', (event, isMini) => callback(isMini));
  },
  
  // Sound playback from main
  onPlaySound: (callback) => {
    ipcRenderer.on('play-sound', (event, soundType) => callback(soundType));
  },

  // Last Light finale trigger from main
  onPlayLastLight: (callback) => {
    ipcRenderer.on('play-last-light', (event, payload) => callback(payload));
  },

  // Dim phase events from main
  onDimPhaseStarted: (callback) => {
    ipcRenderer.on('dim-phase-started', (event, data) => callback(data));
  },
  onDimPhaseEnded: (callback) => {
    ipcRenderer.on('dim-phase-ended', () => callback());
  },
  
  // External links
  openExternal: (url) => ipcRenderer.send('open-external', url),

  // Smart Lights
  getSmartLightConfig: () => ipcRenderer.invoke('get-smartlight-config'),
  saveSmartLightConfig: (settings) => ipcRenderer.invoke('save-smartlight-config', settings),
  testSmartLightConnection: () => ipcRenderer.invoke('test-smartlight-connection'),
  testSmartLightAction: () => ipcRenderer.invoke('test-smartlight-action'),
  // The Lights panel: IDs only, main maps and checks them.
  listLights: () => ipcRenderer.invoke('list-lights'),
  setLights: (request) => ipcRenderer.invoke('set-lights', request),
  listLightScenes: () => ipcRenderer.invoke('list-light-scenes'),
  applyLightScene: (ref) => ipcRenderer.invoke('apply-light-scene', ref),
  saveLightScene: (request) => ipcRenderer.invoke('save-light-scene', request),
  updateLightScene: (request) => ipcRenderer.invoke('update-light-scene', request),
  deleteLightScene: (request) => ipcRenderer.invoke('delete-light-scene', request),
  getLightRules: () => ipcRenderer.invoke('get-light-rules'),
  saveLightRules: (rules) => ipcRenderer.invoke('save-light-rules', rules),
  setRunLightRules: (enabled) => ipcRenderer.invoke('set-run-light-rules', enabled),
  saveSunLocation: (location) => ipcRenderer.invoke('save-sun-location', location),
  onLightRuleOutcome: (cb) => ipcRenderer.on('light-rule-outcome', () => cb()),
  getWifiTimers: () => ipcRenderer.invoke('get-wifi-timers'),
  saveWifiTimers: (timers) => ipcRenderer.invoke('save-wifi-timers', timers),
  saveWifiDeviceNames: (names) => ipcRenderer.invoke('save-wifi-device-names', names),
  setRunWifiTimers: (enabled) => ipcRenderer.invoke('set-run-wifi-timers', enabled),
  onWifiTimerOutcome: (cb) => ipcRenderer.on('wifi-timer-outcome', () => cb()),
  // A timer rule's outcome was recorded (started, skipped or missed).
  onRoutineOutcome: (cb) => ipcRenderer.on('routine-outcome', () => cb()),
  // Windows confirmed (or refuted) the outcome of one or more receipts.
  onReceiptsChanged: (cb) => ipcRenderer.on('receipts-changed', (_, d) => cb(d)),
  previewLightCue: (name, action) => ipcRenderer.invoke('preview-light-cue', name, action),
  discoverHueBridge: () => ipcRenderer.invoke('discover-hue-bridge'),
  discoverWizLights: () => ipcRenderer.invoke('discover-wiz-lights'),
  registerHueBridge: (bridgeIp) => ipcRenderer.invoke('register-hue-bridge', bridgeIp),
  getHueLights: (bridgeIp, username) => ipcRenderer.invoke('get-hue-lights', bridgeIp, username),
  getHueGroups: (bridgeIp, username) => ipcRenderer.invoke('get-hue-groups', bridgeIp, username),

  // Profiles
  getAllProfiles: () => ipcRenderer.invoke('profiles-get-all'),
  getProfileById: (id) => ipcRenderer.invoke('profiles-get-by-id', id),
  createProfile: (data) => ipcRenderer.invoke('profiles-create', data),
  updateProfile: (id, data) => ipcRenderer.invoke('profiles-update', id, data),
  deleteProfile: (id) => ipcRenderer.invoke('profiles-delete', id),
  reorderProfiles: (orderedIds) => ipcRenderer.invoke('profiles-reorder', orderedIds),
  applyProfile: (id) => ipcRenderer.invoke('profiles-apply', id),
  getProfileHint: (profile) => ipcRenderer.invoke('profiles-get-hint', profile),
  exportProfiles: () => ipcRenderer.invoke('profiles-export'),
  routineFileList: () => ipcRenderer.invoke('routine-file-list'),
  handoffAction: (action, options = {}) => ipcRenderer.invoke('handoff-action', action, options),
  routineFilePreview: text => ipcRenderer.invoke('routine-file-preview', text),
  routineFileImport: (text, policy) => ipcRenderer.invoke('routine-file-import', text, policy),
  routineFileAdopt: options => ipcRenderer.invoke('routine-file-adopt', options),
  routineFileStart: id => ipcRenderer.invoke('routine-file-start', id),
  routineFileOpen: () => ipcRenderer.invoke('routine-file-open'),
  routineFileExport: selection => ipcRenderer.invoke('routine-file-export', selection),
  importProfiles: (jsonString) => ipcRenderer.invoke('profiles-import', jsonString),
  createDefaultProfiles: () => ipcRenderer.invoke('profiles-create-defaults'),

  // Calendar
  calendarParseText: (text) => ipcRenderer.invoke('calendar-parse-text', text),
  calendarImportUrl: (url) => ipcRenderer.invoke('calendar-import-url', url),
  calendarTestUrl: (url) => ipcRenderer.invoke('calendar-test-url', url),
  calendarGetUpcoming: (events, from, withinDays, maxCount) => ipcRenderer.invoke('calendar-get-upcoming', events, from, withinDays, maxCount),
  calendarCreateTimer: (evt, action, options) => ipcRenderer.invoke('calendar-create-timer', evt, action, options),
  calendarFormatTime: (isoString) => ipcRenderer.invoke('calendar-format-time', isoString),

  // Streaks + insights
  getStreaks: () => ipcRenderer.invoke('get-streaks'),
  getAchievementsCatalog: () => ipcRenderer.invoke('get-achievements-catalog'),
  getWeeklyReport: () => ipcRenderer.invoke('get-weekly-report'),
  getSleepScore: () => ipcRenderer.invoke('get-sleep-score'),
  getStreaksHistory: () => ipcRenderer.invoke('get-streaks-history'),
  getStreaksTrend: (granularity) => ipcRenderer.invoke('get-streaks-trend', granularity),

  // Custom Last Light sequences
  addCustomSequence: (seq) => ipcRenderer.invoke('add-custom-sequence', seq),
  removeCustomSequence: (id) => ipcRenderer.invoke('remove-custom-sequence', id),

  // Desktop widget
  toggleWidget: () => ipcRenderer.invoke('toggle-widget'),
  onWidgetUpdate: (callback) => {
    ipcRenderer.on('widget-update', (event, data) => callback(data));
  },
  closeWidget: () => ipcRenderer.send('close-widget'),

  // Browser awareness
  getOpenBrowsers: () => ipcRenderer.invoke('get-open-browsers'),
  onBrowserWarning: (callback) => {
    ipcRenderer.on('browser-warning', (event, data) => callback(data));
  },
  onRemoteAction: (callback) => {
    ipcRenderer.on('remote-action', (event, data) => callback(data));
  },

  // First Light (wake-up alarm)
  scheduleWakeAlarm: (alarmTime) => ipcRenderer.invoke('schedule-wake-alarm', alarmTime),
  removeWakeAlarm: () => ipcRenderer.invoke('remove-wake-alarm'),
  getWakeAlarmStatus: () => ipcRenderer.invoke('get-wake-alarm-status'),
  onFirstLightStarted: (callback) => {
    ipcRenderer.on('first-light-started', () => callback());
  },
  onFirstLightTick: (callback) => {
    ipcRenderer.on('first-light-tick', (event, data) => callback(data));
  },
  onFirstLightEnded: (callback) => {
    ipcRenderer.on('first-light-ended', () => callback());
  },

  // Auto-update
  checkForUpdate: () => ipcRenderer.invoke('check-for-update'),
  downloadVerifiedUpdate: () => ipcRenderer.invoke('download-verified-update'),
  getUpdateStatus: () => ipcRenderer.invoke('get-update-status'),
  onUpdateAvailable: (callback) => {
    ipcRenderer.on('update-available', (event, data) => callback(data));
  },
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  copyDiagnostics: () => ipcRenderer.invoke('copy-diagnostics'),
  copyText: text => ipcRenderer.invoke('copy-text', text),
  openBugReport: () => ipcRenderer.send('open-bug-report'),

  // Data export/import
  exportAllData: () => ipcRenderer.invoke('export-all-data'),
  importAllData: (jsonData, options) => ipcRenderer.invoke('import-all-data', jsonData, options),

  // Calendar providers
  getCalendarProviders: () => ipcRenderer.invoke('get-calendar-providers'),
  fetchCalendarEvents: (withinDays) => ipcRenderer.invoke('fetch-calendar-events', withinDays),
  saveCalendarSettings: (calSettings) => ipcRenderer.invoke('save-calendar-settings', calSettings),
  getCalendarSettings: () => ipcRenderer.invoke('get-calendar-settings'),
  // Receive-only (UI-R3 Fire 09): no arguments, reads which calendar feeds the
  // last Schedule fetch reached. It can never change settings or start anything.
  getCalendarFetchStatus: () => ipcRenderer.invoke('get-calendar-fetch-status'),

  // Companion PWA
  getCompanionStatus: () => ipcRenderer.invoke('get-companion-status'),

  // Remote control gating (companion + family). Off by default.
  getRemoteControl: () => ipcRenderer.invoke('get-remote-control'),
  setRemoteControlMode: (mode) => ipcRenderer.invoke('set-remote-control-mode', mode),
  setRemoteControlPort: (port) => ipcRenderer.invoke('set-remote-control-port', port),
  retryRemoteControl: () => ipcRenderer.invoke('retry-remote-control'),
  regenerateRemoteToken: () => ipcRenderer.invoke('regenerate-remote-token'),
  generateQr: (text) => ipcRenderer.invoke('generate-qr', text),
  onRemoteControlStatus: (callback) => {
    ipcRenderer.on('remote-control-status', (event, data) => callback(data));
  },

  // Family mode
  getFamilyPeers: () => ipcRenderer.invoke('get-family-peers'),
  familyRemoteStart: (ip, durationSeconds, action) => ipcRenderer.invoke('family-remote-start', ip, durationSeconds, action),
  familyRemotePause: (ip) => ipcRenderer.invoke('family-remote-pause', ip),
  familyRemoteResume: (ip) => ipcRenderer.invoke('family-remote-resume', ip),
  familyRemoteCancel: (ip) => ipcRenderer.invoke('family-remote-cancel', ip),
  familyRemoteSnooze: (ip, seconds) => ipcRenderer.invoke('family-remote-snooze', ip, seconds),

  // Media
  getMediaSessions: () => ipcRenderer.invoke('get-media-sessions'),
  onMediaPaused: (cb) => ipcRenderer.on('media-paused', (e, data) => cb(data)),
  onUnsavedWorkWarning: (cb) => ipcRenderer.on('unsaved-work-warning', (e, data) => cb(data)),
  onBusyWait: (cb) => ipcRenderer.on('busy-wait', (e, data) => cb(data)),
  onWifiGuardStatus: (cb) => ipcRenderer.on('wifi-guard-status', (e, data) => cb(data)),

  // WiFi Guard
  wifiGuardScan: () => ipcRenderer.invoke('wifi-guard-scan'),
  wifiGuardFindRouter: () => ipcRenderer.invoke('wifi-guard-find-router'),
  wifiGuardBlock: () => ipcRenderer.invoke('wifi-guard-block'),
  wifiGuardLive: () => ipcRenderer.invoke('wifi-guard-live'),
  wifiGuardUnblock: () => ipcRenderer.invoke('wifi-guard-unblock'),
  wifiGuardCheckRouter: () => ipcRenderer.invoke('wifi-guard-check-router'),
  saveWifiGuardSettings: (s) => ipcRenderer.invoke('save-wifi-guard-settings', s),
  getWifiGuardSettings: () => ipcRenderer.invoke('get-wifi-guard-settings'),

  // Content Blocker
  contentBlock: (list) => ipcRenderer.invoke('content-block', list),
  contentUnblock: () => ipcRenderer.invoke('content-unblock'),
  contentBlockStatus: () => ipcRenderer.invoke('content-block-status'),
  saveContentBlockerSettings: (s) => ipcRenderer.invoke('save-content-blocker-settings', s),
  getContentBlockerSettings: () => ipcRenderer.invoke('get-content-blocker-settings'),
  onContentBlocked: (cb) => ipcRenderer.on('content-blocked', (e, data) => cb(data)),

  // Accountability
  saveAccountabilitySettings: (s) => ipcRenderer.invoke('save-accountability-settings', s),
  getAccountabilitySettings: () => ipcRenderer.invoke('get-accountability-settings'),
  testAccountabilityPartner: (p) => ipcRenderer.invoke('test-accountability-partner', p),

  // Focus Sessions
  focusStart: (preset, custom) => ipcRenderer.invoke('focus-start', preset, custom),
  focusPause: () => ipcRenderer.invoke('focus-pause'),
  focusResume: () => ipcRenderer.invoke('focus-resume'),
  focusStop: () => ipcRenderer.invoke('focus-stop'),
  focusState: () => ipcRenderer.invoke('focus-state'),
  onFocusTick: (cb) => ipcRenderer.on('focus-tick', (e, data) => cb(data)),
  onFocusPhase: (cb) => ipcRenderer.on('focus-phase', (e, data) => cb(data)),
  onFocusComplete: (cb) => ipcRenderer.on('focus-complete', (e, data) => cb(data)),

  // Screen Time
  getScreenTime: () => ipcRenderer.invoke('get-screen-time'),
  getRealityCheck: () => ipcRenderer.invoke('get-reality-check'),
  onRealityCheck: (cb) => ipcRenderer.on('reality-check', (e, data) => cb(data)),

  // Sleep Debt
  getSleepDebt: () => ipcRenderer.invoke('get-sleep-debt'),
  setSleepTarget: (h) => ipcRenderer.invoke('set-sleep-target', h),
  setWakeTime: (t) => ipcRenderer.invoke('set-wake-time', t),

  // Emergency Override
  getOverrideConsequences: () => ipcRenderer.invoke('get-override-consequences'),
  executeOverride: (reason) => ipcRenderer.invoke('execute-override', reason),

  // Run Receipts / Morning Proof
  getLatestReceipt: () => ipcRenderer.invoke('get-latest-receipt'),
  listReceipts: (limit) => ipcRenderer.invoke('list-receipts', limit),
  exportReceipts: () => ipcRenderer.invoke('export-receipts'),
  clearReceipts: () => ipcRenderer.invoke('clear-receipts'),
  eraseHistory: (options) => ipcRenderer.invoke('erase-history', options),
  armAfterMedia: (request) => ipcRenderer.invoke('arm-after-media', request),
  cancelAfterMedia: () => ipcRenderer.invoke('cancel-after-media'),
  getWaitForApps: () => ipcRenderer.invoke('wait-for-apps'),
  getWakeFixes: () => ipcRenderer.invoke('wake-fixes-get'),
  stopWaking: (request) => ipcRenderer.invoke('wake-fix-stop', request),
  undoWakeFix: (id) => ipcRenderer.invoke('wake-fix-undo', id),
  getAfterMedia: () => ipcRenderer.invoke('get-after-media'),
  onAfterMedia: (callback) => { ipcRenderer.on('after-media', (_event, status) => callback(status)); },
  getReceiptStats: () => ipcRenderer.invoke('get-receipt-stats'),
  // Nightly proof timeline (signed per night, checkable offline)
  listProofTimeline: (limit) => ipcRenderer.invoke('proof-timeline-list', limit),
  verifyProofTimeline: () => ipcRenderer.invoke('proof-timeline-verify'),
  exportProofTimeline: () => ipcRenderer.invoke('proof-timeline-export'),
  previewProofTimelineExport: () => ipcRenderer.invoke('proof-timeline-export-preview'),

  // Lights Out Pro: key, free 14-day trial, recap (all local)
  getProStatus: () => ipcRenderer.invoke('pro-status'),
  markProReminderSeen: (which) => ipcRenderer.invoke('pro-reminder-seen', which),
  startProTrial: () => ipcRenderer.invoke('pro-start-trial'),
  getProofGrid: () => ipcRenderer.invoke('proof-grid'),
  getCountdownSteps: () => ipcRenderer.invoke('countdown-steps-get'),
  setCountdownSteps: (steps) => ipcRenderer.invoke('countdown-steps-set', { steps }),
  getFounderEvidence: () => ipcRenderer.invoke('pro-founder-evidence'),
  requestFounderKey: () => ipcRenderer.invoke('pro-founder-request'),
  getNightWakeReport: () => ipcRenderer.invoke('night-wake-report'),
  getNightGuards: () => ipcRenderer.invoke('night-guards-get'),
  getNightGuardAlarm: () => ipcRenderer.invoke('night-guards-alarm'),
  setNightGuards: (patch) => ipcRenderer.invoke('night-guards-set', patch),
  getUpdateGuard: () => ipcRenderer.invoke('night-update-guard'),
  checkWifiCoverage: () => ipcRenderer.invoke('wifi-coverage-check'),
  enterProKey: (text) => ipcRenderer.invoke('pro-enter-key', String(text || '').slice(0, 2048)),
  getProTrialRecap: () => ipcRenderer.invoke('pro-trial-recap'),
  markProRecapSeen: () => ipcRenderer.invoke('pro-recap-seen'),
  onProStatusChanged: (cb) => ipcRenderer.on('pro-status-changed', (_event, status) => cb(status)),
  onProRequired: (cb) => ipcRenderer.on('pro-required', (_event, info) => cb(info)),

  // Night Modes
  getNightModesCatalogue: () => ipcRenderer.invoke('get-night-modes-catalogue'),
  getNightMode: (id) => ipcRenderer.invoke('get-night-mode', id),
  resolveNightMode: (id) => ipcRenderer.invoke('resolve-night-mode', id),
  useNightModeTonight: (id) => ipcRenderer.invoke('use-night-mode-tonight', id),
  listHouseModes: () => ipcRenderer.invoke('list-house-modes'),
  saveHouseModes: (modes) => ipcRenderer.invoke('save-house-modes', modes),
  startHouseMode: (id, tonight) => ipcRenderer.invoke('start-house-mode', id, tonight),
  onHouseModeWifi: (callback) => ipcRenderer.on('house-mode-wifi', (_event, data) => callback(data)),
  calendarSignInStatus: () => ipcRenderer.invoke('calendar-sign-in-status'),
  calendarSignIn: (provider) => ipcRenderer.invoke('calendar-sign-in', provider),
  calendarSignInCancel: (provider) => ipcRenderer.invoke('calendar-sign-in-cancel', provider),
  calendarSignOut: (provider) => ipcRenderer.invoke('calendar-sign-out', provider),
  getHueBridgeRules: () => ipcRenderer.invoke('get-hue-bridge-rules'),
  setHueBridgeRules: (enabled) => ipcRenderer.invoke('set-hue-bridge-rules', enabled),
  syncHueBridgeRules: () => ipcRenderer.invoke('sync-hue-bridge-rules'),
  onHueBridgeRulesStatus: (callback) => ipcRenderer.on('hue-bridge-rules-status', (_event, data) => callback(data)),
  onNightModeHouse: (callback) => ipcRenderer.on('night-mode-house', (_event, data) => callback(data)),

  // Idle Detection
  getIdleSeconds: () => ipcRenderer.invoke('get-idle-seconds'),
  setIdleThreshold: (sec) => ipcRenderer.invoke('set-idle-threshold', sec),
  onIdleDetected: (cb) => ipcRenderer.on('idle-detected', (e, data) => cb(data)),
  onUserReturned: (cb) => ipcRenderer.on('user-returned', () => cb()),

  // Bedtime Reminder
  setBedtimeReminder: (min) => ipcRenderer.invoke('set-bedtime-reminder', min),
  onBedtimeReminder: (cb) => ipcRenderer.on('bedtime-reminder', (e, data) => cb(data)),

  // Morning Routine / Briefing
  onMorningBriefing: (cb) => ipcRenderer.on('morning-briefing', (e, data) => cb(data)),

  // Calendar Auto-Start
  setCalendarAutoStart: (enabled) => ipcRenderer.invoke('set-calendar-auto-start', enabled),

  // Open settings from tray
  onOpenSettings: (callback) => {
    ipcRenderer.on('open-settings', () => callback());
  },

  // Native desktop UX proof bridge. The renderer owns the public readiness
  // object so it can mark ready only after its complete async bootstrap.
  ...(DESKTOP_UX_PROOF ? {
    desktopUxProof: {
      enabled: true,
      version: 1,
      getStartInvocations: () => ipcRenderer.invoke('get-start-invocations'),
      clearStartInvocations: () => ipcRenderer.invoke('clear-start-invocations'),
      getRealPowerActions: () => ipcRenderer.invoke('get-real-power-actions')
    }
  } : {})
});
