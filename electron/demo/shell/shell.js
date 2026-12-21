'use strict';
// Scales the app (a 1280 x 800 window) to the space it has, and runs the
// bar's buttons inside it.
(() => {
  const $ = id => document.getElementById(id);
  const stage = $('lod-stage');
  const frame = $('lod-frame');
  const app = $('lod-app');
  const W = 1280, H = 800;
  function fit() {
    const small = $('lod-small');
    small.hidden = window.innerWidth >= 900;
    const room = stage.getBoundingClientRect();
    const k = Math.min(1, (room.width - 28) / W, (room.height - 28 - (small.hidden ? 0 : 30)) / H);
    frame.style.transform = `scale(${Math.max(0.2, k)})`;
    frame.style.margin = `${-(H * (1 - k)) / 2}px ${-(W * (1 - k)) / 2}px`;
  }
  window.addEventListener('resize', fit);
  fit();

  let toastTimer = 0;
  function toast(text) {
    const t = $('lod-toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 6000);
  }
  const doc = () => app.contentDocument;
  const tab = name => doc()?.querySelector(`.ns-nav-item[data-ns-tab="${name}"]`)?.click();
  app.addEventListener('load', () => {
    app.contentWindow.addEventListener('lo-demo-note', e => toast(e.detail));
  });
  $('lod-download').addEventListener('click', () => {
    tab('lib');
    setTimeout(() => {
      const b = doc()?.getElementById('btn-after-download');
      if (b && !b.disabled && b.offsetParent) { b.click(); toast('Waiting for a pretend download. It finishes in 8 seconds, then a short Test Mode timer starts that you can still cancel.'); }
      else toast('Cancel the running timer first, then try again.');
    }, 250);
  });
  $('lod-proof').addEventListener('click', () => { tab('stats'); toast('Sample nights, checked against a made-up Windows log by the app\u2019s own code. Last night, Windows Update woke the PC at 3 AM.'); });
  $('lod-lights').addEventListener('click', () => { tab('lights'); toast('Four pretend lights. In the app, these are your WiZ, Hue, LIFX or Govee lights.'); });
})();
