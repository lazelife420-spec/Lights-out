/* global api, state, showToast, notify, startTimer, handleSidebarNavigation, openSettingsCategory, formatClock, SoundSystem */
// One tap (v11.8): the Timer screen leads with one big "Put the house to bed"
// button, a guided first night follows the first run, and the detailed timer
// sits behind "Custom timer".
//
// - The button runs the first whole-house Mode through main's
//   start-house-mode, the same path as Modes › Whole house › Start. Main
//   validates the mode, applies Test Mode and owns every guard; nothing here
//   is trusted for safety.
// - Every line on the card comes from main's plan for that mode
//   (list-house-modes), so a step that would be skipped says so before the
//   tap, never after.
// - The first-night guide ticks each step from real state (receipts, light
//   and Wi-Fi Guard setup). Its progress (shown, hidden, one tap used, Proof
//   opened) is UI memory only, kept in localStorage.
// - User text (mode names) is written with textContent only.

// ── Model (pure; unit-tested in test/one-tap.test.js) ──────────────────────
const OneTapModel = (() => {
  'use strict';
  const VERBS = Object.freeze({ sleep: 'sleeps', shutdown: 'shuts down', hibernate: 'hibernates', lock: 'locks' });
  const ENDINGS = Object.freeze({ sleep: 'sleep', shutdown: 'shut down', hibernate: 'hibernate', lock: 'lock' });
  const FINISHED = Object.freeze(['completed', 'dry_run_completed', 'cancelled', 'interrupted', 'blocked', 'missed']);

  function primary(modes) {
    return Array.isArray(modes) && modes.length ? modes[0] : null;
  }

  function lengthText(minutes) {
    const m = Math.max(0, Math.round(Number(minutes) || 0));
    const h = Math.floor(m / 60);
    const r = m % 60;
    if (h && r) return `${h} h ${r} min`;
    if (h) return h === 1 ? '1 hour' : `${h} hours`;
    return `${r} min`;
  }

  // What one tap does, line by line, from main's plan. state:
  // 'on' happens, 'test' Test Mode holds it back, 'setup' needs setting up
  // first (fix names where), 'off' the mode leaves it alone.
  function parts(mode, opts = {}) {
    if (!mode) return [];
    const plan = mode.plan || {};
    const dryRun = Boolean(opts.dryRun);
    const verb = VERBS[mode.action] || 'ends';
    const out = [];
    out.push(dryRun
      ? { key: 'pc', state: 'test', text: `In ${lengthText(mode.minutes)}, this PC would ${ENDINGS[mode.action] || 'end'}`, note: 'Test Mode: nothing powers off' }
      : { key: 'pc', state: 'on', text: `In ${lengthText(mode.minutes)}, this PC ${verb}` });
    const lights = plan.lights || {};
    if (!mode.lights) out.push({ key: 'lights', state: 'off', text: 'Lights stay as they are' });
    else if (lights.run) out.push({ key: 'lights', state: 'on', text: `Lights go to ${opts.sceneName || 'your scene'} now` });
    else if (/test mode/i.test(lights.reason || '')) out.push({ key: 'lights', state: 'test', text: `Lights would go to ${opts.sceneName || 'your scene'}`, note: 'Test Mode leaves them alone' });
    else out.push({ key: 'lights', state: 'setup', text: 'Smart lights', note: 'Not set up yet', fix: 'lights' });
    const wifi = plan.wifi || {};
    if (mode.wifi !== 'block') out.push({ key: 'wifi', state: 'off', text: 'Wi-Fi stays on' });
    else if (wifi.run) out.push({ key: 'wifi', state: 'on', text: 'Wi-Fi paused for the countdown' });
    else if (/test mode/i.test(wifi.reason || '')) out.push({ key: 'wifi', state: 'test', text: 'Wi-Fi would pause', note: 'Test Mode keeps it on' });
    else if (/QA launch/i.test(wifi.reason || '')) out.push({ key: 'wifi', state: 'off', text: 'Wi-Fi stays on', note: 'QA launch' });
    else out.push({ key: 'wifi', state: 'setup', text: 'Wi-Fi pause', note: 'Not set up yet', fix: 'wifi' });
    return out;
  }

  // The line under the button: the mode, when the PC ends, and the mode.
  function buttonSub(mode, opts = {}) {
    if (!mode) return '';
    const now = opts.now instanceof Date ? opts.now : new Date();
    const at = new Date(now.getTime() + Math.max(0, Number(mode.minutes) || 0) * 60000);
    const clock = typeof opts.formatClock === 'function'
      ? opts.formatClock(at)
      : at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    // The TEST chip on the button already names Test Mode; say it once.
    if (opts.dryRun) return `${mode.name} · test run ends ${clock}`;
    return `${mode.name} · PC ${VERBS[mode.action] || 'ends'} at ${clock}`;
  }

  // The proof line: the latest finished run, in plain words.
  function proofLine(receipt, opts = {}) {
    if (!receipt || !FINISHED.includes(receipt.result)) return null;
    const when = new Date(receipt.endedAt || receipt.startedAt);
    if (Number.isNaN(when.getTime())) return null;
    const clock = typeof opts.formatClock === 'function'
      ? opts.formatClock(when)
      : when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const now = opts.now instanceof Date ? opts.now : new Date();
    const sameDay = when.toDateString() === now.toDateString();
    const yesterday = new Date(now.getTime() - 86400000).toDateString() === when.toDateString();
    const day = sameDay ? 'today' : yesterday ? 'last night' : when.toLocaleDateString([], { weekday: 'short' });
    const words = {
      completed: 'finished',
      dry_run_completed: 'test run finished',
      cancelled: 'cancelled',
      interrupted: 'interrupted',
      blocked: 'was blocked',
      missed: 'was missed'
    }[receipt.result];
    return `Last run ${words} ${day} at ${clock}. See the receipt`;
  }

  // The guide. ctx: { dryRun, hasFinishedRun, lightsReady, wifiReady,
  // oneTapUsed, proofSeen } -> steps in order. Optional steps never block
  // "done".
  function firstNightSteps(ctx = {}) {
    return [
      ctx.dryRun
        ? { id: 'rehearse', title: 'Rehearse once', sub: 'A 1-minute run in Test Mode. Nothing powers off; you get a receipt.', done: Boolean(ctx.hasFinishedRun), go: 'rehearse', goLabel: 'Rehearse now' }
        : { id: 'rehearse', title: 'Do one short run', sub: 'You chose Real. Your first run really ends this PC; cancel any time before it ends.', done: Boolean(ctx.hasFinishedRun) },
      { id: 'lights', title: 'Connect your lights', sub: 'WiZ, Hue or a webhook. About a minute.', optional: true, done: Boolean(ctx.lightsReady), go: 'lights', goLabel: 'Set up' },
      { id: 'wifi', title: 'Pause Wi-Fi for chosen devices', sub: 'Needs your router or a webhook. Experimental.', optional: true, done: Boolean(ctx.wifiReady), go: 'wifi', goLabel: 'Set up' },
      { id: 'tonight', title: 'Tonight, tap Put the house to bed', sub: 'Lights, Wi-Fi and this PC, together.', done: Boolean(ctx.oneTapUsed) },
      { id: 'proof', title: 'In the morning, check the receipt', sub: 'Proof shows what really happened, step by step.', done: Boolean(ctx.proofSeen), go: 'proof', goLabel: 'Open Proof' }
    ];
  }

  // The notice after a tap. Steps the card already showed as not set up are
  // not repeated; a step that failed is.
  function startToast(res, mode = {}) {
    if (!res || !res.success) return (res && res.message) || 'Nothing was changed.';
    const bits = [res.dryRun ? 'Test run started. Nothing will power off.' : `The house is winding down. This PC ${VERBS[mode.action] || 'ends'} in ${lengthText(mode.minutes)}; cancel any time.`];
    const s = res.steps || {};
    if (s.lights && s.lights.status === 'done') bits.push('Lights set.');
    else if (s.lights && s.lights.status === 'failed') bits.push(`Lights: ${s.lights.reason}.`);
    if (s.wifi && s.wifi.status === 'pending') bits.push('Wi-Fi paused until the timer ends.');
    return bits.join(' ');
  }

  // The goodnight pre-check: just before a tap starts the run, say what the
  // card could not know. rows: parts() for the fresh plan. lights: the
  // list-lights read (reachability only, never a change), or null when it
  // was not read. Steps the card shows as not set up are not repeated every
  // night. Returns { ok, heads, line }; line is null when all is set.
  function preCheck(rows, lights) {
    const heads = [];
    const lightsOn = (Array.isArray(rows) ? rows : []).some(r => r.key === 'lights' && r.state === 'on');
    if (lightsOn && lights && lights.ready !== false && lights.provider !== 'http') {
      const list = Array.isArray(lights.lights) ? lights.lights : [];
      if (lights.success === false) heads.push(lights.provider === 'hue' ? 'your Hue Bridge did not answer just now' : 'your lights did not answer just now');
      else if (list.length) {
        const quiet = list.filter(l => !l.reachable).length;
        if (quiet === list.length) heads.push(list.length === 1 ? 'your light did not answer just now' : `none of your ${list.length} lights answered just now`);
        else if (quiet) heads.push(`${quiet} of ${list.length} lights did not answer just now`);
      }
    }
    const line = heads.length ? `Heads up: ${heads.join('; ')}.` : null;
    return { ok: !heads.length, heads, line };
  }

  function guideDone(steps) {
    return steps.filter(s => !s.optional).every(s => s.done);
  }

  return { VERBS, primary, lengthText, parts, buttonSub, proofLine, startToast, preCheck, firstNightSteps, guideDone };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OneTapModel;

// ── First-night progress (UI memory only) ──────────────────────────────────
const FIRST_NIGHT_KEY = 'lightsout.firstNight';
function readFirstNight() {
  try { return JSON.parse(localStorage.getItem(FIRST_NIGHT_KEY) || 'null') || {}; } catch { return {}; }
}
function writeFirstNight(patch) {
  const next = { ...readFirstNight(), ...patch };
  try { localStorage.setItem(FIRST_NIGHT_KEY, JSON.stringify(next)); } catch { /* the guide just shows less */ }
  return next;
}
// Called when the first run finishes (renderer-onboarding-updater.js).
// eslint-disable-next-line no-unused-vars -- called from renderer-onboarding-updater.js
function startFirstNightGuide() {
  writeFirstNight({ active: true, dismissed: false, startedAt: new Date().toISOString() });
  if (typeof window !== 'undefined' && typeof window.refreshOneTap === 'function') window.refreshOneTap();
}

// ── Page ───────────────────────────────────────────────────────────────────
(function initOneTap() {
  'use strict';
  if (typeof document === 'undefined') return;
  const $ = id => document.getElementById(id);
  const root = $('one-tap');
  const custom = $('custom-timer');
  const toggle = $('custom-timer-toggle');
  if (!root || !custom || !toggle) return;

  const hasApi = typeof api !== 'undefined' && api && typeof api.listHouseModes === 'function';
  const CUSTOM_OPEN_KEY = 'lightsout.customTimerOpen';
  // The browser preview has no house modes: it shows the default card so the
  // layout can be reviewed, and the button says it needs the app.
  const PREVIEW_MODE = Object.freeze({
    id: 'house-quiet', name: 'Quiet Evening', lights: { kind: 'builtin', id: 'night' }, wifi: 'block', minutes: 30, action: 'sleep',
    plan: { lights: { run: false, reason: 'smart lights are not set up' }, wifi: { run: false, reason: 'Wi-Fi Guard is off' } }
  });

  let modes = [];
  let wifiReady = false;
  let lightsReady = false;
  let latest = null;
  let hasFinishedRun = false;
  let loaded = false;
  let busy = false;
  let sceneNames = {};

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const toast = (msg, type = 'info') => {
    if (typeof showToast === 'function') showToast(msg, type, 6000);
    else if (typeof notify === 'function') notify(msg, type, 6000);
  };
  const clockOf = date => (typeof formatClock === 'function' ? formatClock(date) : new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  const dryRun = () => typeof state !== 'undefined' && Boolean(state.dryRun);
  const settingsLoaded = () => typeof state === 'undefined' || Boolean(state.settingsLoaded);

  // A new user (first run v11.8) starts with the timer folded away; someone
  // upgrading keeps it open where they left it, until they fold it.
  function customOpen() {
    let saved = null;
    try { saved = localStorage.getItem(CUSTOM_OPEN_KEY); } catch { saved = null; }
    if (saved === '1' || saved === '0') return saved === '1';
    return !readFirstNight().active;
  }
  function setCustomOpen(open) {
    try { localStorage.setItem(CUSTOM_OPEN_KEY, open ? '1' : '0'); } catch { /* session only */ }
    render();
  }

  async function load() {
    try {
      if (hasApi) {
        const res = await api.listHouseModes();
        if (res && res.success) {
          modes = Array.isArray(res.modes) ? res.modes : [];
          wifiReady = Boolean(res.wifiReady);
          lightsReady = Boolean(res.lightsReady);
        }
        try {
          const scenes = typeof api.listLightScenes === 'function' ? await api.listLightScenes() : null;
          if (scenes && scenes.success) {
            sceneNames = {};
            for (const s of [...(scenes.builtIn || []), ...(scenes.saved || [])]) sceneNames[s.id] = s.name;
          }
        } catch { /* names fall back */ }
      } else {
        modes = [PREVIEW_MODE];
        sceneNames = { night: 'Night' };
      }
      try {
        const list = typeof api !== 'undefined' && typeof api.listReceipts === 'function' ? await api.listReceipts(20) : [];
        const rows = Array.isArray(list) ? list : [];
        latest = rows.find(r => r && r.result && r.result !== 'running') || null;
        hasFinishedRun = Boolean(latest);
      } catch { latest = null; }
    } catch { /* keep the last good view */ }
    loaded = true;
    render();
  }

  function partRow(part) {
    const li = el('li', `one-tap-part is-${part.state}`);
    li.dataset.part = part.key;
    const dot = el('span', 'one-tap-part-icon');
    dot.setAttribute('aria-hidden', 'true');
    li.appendChild(dot);
    const text = el('span', 'one-tap-part-text', part.text);
    li.appendChild(text);
    if (part.fix) {
      const fix = el('button', 'one-tap-part-fix', 'Set up');
      fix.setAttribute('aria-label', `${part.text}: ${part.note}. Set up`);
      li.appendChild(el('span', 'one-tap-part-note', part.note));
      fix.type = 'button';
      fix.addEventListener('click', () => go(part.fix));
      li.appendChild(fix);
    } else if (part.note) {
      li.appendChild(el('span', 'one-tap-part-note', part.note));
    }
    return li;
  }

  async function go(where) {
    if (where === 'lights') {
      if (typeof openSettingsCategory === 'function') await openSettingsCategory('lighting');
    } else if (where === 'wifi') {
      if (typeof openSettingsCategory === 'function') await openSettingsCategory('protection');
    } else if (where === 'proof') {
      if (typeof handleSidebarNavigation === 'function') await handleSidebarNavigation('stats');
    } else if (where === 'modes') {
      if (typeof handleSidebarNavigation === 'function') await handleSidebarNavigation('modes');
    } else if (where === 'rehearse') {
      if (!dryRun()) return;
      // A rehearsal is one minute, but it must never become the user's plan:
      // remember the plan and put it back when the rehearsal ends or is
      // cancelled (applyTimerPayload in renderer.js). 11.8.0 fix: before this,
      // the Custom timer was left at 1 min after a rehearsal.
      if (typeof rememberPlanForRehearsal === 'function') rememberPlanForRehearsal();
      if (typeof startTimer === 'function') await startTimer(60);
    }
  }

  function renderGuide() {
    const box = $('first-night');
    if (!box) return;
    const fn = readFirstNight();
    const steps = OneTapModel.firstNightSteps({
      dryRun: dryRun(),
      hasFinishedRun,
      lightsReady,
      wifiReady,
      oneTapUsed: Boolean(fn.oneTapAt),
      proofSeen: Boolean(fn.proofSeenAt)
    });
    const show = Boolean(fn.active && !fn.dismissed) && loaded;
    box.hidden = !show;
    if (!show) return;
    const done = OneTapModel.guideDone(steps);
    const left = steps.filter(s => !s.done && !s.optional).length;
    $('first-night-count').textContent = done ? 'All set' : `${left} to go`;
    $('first-night-hide').textContent = done ? 'Done' : 'Hide guide';
    const list = $('first-night-steps');
    list.replaceChildren();
    let nextMarked = false;
    for (const step of steps) {
      const li = el('li', 'first-night-step');
      li.dataset.step = step.id;
      li.classList.toggle('is-done', step.done);
      li.classList.toggle('is-optional', Boolean(step.optional));
      const isNext = !step.done && !nextMarked && !step.optional;
      if (isNext) { li.classList.add('is-next'); nextMarked = true; }
      const mark = el('span', 'first-night-mark');
      mark.setAttribute('aria-hidden', 'true');
      li.appendChild(mark);
      const text = el('span', 'first-night-text');
      const title = el('strong', null, step.title);
      text.appendChild(title);
      if (step.optional) text.appendChild(el('span', 'first-night-optional', 'Optional'));
      if (isNext) text.appendChild(el('span', 'first-night-sub', step.sub));
      li.appendChild(text);
      const sr = el('span', 'sr-only', step.done ? ', done' : step.optional ? ', optional' : ', to do');
      text.appendChild(sr);
      if (!step.done && step.go) {
        const b = el('button', `btn-compact ${isNext ? 'btn-primary' : 'btn-quiet'} first-night-go`, step.goLabel);
        b.type = 'button';
        b.addEventListener('click', () => go(step.go));
        li.appendChild(b);
      }
      list.appendChild(li);
    }
  }

  function render() {
    const mode = OneTapModel.primary(modes);
    const show = loaded && Boolean(mode);
    root.hidden = !show;
    toggle.hidden = !show;
    const open = !show || customOpen();
    custom.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('one-tap-home', show && !open);
    if (show) {
      const sceneName = mode.lights ? (sceneNames[mode.lights.id] || 'your scene') : '';
      $('one-tap-parts').replaceChildren(...OneTapModel.parts(mode, { dryRun: dryRun(), sceneName }).map(partRow));
      const sub = !settingsLoaded() ? 'Checking mode…' : OneTapModel.buttonSub(mode, { dryRun: dryRun(), formatClock: clockOf });
      $('one-tap-btn-sub').textContent = sub;
      const btn = $('one-tap-btn');
      btn.classList.toggle('is-test', dryRun());
      btn.setAttribute('aria-label', `Put the house to bed: ${sub}`);
      btn.disabled = busy || !settingsLoaded();
      const pickWrap = $('one-tap-pick-wrap');
      const pick = $('one-tap-pick');
      pickWrap.hidden = modes.length < 2;
      if (modes.length >= 2) {
        const want = modes.map(m => `${m.id}:${m.name}`).join('|');
        if (pick.dataset.key !== want) {
          pick.replaceChildren(...modes.map(m => { const o = el('option', null, m.name); o.value = m.id; return o; }));
          pick.dataset.key = want;
        }
        pick.value = mode.id;
      }
      const proof = $('one-tap-proof');
      const line = OneTapModel.proofLine(latest, { formatClock: clockOf });
      proof.hidden = !line;
      if (line) $('one-tap-proof-text').textContent = line;
      const ct = $('custom-timer-toggle-sub');
      if (ct && typeof state !== 'undefined') {
        const mins = Math.round((Number(state.totalSeconds) || 0) / 60);
        const label = actionLabelSafe();
        ct.textContent = open ? 'Hide' : [mins ? OneTapModel.lengthText(mins) : '', label, 'quick starts, rituals'].filter(Boolean).join(' · ');
      }
    }
    renderGuide();
  }

  function actionLabelSafe() {
    try { return typeof actionLabel === 'function' ? actionLabel() : ''; } catch { return ''; }
  }

  async function start() {
    if (busy) return;
    const mode = OneTapModel.primary(modes);
    if (!mode) return;
    if (!settingsLoaded()) { toast('Loading your settings…'); return; }
    if (!hasApi) { toast('Open the Lights Out app to put the house to bed. This preview changes nothing.'); return; }
    busy = true;
    render();
    try {
      const check = await goodnightCheck(mode.id);
      if (!check) { toast('That Mode just changed. Check the card and tap again.', 'error'); return; }
      chime(check.ok);
      const res = await api.startHouseMode(mode.id);
      const msg = OneTapModel.startToast(res, check.mode);
      const head = res && res.success && check.line ? `${check.line} ` : '';
      toast(head + msg, res && res.success ? (check.ok ? 'success' : 'warning') : 'error');
      if (res && res.success) writeFirstNight({ oneTapAt: new Date().toISOString() });
    } catch {
      toast('The house did not start winding down. Nothing was changed.', 'error');
    } finally {
      busy = false;
      render();
    }
  }

  // Goodnight pre-check. Refreshes main's plan for the mode, and on a real
  // run with lights reads whether they answer (a read; never a change).
  // Test Mode reads nothing from the lights. Never blocks the tap for longer
  // than PRECHECK_MS; a slow or failed read just says nothing.
  const PRECHECK_MS = 2500;
  async function goodnightCheck(id) {
    await load();
    const fresh = modes.find(m => m.id === id);
    if (!fresh) return null;
    const sceneName = fresh.lights ? (sceneNames[fresh.lights.id] || 'your scene') : '';
    const rows = OneTapModel.parts(fresh, { dryRun: dryRun(), sceneName });
    let lights = null;
    const lightsOn = rows.some(r => r.key === 'lights' && r.state === 'on');
    if (lightsOn && !dryRun() && typeof api.listLights === 'function') {
      let timer = null;
      try {
        lights = await Promise.race([
          api.listLights(),
          new Promise(resolve => { timer = setTimeout(() => resolve(null), PRECHECK_MS); })
        ]);
      } catch { lights = null; } finally { clearTimeout(timer); }
    }
    return { ...OneTapModel.preCheck(rows, lights), mode: fresh };
  }

  // The chime follows the app's Sound setting (SoundSystem.enabled):
  // the usual start notes when all is set, a low two-note heads-up when not.
  function chime(ok) {
    try {
      if (typeof SoundSystem === 'undefined') return;
      if (ok) SoundSystem.playStart(); else SoundSystem.playWarning();
    } catch { /* sound is optional */ }
  }

  async function pickPrimary(id) {
    if (!hasApi || typeof api.saveHouseModes !== 'function') return;
    const at = modes.findIndex(m => m.id === id);
    if (at <= 0) return;
    const list = [modes[at], ...modes.filter((_, i) => i !== at)]
      .map(m => ({ id: m.id, name: m.name, lights: m.lights, wifi: m.wifi, minutes: m.minutes, action: m.action }));
    const res = await api.saveHouseModes(list);
    if (!res || !res.success) toast((res && res.message) || 'Lights Out could not change the one-tap Mode.', 'error');
    await load();
  }

  $('one-tap-btn').addEventListener('click', start);
  $('one-tap-pick').addEventListener('change', event => pickPrimary(event.target.value));
  $('one-tap-proof-link').addEventListener('click', () => go('proof'));
  toggle.addEventListener('click', () => setCustomOpen(custom.hidden));
  $('first-night-hide').addEventListener('click', () => { writeFirstNight({ dismissed: true }); render(); });

  // The ring's Start and ending badge follow the button while the custom
  // timer is folded away (renderer-hero.js reads this).
  window.oneTapPlan = () => {
    const mode = OneTapModel.primary(modes);
    if (root.hidden || !custom.hidden || !mode) return null;
    return { action: mode.action, target: 'one-tap-btn' };
  };
  window.openCustomTimer = () => { if (custom.hidden) setCustomOpen(true); };
  window.refreshOneTap = () => load();

  // Re-read when the Timer screen is shown (Modes, lights or Wi-Fi Guard may
  // have changed elsewhere), when Test Mode flips, and once a minute for the
  // clock in the button's line.
  const lib = $('ns-panel-lib');
  const statsPanel = $('ns-panel-stats');
  if (typeof MutationObserver === 'function') {
    if (lib) new MutationObserver(() => { if (lib.style.display !== 'none') load(); }).observe(lib, { attributes: true, attributeFilter: ['style'] });
    if (statsPanel) {
      new MutationObserver(() => {
        if (statsPanel.style.display === 'none') return;
        const fn = readFirstNight();
        if (fn.active && fn.oneTapAt && !fn.proofSeenAt) writeFirstNight({ proofSeenAt: new Date().toISOString() });
      }).observe(statsPanel, { attributes: true, attributeFilter: ['style'] });
    }
    let wasTest = document.body.classList.contains('test-mode');
    let wasRunning = document.body.classList.contains('is-running');
    new MutationObserver(() => {
      const test = document.body.classList.contains('test-mode');
      const running = document.body.classList.contains('is-running');
      // Setting a duration on the ring is the custom timer: open it, so the
      // ring, Start and the plan all describe the same run.
      if (document.body.classList.contains('dial-dragging') && custom.hidden && !root.hidden) setCustomOpen(true);
      if (test !== wasTest) { wasTest = test; render(); }
      // A run just ended: a new receipt may exist.
      if (wasRunning && !running) setTimeout(load, 1500);
      wasRunning = running;
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  setInterval(() => { if (!root.hidden) render(); }, 30000);
  load();
})();
