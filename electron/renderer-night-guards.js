// Renderer: Night guards (Pro). Settings › App & Pro › Night guards, and the
// "what woke this PC" line on Morning Proof. Every value shown is text from
// main (wakeReport.js, stayAsleep.js, updateGuard.js, wifiCoverage.js); all
// writes are textContent, never HTML.
(() => {
  'use strict';
  const api = window.electronAPI || {};
  const $ = id => document.getElementById(id);
  const toast = (msg, tone) => { if (typeof showToast === 'function') showToast(msg, tone || 'info', 4200); };
  if (!api.getNightGuards) return;

  function lines(el, items, tone) {
    if (!el) return;
    el.replaceChildren();
    el.dataset.tone = tone || '';
    for (const text of items.filter(Boolean)) {
      const p = document.createElement('p');
      p.textContent = text;
      el.append(p);
    }
    el.hidden = !items.filter(Boolean).length;
  }

  // A Pro refusal: a short line in place, with the panel's own Buy/trial.
  function proLine(el, res) {
    lines(el, [(res && res.message) || 'This is part of Lights Out Pro.'], 'pro');
  }

  async function loadSwitches() {
    let g = null;
    try { g = await api.getNightGuards(); } catch { g = null; }
    if (!g || !g.success) return;
    const stay = $('ng-stay-asleep');
    const upd = $('ng-update-guard');
    if (stay) stay.checked = g.stayAsleep;
    if (upd) upd.checked = g.updateGuard;
    if ($('overnight')) $('overnight').hidden = false;
    syncStay();
    if (g.held && g.held.held) toast('Stay asleep is still holding wake settings from last night. They are put back when this PC wakes or Lights Out restarts.', 'info');
  }

  // First Light is a wake timer too, so while it is set nothing turns wake
  // timers off. Said wherever either switch is on.
  async function refreshAlarmLine() {
    const on = Boolean($('ng-stay-asleep')?.checked || $('ng-update-guard')?.checked);
    let a = null;
    if (on) { try { a = await api.getNightGuardAlarm(); } catch { a = null; } }
    let text = '';
    if (on && a?.set === true) {
      const at = a.at && typeof formatClock === 'function' ? ` for ${formatClock(new Date(a.at))}` : '';
      text = `First Light is set${at} and will still wake this PC. Wake timers stay on for it, so another app could wake the PC too.`;
    } else if (on && a?.set !== false) text = 'Could not check for a First Light alarm, so wake timers stay on tonight.';
    for (const id of ['overnight-alarm', 'ng-alarm']) { const el = $(id); if (el) { el.textContent = text; el.hidden = !text; } }
  }

  async function setSwitch(key, input) {
    input.disabled = true;
    let res = null;
    try { res = await api.setNightGuards({ [key]: input.checked }); } catch { res = null; }
    input.disabled = false;
    if (!res || !res.success) {
      input.checked = !input.checked;
      syncStay();
      toast((res && res.message) || 'That could not be saved. Nothing was changed.', 'error');
      return;
    }
    input.checked = res[key];
    syncStay();
    void refreshAlarmLine();
    if (key === 'stayAsleep') toast(res.stayAsleep ? 'Stay asleep tonight is on. It acts only on a real Sleep or Hibernate.' : 'Stay asleep tonight is off.', 'success');
    if (key === 'updateGuard') { toast(res.updateGuard ? 'Windows Update restart guard is on.' : 'Windows Update restart guard is off.', 'success'); refreshTonight(); }
  }

  async function refreshTonight(asked = false) {
    void refreshAlarmLine();
    let u = null;
    try { u = await api.getUpdateGuard(); } catch { u = null; }
    // Without Pro the row already says so; explain only when asked.
    if (u && u.code === 'PRO_REQUIRED') { if (asked) proLine($('ng-update'), u); else lines($('ng-update'), [], ''); }
    else if (u && u.success) lines($('ng-update'), u.lines || [], u.restartPending ? 'warn' : '');
    const warn = $('overnight-update');
    if (warn) {
      const news = Boolean(u && u.success && (u.restartPending || (u.updateTimers || []).length));
      warn.textContent = news ? `Windows Update: ${u.lines.join(' ')}` : '';
      warn.hidden = !news;
    }
    let w = null;
    try { w = await api.getNightWakeReport(); } catch { w = null; }
    if (w && w.code === 'PRO_REQUIRED') { lines($('ng-wake'), [], ''); armed = []; void renderWakers(); renderFreeWake(w); return; }
    if (!w || !w.success) return;
    const out = [];
    if (w.sentence) out.push(`Last night: ${w.sentence}`);
    if (w.timers && w.timers.length) out.push(`Set to wake this PC: ${w.timers.map(t => `${t.label} (${t.expires})`).join('; ')}.`);
    else if (w.timers) out.push('No wake timers are set right now.');
    // The restart guard's line above says the same thing; say it once.
    else if (!(u && u.success && (u.lines || []).includes(w.timersUnread))) out.push(w.timersUnread || 'Could not check wake timers.');
    lines($('ng-wake'), out, '');
    armed = w.armedDevices || [];
    void renderWakers();
    renderProofWake(w);
  }

  // What can wake this PC, each with one button; and what was stopped, each
  // with its undo. Undo shows on Free too: nothing stays stuck after a trial.
  let armed = [];
  async function renderWakers() {
    const ul = $('ng-wakers');
    if (!ul || !api.getWakeFixes) return;
    let fixes = [];
    try { fixes = (await api.getWakeFixes()).fixes || []; } catch { fixes = []; }
    const stopped = new Set(fixes.flatMap(f => f.names || []));
    const row = (name, note, label, act) => {
      const li = document.createElement('li');
      const text = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = name;
      const small = document.createElement('small');
      small.textContent = note;
      text.append(strong, small);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn-quiet btn-compact';
      b.textContent = label;
      b.setAttribute('aria-label', `${label}: ${name}`);
      b.addEventListener('click', () => change(b, act));
      li.append(text, b);
      return li;
    };
    ul.replaceChildren(
      ...armed.filter(n => !stopped.has(n)).map(n => row(n, 'Can wake this PC', 'Stop it', () => api.stopWaking({ device: n }))),
      ...fixes.map(f => row(f.label, f.confirmed ? `Stopped ${new Date(f.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : 'Windows did not confirm this change', 'Let it wake this PC', () => api.undoWakeFix(f.id))));
    ul.hidden = !ul.childElementCount;
  }
  async function change(button, act) {
    const text = button.textContent;
    button.disabled = true;
    button.textContent = 'Windows is asking…';
    let res = null;
    try { res = await act(); } catch { res = null; }
    button.disabled = false;
    button.textContent = text;
    if (!(res && res.code === 'PRO_REQUIRED')) toast((res && res.message) || 'That could not be changed. Nothing was changed.', res && res.success ? 'success' : 'warning');
    await refreshTonight();
    return Boolean(res && res.success);
  }

  // Morning Proof: one line under the headline after a Sleep/Hibernate run.
  function renderProofWake(w) {
    const el = $('ns-proof-wake');
    if (!el) return;
    const text = $('ns-proof-wake-text');
    if (!w || !w.success || !w.sentence) { el.hidden = true; text.textContent = ''; return; }
    text.textContent = w.sentence + (w.wake && w.wake.laterWakes ? ` It woke ${w.wake.laterWakes} more time${w.wake.laterWakes === 1 ? '' : 's'} after that.` : '');
    el.dataset.kind = w.wake ? w.wake.kind : '';
    el.hidden = false;
    const fix = $('btn-proof-wake-fix');
    if (fix) { fix.hidden = !w.stoppable; fix.title = w.stoppable ? `Turns off “wake this computer” for ${w.stoppable}. Windows asks first. Undo it in Settings › Automatic.` : ''; }
    if ($('btn-proof-wake-pro')) $('btn-proof-wake-pro').hidden = true;
    syncStay();
  }

  // Free: when it woke. The button shows only if Pro has a cause to name.
  function renderFreeWake(w) {
    const el = $('ns-proof-wake');
    if (!el) return;
    const free = w.free || {};
    $('ns-proof-wake-text').textContent = free.sentence || '';
    if ($('btn-proof-wake-fix')) $('btn-proof-wake-fix').hidden = true;
    el.dataset.kind = '';
    el.hidden = !free.sentence;
    if ($('btn-proof-wake-pro')) $('btn-proof-wake-pro').hidden = !free.proHasCause;
    syncStay();
  }

  // The same switch in three places: Settings owns it, the Timer page shows
  // it, and Proof offers it on a night something other than you woke the PC.
  function syncStay() {
    const real = $('ng-stay-asleep');
    const mine = $('overnight-stay');
    if (!real) return;
    if (mine) { mine.checked = real.checked; mine.disabled = real.disabled; }
    const offer = $('btn-proof-stay-asleep');
    const kind = $('ns-proof-wake')?.dataset.kind;
    if (offer) offer.hidden = real.checked || !['timer', 'device'].includes(kind);
  }

  async function coverage() {
    const btn = $('btn-ng-coverage');
    if (btn) btn.disabled = true;
    let c = null;
    try { c = await api.checkWifiCoverage(); } catch { c = null; }
    if (btn) btn.disabled = false;
    if (c && c.code === 'PRO_REQUIRED') { proLine($('ng-coverage'), c); return; }
    if (!c || !c.success) { lines($('ng-coverage'), ['The coverage check could not run. Nothing was changed.'], 'warn'); return; }
    const out = [c.router.text];
    if (!c.devices.length) out.push('Wi-Fi Guard has no devices listed yet.');
    else {
      out.push(`${c.seenCount} of ${c.devices.length} device${c.devices.length === 1 ? '' : 's'} seen on this network from this PC lately. A quiet or sleeping device may not show; that does not mean it is outside the block.`);
      const unseen = c.devices.filter(d => !d.seenAt).map(d => d.name || d.mac);
      if (unseen.length) out.push(`Not seen lately: ${unseen.join(', ')}.`);
    }
    if (c.privateWarning) out.push(c.privateWarning);
    lines($('ng-coverage'), out, c.router.state === 'mismatch' || c.privateCount ? 'warn' : '');
  }

  const stay = $('ng-stay-asleep');
  const upd = $('ng-update-guard');
  stay?.addEventListener('change', () => setSwitch('stayAsleep', stay));
  $('overnight-stay')?.addEventListener('change', () => { if (stay && !stay.disabled) stay.click(); });
  $('btn-proof-stay-asleep')?.addEventListener('click', () => { if (stay && !stay.checked && !stay.disabled) stay.click(); });
  $('btn-proof-wake-fix')?.addEventListener('click', event => change(event.currentTarget, () => api.stopWaking({})));
  $('btn-proof-wake-pro')?.addEventListener('click', () => window.LightsOutPro?.showOffer({ feature: 'wakeReport' }));
  upd?.addEventListener('change', () => setSwitch('updateGuard', upd));
  $('btn-ng-refresh')?.addEventListener('click', () => refreshTonight(true));
  $('btn-ng-coverage')?.addEventListener('click', coverage);
  loadSwitches();
  // Morning Proof's line is filled once at start (cheap, read-only) and again
  // whenever Pro turns on.
  setTimeout(refreshTonight, 2500);
  api.onProStatusChanged?.(() => refreshTonight());
  window.LightsOutNightGuards = { refreshTonight, refreshAlarmLine, coverage };
})();
