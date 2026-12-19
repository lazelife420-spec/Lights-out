/* "When my video ends" on the Timer page (afterMedia.js in main).
   Press it while a video or song is playing: Lights Out waits for it to stop,
   then starts a short timer (1, 2, 5 or 10 min) with the ending, Test Mode
   and routine chosen above, so there is still a countdown to cancel. Nothing
   is started if nothing is playing, if Windows will not say, or after 4
   hours. The wait can be cancelled at any time. */
/* global state, api, notify, actionLabel */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const btn = $('btn-after-video');
  const grace = $('sel-after-video-grace');
  const status = $('after-video-status');
  const statusText = $('after-video-text');
  const cancel = $('btn-after-video-cancel');
  if (!btn || !grace || !status || !statusText || !cancel || typeof api === 'undefined') return;

  function show(view) {
    const armed = Boolean(view && view.armed);
    status.hidden = !armed;
    btn.hidden = armed;
    grace.disabled = armed;
    if (armed) {
      const mins = Math.round((view.graceSeconds || 120) / 60);
      const ending = typeof actionLabel === 'function' ? actionLabel(state.action) : state.action;
      statusText.textContent = `Waiting for your video to end, then a ${mins}-minute timer (${ending}${state.dryRun ? ', Test Mode' : ''}).`;
    }
  }

  btn.addEventListener('click', async () => {
    if (!state.settingsLoaded) { notify('Loading your settings…', 'info'); return; }
    btn.disabled = true;
    let result = null;
    try {
      result = await api.armAfterMedia?.({
        graceSeconds: Number(grace.value),
        action: state.action,
        dryRun: state.dryRun,
        forceShutdown: state.forceShutdown,
        muteSystem: state.muteSystem,
        gracePeriod: state.graceMinutes,
        profileId: state.currentProfileId
      });
    } catch { result = null; }
    btn.disabled = false;
    if (!result) { notify('Waiting for a video is not available here.', 'warning'); return; }
    if (!result.success) { notify(result.message || 'Could not wait for your video. Nothing was started.', 'warning'); return; }
    show(result);
    notify('Waiting for your video to end.', 'success');
  });

  cancel.addEventListener('click', async () => {
    try { await api.cancelAfterMedia?.(); } catch { /* the next status says */ }
    show({ armed: false });
    notify('Stopped waiting for your video. Nothing was started.', 'info');
    btn.focus();
  });

  api.onAfterMedia?.(view => show(view));
  Promise.resolve(api.getAfterMedia?.()).then(view => show(view)).catch(() => {});
})();
