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

/* The demo shows Free and Pro together, so Pro tools keep their Pro tag even
   while Pro is on, and buying happens only in the Windows app: a click on a
   Buy link becomes a note in the demo bar instead of a checkout page. */
(function () {
  'use strict';
  document.documentElement.classList.add('lo-demo');
  document.addEventListener('click', e => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (!/buy/i.test(`${a.id} ${a.className}`) && !/#pro\b|checkout|cachevault\./i.test(href)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.dispatchEvent(new CustomEvent('lo-demo-note', { detail: 'Buying is not part of the demo. Lights Out is free. Tools marked Pro are an optional upgrade, bought inside the Windows app.' }));
  }, true);
})();
