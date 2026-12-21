/* Web demo only: open on the Timer page (skip the first-run tour) in Test
   Mode. The demo keeps nothing between visits that matters. */
(function () {
  'use strict';
  try {
    const raw = localStorage.getItem('lightsout-settings');
    const s = raw ? JSON.parse(raw) : {};
    s.app = { ...(s.app || {}), onboarded: true };
    localStorage.setItem('lightsout-settings', JSON.stringify(s));
  } catch { /* storage off: the tour shows first */ }
})();
