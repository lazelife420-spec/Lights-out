'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const text = (id, value) => { const node = $(id); if (node && node.textContent !== value) node.textContent = value; };
  let state = { phase: 'idle', remainingSeconds: 0, totalSeconds: 0 };
  let minutes = Math.max(1, Math.min(1440, Number(localStorage.getItem('phone_minutes')) || 30));
  // Idle face: countdown, analog (hands only) or hybrid (hands + the time in numbers).
  let face = ['analog', 'hybrid'].includes(localStorage.getItem('phone_clock')) ? localStorage.getItem('phone_clock') : 'countdown';
  let analog = face !== 'countdown';
  let sending = false;
  let lastPhase = '';
  const send = (action, seconds) => {
    const errEl = $('error');
    if (errEl) errEl.hidden = true;
    if (!window.phoneNative) return error('Phone controls are not ready. Reopen Lights Out.');
    if (sending) return;
    sending = true;
    window.phoneNative.postMessage(JSON.stringify({ action, seconds }));
    setTimeout(() => { sending = false; }, 350);
  };
  function error(message) {
    const errEl = $('error');
    if (errEl) {
      errEl.textContent = message;
      errEl.hidden = false;
      errEl.scrollIntoView({ block: 'center' });
    }
    sending = false;
  }
  function duration(value) {
    minutes = Math.max(1, Math.min(1440, Math.round(Number(value) || 30)));
    if ($('minutes')) $('minutes').value = minutes;
    localStorage.setItem('phone_minutes', String(minutes));
    document.querySelectorAll('[data-minutes]').forEach(el => el.classList.toggle('selected', Number(el.dataset.minutes) === minutes));
    render();
  }
  function render() {
    const active = state.phase === 'running' || state.phase === 'paused';
    const finished = state.phase === 'finished';
    const left = active ? state.remainingSeconds : finished ? 0 : minutes * 60;
    document.body.dataset.state = state.phase || 'idle';
    text('time', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
    if ($('time')) $('time').style.fontSize = left >= 36000 ? 'min(2.5rem, 13vw)' : '';
    text('phase', state.phase === 'paused' ? 'PAUSED · THIS PHONE' : active ? 'REMAINING ON THIS PHONE' : finished ? 'FINISHED' : 'READY');
    text('start-min', minutes === 60 ? '— 1 hour' : `— ${minutes} min`);
    const scopeEl = document.querySelector('.scope');
    if (scopeEl) {
      scopeEl.textContent = active && state.label
        ? state.label + ' · running on this phone'
        : 'Alerts on this phone. Works without a PC or Wi-Fi.';
    }
    text('end', state.phase === 'paused'
      ? 'Holding your remaining time'
      : active
        ? 'Ends ' + new Date(Date.now() + left * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        : finished
          ? 'Your reminder fired — no phone action taken'
          : 'Ends with a reminder');
    if ($('arc')) {
      $('arc').style.strokeDashoffset = String(active ? 100 - 100 * left / Math.max(1, state.totalSeconds) : finished ? 100 : 0);
    }
    if ($('setup')) $('setup').hidden = active || finished;
    renderAlarmPlan(active || finished);
    const clockChoice = document.querySelector('.clock-choice');
    if (clockChoice) clockChoice.hidden = active || finished;
    if ($('active')) $('active').hidden = !active;
    if ($('finished')) $('finished').hidden = !finished;
    text('pause', state.phase === 'paused' ? 'Resume' : 'Pause');
    if ($('add')) $('add').disabled = left > 86100;
    if ($('analog')) $('analog').hidden = !analog || active || finished;
    const dialInner = document.querySelector('.dial-inner');
    if (dialInner) dialInner.hidden = analog && !active && !finished;
    for (const [id, value] of [['countdown', 'countdown'], ['clock', 'analog'], ['hybrid', 'hybrid']]) {
      if (!$(id)) continue;
      $(id).classList.toggle('selected', face === value);
      $(id).setAttribute('aria-pressed', String(face === value));
    }
    const analogTime = $('analog-time');
    if (analogTime) {
      analogTime.hidden = face !== 'hybrid';
      if (face === 'hybrid') text('analog-time', new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    }
    document.body.dataset.clockFace = face;
    // One tap: lights warm and low (if this phone has lights) and the reminder.
    if ($('one-tap-card')) $('one-tap-card').hidden = active || finished;
    const hasLights = Boolean(window.phoneHome?.lightsCount?.() > 0);
    const length = minutes === 60 ? '1 hour' : minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} min`;
    text('one-tap-sub', hasLights ? `Lights to warm 30% now · reminder in ${length}` : `Reminder in ${length} · add lights in Lights`);
    // Clock Studio draws the analog face (clock-studio.js).
    window.clockStudioUI?.refresh();
    if (state.exact !== undefined) {
      if ($('permissions')) $('permissions').hidden = state.exact && state.alerts;
      if ($('exact')) $('exact').hidden = state.exact;
      if ($('alerts')) $('alerts').hidden = state.alerts;
      text('permission-copy', !state.exact && !state.alerts
        ? 'Allow precise alerts and notifications so your reminder can fire on time with the screen off.'
        : !state.exact
          ? 'Allow precise alerts for an on-time reminder with the screen off. Android may delay the alert without this access.'
          : 'Enable notifications so Lights Out can alert you when your reminder finishes.');
      const paired = Boolean(state.paired);
      const pcState = $('pc-state');
      if (pcState) {
        pcState.textContent = paired ? 'Paired' : 'Not paired';
        pcState.className = 'state-pill' + (paired ? ' on' : '');
      }
      text('pc-title', paired ? 'Windows PC paired' : 'No PC paired');
      text('pc-detail', paired
        ? 'Open PC controls to check status or manage a Windows PC timer.'
        : 'Pair to control a Windows PC timer from here.');
      text('pc', paired ? 'Open PC controls' : 'Pair PC');
    }
  }
  // Plan from the phone's next alarm (alarm-plan.js). Suggests a duration only.
  let alarmPlanMinutes = 0;
  function renderAlarmPlan(busy) {
    const box = $('alarm-plan');
    if (!box || typeof PhoneAlarmPlan === 'undefined') return;
    const goal = Number(localStorage.getItem('phone_sleep_goal')) || 480;
    if ($('sleep-goal') && $('sleep-goal').value !== String(goal)) $('sleep-goal').value = String(goal);
    const clock = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const p = busy || !state.nextAlarm ? null : PhoneAlarmPlan.plan(state.nextAlarm.alarmAtMs, Date.now(), goal, clock);
    box.hidden = !p;
    if (!p) return;
    text('alarm-plan-text', p.text);
    alarmPlanMinutes = p.minutes;
    const use = $('alarm-plan-use');
    if (use) { use.hidden = p.late; use.textContent = p.button || 'Use'; }
  }
  window.phoneUI = {
    error,
    update(next) {
      state = next;
      sending = false;
      window.phoneHome?.update(next);
      if (next.phase !== lastPhase) {
        text('announcer', next.phase === 'finished'
          ? 'Your phone reminder has finished.'
          : next.phase === 'paused'
            ? 'Phone reminder paused.'
            : next.phase === 'running'
              ? 'Phone reminder running.'
              : 'Phone reminder ready.');
        lastPhase = next.phase;
      }
      render();
    }
  };
  if ($('minutes')) $('minutes').addEventListener('change', e => duration(e.target.value));
  if ($('sleep-goal')) $('sleep-goal').addEventListener('change', e => { localStorage.setItem('phone_sleep_goal', String(Number(e.target.value) || 480)); render(); });
  if ($('alarm-plan-use')) $('alarm-plan-use').onclick = () => { if (alarmPlanMinutes > 0) duration(alarmPlanMinutes); };
  if ($('less')) $('less').onclick = () => duration(minutes - 5);
  if ($('more')) $('more').onclick = () => duration(minutes + 5);
  document.querySelectorAll('[data-minutes]').forEach(el => { el.onclick = () => duration(el.dataset.minutes); });
  if ($('start')) $('start').onclick = () => { duration($('minutes').value); send('start', minutes * 60); };
  if ($('one-tap')) $('one-tap').onclick = () => {
    const warm = $('strip-warm');
    if (warm && window.phoneHome?.lightsCount?.() > 0) warm.click();
    // Let the light command go first; Start has its own short send guard.
    setTimeout(() => { if ($('start')) $('start').click(); }, 400);
  };
  // Quick lights become available once home.js reads the saved lights.
  setInterval(() => { if (state.phase !== 'running') render(); }, 2000);
  if ($('pause')) $('pause').onclick = () => send(state.phase === 'paused' ? 'resume' : 'pause');
  if ($('add')) $('add').onclick = () => send('snooze', 300);
  if ($('cancel')) $('cancel').onclick = () => send('cancel');
  if ($('done')) $('done').onclick = () => send('cancel');
  if ($('pc')) $('pc').onclick = () => send('pc');
  if ($('pc-top')) $('pc-top').onclick = () => send('pc');
  if ($('exact')) $('exact').onclick = () => send('exact');
  if ($('alerts')) $('alerts').onclick = () => send('alerts');
  function clockChoice(next) {
    face = ['analog', 'hybrid'].includes(next) ? next : 'countdown';
    analog = face !== 'countdown';
    localStorage.setItem('phone_clock', face);
    render();
  }
  window.phoneClockChoice = clockChoice; // Clock Studio's Use this face picks the analog clock
  if ($('clock')) $('clock').onclick = () => clockChoice('analog');
  if ($('countdown')) $('countdown').onclick = () => clockChoice('countdown');
  if ($('hybrid')) $('hybrid').onclick = () => clockChoice('hybrid');
  let taps = 0, lastTap = 0;
  if ($('brand')) {
    $('brand').onclick = () => {
      const now = Date.now();
      taps = now - lastTap < 1400 ? taps + 1 : 1;
      lastTap = now;
      if (taps >= 5) {
        taps = 0;
        text('stars', '✦  ·  ✧  ·  ✦');
        text('announcer', 'Lights out. Stars up.');
      }
    };
  }
  duration(minutes);
})();
