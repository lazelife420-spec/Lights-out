/* The knob (v11.9): what the Timer instrument looks and moves like.

   A rendered machined knob (assets/knob, source in design/knob) sits in a
   12-hour ring. Its amber mark points at the time the timer would end, and
   the lit seam runs from now to that mark. During a run the seam drains into
   the mark and the warm light goes down with it; the last minutes are nearly
   dark.

   It owns no plan. tonightDial.js turns pointer, wheel and keys into minutes
   and writes them through the duration stepper's own path; this file draws the
   result, lets the knob spin on after a flick, and adds the typed hours and
   minutes and the quick chips, which write through that same path. Nothing
   here can start, pause or stop a run. */
/* global state, tonightDial, planSecondsNow, formatDuration, formatClock */
(function (root) {
  'use strict';

  const DEG_PER_MINUTE = 0.5;
  const CLICK_DEG = 5 * DEG_PER_MINUTE;
  const FLICK_SHARE = 0.25;        // a heavy knob: a flick carries it on by an hour or so, not round the ring
  const SEAM_R = 88.15;
  const SEAM_C = 2 * Math.PI * SEAM_R;
  const CHIPS = Object.freeze([15, 30, 60, 120]);

  const dayAngle = date => ((date.getHours() % 12) * 60 + date.getMinutes() + date.getSeconds() / 60) * DEG_PER_MINUTE;
  const chipLabel = minutes => (minutes < 60 ? `${minutes}m` : `${minutes / 60}h`);

  // Whole minutes from now until a moment, rounded up so the end reads as that
  // moment; null when it has passed or is further off than the timer reaches.
  function minutesUntil(date, now, max) {
    const minutes = Math.ceil((date - now) / 60000);
    return minutes >= 1 && minutes <= max ? minutes : null;
  }

  // The clock ring under the pointer: its angle from 12 (clockwise degrees), or
  // null on the knob, the face or outside the dial.
  const RIM = 0.845;
  function rimAngle(x, y, rect) {
    if (!rect || !(rect.width > 0)) return null;
    const dx = x - (rect.left + rect.width / 2);
    const dy = y - (rect.top + rect.height / 2);
    const r = Math.hypot(dx, dy) / (Math.min(rect.width, rect.height) / 2);
    return r >= RIM && r <= 1 ? (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360 : null;
  }

  // The next time the clock shows that angle, on a 5-minute mark (or on a
  // scheduled time close to it). ok is false past the timer's longest.
  function rimTime(angle, now, max, scheduled = null) {
    if (scheduled && scheduled > now) {
      const off = Math.abs(((dayAngle(scheduled) - angle) % 360 + 540) % 360 - 180);
      const m = minutesUntil(scheduled, now, max);
      if (off <= 4 && m) return { at: new Date(scheduled), minutes: m, ok: true };
    }
    const at = new Date(now);
    const mark = Math.round(angle / DEG_PER_MINUTE / 5) * 5;
    at.setHours(now.getHours() - now.getHours() % 12, mark, 0, 0);
    while (at <= now) at.setHours(at.getHours() + 12);
    const minutes = minutesUntil(at, now, max);
    return { at, minutes, ok: minutes !== null };
  }

  // What a run passes on its way to the end, as the share of time left: the
  // same limits as main's computePhase and its final warning.
  function runStages({ totalSeconds = 0, graceMinutes = 0, action = 'none' }) {
    if (!(totalSeconds > 0)) return [];
    const grace = Math.max(0, graceMinutes || 0) * 60 / totalSeconds;
    const out = [];
    if (grace < 0.25) out.push({ key: 'wind', left: 0.25, name: 'Wind-down' });
    if (action !== 'none' && grace > 0 && grace < 1) out.push({ key: 'warn', left: grace, name: 'Last warning' });
    return out;
  }

  // "1" "30" -> 90. Empty boxes count as 0; nothing, or a zero, is null.
  function typedMinutes(hours, minutes, max) {
    const part = v => { const t = String(v ?? '').trim(); return t === '' ? 0 : /^\d{1,3}$/.test(t) ? Number(t) : NaN; };
    const total = part(hours) * 60 + part(minutes);
    return Number.isFinite(total) && total > 0 ? Math.min(max, total) : null;
  }

  // Everything drawn, from a plain snapshot.
  function knobModel({ now, active, paused, remainingSeconds = 0, totalSeconds = 0, planSeconds = 0 }) {
    const start = dayAngle(now);
    const span = Math.max(0, (active ? remainingSeconds : planSeconds) / 60 * DEG_PER_MINUTE);
    const left = active && totalSeconds > 0 ? Math.min(1, Math.max(0, remainingSeconds / totalSeconds)) : 1;
    const arc = active ? 360 * left : Math.min(360, span);
    return { start, span, end: start + span, arc, light: active ? (paused ? 0.5 : 0.14 + 0.86 * left) : 0.72 };
  }

  function mount(win) {
    const doc = win.document;
    const container = doc.querySelector('.ring-container');
    const dialEl = doc.getElementById('tonight-dial');
    if (!container || !dialEl || container.querySelector('.knob-base')) return null;
    const P = win.DialPhysics;
    const MAX = win.TonightDial.MAX_MINUTES;
    const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
    const SVG = 'http://www.w3.org/2000/svg';
    const el = (tag, cls, parent, attrs = {}) => {
      const e = doc.createElement(tag);
      if (cls) e.className = cls;
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      parent.append(e);
      return e;
    };
    const svgEl = (tag, attrs, parent) => {
      const e = doc.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      parent.append(e);
      return e;
    };

    // -- Layers ---------------------------------------------------------------
    const art = doc.createElement('div');
    art.className = 'knob-art';
    art.setAttribute('aria-hidden', 'true');
    container.insertBefore(art, container.firstChild);
    el('div', 'knob-light', art);
    el('div', 'knob-base', art);
    const ring = svgEl('svg', { class: 'knob-ring', viewBox: '0 0 200 200', focusable: 'false' }, art);
    for (let i = 0; i < 48; i++) {
      if (i % 4 === 0) continue;
      svgEl('line', { class: 'knob-tick', x1: 100, x2: 100, y1: i % 2 ? 6.6 : 5.4, y2: 7.8, transform: `rotate(${i * 7.5} 100 100)` }, ring);
    }
    const hours = Array.from({ length: 12 }, (_, i) => {
      const a = i * Math.PI / 6;
      const t = svgEl('text', { class: 'knob-hour', x: (100 + 94.6 * Math.sin(a)).toFixed(2), y: (100 - 94.6 * Math.cos(a)).toFixed(2) }, ring);
      t.textContent = String(i || 12);
      return t;
    });
    const seam = ['knob-seam-bloom', 'knob-seam'].map(cls => svgEl('circle', { class: cls, cx: 100, cy: 100, r: SEAM_R }, ring));
    // Where the clock is now, so the ring reads as a clock: a pointer on the
    // rim, a line across the track, and the word outside, clear of the hours.
    const nowMark = svgEl('g', { class: 'knob-now' }, ring);
    svgEl('path', { d: 'M100 2.6 L97.7 -1.6 L102.3 -1.6 Z' }, nowMark);
    svgEl('line', { x1: 100, x2: 100, y1: 9.2, y2: 14.4 }, nowMark);
    const nowWord = svgEl('text', { class: 'knob-now-word' }, ring);
    nowWord.textContent = 'NOW';
    // It ticks: a glint steps round the rim once a minute.
    const second = svgEl('circle', { class: 'knob-second', cx: 100, cy: 3.2, r: 0.95 }, ring);
    // The time under the pointer, and a run's stages. (Tonight's scheduled
    // end is the hero's own mark on the rim.)
    const ghost = svgEl('line', { class: 'knob-ghost', x1: 100, x2: 100, y1: 1.4, y2: 14.4 }, ring);
    const stageDots = ['wind', 'warn'].map(key => ({ key, dot: svgEl('circle', { class: `knob-stage knob-stage-${key}`, cx: 100, cy: 100 - SEAM_R, r: 2.1 }, ring) }));
    const turnTo = (node, deg) => node.setAttribute('transform', `rotate(${deg.toFixed(2)} 100 100)`);
    const knob = el('div', 'knob-body', art);
    el('div', 'knob-spark', knob);
    el('div', 'knob-sheen', art);

    // -- What the timer is set to, always readable, and a way to type it --------
    const plan = el('button', 'knob-plan', container, { type: 'button' });
    const planValue = el('strong', 'knob-plan-value', plan);
    const planEnds = el('span', 'knob-plan-ends', plan);
    const say = el('div', 'knob-say', container, { 'aria-hidden': 'true', hidden: '' });
    const form = el('form', 'knob-edit', container, { 'aria-label': 'Set the timer', hidden: '' });
    const box = (id, label) => {
      const wrap = el('label', 'knob-edit-part', form);
      const input = el('input', '', wrap, { id, type: 'text', inputmode: 'numeric', maxlength: '3', autocomplete: 'off', 'aria-label': label === 'h' ? 'Hours' : 'Minutes' });
      el('span', '', wrap, { 'aria-hidden': 'true' }).textContent = label;
      return input;
    };
    const inH = box('knob-edit-h', 'h');
    const inM = box('knob-edit-m', 'min');
    el('button', 'knob-edit-set', form, { type: 'submit' }).textContent = 'Set';

    const chips = doc.createElement('div');
    chips.className = 'knob-chips';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Quick timer lengths');
    container.after(chips);
    const chipButtons = CHIPS.map(minutes => {
      const b = el('button', 'knob-chip', chips, { type: 'button', 'aria-label': `Set the timer to ${win.TonightDial.durationWords(minutes * 60)}` });
      b.textContent = chipLabel(minutes);
      b.addEventListener('click', () => set(minutes));
      return { b, minutes };
    });
    const until = el('button', 'knob-chip knob-chip-until', chips, { type: 'button', hidden: '' });
    until.addEventListener('click', () => { const m = untilMinutes(); if (m) pin(m, untilDate); });

    // -- Motion ---------------------------------------------------------------
    const body = P.restAt(0);       // degrees of duration past "now"
    const clock = { left: 0 };
    let start = 0;                  // where "now" is on the ring
    let held = false;
    let frame = 0;
    let last = 0;
    let click = 0;
    let pinned = null;              // { minutes, at() }: "at 1:40" stays 1:40 while you wait to press Start
    function pin(minutes, at) { set(minutes); pinned = { minutes, at }; }
    const draw = () => knob.style.setProperty('--knob-turn', `${(start + body.x).toFixed(2)}deg`);
    const still = () => reduced.matches || doc.hidden;

    function spark() {
      if (still()) return;
      knob.firstChild.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170, easing: 'ease-out' });
    }
    function onMove(x, free) {
      if (!free) return;
      const limit = MAX * DEG_PER_MINUTE;
      const min = win.TonightDial.MIN_MINUTES * DEG_PER_MINUTE;
      if (x > limit || x < min) { body.x = x > limit ? limit : min; P.turnTo(body, body.x); body.v = 0; }
      const minutes = win.TonightDial.clampMinutes(Math.round(body.x / CLICK_DEG) * 5);
      if (minutes !== click) { click = minutes; if (!tonightDial.commitMinutes(minutes)) P.turnTo(body, P.seat(body.x, CLICK_DEG)); }
    }
    function tick(t) {
      frame = 0;
      const moving = !held && P.advance(body, clock, (t - last) / 1000, CLICK_DEG, onMove);
      last = t;
      draw();
      if (moving) frame = win.requestAnimationFrame(tick);
    }
    function run() {
      if (frame || held) return;
      if (still()) { body.coast = 0; body.x = body.target; body.v = 0; draw(); return; }
      last = win.performance.now();
      clock.left = 0;
      frame = win.requestAnimationFrame(tick);
    }

    const hand = {
      grab() { body.coast = 0; body.target = body.x; body.v = 0; closeEdit(); },
      hold(raw, fine) {
        held = true;
        body.x = body.target = fine ? raw * DEG_PER_MINUTE : P.notched(raw * DEG_PER_MINUTE, CLICK_DEG);
        draw();
      },
      release(minutesPerSecond) {
        held = false;
        const speed = minutesPerSecond * DEG_PER_MINUTE;
        if (!still() && Math.abs(speed) > P.DIAL_FEEL.FLICK_MIN) {
          click = tonightDial.previewMinutes();
          body.coast = speed * FLICK_SHARE;
        }
        sync();
        run();
      }
    };

    // -- The clock ring under the pointer ---------------------------------------
    // Idle: point at a time to see it, click to end then. Running: point at a
    // stage to read when it comes.
    let hover = null;               // the last pointer angle on the ring
    const near = (a, b, deg) => Math.abs(((a - b) % 360 + 540) % 360 - 180) <= deg;
    const scheduledEnd = () => (untilMinutes() ? untilDate() : null);
    function showHover() {
      const active = Boolean(state.running || state.paused);
      const idle = hover !== null && !active && live() && !held && form.hidden;
      const hit = idle ? rimTime(hover, new Date(), MAX, scheduledEnd()) : null;
      container.classList.toggle('knob-aim', Boolean(hit && hit.ok));
      container.classList.toggle('knob-aim-far', Boolean(hit && !hit.ok));
      if (hit) turnTo(ghost, dayAngle(hit.at));
      let words = '';
      // Already set to that: the plan's own words say it.
      if (hit && !(hit.ok && hit.minutes === tonightDial.previewMinutes())) words = hit.ok ? `Click to end at ${formatClock(hit.at)}` : `${MAX / 60} hours is the longest`;
      if (hover !== null && active) {
        const end = start + state.remainingSeconds / 60 * DEG_PER_MINUTE;
        const stage = runStages(stageFacts()).find(s => near(end - 360 * s.left, hover, 9));
        if (stage) {
          const at = state.totalSeconds * stage.left;
          const wait = state.remainingSeconds - at;
          words = wait <= 0 ? `${stage.name} has started` : state.paused ? `${stage.name} at ${formatDuration(Math.round(at))} left` : `${stage.name} at ${formatClock(new Date(Date.now() + wait * 1000))}`;
        }
      }
      put(say, words);
      say.hidden = !words;
      container.classList.toggle('knob-saying', Boolean(words));
    }
    const stageFacts = () => ({ totalSeconds: state.totalSeconds, graceMinutes: state.runGraceMinutes ?? state.graceMinutes, action: state.action });
    function aim(event) {
      const on = event.target === container || container.contains(event.target);
      const next = on && !container.classList.contains('is-dragging') && !event.target.closest?.('button, input') ? rimAngle(event.clientX, event.clientY, container.getBoundingClientRect()) : null;
      if (next === hover) return;
      hover = next;
      showHover();
    }
    container.addEventListener('pointermove', aim);
    container.addEventListener('pointerleave', () => { if (hover !== null) { hover = null; showHover(); } });
    function rim(x, y) {
      const angle = rimAngle(x, y, container.getBoundingClientRect());
      if (angle === null || !live()) return false;
      const hit = rimTime(angle, new Date(), MAX, scheduledEnd());
      if (!hit.ok) return false;
      pin(hit.minutes, () => hit.at);
      return true;
    }

    // -- Typing ---------------------------------------------------------------
    const live = () => container.classList.contains('dial-live');
    function set(minutes) {
      if (!live()) return;
      hand.grab();
      tonightDial.commitMinutes(minutes);
    }
    function openEdit(digit = '') {
      if (!live()) return;
      const now = tonightDial.previewMinutes();
      inH.value = digit ? '' : String(Math.floor(now / 60));
      inM.value = digit || String(now % 60);
      form.hidden = false;
      container.classList.add('knob-editing');
      inM.focus();
      if (!digit) inM.select();
    }
    function closeEdit(refocus = false) {
      if (form.hidden) return;
      form.hidden = true;
      container.classList.remove('knob-editing');
      if (refocus) dialEl.focus({ preventScroll: true });
    }
    function commitEdit(refocus) {
      const minutes = typedMinutes(inH.value, inM.value, MAX);
      closeEdit(refocus);
      if (minutes) set(minutes);
    }
    plan.addEventListener('click', () => openEdit());
    form.addEventListener('submit', event => { event.preventDefault(); commitEdit(true); });
    form.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); closeEdit(true); }
      else if (event.key === ':' || (event.key === ' ' && event.target === inH)) { event.preventDefault(); inM.focus(); inM.select(); }
    });
    form.addEventListener('focusout', event => { if (!form.hidden && !form.contains(event.relatedTarget)) commitEdit(false); });

    // -- State ----------------------------------------------------------------
    // The next time this PC is due to end its night by itself (Autopilot or
    // Schedule), when the timer can reach it.
    function untilDate() {
      let next = null;
      try { next = typeof win.nextAutoRun === 'function' ? win.nextAutoRun() : null; } catch { next = null; }
      const at = next && (next.endAt || next.startAt);
      return at ? new Date(at) : null;
    }
    const untilMinutes = () => { const at = untilDate(); return at ? minutesUntil(at, new Date(), MAX) : null; };
    const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };

    let lastKey = '';
    let shown = 0;
    function sync() {
      const now = new Date();
      const active = Boolean(state.running || state.paused);
      const planSeconds = planSecondsNow();
      const m = knobModel({ now, active, paused: state.paused, remainingSeconds: state.remainingSeconds, totalSeconds: state.totalSeconds, planSeconds });
      start = m.start;
      // A glint that steps once a second; still for reduced motion.
      second.style.display = active || reduced.matches ? 'none' : '';
      if (!active) turnTo(second, now.getSeconds() * 6);
      if (hover !== null) showHover();
      if (!held && !body.coast) {
        if (Math.abs(m.span - body.target) > 0.3) { P.turnTo(body, m.span); run(); }
        else if (!frame) { body.x = body.target = m.span; draw(); }
      }
      const minutes = Math.round(planSeconds / 60);
      if (!active && shown && shown !== minutes) spark();
      shown = active ? 0 : minutes;
      const key = [active, state.paused, planSeconds, Math.round(m.start * 10), Math.round(m.arc * 4), live(), state.settingsLoaded, state.lastOutcome, state.totalSeconds, state.runGraceMinutes, state.action, Math.floor(now.getTime() / 60000)].join(); // the minute: "ends" must turn with the panel's time
      if (key === lastKey) return;
      lastKey = key;
      const length = Math.max(m.arc > 0 ? 0.6 : 0, m.arc / 360 * SEAM_C);
      for (const c of seam) {
        c.style.strokeDasharray = `${length.toFixed(2)} ${SEAM_C.toFixed(2)}`;
        c.setAttribute('transform', `rotate(${(m.end - m.arc - 90).toFixed(2)} 100 100)`);
      }
      nowMark.setAttribute('transform', `rotate(${m.start.toFixed(2)} 100 100)`);
      const stages = active ? runStages(stageFacts()) : [];
      for (const { key, dot } of stageDots) {
        const s = stages.find(x => x.key === key);
        dot.style.display = s ? '' : 'none';
        if (s) { turnTo(dot, m.end - 360 * s.left); dot.classList.toggle('is-past', m.arc <= 360 * s.left); }
      }
      const a = m.start * Math.PI / 180;
      nowWord.setAttribute('x', (100 + 110 * Math.sin(a)).toFixed(2));
      nowWord.setAttribute('y', (100 - 105.4 * Math.cos(a)).toFixed(2));
      hours.forEach((t, i) => t.classList.toggle('is-lit', ((i * 30 - (m.end - m.arc)) % 360 + 360) % 360 <= m.arc));
      container.classList.toggle('knob-said', !active && Boolean(state.lastOutcome));
      container.style.setProperty('--knob-light', m.light.toFixed(3));
      plan.hidden = active || !state.settingsLoaded;
      put(planValue, formatDuration(planSeconds));
      put(planEnds, `ends ${formatClock(new Date(now.getTime() + planSeconds * 1000))}`);
      plan.setAttribute('aria-label', `Timer ${formatDuration(planSeconds)}. Type hours and minutes`);
      plan.disabled = !live();
      chips.hidden = active;
      for (const c of chipButtons) { c.b.disabled = !live(); c.b.setAttribute('aria-pressed', String(planSeconds === c.minutes * 60)); }
      const m2 = untilMinutes();
      until.hidden = !m2;
      if (m2) {
        put(until, `at ${formatClock(untilDate())}`);
        until.disabled = !live();
        until.setAttribute('aria-pressed', String(minutes === m2));
      }
      if (!live()) closeEdit();
    }
    function keepPinned() {
      if (!pinned) return;
      const at = pinned.at();
      const next = at ? minutesUntil(at, new Date(), MAX) : null;
      if (!live() || !next || tonightDial.previewMinutes() !== pinned.minutes) { pinned = null; return; }
      if (next !== pinned.minutes) { pinned.minutes = next; tonightDial.commitMinutes(next); }
    }
    win.setInterval(() => { if (!held) keepPinned(); sync(); }, 1000);
    doc.addEventListener('visibilitychange', () => { if (!doc.hidden) sync(); });
    sync();
    return { ...hand, sync, edit: openEdit, rim };
  }

  const api = { CHIPS, dayAngle, minutesUntil, typedMinutes, rimAngle, rimTime, runStages, knobModel, mount };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.KnobInstrument = api;
    const begin = () => { root.lightsOutKnob = mount(root); };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', begin, { once: true });
    else begin();
  }
})(globalThis);
