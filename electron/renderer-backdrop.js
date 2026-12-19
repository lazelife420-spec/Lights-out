/* The look of the instrument (v11.9): one panel that mixes the clock face, its
   hands, the colour of its glow, the picture on the glass and the room around
   the dial, plus ready-made looks that set all of them at once.

   Pictures are rendered (assets/watchface, made by design/watchface): scene-*
   stand on the round glass, room-* stand around the instrument. Both also take
   the owner's own picture, which main shrinks and keeps on this PC
   (storeService.js).

   Appearance only: it never reads or changes a timer. */
(function (root) {
  'use strict';

  const SCENES = [
    ['none', 'Black glass'], ['moon', 'Moon'], ['dunes', 'Dunes at dusk'], ['aurora', 'Aurora'],
    ['enamel', 'Blue enamel'], ['copper', 'Hammered copper'], ['embers', 'Embers'], ['mine', 'My picture']
  ];
  const ROOMS = [
    ['none', 'Plain'], ['walnut', 'Walnut'], ['marble', 'Black marble'], ['city', 'City lights'], ['aurora', 'Aurora'],
    ['dunes', 'Dunes at dusk'], ['moon', 'Moonlit night'], ['embers', 'Embers'], ['mine', 'My picture']
  ];
  const DIALS = [
    ['bars', 'Bars'], ['minutes', 'Minutes'], ['arabic', 'Numbers'], ['roman', 'Roman'],
    ['diver', 'Diver'], ['pilot', 'Pilot'], ['railway', 'Railway'], ['skeleton', 'Open gears']
  ];
  const HANDS = [['slope', 'Dress'], ['baton', 'Baton'], ['sword', 'Sword'], ['leaf', 'Leaf'], ['arrow', 'Arrow']];
  const GLOWS = [['warm', 'Warm'], ['green', 'Green'], ['ice', 'Ice blue'], ['violet', 'Violet'], ['red', 'Night red']];
  // Ready-made: [id, name, dial, hands, glow, glass, room].
  const LOOKS = [
    ['deep', 'Deep water', 'diver', 'arrow', 'ice', 'enamel', 'marble'],
    ['cockpit', 'Night flight', 'pilot', 'sword', 'green', 'none', 'city'],
    ['station', 'Last train', 'railway', 'baton', 'warm', 'none', 'city'],
    ['workshop', 'Workshop', 'skeleton', 'leaf', 'warm', 'none', 'walnut'],
    ['north', 'Northern lights', 'bars', 'baton', 'green', 'aurora', 'aurora'],
    ['desert', 'Desert dusk', 'arabic', 'leaf', 'warm', 'dunes', 'dunes'],
    ['lunar', 'Moonlit', 'minutes', 'sword', 'ice', 'moon', 'moon'],
    ['hearth', 'Hearth', 'roman', 'leaf', 'warm', 'copper', 'embers'],
    ['plain', 'As it came', 'bars', 'slope', 'warm', 'none', 'none']
  ];
  const one = (list, id) => (list.some(([k]) => k === id) ? id : list[0][0]);
  const clean = id => one(SCENES, id);
  const cleanRoom = id => one(ROOMS, id);
  const PICTURE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
  const pictureUrl = v => (typeof v === 'string' && PICTURE.test(v) ? v : '');
  const PLACES = {
    glass: { list: SCENES, file: 'scene', key: 'clockBackdrop' },
    room: { list: ROOMS, file: 'room', key: 'clockRoom' }
  };
  // What a place shows: '' is the plain glass or the plain room.
  function sourceFor(id, picture, place = 'glass') {
    const { list, file } = PLACES[place];
    const scene = one(list, id);
    if (scene === 'none') return '';
    return scene === 'mine' ? pictureUrl(picture) : `assets/watchface/${file}-${scene}.webp`;
  }
  // Every setting a look writes.
  function lookSettings(id) {
    const look = LOOKS.find(([k]) => k === id);
    if (!look) return null;
    const [, , clockDial, clockHands, clockGlow, clockBackdrop, clockRoom] = look;
    return { clockDial, clockHands, clockGlow, clockBackdrop, clockRoom };
  }

  // The tabs: each choice turns into the settings it writes.
  const TABS = [
    ['look', 'Looks', LOOKS, id => lookSettings(id)],
    ['dial', 'Face', DIALS, id => ({ clockDial: id })],
    ['hands', 'Hands', HANDS, id => ({ clockHands: id })],
    ['glow', 'Glow', GLOWS, id => ({ clockGlow: id })],
    ['glass', 'Glass', SCENES, id => ({ clockBackdrop: id })],
    ['room', 'Around', ROOMS, id => ({ clockRoom: id })]
  ];
  const isOn = (settings, now) => Object.entries(settings).every(([k, v]) => now[k] === v);

  const pictures = { glass: '', room: '' }, asked = { glass: false, room: false };
  let env = null, tab = 'look', now = {};
  const $ = id => root.document.getElementById(id);
  const make = (tag, cls, text) => { const n = root.document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

  function paint(place, node, id) {
    if (one(PLACES[place].list, id) === 'mine' && !asked[place]) void loadPicture(place);
    const src = sourceFor(id, pictures[place], place);
    if (node.dataset.src !== src) {
      node.dataset.src = src;
      node.style.backgroundImage = src ? `url("${src}")` : '';
    }
    node.classList.toggle('is-mine', id === 'mine');
    return Boolean(src);
  }

  // settings: { clockDial, clockHands, clockGlow, clockBackdrop, clockRoom }
  function render({ settings, idle }) {
    const glass = $('clock-backdrop'), room = $('clock-room'), button = $('clock-backdrop-open');
    if (!glass || !room || !button) return;
    now = settings;
    const body = root.document.body.classList;
    body.toggle('has-backdrop', paint('glass', glass, settings.clockBackdrop));
    body.toggle('has-room', paint('room', room, settings.clockRoom));
    button.hidden = !idle;
    if (!idle) close();
    else if (!$('clock-backdrop-panel').hidden) press();
  }

  async function loadPicture(place) {
    asked[place] = true;
    try { pictures[place] = pictureUrl((await env?.studio?.()?.backdropGet?.(place))?.dataUrl); } catch (_) { pictures[place] = ''; }
    if (!$('clock-backdrop-panel')?.hidden) show(tab);
    env?.refresh();
  }
  async function pick(place) {
    const studio = env?.studio?.();
    if (!studio?.backdropPick) { env?.say('Your own picture needs the installed app.'); return; }
    let result;
    try { result = await studio.backdropPick(place); } catch (_) { result = null; }
    if (result?.cancelled) return;
    if (!result?.ok || !pictureUrl(result.dataUrl)) {
      env.say(result?.error === 'PICTURE_TOO_LARGE' ? 'That picture is too large. Use one under 8 MB and 4096 pixels a side.'
        : result?.error === 'NOT_SAVED' ? 'That picture could not be saved. Your old background is still in use.' : 'That file is not a PNG, JPEG or WebP picture.');
      return;
    }
    pictures[place] = result.dataUrl; asked[place] = true;
    if (tab === place) show(place);
    env.choose({ [PLACES[place].key]: 'mine' });
  }

  // One small picture of a choice.
  function thumb(kind, id, entry) {
    const t = make('span', `backdrop-thumb is-${kind}`);
    const back = (node, url) => { node.style.backgroundImage = url ? `url("${url}")` : ''; };
    if (kind === 'glass' || kind === 'room') {
      if (id === 'mine') back(t, pictures[kind]);
      else if (id !== 'none') back(t, `assets/watchface/${PLACES[kind].file}-${id}-small.webp`);
    } else if (kind === 'dial') back(t, `assets/watchface/dial-${id}-day.webp`);
    else if (kind === 'glow') t.dataset.glow = id;
    else if (kind === 'hands') root.WatchFace?.sample(t, id);
    else {
      const [, , dial, , glow, glass, room] = entry;
      if (room !== 'none') back(t, `assets/watchface/room-${room}-small.webp`);
      const face = make('span', 'look-face');
      if (glass !== 'none') back(face, `assets/watchface/scene-${glass}-small.webp`);
      const mark = make('span', 'look-dial');
      mark.dataset.glow = glow;
      back(mark, `assets/watchface/dial-${dial}-day${glass === 'none' ? '' : '-clear'}.webp`);
      face.append(mark); t.append(face);
    }
    return t;
  }

  function press() {
    const spec = TABS.find(([id]) => id === tab);
    let some = false;
    for (const b of $('clock-backdrop-list').querySelectorAll('[data-choice]')) {
      const on = !some && isOn(spec[3](b.dataset.choice), now);
      some = some || on;
      b.setAttribute('aria-pressed', String(on));
    }
    const ownDial = ['railway', 'skeleton'].includes(now.clockDial);
    const note = $('clock-backdrop-note');
    note.textContent = tab === 'glass' && ownDial ? 'This face covers the glass. The picture shows behind the digital clock and the countdown.'
      : tab === 'glow' && now.clockDial === 'skeleton' ? 'Open gears keeps its own metal. The glow colours its hands.' : '';
    note.hidden = !note.textContent;
  }

  function show(id) {
    tab = id;
    const spec = TABS.find(([k]) => k === id), list = $('clock-backdrop-list');
    for (const b of $('clock-backdrop-tabs').children) {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
      if (on) list.setAttribute('aria-labelledby', b.id);
    }
    list.replaceChildren(...spec[2].map(entry => {
      const b = make('button', 'backdrop-choice');
      b.type = 'button'; b.dataset.choice = entry[0]; b.dataset.kind = id;
      b.append(thumb(id, entry[0], entry), make('span', '', entry[1]));
      b.addEventListener('click', () => { if (entry[0] === 'mine' && !pictures[id]) void pick(id); else env.choose(spec[3](entry[0])); });
      return b;
    }));
    const change = $('clock-backdrop-change');
    change.hidden = !(PLACES[id] && pictures[id]);
    if (PLACES[id] && !asked[id]) void loadPicture(id);
    press();
  }

  function open() {
    $('clock-backdrop-panel').hidden = false;
    $('clock-backdrop-open').setAttribute('aria-expanded', 'true');
    show(tab);
    $('clock-backdrop-tabs').querySelector('[aria-selected="true"]').focus();
  }
  function close(refocus) {
    const panel = $('clock-backdrop-panel');
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    $('clock-backdrop-open').setAttribute('aria-expanded', 'false');
    if (refocus) $('clock-backdrop-open').focus();
  }

  // env: { choose(settings), refresh(), say(text), studio() }
  function bind(given) {
    env = given;
    const panel = $('clock-backdrop-panel'), button = $('clock-backdrop-open'), tabs = $('clock-backdrop-tabs');
    if (!panel || !button || !tabs) return;
    for (const [id, name] of TABS) {
      const b = make('button', 'backdrop-tab', name);
      b.type = 'button'; b.id = `backdrop-tab-${id}`; b.dataset.tab = id;
      b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'clock-backdrop-list');
      b.addEventListener('click', () => show(id));
      tabs.append(b);
    }
    tabs.addEventListener('keydown', e => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? TABS.length - 1 : 0;
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      show(TABS[(TABS.findIndex(([id]) => id === tab) + step) % TABS.length][0]);
      tabs.querySelector('[aria-selected="true"]').focus();
    });
    $('clock-backdrop-change').addEventListener('click', () => void pick(tab));
    button.addEventListener('click', () => (panel.hidden ? open() : close(true)));
    panel.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      // Arrows walk the choices here. They must not also set the timer behind.
      if (!/^Arrow/.test(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      const all = [...panel.querySelectorAll('#clock-backdrop-list button')];
      const at = all.indexOf(root.document.activeElement);
      if (at < 0) return;
      all[(at + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
    });
    root.document.addEventListener('pointerdown', e => { if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) close(); });
  }

  const api = { SCENES, ROOMS, DIALS, HANDS, GLOWS, LOOKS, clean, cleanRoom, pictureUrl, sourceFor, lookSettings, render, bind };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Backdrop = api;
})(globalThis);
