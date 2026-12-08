/* global state, handleSidebarNavigation, actionLabel */
// Live logo (v11.8): the header wordmark is a button that opens a small
// quick menu, and it breathes softly while a timer runs.
//
// - Every menu item presses the app's own control for it (the one-tap
//   button, Pause, Cancel session), so the logo adds no new path into timer,
//   power, light or Wi-Fi code; main still owns every guard and Test Mode.
// - The status line is read from the renderer's state, the same facts the
//   timer screen shows. It never claims more than that.
// - Motion lives in logo.css (opacity only, off under reduced motion); this
//   file just sets body.brand-focused so nothing animates in a window that
//   is not in front.

// ── Model (pure; unit-tested in test/live-logo.test.js) ───────────────────
const LogoMenuModel = (() => {
  'use strict';

  function clock(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = n => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
  }

  function phaseOf(snap) {
    if (snap.paused) return 'paused';
    if (snap.running) return 'running';
    if (snap.finishing) return 'finishing';
    return 'idle';
  }

  // One line: what the app is doing and whether it is real.
  function status(snap = {}) {
    const phase = phaseOf(snap);
    if (snap.settingsLoaded === false) return 'Loading…';
    const truth = snap.dryRun ? 'Test Mode' : (phase === 'idle' ? 'Real actions on' : `REAL ${snap.actionText || 'power action'}`);
    if (phase === 'idle') return `Idle · ${truth}`;
    if (phase === 'finishing') return `Finishing · Cancel still works · ${truth}`;
    const left = `${clock(snap.remainingSeconds)} left`;
    return `${phase === 'paused' ? 'Paused' : 'Running'} · ${left} · ${truth}`;
  }

  // The items, in order. id names the control each one presses.
  function items(snap = {}) {
    const phase = phaseOf(snap);
    const list = [];
    if (phase === 'idle') {
      if (snap.oneTap && snap.oneTap.available) {
        list.push({ id: 'house', label: 'Put the house to bed', hint: snap.oneTap.hint || '' });
      } else {
        list.push({ id: 'modes', label: 'Set up a whole-house Mode', hint: 'One tap for timer, lights and Wi-Fi' });
      }
      list.push({ id: 'custom', label: 'Custom timer', hint: '' });
    } else {
      if (phase === 'running') list.push({ id: 'pause', label: 'Pause', hint: '' });
      if (phase === 'paused') list.push({ id: 'resume', label: 'Resume', hint: '' });
      list.push({ id: 'cancel', label: phase === 'finishing' ? 'Cancel pending action' : 'Cancel session', hint: '', danger: true });
    }
    list.push({ id: 'proof', label: 'Proof', hint: 'What happened, night by night' });
    return list;
  }

  return { clock, phaseOf, status, items };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LogoMenuModel;

// ── Controller ─────────────────────────────────────────────────────────────
(() => {
  'use strict';
  if (typeof document === 'undefined') return;
  const $ = id => document.getElementById(id);
  const button = $('brand-button');
  const menu = $('brand-menu');
  const statusEl = $('brand-menu-status');
  const list = $('brand-menu-items');
  if (!button || !menu || !statusEl || !list) return;

  const s = () => (typeof state === 'object' && state) || {};

  function visible(el) {
    return Boolean(el && !el.disabled && !el.closest('[hidden]') && el.getClientRects().length);
  }

  function oneTapInfo() {
    const btn = $('one-tap-btn');
    const root = $('one-tap');
    const available = Boolean(btn && root && !root.hidden && !btn.disabled);
    const sub = $('one-tap-btn-sub');
    return { available, hint: available && sub ? sub.textContent.trim() : '' };
  }

  function snapshot() {
    const st = s();
    let actionText = '';
    try { actionText = typeof actionLabel === 'function' ? actionLabel() : ''; } catch { actionText = ''; }
    return {
      running: Boolean(st.running),
      paused: Boolean(st.paused),
      finishing: st.finishing === true,
      dryRun: st.dryRun === true,
      settingsLoaded: st.settingsLoaded,
      remainingSeconds: st.remainingSeconds,
      actionText,
      oneTap: oneTapInfo()
    };
  }

  async function go(tab) {
    try { if (typeof handleSidebarNavigation === 'function') await handleSidebarNavigation(tab); } catch { /* navigation is best effort */ }
  }

  function press(id) {
    const el = $(id);
    if (visible(el)) { el.click(); return true; }
    return false;
  }

  const ACTIONS = {
    // The one-tap button can be folded away on short windows (the ring's
    // Start presses it then too), so it is pressed whenever its card is on.
    house: async () => {
      await go('lib');
      if (oneTapInfo().available) $('one-tap-btn').click();
      else await go('modes');
    },
    modes: () => go('modes'),
    custom: async () => {
      await go('lib');
      if (typeof window.openCustomTimer === 'function') window.openCustomTimer();
    },
    pause: async () => { if (!press('btn-pause')) { await go('lib'); press('btn-pause'); } },
    resume: async () => { if (!press('btn-pause')) { await go('lib'); press('btn-pause'); } },
    cancel: async () => { if (!press('btn-stop')) { await go('lib'); press('btn-stop'); } },
    proof: () => go('stats')
  };

  function render() {
    const snap = snapshot();
    statusEl.textContent = LogoMenuModel.status(snap);
    list.textContent = '';
    for (const item of LogoMenuModel.items(snap)) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'brand-menu-item' + (item.danger ? ' is-danger' : '');
      el.setAttribute('role', 'menuitem');
      el.dataset.logoAction = item.id;
      el.tabIndex = -1;
      const label = document.createElement('span');
      label.className = 'brand-menu-label';
      label.textContent = item.label;
      el.appendChild(label);
      if (item.hint) {
        const hint = document.createElement('span');
        hint.className = 'brand-menu-hint';
        hint.textContent = item.hint;
        el.appendChild(hint);
      }
      list.appendChild(el);
    }
  }

  function itemsEls() { return Array.from(list.querySelectorAll('[role="menuitem"]')); }

  function open(focusFirst) {
    render();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    document.body.classList.add('brand-menu-open');
    startLive();
    const first = itemsEls()[0];
    if (focusFirst && first) first.focus();
  }

  function close(returnFocus) {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('brand-menu-open');
    if (returnFocus) button.focus();
  }

  button.addEventListener('click', event => {
    if (menu.hidden) open(event.detail === 0); else close(false);
  });
  button.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); open(true); }
    else if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); event.stopPropagation(); close(true); }
  });

  list.addEventListener('click', async event => {
    const el = event.target.closest('[data-logo-action]');
    if (!el) return;
    close(false);
    const run = ACTIONS[el.dataset.logoAction];
    if (run) await run();
  });

  menu.addEventListener('keydown', event => {
    const els = itemsEls();
    const at = els.indexOf(document.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.key === 'Tab') { close(false); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (at + (event.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length;
      els[next]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      els[event.key === 'Home' ? 0 : els.length - 1]?.focus();
    }
  });

  document.addEventListener('pointerdown', event => {
    if (menu.hidden) return;
    if (menu.contains(event.target) || button.contains(event.target)) return;
    close(false);
  }, true);
  window.addEventListener('blur', () => close(false));

  // Breathing only in a window that is in front.
  const focused = () => document.body.classList.toggle('brand-focused', document.hasFocus() && !document.hidden);
  window.addEventListener('focus', focused);
  window.addEventListener('blur', focused);
  document.addEventListener('visibilitychange', focused);
  focused();

  // Keep an open menu live (status each second; items when the phase
  // changes), and run no timer at all while it is closed.
  let liveTimer = null;
  let livePhase = null;
  function startLive() {
    livePhase = LogoMenuModel.phaseOf(snapshot());
    clearInterval(liveTimer);
    liveTimer = setInterval(() => {
      if (menu.hidden) { clearInterval(liveTimer); liveTimer = null; return; }
      const snap = snapshot();
      const phase = LogoMenuModel.phaseOf(snap);
      if (phase !== livePhase) {
        livePhase = phase;
        const hadFocus = menu.contains(document.activeElement);
        render();
        if (hadFocus) itemsEls()[0]?.focus();
      } else {
        statusEl.textContent = LogoMenuModel.status(snap);
      }
    }, 1000);
  }

  window.closeBrandMenu = () => close(false);
})();
