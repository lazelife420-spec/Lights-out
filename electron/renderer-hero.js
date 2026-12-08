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
     Autopilot start (within 12 h), which opens where it is set. A Schedule
     rule's marker can be dragged (or moved with the arrow keys) to a new
     time; nothing changes until "Just this one" or "Every time" is pressed,
     and the change is saved by the Schedule page's own path
     (heroMoveSchedule in renderer-calendar.js, scheduleMove.js)
   - quick actions under the ring: idle Start / Lights, running Pause or
     Resume / +5 min, each mirroring the real button's disabled state
   - when the next start is a built-in Schedule rule: "Skip next" and
     "30 min later", one tap each, with an Undo right after
     (heroQuickSchedule in renderer-calendar.js)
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
        const kind = run.kind === 'autopilot' ? 'autopilot' : 'schedule';
        marker = { angle: Number(dialAngle(startAt).toFixed(2)), kind, who, startAt, movable: kind === 'schedule' && Boolean(snap.movable) };
      }
    }

    const actions = [];
    if (mode === 'idle') {
      actions.push({ id: 'start', label: 'Start', target: snap.startTarget || 'ns-play-btn' });
      actions.push({ id: 'lights', label: snap.lightsReady ? 'Lights' : 'Set up lights', target: 'nav-lights' });
    } else if (active) {
      actions.push({ id: 'pause', label: snap.paused ? 'Resume' : 'Pause', target: 'btn-pause' });
      actions.push({ id: 'snooze', label: '+5 min', target: 'btn-snooze' });
    }

    // One-tap changes to the next built-in Schedule start (idle only).
    const plan = mode === 'idle' && marker && marker.movable && !snap.miniMode
      ? [{ id: 'skip', label: 'Skip next' }, { id: 'delay', label: '30 min later' }]
      : [];

    return {
      mode,
      plan,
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
    const planRow = make('div', 'hero-plan', { role: 'group', 'aria-label': 'Change the next Schedule start', hidden: '' });
    container.appendChild(planRow);

    const byId = id => doc.getElementById(id);
    const clickThrough = id => {
      const el = byId(id);
      if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') el.click();
    };

    badge.addEventListener('click', () => {
      if (badge.getAttribute('aria-disabled') === 'true') return;
      if (typeof win.openCustomTimer === 'function') win.openCustomTimer();
      const chip = doc.querySelector('#action-chips-row .action-chip[aria-pressed="true"]')
        || doc.querySelector('#action-chips-row .action-chip');
      if (chip) {
        chip.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        chip.focus();
      }
    });
    marker.addEventListener('click', () => {
      if (suppressClick) { suppressClick = false; return; }
      if (move) return;
      clickThrough('plan-next-auto');
    });
    quick.addEventListener('click', event => {
      const btn = event.target?.closest?.('button[data-hero-target]');
      if (btn && !btn.disabled) clickThrough(btn.dataset.heroTarget);
    });

    // -- Skip next / 30 min later (one tap, then Undo) -----------------------
    let undoTimer = null;
    function showUndo(message, undo) {
      panelText.textContent = message;
      const b = make('button', 'hero-move-btn hero-move-undo', { type: 'button' });
      b.dataset.undo = '1';
      b.textContent = 'Undo';
      panelBtns.replaceChildren(b);
      panel.hidden = false;
      planRow.hidden = true;
      container.classList.add('hero-undoing');
      const close = () => {
        win.clearTimeout(undoTimer);
        undoTimer = null;
        panel.hidden = true;
        container.classList.remove('hero-undoing');
        lastKey = '';
        sync();
      };
      b.addEventListener('click', async () => {
        b.disabled = true;
        let ok = false;
        try { ok = await undo(); } catch { ok = false; }
        win.notify?.(ok ? 'Put back as it was' : 'Could not undo. Check the Schedule page.', ok ? 'success' : 'warning');
        close();
      }, { once: true });
      win.clearTimeout(undoTimer);
      undoTimer = win.setTimeout(close, 10000);
      b.focus();
    }
    planRow.addEventListener('click', async event => {
      const btn = event.target?.closest?.('button[data-plan]');
      if (!btn || btn.disabled || move || typeof win.heroQuickSchedule !== 'function') return;
      const kind = btn.dataset.plan;
      for (const b of planRow.querySelectorAll('button')) b.disabled = true;
      let result = { ok: false };
      try { result = await win.heroQuickSchedule(kind); } catch { result = { ok: false }; }
      if (result.ok) {
        const name = result.label || 'Schedule';
        const msg = kind === 'skip'
          ? (result.plan.kind === 'disabled' ? `"${name}" is switched off` : `Skipped "${name}" at ${formatTime(result.start)}`)
          : `"${name}" now starts at ${formatTime(SM().shiftMinutes(result.start, SM().DELAY_MINUTES))}, just this once`;
        showUndo(msg, result.undo);
      } else {
        if (result.reason && result.reason !== 'save') win.notify?.('The next Schedule start could not be changed. Nothing was changed.', 'warning');
        lastKey = '';
        sync();
      }
    });

    // -- Moving the next Schedule start -------------------------------------
    const tip = make('div', 'hero-move-tip', { 'aria-hidden': 'true', hidden: '' });
    container.appendChild(tip);
    const panel = make('div', 'hero-move', { role: 'group', 'aria-label': 'Move the next Schedule start', hidden: '' });
    const panelText = make('p', 'hero-move-text', { 'aria-live': 'polite' });
    const panelBtns = make('div', 'hero-move-btns');
    panel.append(panelText, panelBtns);
    container.appendChild(panel);

    const SM = () => (typeof win.ScheduleMove === 'object' ? win.ScheduleMove : null);
    const moveInfo = () => {
      try { return SM() && typeof win.heroScheduleMoveInfo === 'function' ? win.heroScheduleMoveInfo() : null; } catch { return null; }
    };
    let move = null;          // { info, start, preview, confirming }
    let drag = null;          // { id, x, y, moved }
    let suppressClick = false;

    function placeMarker(angle) {
      const rad = (angle * Math.PI) / 180;
      marker.style.left = `${(50 + 48.5 * Math.sin(rad)).toFixed(2)}%`;
      marker.style.top = `${(50 - 48.5 * Math.cos(rad)).toFixed(2)}%`;
    }

    function beginMove() {
      const info = moveInfo();
      if (!info) return false;
      move = { info, start: new Date(info.evt.start), preview: new Date(info.evt.start), confirming: false };
      container.classList.add('hero-moving');
      quick.hidden = true;
      return true;
    }

    function showPreview(date) {
      if (!move) return;
      move.preview = date;
      placeMarker(dialAngle(date));
      const opts = SM().moveOptions(move.info.evt, move.info.rule, date, new Date());
      tip.textContent = formatTime(date);
      tip.classList.toggle('is-invalid', !opts.ok && opts.reason !== 'unchanged');
      tip.hidden = false;
    }

    function endMove() {
      move = null;
      drag = null;
      tip.hidden = true;
      panel.hidden = true;
      container.classList.remove('hero-moving');
      lastKey = '';
      sync();
    }

    function sameDay(a, b) { return a.toDateString() === b.toDateString(); }

    function confirmMove() {
      if (!move) return;
      const opts = SM().moveOptions(move.info.evt, move.info.rule, move.preview, new Date());
      tip.hidden = true;
      if (!opts.ok) {
        if (opts.reason === 'unchanged') { endMove(); marker.focus(); return; }
        const why = opts.reason === 'past' ? 'That time has already passed.' : opts.reason === 'too-far' ? 'Move it by 6 hours or less.' : 'This start cannot be moved here.';
        win.notify?.(why, 'warning');
        endMove();
        marker.focus();
        return;
      }
      move.confirming = true;
      const when = formatTime(move.preview);
      const name = move.info.rule.label;
      panelText.textContent = `Move "${name}" to ${when}?`;
      const buttons = [];
      const oneLabel = !opts.repeating ? 'Move it' : sameDay(move.start, new Date()) ? 'Tonight only' : 'Just this one';
      buttons.push(['once', oneLabel]);
      if (opts.all) buttons.push(['all', 'Every time']);
      buttons.push(['cancel', 'Cancel']);
      panelBtns.replaceChildren(...buttons.map(([scope, label]) => {
        const b = make('button', `hero-move-btn hero-move-${scope}`, { type: 'button' });
        b.dataset.scope = scope;
        b.textContent = label;
        return b;
      }));
      panel.hidden = false;
      panelBtns.firstChild.focus();
    }

    panel.addEventListener('click', async event => {
      const btn = event.target?.closest?.('button[data-scope]');
      if (!btn || !move) return;
      if (btn.dataset.scope === 'cancel') { endMove(); marker.focus(); return; }
      const preview = move.preview;
      const scope = btn.dataset.scope;
      for (const b of panelBtns.querySelectorAll('button')) b.disabled = true;
      let result = { ok: false };
      try { result = await win.heroMoveSchedule(preview, scope); } catch { result = { ok: false }; }
      if (result.ok) {
        win.notify?.(scope === 'all' ? `Schedule now starts at ${formatTime(preview)} every time` : `Moved to ${formatTime(preview)}, just this once`, 'success');
      } else if (result.reason && result.reason !== 'save') {
        win.notify?.('The Schedule start could not be moved. Nothing was changed.', 'warning');
      }
      endMove();
    });
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); endMove(); marker.focus(); }
    });

    function pointerAngle(event) {
      const r = container.getBoundingClientRect();
      const dx = event.clientX - (r.left + r.width / 2);
      const dy = event.clientY - (r.top + r.height / 2);
      return ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    }

    marker.addEventListener('pointerdown', event => {
      if (!marker.classList.contains('is-movable') || event.button !== 0 || (move && move.confirming)) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      marker.setPointerCapture?.(event.pointerId);
    });
    marker.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
        if (!beginMove()) { drag = null; return; }
        drag.moved = true;
      }
      showPreview(SM().timeFromAngle(pointerAngle(event), move.start));
    });
    const finishDrag = event => {
      if (!drag || event.pointerId !== drag.id) return;
      const moved = drag.moved;
      drag = null;
      if (!moved) return;
      suppressClick = true;
      if (event.type === 'pointercancel') { endMove(); return; }
      confirmMove();
    };
    marker.addEventListener('pointerup', finishDrag);
    marker.addEventListener('pointercancel', finishDrag);
    marker.addEventListener('keydown', event => {
      if (!marker.classList.contains('is-movable')) return;
      const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
      if (step) {
        event.preventDefault();
        if (!move && !beginMove()) return;
        if (move.confirming) return;
        showPreview(SM().shiftMinutes(move.preview, step * (event.shiftKey ? 30 : SM().SNAP_MINUTES)));
      } else if (event.key === 'Enter' && move && !move.confirming) {
        event.preventDefault();
        confirmMove();
      } else if (event.key === 'Escape' && move) {
        event.preventDefault();
        endMove();
      }
    });
    marker.addEventListener('blur', () => {
      if (move && !move.confirming && !drag) win.setTimeout(() => { if (move && !move.confirming && !drag && doc.activeElement !== marker) endMove(); }, 0);
    });

    let lastKey = '';
    function snapshot() {
      const s = typeof state !== 'undefined' ? state : null;
      if (!s) return null;
      const armed = s.armedNightMode;
      let nextRun = null;
      try { nextRun = s.settingsLoaded && typeof win.nextAutoRun === 'function' ? win.nextAutoRun() : null; } catch { nextRun = null; }
      const lights = s.smartLights || {};
      // While the home screen leads with Put the house to bed (custom timer
      // folded away), the ring's ending and Start follow that button.
      let oneTap = null;
      try { oneTap = !armed && !s.running && !s.paused && typeof win.oneTapPlan === 'function' ? win.oneTapPlan() : null; } catch { oneTap = null; }
      return {
        settingsLoaded: Boolean(s.settingsLoaded),
        running: Boolean(s.running),
        paused: Boolean(s.paused),
        phase: s.phase,
        action: armed && !s.running && !s.paused ? armed.action : (oneTap ? oneTap.action : s.action),
        startTarget: oneTap ? oneTap.target : null,
        dryRun: Boolean(s.dryRun),
        remainingSeconds: s.remainingSeconds,
        totalSeconds: s.totalSeconds,
        lightsReady: Boolean(lights.enabled && lights.provider && lights.provider !== 'none'),
        miniMode: Boolean(s.miniMode),
        nextRun,
        movable: Boolean(moveInfo()),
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
        if (!move) placeMarker(m.marker.angle);
        marker.dataset.kind = m.marker.kind;
        marker.classList.toggle('is-movable', m.marker.movable);
        const text = m.marker.movable
          ? `${m.marker.who} starts at ${formatTime(m.marker.startAt)}. Drag or use the arrow keys to move it; press to open Schedule`
          : `${m.marker.who} starts at ${formatTime(m.marker.startAt)}. Open to change it`;
        marker.setAttribute('aria-label', text);
        marker.title = text;
        marker.hidden = false;
      } else {
        marker.hidden = true;
        if (move) endMove();
      }

      quick.replaceChildren(...m.actions.map((a, i) => {
        const b = make('button', `hero-quick-btn hero-quick-${a.id}`, { type: 'button' });
        b.dataset.heroTarget = a.target;
        b.textContent = a.label;
        b.disabled = disabled[i];
        return b;
      }));
      quick.hidden = m.actions.length === 0 || Boolean(move);
      if (!undoTimer) {
        planRow.replaceChildren(...m.plan.map(p => {
          const b = make('button', `hero-plan-btn hero-plan-${p.id}`, { type: 'button' });
          b.dataset.plan = p.id;
          b.textContent = p.label;
          b.title = p.id === 'skip' ? 'Skip the next Schedule start (it runs again next time)' : 'Start the next Schedule run 30 minutes later, just this once';
          return b;
        }));
        planRow.hidden = m.plan.length === 0 || Boolean(move);
      }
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
