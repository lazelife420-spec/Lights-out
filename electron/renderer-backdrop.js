/* Clock backgrounds (v11.9): a picture on the timer's glass, behind the clock
   and behind the countdown. Six are rendered (assets/watchface/scene-*.webp,
   made by design/watchface/scene.py); the seventh is the owner's own picture,
   which main shrinks and keeps on this PC (storeService.js).

   Appearance only: it never reads or changes a timer. The picture is darkened
   under the numbers so the time always reads first. */
(function (root) {
  'use strict';

  const SCENES = [
    ['none', 'Black glass'], ['moon', 'Moon'], ['dunes', 'Dunes at dusk'], ['aurora', 'Aurora'],
    ['enamel', 'Blue enamel'], ['copper', 'Hammered copper'], ['embers', 'Embers'], ['mine', 'My picture']
  ];
  const IDS = SCENES.map(([id]) => id);
  const clean = id => (IDS.includes(id) ? id : 'none');
  const PICTURE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
  const pictureUrl = v => (typeof v === 'string' && PICTURE.test(v) ? v : '');
  // What the glass shows: '' is the plain black glass.
  function sourceFor(id, picture) {
    const scene = clean(id);
    if (scene === 'none') return '';
    return scene === 'mine' ? pictureUrl(picture) : `assets/watchface/scene-${scene}.webp`;
  }

  let picture = '', asked = false, env = null;
  const $ = id => root.document.getElementById(id);

  function render({ scene, idle }) {
    const glass = $('clock-backdrop'), button = $('clock-backdrop-open');
    if (!glass || !button) return;
    if (clean(scene) === 'mine' && !asked) void loadPicture();
    const src = sourceFor(scene, picture);
    if (glass.dataset.src !== src) {
      glass.dataset.src = src;
      glass.style.backgroundImage = src ? `url("${src}")` : '';
    }
    glass.classList.toggle('is-mine', clean(scene) === 'mine');
    root.document.body.classList.toggle('has-backdrop', Boolean(src));
    button.hidden = !idle;
    if (!idle) close();
    for (const b of $('clock-backdrop-panel').querySelectorAll('[data-backdrop]')) {
      b.setAttribute('aria-pressed', String(b.dataset.backdrop === clean(scene)));
    }
  }

  async function loadPicture() {
    asked = true;
    try { picture = pictureUrl((await env?.studio?.()?.backdropGet?.())?.dataUrl); } catch (_) { picture = ''; }
    dressMine();
    env?.refresh();
  }
  function dressMine() {
    const thumb = $('clock-backdrop-panel')?.querySelector('[data-backdrop="mine"] .backdrop-thumb');
    if (thumb) thumb.style.backgroundImage = picture ? `url("${picture}")` : '';
    const change = $('clock-backdrop-change');
    if (change) change.hidden = !picture;
  }
  async function pick() {
    const studio = env?.studio?.();
    if (!studio?.backdropPick) { env?.say('Your own picture needs the installed app.'); return; }
    let result;
    try { result = await studio.backdropPick(); } catch (_) { result = null; }
    if (result?.cancelled) return;
    if (!result?.ok || !pictureUrl(result.dataUrl)) {
      env.say(result?.error === 'PICTURE_TOO_LARGE' ? 'That picture is too large. Use one under 8 MB and 4096 pixels a side.'
        : result?.error === 'NOT_SAVED' ? 'That picture could not be saved. Your old background is still in use.' : 'That file is not a PNG, JPEG or WebP picture.');
      return;
    }
    picture = result.dataUrl; asked = true;
    dressMine();
    env.choose('mine');
  }

  function open() {
    const panel = $('clock-backdrop-panel');
    panel.hidden = false;
    $('clock-backdrop-open').setAttribute('aria-expanded', 'true');
    if (!asked) void loadPicture();
    (panel.querySelector('[aria-pressed="true"]') || panel.querySelector('button')).focus();
  }
  function close(refocus) {
    const panel = $('clock-backdrop-panel');
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    $('clock-backdrop-open').setAttribute('aria-expanded', 'false');
    if (refocus) $('clock-backdrop-open').focus();
  }

  // env: { choose(id), refresh(), say(text), studio() }
  function bind(given) {
    env = given;
    const panel = $('clock-backdrop-panel'), button = $('clock-backdrop-open');
    if (!panel || !button) return;
    const list = $('clock-backdrop-list');
    for (const [id, name] of SCENES) {
      const b = root.document.createElement('button');
      b.type = 'button'; b.className = 'backdrop-choice'; b.dataset.backdrop = id; b.setAttribute('aria-pressed', 'false');
      const thumb = root.document.createElement('span');
      thumb.className = 'backdrop-thumb';
      if (id !== 'none' && id !== 'mine') thumb.style.backgroundImage = `url("assets/watchface/scene-${id}-small.webp")`;
      const word = root.document.createElement('span');
      word.textContent = name;
      b.append(thumb, word);
      b.addEventListener('click', () => { if (id === 'mine' && !picture) void pick(); else env.choose(id); });
      list.append(b);
    }
    $('clock-backdrop-change').addEventListener('click', () => void pick());
    button.addEventListener('click', () => (panel.hidden ? open() : close(true)));
    panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); } });
    root.document.addEventListener('pointerdown', e => { if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) close(); });
  }

  const api = { SCENES, clean, pictureUrl, sourceFor, render, bind };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Backdrop = api;
})(globalThis);
