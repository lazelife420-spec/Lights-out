'use strict';
// The desktop's machined knob on the phone timer (art from design/knob, the
// same layers the PC app uses). Idle, turn it to set the length: one click
// per 5 minutes, a full turn is an hour, it stops at 5 minutes and 24 hours.
// Running, it unwinds with the time left. The lit arc is the time left.
(() => {
  const dial = document.getElementById('dial');
  const input = document.getElementById('minutes');
  if (!dial || !input) return;
  const art = document.createElement('div');
  art.className = 'knob-art';
  art.setAttribute('aria-hidden', 'true');
  for (const cls of ['knob-base', 'knob-body', 'knob-sheen']) {
    const layer = document.createElement('div');
    layer.className = cls;
    art.append(layer);
  }
  dial.insertBefore(art, dial.firstChild);
  document.body.classList.add('has-knob');

  const DEG_PER_MINUTE = 6;
  const STEP = 5;
  const idle = () => !['running', 'paused', 'finished'].includes(document.body.dataset.state);
  const turnTo = minutes => dial.style.setProperty('--knob-turn', `${(minutes * DEG_PER_MINUTE).toFixed(2)}deg`);
  const shown = () => {
    const time = document.getElementById('time');
    if (idle()) return Number(input.value) || 30;
    const m = /^(\d+):(\d\d)$/.exec(time ? time.textContent.trim() : '');
    return m ? Number(m[1]) + Number(m[2]) / 60 : 0;
  };
  new MutationObserver(() => { if (!grab) turnTo(shown()); })
    .observe(dial, { subtree: true, childList: true, characterData: true });
  new MutationObserver(() => { if (!grab) turnTo(shown()); })
    .observe(document.body, { attributes: true, attributeFilter: ['data-state'] });

  let grab = null;
  const angleOf = e => {
    const r = dial.getBoundingClientRect();
    return Math.atan2(e.clientX - (r.left + r.width / 2), (r.top + r.height / 2) - e.clientY) * 180 / Math.PI;
  };
  const onRing = e => {
    const r = dial.getBoundingClientRect();
    const d = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) / (r.width / 2);
    return d > 0.56 && d < 1.08;
  };
  dial.addEventListener('pointerdown', e => {
    if (!idle() || !onRing(e)) return;
    grab = { last: angleOf(e), minutes: Number(input.value) || 30, raw: Number(input.value) || 30 };
    dial.setPointerCapture(e.pointerId);
    dial.classList.add('is-turning');
    e.preventDefault();
  });
  dial.addEventListener('pointermove', e => {
    if (!grab) return;
    const a = angleOf(e);
    let d = a - grab.last;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    grab.last = a;
    grab.raw = Math.max(STEP, Math.min(1440, grab.raw + d / DEG_PER_MINUTE));
    const minutes = Math.max(STEP, Math.round(grab.raw / STEP) * STEP);
    turnTo(grab.raw);
    if (minutes !== grab.minutes) {
      grab.minutes = minutes;
      input.value = String(minutes);
      input.dispatchEvent(new Event('change'));
    }
  });
  const release = () => {
    if (!grab) return;
    turnTo(grab.minutes);   // it settles into the click it is nearest
    grab = null;
    dial.classList.remove('is-turning');
  };
  dial.addEventListener('pointerup', release);
  dial.addEventListener('pointercancel', release);
  turnTo(shown());
})();
