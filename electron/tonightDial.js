/* Tonight dial: the idle instrument (countdown ring or analog face) doubles
   as a knob for tonight's duration. Turn it like a real one: its mark points
   at the time the plan would end on a 12-hour ring, so half a degree is one
   minute and 30 degrees is an hour. It clicks in 5-minute steps; Shift gears
   it down to single minutes. The wheel and the keyboard step it too, and a
   click on the face (or typing a digit) asks for hours and minutes
   (renderer-knob.js).

   It owns no plan state. Every change goes through the caller's apply(),
   which in renderer.js is the duration stepper's own update path
   (applyTonightDuration: #timer-input, the plan facts, the armed Night Mode /
   My Mode identity checks and the debounced durationSeconds save). It never
   starts, pauses or changes a run: while isInteractive() is false (a run, a
   ritual, mini mode, the fullscreen clock, settings not loaded yet) every
   handler returns before reading or writing anything. */
(function (root) {
  'use strict';

  // The stepper's own bounds: renderer.js inputValue() clamps 1..480 minutes
  // (1..28800 seconds in the sec unit, the same 8 h ceiling).
  const MIN_MINUTES = 1;
  const MAX_MINUTES = 480;
  const DEG_PER_MINUTE = 0.5;       // a 12-hour ring: 30 degrees an hour
  const HOUR = 60;
  const STEP = 5;                   // one click of the knob, a wheel notch, an arrow key
  const FINE_STEP = 1;              // with Shift
  const FINE_GEAR = 0.2;            // Shift also gears the hand down, 5 to 1
  const HYSTERESIS = 0.1;           // of a step past half-way, so a resting hand never chatters
  const MIN_LEVER = 0.45;           // of the radius: nearer the middle than this, a push turns it
  const DRAG_THRESHOLD_PX = 3;      // less travel than this is a click, not a drag
  const WHEEL_PIXELS_PER_STEP = 50; // a mouse notch (100-120 px) is one step; a touchpad accumulates

  function clampMinutes(value, min = MIN_MINUTES, max = MAX_MINUTES) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  // Whole minutes for a duration in seconds (a sec-unit plan rounds).
  function minutesFromSeconds(seconds) {
    return clampMinutes((Number(seconds) || 0) / 60);
  }

  // One step up or down lands on the next multiple of the step: 28 goes to 30
  // or 25, never to 33.
  function stepMinutes(current, steps, step = STEP) {
    const value = clampMinutes(current);
    const n = Math.trunc(Number(steps) || 0);
    if (!n) return value;
    const base = n > 0 ? Math.floor(value / step) : Math.ceil(value / step);
    return clampMinutes((base + n) * step);
  }

  // Clockwise turn in degrees between two pointer positions. Out on the knob
  // it is the true angle round the centre; near the middle, where an angle
  // would be wild, the push is measured against a fixed lever instead.
  function turnBetween(from, to, rect) {
    if (!rect || !(rect.width > 0)) return 0;
    const R = Math.min(rect.width, rect.height) / 2;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const ax = Number(from.x) - cx, ay = Number(from.y) - cy;
    const bx = Number(to.x) - cx, by = Number(to.y) - cy;
    const lever = R * MIN_LEVER;
    const cross = ax * by - ay * bx;
    if (Math.hypot(ax, ay) >= lever && Math.hypot(bx, by) >= lever) {
      return Math.atan2(cross, ax * bx + ay * by) * 180 / Math.PI;
    }
    return cross / (lever * lever) * 180 / Math.PI;
  }

  // x, y: the pointer. raw: the hand's own position in minutes, between
  // clicks. minutes: the click the knob sits on.
  function startDrag(minutes, x, y) {
    const start = clampMinutes(minutes);
    const at = { x: Number(x) || 0, y: Number(y) || 0 };
    return { startMinutes: start, minutes: start, raw: start, at, from: at, moved: false, fine: false };
  }

  // The hand moved. Past either end the knob stops dead: turning back answers
  // at once. Shift mid-drag changes the gear, never the value.
  function moveDrag(drag, x, y, rect, fine = false) {
    const to = { x: Number(x) || 0, y: Number(y) || 0 };
    const next = { ...drag, fine: Boolean(fine) };
    next.moved = next.moved || Math.hypot(to.x - next.from.x, to.y - next.from.y) >= DRAG_THRESHOLD_PX;
    if (!next.moved) return next;   // still a click; the travel counts once it is a turn
    const turn = turnBetween(next.at, to, rect);
    next.at = to;
    const raw = next.raw + turn / DEG_PER_MINUTE * (next.fine ? FINE_GEAR : 1);
    next.raw = Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, raw));
    const step = next.fine ? FINE_STEP : STEP;
    const atEnd = next.raw === MIN_MINUTES || next.raw === MAX_MINUTES;
    if (atEnd) next.minutes = next.raw;
    else if (Math.abs(next.raw - next.minutes) >= step * (0.5 + HYSTERESIS)) next.minutes = clampMinutes(Math.round(next.raw / step) * step);
    return next;
  }

  // ArrowUp/Right longer, ArrowDown/Left shorter, by one click (Shift: one
  // minute); PageUp/PageDown an hour; Home/End the stepper's min/max.
  // Anything else: null (not the dial's key).
  function keyMinutes(current, key, shift = false) {
    const step = shift ? FINE_STEP : STEP;
    const value = clampMinutes(current);
    switch (key) {
      case 'ArrowUp': case 'ArrowRight': return stepMinutes(value, 1, step);
      case 'ArrowDown': case 'ArrowLeft': return stepMinutes(value, -1, step);
      case 'PageUp': return clampMinutes(value + HOUR);
      case 'PageDown': return clampMinutes(value - HOUR);
      case 'Home': return MIN_MINUTES;
      case 'End': return MAX_MINUTES;
      default: return null;
    }
  }

  // Wheel up = longer. A line/page wheel or a full pixel notch is exactly one
  // step; small touchpad deltas add up until they make one. A direction
  // change starts the count again.
  function wheelSteps(accumulated, deltaY, deltaMode = 0) {
    const delta = Number(deltaY) || 0;
    if (!delta) return { steps: 0, accumulated: Number(accumulated) || 0 };
    if (deltaMode !== 0 || Math.abs(delta) >= WHEEL_PIXELS_PER_STEP) return { steps: delta < 0 ? 1 : -1, accumulated: 0 };
    let acc = Number(accumulated) || 0;
    if (acc && Math.sign(acc) !== Math.sign(delta)) acc = 0;
    acc += delta;
    if (Math.abs(acc) >= WHEEL_PIXELS_PER_STEP) return { steps: acc < 0 ? 1 : -1, accumulated: 0 };
    return { steps: 0, accumulated: acc };
  }

  // The countdown face's drag preview arc: the first hour fills half the
  // ring, hours 1-8 the other half. Continuous and monotonic; full at the max.
  // (The analog face previews on its own bezel, from the hand to the end.)
  function previewRatio(minutes) {
    const m = clampMinutes(minutes);
    if (m <= 60) return m / 120;
    return 0.5 + 0.5 * (m - 60) / (MAX_MINUTES - 60);
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // Spoken duration for aria-valuetext: "45 minutes", "1 hour 30 minutes",
  // "1 minute 30 seconds" (a sec-unit plan).
  function durationWords(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const parts = [];
    if (h) parts.push(plural(h, 'hour'));
    if (m) parts.push(plural(m, 'minute'));
    if (s) parts.push(plural(s, 'second'));
    return parts.length ? parts.join(' ') : '0 seconds';
  }

  // "23:45 · today" -> "23:45"; "00:30 · tomorrow" -> "00:30 tomorrow".
  function spokenEnd(target) {
    const text = String(target || '').trim();
    if (!text) return '';
    const at = text.lastIndexOf(' · ');
    if (at < 0) return text;
    const time = text.slice(0, at);
    const day = text.slice(at + 3);
    return day === 'today' ? time : `${time} ${day}`;
  }

  // "45 minutes, ends 23:45".
  function valueText(seconds, target) {
    const end = spokenEnd(target);
    return end ? `${durationWords(seconds)}, ends ${end}` : durationWords(seconds);
  }

  // Inside the dial's circle (the ring container is square; its corners and
  // the full-screen button below it are not the dial).
  function withinDial(x, y, rect) {
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return false;
    const r = Math.min(rect.width, rect.height) / 2;
    const dx = Number(x) - (rect.left + rect.width / 2);
    const dy = Number(y) - (rect.top + rect.height / 2);
    return dx * dx + dy * dy <= r * r;
  }

  // Controls inside the instrument keep their own pointer behaviour: the
  // session name stays editable, buttons stay buttons.
  const OWN_POINTER_SELECTOR = '.timer-name, button, a[href], input, select, textarea, [contenteditable]:not([contenteditable="false"])';

  // opts: container (pointer + wheel target), dial (role=slider: focus, keys,
  // aria), readout { value, ends } elements, win (Escape while dragging),
  // body, isInteractive(), getSeconds(), apply(seconds) -> boolean,
  // describe(seconds) -> { duration, target }, onDragChange(active).
  // Optional, for the drawn knob: onHand(minutes) while the hand holds it,
  // onRelease(minutesPerSecond) -> true when it spins on by itself,
  // onEdit(digit) for a click on the face or a typed digit, onRim(x, y) for a
  // click outside the face (the knob decides whether it hit the clock ring).
  function createController(opts) {
    const { container, dial, readout = {}, win, body } = opts;
    const isInteractive = () => { try { return Boolean(opts.isInteractive()); } catch { return false; } };
    const seconds = () => Number(opts.getSeconds()) || 0;
    const current = () => minutesFromSeconds(seconds());
    let drag = null;
    let wheelAcc = 0;

    const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
    const setAttr = (el, name, value) => { if (el && el.getAttribute?.(name) !== value) el.setAttribute(name, value); };

    // The one write: whole minutes, through the stepper's path, only when it
    // changes the plan.
    function commit(nextSeconds) {
      if (!isInteractive()) return false;
      const target = Math.max(1, Math.round(Number(nextSeconds) || 0));
      if (target === seconds()) return true;
      return Boolean(opts.apply(target));
    }

    function renderReadout(minutes) {
      const facts = opts.describe(minutes * 60) || {};
      setText(readout.value, facts.duration || '');
      setText(readout.ends, facts.target ? `Ends ${facts.target}` : '');
    }

    function setDragging(active) {
      container.classList.toggle('is-dragging', active);
      body?.classList.toggle('dial-dragging', active);
      if (typeof opts.onDragChange === 'function') opts.onDragChange(active);
    }

    // End a drag. keep=false (Escape) puts the starting value back through
    // the same path; an abort (no longer interactive) writes nothing at all.
    function finish({ restore = false } = {}) {
      if (!drag) return null;
      const ended = drag;
      drag = null;
      win?.removeEventListener('keydown', onEscape, true);
      try { if (container.hasPointerCapture?.(ended.pointerId)) container.releasePointerCapture(ended.pointerId); } catch {}
      if (restore && ended.moved) commit(ended.startSeconds);
      if (ended.moved) setDragging(false);
      return ended;
    }

    function onEscape(event) {
      if (!drag || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish({ restore: isInteractive() });
    }

    function onPointerDown(event) {
      if (drag || event.isPrimary === false) return;
      if ((event.pointerType || 'mouse') === 'mouse' && event.button !== 0) return;
      if (!isInteractive()) return;
      if (event.target?.closest?.(OWN_POINTER_SELECTOR)) return;
      if (!withinDial(event.clientX, event.clientY, container.getBoundingClientRect())) return;
      // No text selection, no native drag, and focus lands on the slider
      // (marked as pointer focus: no keyboard focus ring after a mouse drag).
      event.preventDefault();
      dial.setAttribute('data-pointer-focus', '');
      try { dial.focus({ preventScroll: true }); } catch {}
      try { container.setPointerCapture(event.pointerId); } catch {}
      drag = { ...startDrag(current(), event.clientX, event.clientY), pointerId: event.pointerId, startSeconds: seconds(), trail: [] };
      opts.onGrab?.();
      win?.addEventListener('keydown', onEscape, true);
    }

    function onPointerMove(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!isInteractive()) { finish(); return; }
      event.preventDefault();
      const wasMoved = drag.moved;
      drag = { ...drag, ...moveDrag(drag, event.clientX, event.clientY, container.getBoundingClientRect(), event.shiftKey) };
      if (!drag.moved) return;
      if (!wasMoved) setDragging(true);
      const now = Number(event.timeStamp) || 0;
      drag.trail = [...drag.trail.filter(p => now - p.t < 90), { t: now, raw: drag.raw }];
      if (drag.minutes * 60 !== seconds() && !commit(drag.minutes * 60)) { finish(); return; }
      opts.onHand?.(drag.raw, drag.fine);
      renderReadout(drag.minutes);
    }

    function onPointerEnd(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const ended = finish();
      if (event.type !== 'pointerup' || !isInteractive()) { opts.onRelease?.(0); return; }
      if (!ended.moved) {
        // A click on the glass (not the metal) asks for hours and minutes.
        const rect = container.getBoundingClientRect();
        const r = Math.hypot(event.clientX - (rect.left + rect.width / 2), event.clientY - (rect.top + rect.height / 2));
        if (r < rect.width / 2 * 0.6) opts.onEdit?.('');
        // A click on the clock ring sets the end to that time of day.
        else opts.onRim?.(event.clientX, event.clientY);
        return;
      }
      // How fast the hand was still turning as it let go, in minutes a second.
      const now = Number(event.timeStamp) || 0;
      const trail = ended.trail.filter(p => now - p.t < 90);
      const first = trail[0];
      const last = trail[trail.length - 1];
      const span = first ? now - first.t : 0;
      opts.onRelease?.(!ended.fine && first !== last && span > 8 ? (last.raw - first.raw) / span * 1000 : 0);
    }

    function onKeyDown(event) {
      dial.removeAttribute('data-pointer-focus');
      if (drag || !isInteractive()) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      // A slider has no Space action; never let it reach the Start shortcut.
      if (event.key === ' ' || event.code === 'Space') { event.preventDefault(); return; }
      if (/^[0-9]$/.test(event.key) && opts.onEdit) { event.preventDefault(); opts.onEdit(event.key); return; }
      const next = keyMinutes(current(), event.key, event.shiftKey);
      if (next === null) return;
      event.preventDefault();
      opts.onGrab?.();
      commit(next * 60);
    }

    function onWheel(event) {
      if (drag || !isInteractive()) return;
      if (!withinDial(event.clientX, event.clientY, container.getBoundingClientRect())) return;
      // Shift+wheel arrives as horizontal scroll in Chromium.
      const delta = event.deltaY || (event.shiftKey ? event.deltaX : 0);
      if (!delta) return;
      event.preventDefault();
      const result = wheelSteps(wheelAcc, delta, event.deltaMode);
      wheelAcc = result.accumulated;
      if (!result.steps) return;
      opts.onGrab?.();
      commit(stepMinutes(current(), result.steps, event.shiftKey ? FINE_STEP : STEP) * 60);
    }

    function onSelectStart(event) { if (drag) event.preventDefault(); }
    function onDragStart(event) { if (isInteractive() && !event.target?.closest?.(OWN_POINTER_SELECTOR)) event.preventDefault(); }

    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', onPointerEnd);
    container.addEventListener('pointercancel', onPointerEnd);
    container.addEventListener('lostpointercapture', onPointerEnd);
    container.addEventListener('wheel', onWheel, { passive: false });
    container.addEventListener('selectstart', onSelectStart);
    container.addEventListener('dragstart', onDragStart);
    dial.addEventListener('keydown', onKeyDown);
    dial.addEventListener('blur', () => dial.removeAttribute('data-pointer-focus'));

    // Called from render(): the slider's state follows the plan and the gate.
    function sync() {
      const live = isInteractive();
      if (!live && drag) finish();
      container.classList.toggle('dial-live', live);
      setAttr(dial, 'aria-disabled', live ? 'false' : 'true');
      setAttr(dial, 'tabindex', live ? '0' : '-1');
      setAttr(dial, 'aria-valuemin', String(MIN_MINUTES));
      setAttr(dial, 'aria-valuemax', String(MAX_MINUTES));
      const secs = seconds();
      setAttr(dial, 'aria-valuenow', String(minutesFromSeconds(secs)));
      // Idle it says when the plan would end; inert (a run has its own end)
      // it states only the duration.
      const facts = live ? (opts.describe(secs) || {}) : {};
      setAttr(dial, 'aria-valuetext', valueText(secs, facts.target));
      if (drag && drag.moved) renderReadout(drag.minutes);
      opts.onSync?.();
    }

    return {
      sync,
      isDragging: () => Boolean(drag && drag.moved),
      previewMinutes: () => (drag ? drag.minutes : current()),
      commitMinutes: minutes => commit(clampMinutes(minutes) * 60),
      cancel: () => finish()
    };
  }

  const api = {
    MIN_MINUTES, MAX_MINUTES, DEG_PER_MINUTE, STEP, FINE_STEP, DRAG_THRESHOLD_PX, WHEEL_PIXELS_PER_STEP,
    clampMinutes, minutesFromSeconds, stepMinutes, turnBetween, startDrag, moveDrag, keyMinutes, wheelSteps,
    previewRatio, durationWords, spokenEnd, valueText, withinDial, createController
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TonightDial = api;
})(globalThis);
