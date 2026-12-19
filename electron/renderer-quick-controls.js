'use strict';

// Quick controls: tonight's switches in one small panel from the footer.
// Every row drives the real control where it lives (Schedule's Run light
// rules, Settings' Night guards), so Pro checks, saving and the in-place Pro
// offer stay in one path. The mode is shown, never changed here: switching to
// REAL stays an explicit act in Power & Safety.
(() => {
  const $ = id => document.getElementById(id);
  const btn = $('btn-quick-controls');
  const panel = $('qc-panel');
  if (!btn || !panel) return;

  const PAIRS = [['qc-light-rules', 'chk-run-light-rules'], ['qc-stay-asleep', 'ng-stay-asleep'], ['qc-update-guard', 'ng-update-guard']];

  function sync() {
    const text = $('status-text')?.textContent?.trim() || '';
    const testMode = Boolean($('chk-dryrun')?.checked);
    const mode = $('qc-mode');
    // The footer pill already says the mode when idle; add it only when it says more (a running clock).
    const extra = text && !/^(idle|test mode|real)$/i.test(text) ? `${text}. ` : '';
    mode.textContent = extra + (testMode ? 'Test Mode: nothing powers off, and no light or Wi-Fi changes.' : 'REAL: the ending you chose will happen.');
    mode.dataset.real = String(!testMode);
    for (const [mine, real] of PAIRS) {
      const r = $(real);
      const m = $(mine);
      if (!m) continue;
      m.checked = Boolean(r && r.checked);
      m.disabled = !r || r.disabled;
      m.closest('.qc-row').hidden = !r;
    }
    const steps = window.LightsOutCountdownSteps?.steps?.length || 0;
    const wake = $('ns-proof-wake');
    const wakeText = $('ns-proof-wake-text')?.textContent.trim();
    const facts = [];
    facts.push(steps ? `${steps} countdown step${steps === 1 ? '' : 's'} set.` : 'No countdown steps set.');
    if (wake && !wake.hidden && wakeText) facts.push(`Last night: ${wakeText}`);
    $('qc-facts').textContent = facts.join(' ');
    const av = $('btn-after-video');
    $('btn-qc-after-video').hidden = !av || av.hidden;
    $('btn-qc-after-video').disabled = !av || av.disabled;
  }

  function open() {
    sync();
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    (panel.querySelector('.qc-row:not([hidden]) input:not([disabled])') || $('btn-qc-close')).focus();
  }
  function close(returnFocus = true) {
    if (panel.hidden) return;
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) btn.focus();
  }

  btn.addEventListener('click', () => (panel.hidden ? open() : close()));
  $('btn-qc-close').addEventListener('click', () => close());
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) close(); });
  document.addEventListener('mousedown', e => { if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) close(false); });

  for (const [mine, real] of PAIRS) {
    $(mine)?.addEventListener('change', () => {
      const r = $(real);
      if (!r || r.disabled) { sync(); return; }
      // The real switch runs its own save, Pro check and offer; then mirror.
      if (r.checked !== $(mine).checked) r.click();
      setTimeout(sync, 900);
    });
  }
  $('btn-qc-mode').addEventListener('click', async () => {
    close(false);
    if (typeof openSettingsCategory === 'function') await openSettingsCategory('power-safety');
    $('chk-dryrun')?.focus();
  });
  $('btn-qc-after-video').addEventListener('click', () => { close(false); $('btn-after-video')?.click(); });
  $('btn-qc-steps').addEventListener('click', async () => {
    close(false);
    if (typeof handleSidebarNavigation === 'function') await handleSidebarNavigation('sch');
    window.showPagePart?.('#sch-countdown-steps');
    $('sch-countdown-steps')?.scrollIntoView({ block: 'start' });
    $('btn-add-countdown-step')?.focus();
  });
  window.LightsOutQuickControls = { open, close, sync };
})();
