/* "When my download finishes", "When an app closes" (both free) and "When my
   video ends" (Pro) on the Timer page (afterMedia.js and waitFor.js in main).
   Press one while it is going on: Lights Out waits for it to stop,
   then starts a short timer (1, 2, 5 or 10 min) with the ending, Test Mode
   and routine chosen above, so there is still a countdown to cancel. Nothing
   is started if nothing is going on, if Windows will not say, or after the
   limit (4 hours for a video, 12 for the others). The wait can be cancelled at any time. */
/* global state, api, notify, actionLabel */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const btn = $('btn-after-video');
  const row = $('wait-row');
  const download = $('btn-after-download');
  const appBtn = $('btn-after-app');
  const appBox = $('wait-app');
  const appPick = $('sel-wait-app');
  const appGo = $('btn-wait-app');
  const grace = $('sel-after-video-grace');
  const status = $('after-video-status');
  const statusText = $('after-video-text');
  const cancel = $('btn-after-video-cancel');
  if (!btn || !grace || !status || !statusText || !cancel || typeof api === 'undefined') return;

  function show(view) {
    const armed = Boolean(view && view.armed);
    status.hidden = !armed;
    btn.hidden = armed;
    if (row) row.hidden = armed;
    if (armed) closeApps();
    grace.disabled = armed;
    if (armed) {
      const mins = Math.round((view.graceSeconds || 120) / 60);
      const ending = typeof actionLabel === 'function' ? actionLabel(state.action) : state.action;
      const what = view.kind === 'download' ? 'your download to finish' : view.kind === 'app' ? `${view.label || 'the app'} to close` : 'your video to end';
      statusText.textContent = `Waiting for ${what}, then a ${mins}-minute timer (${ending}${state.dryRun ? ', Test Mode' : ''}).`;
    }
  }

  function closeApps() {
    if (!appBox) return;
    appBox.hidden = true;
    appBtn.setAttribute('aria-expanded', 'false');
  }

  async function arm(button, request, done) {
    if (!state.settingsLoaded) { notify('Loading your settings…', 'info'); return; }
    button.disabled = true;
    let result = null;
    try {
      result = await api.armAfterMedia?.({
        ...request,
        graceSeconds: Number(grace.value),
        action: state.action,
        dryRun: state.dryRun,
        forceShutdown: state.forceShutdown,
        muteSystem: state.muteSystem,
        gracePeriod: state.graceMinutes,
        profileId: state.currentProfileId
      });
    } catch { result = null; }
    button.disabled = false;
    if (!result) { notify('Waiting is not available here.', 'warning'); return; }
    if (!result.success) { notify(result.message || 'Could not wait for that. Nothing was started.', 'warning'); return; }
    show(result);
    notify(done, 'success');
    cancel.focus();
  }

  btn.addEventListener('click', () => arm(btn, { kind: 'video' }, 'Waiting for your video to end.'));
  download?.addEventListener('click', () => {
    closeApps();
    return arm(download, { kind: 'download' }, 'Waiting for your download to finish. This PC stays awake until then.');
  });
  appBtn?.addEventListener('click', async () => {
    if (!appBox.hidden) { closeApps(); return; }
    appBtn.disabled = true;
    let res = null;
    try { res = await api.getWaitForApps?.(); } catch { res = null; }
    appBtn.disabled = false;
    if (!res || !res.success || !res.apps.length) { notify((res && res.message) || 'No other app has a window open right now.', 'warning'); return; }
    appPick.replaceChildren(...res.apps.map(a => { const o = document.createElement('option'); o.value = a.name; o.textContent = a.label; return o; }));
    appBox.hidden = false;
    appBtn.setAttribute('aria-expanded', 'true');
    appPick.focus();
  });
  appGo?.addEventListener('click', () => {
    const o = appPick.selectedOptions[0];
    if (o) void arm(appGo, { kind: 'app', target: o.value, label: o.textContent }, `Waiting for ${o.textContent} to close. This PC stays awake until then.`);
  });

  cancel.addEventListener('click', async () => {
    try { await api.cancelAfterMedia?.(); } catch { /* the next status says */ }
    show({ armed: false });
    notify('Stopped waiting. Nothing was started.', 'info');
    (download || btn).focus();
  });

  api.onAfterMedia?.(view => show(view));
  Promise.resolve(api.getAfterMedia?.()).then(view => show(view)).catch(() => {});
})();
