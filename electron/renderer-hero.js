/* The hero instrument, alive (v11.7): the big ring on the Timer screen shows
   live state at a glance and offers the next useful action on hover or focus.

   It owns no state and starts nothing by itself. Every value comes from the
   same renderer state Start reads (state, nextAutoRun()), and every action is
   a click on the existing control that already does that job (#ns-play-btn,
   #btn-pause, #btn-snooze, #plan-next-auto, #nav-lights). So Test Mode, the
   start guards and the confirmations stay exactly where they are.

   What it adds to .ring-container:
   - an aura behind the ring, tinted by the ending (Sleep/Hibernate indigo,
     Shutdown/Restart ember, Lock teal, None neutral), breathing slowly when
     idle, still when paused, a heartbeat in the last minute; its strength
     follows --lights-level, which renderer.js already dims as a run winds down
   - an ending badge at 12 o'clock ("Shutdown", "Sleep · Test", "Winding down")
     that opens the Ending choice when idle
   - a marker on the rim at the clock position of the next Schedule or
     Autopilot start (within 12 h), which opens where it is set
   - quick actions under the ring: idle Start / Lights, running Pause or
     Resume / +5 min, each mirroring the real button's disabled state
   prefers-reduced-motion turns every animation off (hero.css). */
/* global state */
(function (root) {
  'use strict';

  const TWELVE_HOURS_MS = 12 * 3600 * 1000;
  const URGENT_SECONDS = 60;

  const TONES = Object.freeze({
    sleep: 'rest', hibernate: 'rest',
    shutdown: 'power', restart: 'power',
    lock: 'lock', none: 'plain'
  });
  const ENDING_LABELS = Object.freeze({
    sleep: 'Sleep', hibernate: 'Hibernate', shutdown: 'Shutdown',
    restart: 'Restart', lock: 'Lock', none: 'No PC action'
  });
  const PHASE_LABELS = Object.freeze({ dim: 'Winding down', lastlight: 'Last light' });

  function toneFor(action) {
    return Object.prototype.hasOwnProperty.call(TONES, action) ? TONES[action] : 'plain';
  }

  function endingLabel(action) {
    return Object.prototype.hasOwnProperty.call(ENDING_LABELS, action) ? ENDING_LABELS[action] : 'Countdown';
  }

  // Angle (degrees clockwise from 12) of a moment on a 12-hour dial.
  function dialAngle(date) {
    const d = new Date(date);
    return (((d.getHours() % 12) + d.getMinutes() / 60) / 12) * 360;
  }

  // Pure: everything the hero shows, from a plain snapshot.
  // snap: { settingsLoaded, running, paused, phase, action, dryRun,
  //         remainingSeconds, totalSeconds, lightsReady, miniMode,
  //         nextRun: { kind, startAt, action, dryRun } | null, now }
  function heroModel(snap = {}) {
    const now = snap.now instanceof Date ? snap.now : new Date(snap.now || Date.now());
    const active = Boolean(snap.running || snap.paused);
    let mode = 'idle';
    if (snap.paused) mode = 'paused';
    else if (snap.running) mode = snap.phase === 'dim' || snap.phase === 'lastlight' ? snap.phase : 'running';
    if (!snap.settingsLoaded && !active) mode = 'checking';

    const action = typeof snap.action === 'string' ? snap.action : 'none';
    const test = Boolean(snap.dryRun);
    const remaining = Math.max(0, Number(snap.remainingSeconds) || 0);
    const urgent = Boolean(snap.running && !snap.paused && remaining > 0 && remaining <= URGENT_SECONDS);

    let badge = endingLabel(action);
    if (PHASE_LABELS[mode]) badge = PHASE_LABELS[mode];
    else if (mode === 'paused') badge = 'Paused';
    else if (mode === 'checking') badge = 'Checking mode';
    if (test && mode !== 'checking') badge += ' · Test';

    let marker = null;
    const run = snap.nextRun;
    if (!active && mode !== 'checking' && run && run.startAt) {
      const startAt = new Date(run.startAt);
      const ahead = startAt.getTime() - now.getTime();
      if (ahead > 0 && ahead <= TWELVE_HOURS_MS) {
        const who = run.kind === 'autopilot' ? 'Autopilot' : 'Schedule';
        marker = { angle: Number(dialAngle(startAt).toFixed(2)), kind: run.kind === 'autopilot' ? 'autopilot' : 'schedule', who, startAt };
      }
    }

    const actions = [];
    if (mode === 'idle') {
      actions.push({ id: 'start', label: 'Start', target: 'ns-play-btn' });
      actions.push({ id: 'lights', label: snap.lightsReady ? 'Lights' : 'Set up lights', target: 'nav-lights' });
    } else if (active) {
      actions.push({ id: 'pause', label: snap.paused ? 'Resume' : 'Pause', target: 'btn-pause' });
      actions.push({ id: 'snooze', label: '+5 min', target: 'btn-snooze' });
    }

    return {
      mode,
      tone: toneFor(action),
      test,
      urgent,
      lights: snap.lightsReady ? 'ready' : 'off',
      badge,
      badgeInteractive: mode === 'idle',
      marker,
      actions: snap.miniMode ? [] : actions
    };
  }

  // -- DOM -------------------------------------------------------------------

  function mount(win) {
    const doc = win.document;
    const container = doc.querySelector('.ring-container');
    if (!container || container.querySelector('.hero-aura')) return null;

    const make = (tag, cls, attrs = {}) => {
      const el = doc.createElement(tag);
      el.className = cls;
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };

    const aura = make('div', 'hero-aura', { 'aria-hidden': 'true' });
    container.insertBefore(aura, container.firstChild);

    const badge = make('button', 'hero-badge', { type: 'button' });
    const badgeDot = make('span', 'hero-badge-dot', { 'aria-hidden': 'true' });
    const badgeText = make('span', 'hero-badge-text');
    badge.append(badgeDot, badgeText);
    container.appendChild(badge);

    const marker = make('button', 'hero-next-marker', { type: 'button', hidden: '' });
    container.appendChild(marker);

    const quick = make('div', 'hero-quick', { role: 'group', 'aria-label': 'Quick actions' });
    container.appendChild(quick);

    const byId = id => doc.getElementById(id);
    const clickThrough = id => {
      const el = byId(id);
      if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') el.click();
    };

    badge.addEventListener('click', () => {
      if (badge.getAttribute('aria-disabled') === 'true') return;
      const chip = doc.querySelector('#action-chips-row .action-chip[aria-pressed="true"]')
        || doc.querySelector('#action-chips-row .action-chip');
      if (chip) {
        chip.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        chip.focus();
      }
    });
    marker.addEventListener('click', () => clickThrough('plan-next-auto'));
    quick.addEventListener('click', event => {
      const btn = event.target?.closest?.('button[data-hero-target]');
      if (btn && !btn.disabled) clickThrough(btn.dataset.heroTarget);
    });

    let lastKey = '';
    function snapshot() {
      const s = typeof state !== 'undefined' ? state : null;
      if (!s) return null;
      const armed = s.armedNightMode;
      let nextRun = null;
      try { nextRun = s.settingsLoaded && typeof win.nextAutoRun === 'function' ? win.nextAutoRun() : null; } catch { nextRun = null; }
      const lights = s.smartLights || {};
      return {
        settingsLoaded: Boolean(s.settingsLoaded),
        running: Boolean(s.running),
        paused: Boolean(s.paused),
        phase: s.phase,
        action: armed && !s.running && !s.paused ? armed.action : s.action,
        dryRun: Boolean(s.dryRun),
        remainingSeconds: s.remainingSeconds,
        totalSeconds: s.totalSeconds,
        lightsReady: Boolean(lights.enabled && lights.provider && lights.provider !== 'none'),
        miniMode: Boolean(s.miniMode),
        nextRun,
        now: new Date()
      };
    }

    function formatTime(date) {
      if (typeof win.formatClock === 'function') return win.formatClock(date);
      return new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }

    function sync() {
      const snap = snapshot();
      if (!snap) return;
      const m = heroModel(snap);
      // Mirror the real buttons' disabled state (Start is refused before the
      // settings load, during a ritual, etc.); part of the key so it updates.
      const disabled = m.actions.map(a => {
        const el = byId(a.target);
        return Boolean(!el || el.disabled || el.getAttribute('aria-disabled') === 'true');
      });
      const key = JSON.stringify([m, disabled]);
      if (key === lastKey) return;
      lastKey = key;

      container.dataset.heroMode = m.mode;
      container.dataset.heroTone = m.tone;
      container.dataset.heroLights = m.lights;
      container.classList.toggle('hero-test', m.test);
      container.classList.toggle('hero-urgent', m.urgent);

      badgeText.textContent = m.badge;
      badge.setAttribute('aria-disabled', m.badgeInteractive ? 'false' : 'true');
      badge.tabIndex = m.badgeInteractive ? 0 : -1;
      const badgeName = m.badgeInteractive ? `Ends with: ${m.badge}. Change the ending` : `Status: ${m.badge}`;
      badge.setAttribute('aria-label', badgeName);
      badge.title = m.badgeInteractive ? 'Change how the timer ends' : m.badge;

      if (m.marker) {
        const rad = (m.marker.angle * Math.PI) / 180;
        marker.style.left = `${(50 + 48.5 * Math.sin(rad)).toFixed(2)}%`;
        marker.style.top = `${(50 - 48.5 * Math.cos(rad)).toFixed(2)}%`;
        marker.dataset.kind = m.marker.kind;
        const text = `${m.marker.who} starts at ${formatTime(m.marker.startAt)}. Open to change it`;
        marker.setAttribute('aria-label', text);
        marker.title = text;
        marker.hidden = false;
      } else {
        marker.hidden = true;
      }

      quick.replaceChildren(...m.actions.map((a, i) => {
        const b = make('button', `hero-quick-btn hero-quick-${a.id}`, { type: 'button' });
        b.dataset.heroTarget = a.target;
        b.textContent = a.label;
        b.disabled = disabled[i];
        return b;
      }));
      quick.hidden = m.actions.length === 0;
    }

    sync();
    const timer = win.setInterval(sync, 1000);
    const observer = typeof win.MutationObserver === 'function'
      ? new win.MutationObserver(() => sync())
      : null;
    observer?.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
    const chips = byId('action-chips-row');
    if (chips) chips.addEventListener('click', () => win.setTimeout(sync, 0));
    container.addEventListener('pointerenter', sync);
    return { sync, stop: () => { win.clearInterval(timer); observer?.disconnect(); } };
  }

  const api = { TONES, ENDING_LABELS, URGENT_SECONDS, toneFor, endingLabel, dialAngle, heroModel, mount };
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.HeroInstrument = api;
    const start = () => { root.heroInstrument = mount(root); };
    if (root.document && root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start, { once: true });
    else if (root.document) start();
  }
})(globalThis);
