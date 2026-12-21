/* The browser demo's stand-in for preload.js (demo/build-web-demo.js puts it
   in front of renderer.js). The app itself is unchanged: the same index.html,
   renderer and styles as the Windows build.

   - Timer, pause, snooze and cancel run in the renderer's own browser preview
     (fallbackApi), always in Test Mode: nothing is powered off.
   - The nights, receipts, sealed proof, 30-night grid and last night's wake
     were made by the app's own main-process code (demo/seed.js) on made-up
     nights, then moved so the latest night is always last night.
   - Four pretend WiZ lights answer the Lights page and the countdown steps.
   - "When my download finishes" pretends the download ends 8 seconds later.
   Anything else that needs Windows says so and changes nothing. */
(function () {
  'use strict';
  const SEED = window.LO_DEMO_SEED;
  if (!SEED) return;
  const DEMO = 'This works in the Windows app. The demo changed nothing.';
  const refuse = (message = DEMO) => ({ success: false, code: 'DEMO', message });
  const clone = v => JSON.parse(JSON.stringify(v));

  // -- Move the seed's nights onto the visitor's calendar -----------------------
  // Seeded wall-clock times (stored in UTC fields) become the same wall-clock
  // times here, shifted by whole days so the seed's "today" is today.
  const seedToday = new Date(SEED.today);
  const now = new Date();
  const DAY = 86400000;
  const shiftDays = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(seedToday.getUTCFullYear(), seedToday.getUTCMonth(), seedToday.getUTCDate())) / DAY);
  const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
  const NIGHT = /^\d{4}-\d\d-\d\d$/;
  const local = ms => { const d = new Date(ms); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + shiftDays, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()); };
  const night = key => { const [y, m, d] = key.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + shiftDays)); return t.toISOString().slice(0, 10); };
  const clock = ms => local(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const usDate = (m, d, y) => new Date(y, m - 1, d + shiftDays).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const EPOCH_KEYS = new Set(['wokeAt', 'sleptAt', 'at', 'requestedAtMs']);
  function move(value, key) {
    if (typeof value === 'string') {
      if (ISO.test(value)) return local(Date.parse(value)).toISOString();
      if (NIGHT.test(value)) return night(value);
      return value
        .replace(/\{\{time:([^}]+)\}\}/g, (_, t) => clock(Date.parse(t)))
        .replace(/ on (\d{1,2})\/(\d{1,2})\/(\d{4})/g, (_, m, d, y) => ` on ${usDate(+m, +d, +y)}`);
    }
    if (typeof value === 'number' && EPOCH_KEYS.has(key) && value > 1e12) return local(value).getTime();
    if (Array.isArray(value)) return value.map(v => move(v, key));
    if (value && typeof value === 'object') { const out = {}; for (const [k, v] of Object.entries(value)) out[k] = move(v, k); return out; }
    return value;
  }
  const S = move(clone(SEED));

  // -- Four pretend WiZ lights ---------------------------------------------------
  const LIGHTS = [
    ['192.168.1.41', 'Sofa lamp', 'Living room', { on: true, level: 80, white: 2700 }, true],
    ['192.168.1.42', 'Ceiling', 'Living room', { on: true, level: 100, white: 4000 }, true],
    ['192.168.1.43', 'Desk strip', 'Office', { on: true, level: 60, color: '#ff9d4d' }, true],
    ['192.168.1.44', 'Bedside', 'Bedroom', { on: false, level: 30, white: 2200 }, false]
  ].map(([id, name, room, st, canColor]) => ({ id, provider: 'wiz', name, room, reachable: true, stateKnown: true, on: st.on, level: st.level,
    white: st.white || null, color: st.color || null, scene: null, canColor, canWhite: true, canScene: true, readOnly: false, brand: 'wiz' }));
  const lightsView = () => ({ success: true, code: 'OK', ready: true, provider: 'wiz', runHoldsLights: false, lights: clone(LIGHTS),
    rooms: [...new Set(LIGHTS.map(l => l.room))].sort(), message: `${LIGHTS.length} of ${LIGHTS.length} WiZ lights answered. (Demo lights: nothing real changes.)` });
  function setLights({ ids = [], change = {} } = {}) {
    const results = ids.map(id => {
      const l = LIGHTS.find(x => x.id === id);
      if (!l) return { id, ok: false, code: 'UNKNOWN_LIGHT' };
      if ('on' in change) l.on = change.on;
      if ('level' in change) { l.level = change.level; l.on = true; }
      if ('white' in change) { l.white = change.white; l.color = null; l.scene = null; l.on = true; }
      if ('color' in change) { l.color = change.color; l.white = null; l.scene = null; l.on = true; }
      if ('scene' in change) { l.scene = change.scene; l.white = null; l.color = null; l.on = true; }
      return { id, ok: true };
    });
    const ok = results.filter(r => r.ok).length;
    return { success: ok === results.length, code: ok === results.length ? 'OK' : 'PARTIAL', provider: 'wiz',
      message: `${ok} of ${results.length} light${results.length === 1 ? '' : 's'} confirmed. (Demo lights.)`, confirmed: ok, total: results.length,
      skippedOff: 0, unconfirmed: results.filter(r => !r.ok).map(r => r.id), releasedFromRun: [], lights: results };
  }

  // -- "When my download finishes" -------------------------------------------------
  let waiting = null;
  let afterMediaListener = null;
  const fallback = () => window.__loFallbackApi || {};
  function armAfterMedia(request = {}) {
    if (waiting) clearTimeout(waiting.timer);
    const graceSeconds = Number(request.graceSeconds) || 120;
    const view = { success: true, armed: true, kind: request.kind || 'download', label: request.label || '', graceSeconds };
    const done = request.kind === 'app' ? `${request.label || 'The app'} closed.` : request.kind === 'video' ? 'Your video ended.' : 'Your download finished.';
    waiting = { view, timer: setTimeout(() => {
      waiting = null;
      if (afterMediaListener) afterMediaListener({ armed: false });
      window.dispatchEvent(new CustomEvent('lo-demo-note', { detail: `${done} (Pretend, in the demo.) A ${Math.round(graceSeconds / 60)}-minute Test Mode timer started.` }));
      fallback().startTimer?.({ durationSeconds: graceSeconds, action: request.action || 'sleep', dryRun: true });
    }, 8000) };
    return view;
  }

  let guards = { stayAsleep: S.nightGuards.stayAsleep, updateGuard: S.nightGuards.updateGuard };
  let steps = clone(S.countdownSteps.steps);
  const proListeners = [];

  const demo = {
    regionLocale: undefined,
    isDemo: true,
    getProStatus: async () => clone(S.proStatus),
    onProStatusChanged: cb => { proListeners.push(cb); return () => {}; },
    markProReminderSeen: async () => ({ success: true }),
    startProTrial: async () => refuse('The demo already shows every Pro tool.'),
    enterProKey: async () => refuse('Keys go into the Windows app. The demo already shows every Pro tool.'),
    getProTrialRecap: async () => ({ success: true, due: false }),
    requestFounderKey: async () => refuse(),
    getFounderEvidence: async () => refuse(),
    copyText: async text => { try { await navigator.clipboard.writeText(String(text)); return { success: true }; } catch { return refuse('Your browser would not copy that.'); } },

    // Proof
    listReceipts: async limit => clone(S.receipts.slice(0, Number(limit) || 20)),
    getLatestReceipt: async () => clone(S.latestReceipt),
    getReceiptStats: async () => clone(S.receiptStats),
    clearReceipts: async () => refuse('The demo keeps its sample receipts.'),
    exportReceipts: async () => refuse(),
    listProofTimeline: async () => clone(S.proofList),
    verifyProofTimeline: async () => clone(S.proofVerify),
    previewProofTimelineExport: async () => clone(S.proofExportPreview),
    exportProofTimeline: async () => refuse('Saving a signed export works in the Windows app.'),
    getProofGrid: async () => clone(S.grid),

    // Morning Proof and the night guards (Pro)
    getNightWakeReport: async () => clone(S.wakeView),
    getWakeFixes: async () => clone(S.wakeFixes),
    stopWaking: async () => refuse('In the Windows app this stops it waking the PC, with one press to undo. The demo changed nothing.'),
    undoWakeFix: async () => refuse(),
    getNightGuards: async () => ({ ...clone(S.nightGuards), ...guards }),
    setNightGuards: async patch => { guards = { ...guards, ...(patch || {}) }; return { success: true, ...guards, pro: true }; },
    getNightGuardAlarm: async () => ({ success: true, set: false, at: null }),
    getUpdateGuard: async () => ({ ...clone(S.updateGuard), on: guards.updateGuard }),
    checkWifiCoverage: async () => refuse('Wi-Fi checks need your router. The demo has none.'),

    // Lights, and lights at countdown times
    listLights: async () => lightsView(),
    setLights: async request => setLights(request),
    getCountdownSteps: async () => ({ success: true, steps: clone(steps), run: null }),
    setCountdownSteps: async input => { const list = Array.isArray(input) ? input : input && input.steps; if (Array.isArray(list)) steps = clone(list); return { success: true, steps: clone(steps) }; },

    // Waiting for something to finish
    armAfterMedia: async request => armAfterMedia(request),
    cancelAfterMedia: async () => { if (waiting) clearTimeout(waiting.timer); waiting = null; return { success: true, armed: false }; },
    getAfterMedia: async () => (waiting ? clone(waiting.view) : { success: true, armed: false }),
    onAfterMedia: cb => { afterMediaListener = cb; return () => {}; },
    getWaitForApps: async () => ({ success: true, apps: [{ name: 'HandBrake.exe', label: 'HandBrake' }, { name: 'obs64.exe', label: 'OBS Studio' }, { name: 'steam.exe', label: 'Steam' }] })
  };

  // Everything else: the renderer's own browser preview, else not here (the
  // same as the plain browser preview the app is tested in).
  window.electronAPI = new Proxy(demo, {
    get(target, key) {
      if (key in target) return target[key];
      const fb = fallback();
      return key in fb ? fb[key] : undefined;
    },
    has(target, key) { return key in target || key in fallback(); }
  });
  window.loDemo = { seed: S, shiftDays };
})();
