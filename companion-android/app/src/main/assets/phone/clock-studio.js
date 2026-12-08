'use strict';
// Clock Studio on the phone: design the idle analog clock on the Timer page.
//
// Faces use the desktop file format, checked by clock-faces.js (the desktop
// clockFaces.js, bundled byte-for-byte), so a face shared from either app
// opens in the other. Appearance only: nothing here touches the reminder
// timer, lights, routines or any native setting. Faces live in this WebView's
// local storage and are validated every time they are read back.
(() => {
  const CF = window.ClockFaces;
  if (!CF) return;
  const $ = id => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  const KEY_FACE = 'phone_clock_face';
  const KEY_LIBRARY = 'phone_clock_faces';
  const DIM_END_MINUTES = 6 * 60; // as on the desktop: dimming ends at 6 AM
  const MIN_CONTRAST = 1.8;
  const THEME_DIAL = '#0d0e14';   // the phone's background shows through a dial with no fill

  // The desktop's starting points, so the same names give the same faces.
  const STARTERS = [
    { name: 'Night Instrument', face: {} },
    { name: 'Bold Night', face: { style: 'bold', colors: { hour: '#f2f7f8', minute: '#c9c4ee', second: '#64fff0', markers: '#f2f7f8' }, secondHand: { shape: 'counterweight' } } },
    { name: 'Quiet Minimal', face: { style: 'minimal', colors: { hour: '#8a96a3', minute: '#8a96a3', markers: '#5b6672' }, secondHand: { show: false } } },
    { name: 'Neon Glow', face: { style: 'neon', dial: 'minutes', colors: { minute: '#64fff0', second: '#c9c4ee' } } },
    { name: 'Classic Roman', face: { style: 'classic', dial: 'roman', colors: { hour: '#e8dcc2', minute: '#e8dcc2', second: '#c9a96e', dial: '#14110d', markers: '#c9a96e' }, secondHand: { motion: 'tick', shape: 'needle' } } },
    { name: 'Paper', face: { dial: 'arabic', colors: { hour: '#2b2622', minute: '#6a5fc1', second: '#0b8f7c', dial: '#f4efe6', markers: '#6b5d4f' } } }
  ];
  // What a colour picker shows while the part follows the style.
  const PICKER_FALLBACK = { hour: '#f1f0f6', minute: '#9b93d6', second: '#64fff0', dial: '#0d0e14', markers: '#8a96a3' };
  const PART_LABELS = { hour: 'hour hand', minute: 'minute hand', second: 'second hand', markers: 'ticks and numbers' };
  const OPEN_ERRORS = {
    TOO_LARGE: 'That is over 8 KB, so it is not a face file.',
    NOT_TEXT: 'That is not a text face file.',
    NOT_JSON: 'That is not a face file.',
    NOT_AN_OBJECT: 'That is not a Lights Out face.',
    NOT_A_FACE: 'That is not a Lights Out face.',
    BAD_VERSION: 'That face file has an unknown version.'
  };

  const clone = value => JSON.parse(JSON.stringify(value));
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const valid = face => { const r = CF.validateFace(face); return r.ok ? r.face : CF.validateFace({ lightsOutFace: 1 }).face; };
  // A starter or partial face on top of the default face.
  function merge(partial) {
    const base = clone(CF.DEFAULT_FACE);
    const p = partial && typeof partial === 'object' ? partial : {};
    return valid({ ...base, ...p, colors: { ...base.colors, ...(p.colors || {}) }, secondHand: { ...base.secondHand, ...(p.secondHand || {}) }, dim: { ...base.dim, ...(p.dim || {}) }, lightsOutFace: 1 });
  }
  const key = face => JSON.stringify(valid(face));

  // -- Storage ---------------------------------------------------------------
  function readJson(storageKey) {
    try { return JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { return null; }
  }
  function faceInUse() { return valid(readJson(KEY_FACE) || { lightsOutFace: 1 }); }
  function library() { return CF.validateFaceLibrary(readJson(KEY_LIBRARY)); }
  function store(storageKey, value) {
    try { localStorage.setItem(storageKey, JSON.stringify(value)); return true; } catch { return false; }
  }

  // -- Drawing (mirrors the desktop analog clock and its styles) -------------
  function hexContrast(a, b) {
    const lum = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  function contrastWarnings(face) {
    const dial = face.colors.dial || THEME_DIAL;
    return Object.keys(PART_LABELS).filter(part => {
      const color = face.colors[part];
      if (!color || (part === 'second' && !face.secondHand.show)) return false;
      return hexContrast(color, dial) < MIN_CONTRAST;
    }).map(part => PART_LABELS[part]);
  }
  function nightDimActive(dim, date) {
    if (!dim || dim.enabled !== true) return false;
    const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(dim.after || '');
    if (!m) return false;
    const start = Number(m[1]) * 60 + Number(m[2]);
    const now = date.getHours() * 60 + date.getMinutes();
    if (start === DIM_END_MINUTES) return false;
    return start < DIM_END_MINUTES ? now >= start && now < DIM_END_MINUTES : now >= start || now < DIM_END_MINUTES;
  }
  function node(tag, attrs, parent) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    if (parent) parent.appendChild(el);
    return el;
  }
  // Build the face's parts once; drawFace only changes classes and angles.
  function buildClock(svg) {
    if (svg.querySelector('.analog-dial')) return;
    svg.setAttribute('viewBox', '0 0 100 100');
        node('circle', { class: 'analog-dial', cx: 50, cy: 50, r: 46.5 }, svg);
    node('circle', { class: 'analog-rim', cx: 50, cy: 50, r: 46.5 }, svg);
    node('g', { class: 'analog-ticks' }, svg);
    for (const [cls, labels] of [['analog-numeral', ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI']], ['analog-arabic-numeral', ['12', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']]]) {
      const group = node('g', { class: cls + 's' }, svg);
      labels.forEach((label, i) => {
        const a = i * 30 * Math.PI / 180;
        node('text', { class: cls, x: (50 + 38 * Math.sin(a)).toFixed(2), y: (50 - 38 * Math.cos(a)).toFixed(2), 'text-anchor': 'middle', 'dominant-baseline': 'central' }, group).textContent = label;
      });
    }
    node('text', { class: 'analog-date', x: 50, y: 70, 'text-anchor': 'middle' }, svg);
    node('line', { class: 'analog-hand hour', x1: 50, y1: 50, x2: 50, y2: 30 }, svg);
    node('line', { class: 'analog-hand minute', x1: 50, y1: 50, x2: 50, y2: 20 }, svg);
    const second = node('g', { class: 'analog-hand second' }, svg);
    node('line', { class: 'second-needle', x1: 50, y1: 59, x2: 50, y2: 13 }, second);
    node('circle', { class: 'second-tip', cx: 50, cy: 21, r: 1.8 }, second);
    node('circle', { class: 'second-weight', cx: 50, cy: 56.5, r: 2 }, second);
    node('circle', { class: 'analog-cap', cx: 50, cy: 50, r: 2.4 }, svg);
    node('circle', { class: 'analog-cap-second', cx: 50, cy: 50, r: 1.1 }, svg);
  }
  function buildTicks(svg, dial) {
    const group = svg.querySelector('.analog-ticks');
    if (!group || group.dataset.variant === dial) return;
    group.dataset.variant = dial;
    group.textContent = '';
    if (dial === 'roman' || dial === 'arabic') return;
    const count = dial === 'minutes' ? 60 : 12;
    for (let i = 0; i < count; i++) {
      const a = i * (360 / count) * Math.PI / 180;
      const major = dial === 'minutes' ? i % 5 === 0 : i % 3 === 0;
      const inner = dial === 'minutes' ? (major ? 36 : 41.5) : (major ? 37 : 41);
      node('line', { class: major ? 'tick major' : 'tick', x1: (50 + inner * Math.sin(a)).toFixed(2), y1: (50 - inner * Math.cos(a)).toFixed(2), x2: (50 + 45 * Math.sin(a)).toFixed(2), y2: (50 - 45 * Math.cos(a)).toFixed(2) }, group);
    }
  }
  function applyLook(svg, face) {
    buildClock(svg);
    const look = key(face);
    if (svg.dataset.look === look) return;
    svg.dataset.look = look;
    const dial = face.dial === 'auto' ? (face.style === 'classic' ? 'roman' : 'bars') : face.dial;
    for (const style of CF.STYLES) svg.classList.toggle('style-' + style, style === face.style);
    svg.classList.toggle('hide-seconds', !face.secondHand.show);
    svg.dataset.dial = dial;
    svg.dataset.secondShape = face.secondHand.shape;
    svg.style.setProperty('--clock-hand-color', face.colors.minute || CF.DEFAULT_FACE.colors.minute);
    for (const [part, cssVar, cls] of [['second', '--clock-second-color', ''], ['hour', '--clock-hour-color', 'has-hour-color'], ['dial', '--clock-dial-color', 'has-dial-color'], ['markers', '--clock-marker-color', 'has-marker-color']]) {
      const value = face.colors[part];
      if (cls) svg.classList.toggle(cls, Boolean(value));
      if (value) svg.style.setProperty(cssVar, value); else svg.style.removeProperty(cssVar);
    }
    buildTicks(svg, dial);
  }
  function drawFace(svg, face, date) {
    if (!svg) return;
    applyLook(svg, face);
    const sec = date.getSeconds() + (face.secondHand.motion === 'sweep' ? date.getMilliseconds() / 1000 : 0);
    const min = date.getMinutes() + date.getSeconds() / 60;
    const hr = (date.getHours() % 12) + min / 60;
    svg.querySelector('.analog-hand.hour').setAttribute('transform', `rotate(${(hr * 30).toFixed(2)} 50 50)`);
    svg.querySelector('.analog-hand.minute').setAttribute('transform', `rotate(${(min * 6).toFixed(2)} 50 50)`);
    svg.querySelector('.analog-hand.second').setAttribute('transform', `rotate(${(sec * 6).toFixed(2)} 50 50)`);
    const dateText = face.showDate ? date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '';
    const label = svg.querySelector('.analog-date');
    if (label.textContent !== dateText) label.textContent = dateText;
    const dim = nightDimActive(face.dim, date);
    svg.classList.toggle('is-night-dimmed', dim);
    if (dim) svg.style.setProperty('--clock-dim-level', String(face.dim.level)); else svg.style.removeProperty('--clock-dim-level');
  }
  function thumbnail(face) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('face-clock', 'cs-thumb');
    const at = new Date(); at.setHours(10, 9, 30, 0);
    drawFace(svg, face, at);
    return svg;
  }

  // -- The Timer page clock --------------------------------------------------
  const timerHost = $('analog');
  const timerClock = $('analog-face');
  let inUse = faceInUse();
  function showInUse() {
    if (timerHost) timerHost.style.setProperty('--clock-scale', String(inUse.scale));
  }

  // -- Studio ----------------------------------------------------------------
  const studio = {
    open: false, draft: null, editingId: '', baseline: '', previewMinutes: null, deleteArmed: '', deleteTimer: null, opener: null
  };
  const preview = $('cs-preview');
  const status = text => { const el = $('cs-status'); if (el) el.textContent = text || ''; };
  const dirty = () => Boolean(studio.draft) && key(studio.draft) !== studio.baseline;
  const markClean = () => { studio.baseline = studio.draft ? key(studio.draft) : ''; };
  const editingEntry = () => (studio.editingId ? library().find(e => e.id === studio.editingId) || null : null);
  function previewDate() {
    const now = new Date();
    if (studio.previewMinutes === null) return now;
    now.setHours(Math.floor(studio.previewMinutes / 60), studio.previewMinutes % 60, 0, 0);
    return now;
  }
  function native(action, data) {
    if (!window.phoneNative) return false;
    window.phoneNative.postMessage(JSON.stringify({ action, ...(data || {}) }));
    return true;
  }
  function request(action, data) {
    if (typeof window.phoneTransferRequest !== 'function' || !window.phoneNative) return Promise.reject(Error('Phone controls are not ready. Reopen Lights Out.'));
    return window.phoneTransferRequest(action, data);
  }

  function render() {
    const face = studio.draft;
    if (!face) return;
    drawFace(preview, face, previewDate());
    preview?.style.setProperty('--clock-scale', String(face.scale));
    const set = (id, value) => { const el = $(id); if (el && el.value !== value) el.value = value; };
    const check = (id, value) => { const el = $(id); if (el) el.checked = value; };
    const name = $('cs-name');
    if (name && document.activeElement !== name) name.value = face.name;
    set('cs-style', face.style);
    set('cs-dial', face.dial);
    check('cs-second-show', face.secondHand.show);
    set('cs-second-motion', face.secondHand.motion);
    set('cs-second-shape', face.secondHand.shape === 'none' ? 'lollipop' : face.secondHand.shape);
    for (const id of ['cs-second-motion', 'cs-second-shape']) { const el = $(id); if (el) el.disabled = !face.secondHand.show; }
    check('cs-show-date', face.showDate);
    set('cs-scale', String(face.scale));
    if ($('cs-scale-val')) $('cs-scale-val').textContent = `${Math.round(face.scale * 100)}%`;
    check('cs-dim', face.dim.enabled);
    set('cs-dim-after', face.dim.after);
    set('cs-dim-level', String(face.dim.level));
    if ($('cs-dim-level-val')) $('cs-dim-level-val').textContent = `${Math.round(face.dim.level * 100)}%`;
    for (const id of ['cs-dim-after', 'cs-dim-level']) { const el = $(id); if (el) el.disabled = !face.dim.enabled; }
    for (const part of Object.keys(PICKER_FALLBACK)) {
      const value = face.colors[part];
      set(`cs-color-${part}`, value || PICKER_FALLBACK[part]);
      const reset = document.querySelector(`.cs-color-reset[data-part="${part}"]`);
      if (reset) reset.disabled = part === 'minute' ? value === CF.DEFAULT_FACE.colors.minute : !value;
    }
    const when = previewDate();
    set('cs-time', String(when.getHours() * 60 + Math.floor(when.getMinutes() / 5) * 5));
    if ($('cs-time-val')) $('cs-time-val').textContent = studio.previewMinutes === null ? 'Live time' : when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if ($('cs-time-now')) $('cs-time-now').disabled = studio.previewMinutes === null;
    const weak = contrastWarnings(face);
    const note = $('cs-contrast');
    if (note) { note.hidden = !weak.length; note.textContent = weak.length ? `Hard to see on this dial: ${weak.join(', ')}.` : ''; }
    const entry = editingEntry();
    if ($('cs-save')) { $('cs-save').hidden = !entry; }
    if ($('cs-save-as')) $('cs-save-as').textContent = entry ? 'Save as new' : 'Save to My faces';
    if ($('cs-use')) $('cs-use').disabled = key(face) === key(inUse) && ['analog', 'hybrid'].includes(document.body.dataset.clockFace);
    if (!dirty()) hideDiscard();
    renderLibrary();
  }

  function renderStarters() {
    const host = $('cs-starters');
    if (!host || host.childNodes.length) return;
    for (const starter of STARTERS) {
      const face = merge({ ...starter.face, name: starter.name });
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cs-face';
      button.append(thumbnail(face), Object.assign(document.createElement('span'), { textContent: starter.name }));
      button.onclick = () => {
        studio.draft = clone(face);
        studio.editingId = '';
        status(`Started from ${starter.name}. Not in use until you tap Use this face.`);
        render();
      };
      host.appendChild(button);
    }
  }

  function renderLibrary() {
    const host = $('cs-library');
    if (!host) return;
    const faces = library();
    host.textContent = '';
    if ($('cs-library-empty')) $('cs-library-empty').hidden = faces.length > 0;
    if ($('cs-library-count')) $('cs-library-count').textContent = faces.length ? `${faces.length} of ${CF.MAX_LIBRARY_FACES}` : '';
    for (const entry of faces) {
      const row = document.createElement('div');
      row.className = 'cs-library-row';
      row.setAttribute('role', 'listitem');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'cs-library-open';
      open.append(thumbnail(entry.face), Object.assign(document.createElement('span'), { textContent: entry.face.name }));
      if (key(entry.face) === key(inUse)) open.append(Object.assign(document.createElement('small'), { textContent: 'In use' }));
      if (entry.id === studio.editingId) open.setAttribute('aria-current', 'true');
      open.setAttribute('aria-label', `Edit ${entry.face.name}`);
      open.onclick = () => {
        studio.draft = clone(entry.face);
        studio.editingId = entry.id;
        markClean();
        status(`Editing ${entry.face.name}. Save changes keeps it in My faces.`);
        render();
        $('cs-preview-wrap')?.scrollIntoView({ block: 'nearest' });
      };
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'cs-delete';
      const armed = studio.deleteArmed === entry.id;
      del.textContent = armed ? 'Tap again' : 'Delete';
      del.classList.toggle('armed', armed);
      del.setAttribute('aria-label', armed ? `Tap again to delete ${entry.face.name}` : `Delete ${entry.face.name}`);
      del.onclick = () => removeFace(entry.id);
      row.append(open, del);
      host.appendChild(row);
    }
  }

  function slug(name) {
    const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'face';
    return `${base}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
  }
  function saveLibrary(faces) {
    if (!store(KEY_LIBRARY, CF.validateFaceLibrary(faces))) { status('Could not save on this phone. Storage is full or unavailable.'); return false; }
    return true;
  }
  function saveAsNew() {
    const face = valid(studio.draft);
    const faces = library();
    if (faces.length >= CF.MAX_LIBRARY_FACES) { status(`You have ${CF.MAX_LIBRARY_FACES} saved faces, the most there is room for. Delete one first.`); return; }
    const id = slug(face.name);
    if (!saveLibrary([...faces, { id, face }])) return;
    studio.editingId = id;
    markClean();
    status(`Saved ${face.name} to My faces.`);
    render();
  }
  function saveChanges() {
    const entry = editingEntry();
    if (!entry) return;
    const face = valid(studio.draft);
    if (!saveLibrary(library().map(item => (item.id === entry.id ? { id: entry.id, face } : item)))) return;
    markClean();
    status(`Saved changes to ${face.name}${entry.face.name !== face.name ? ` (was ${entry.face.name})` : ''}.`);
    render();
  }
  function removeFace(id) {
    if (studio.deleteArmed !== id) {
      studio.deleteArmed = id;
      clearTimeout(studio.deleteTimer);
      studio.deleteTimer = setTimeout(() => { studio.deleteArmed = ''; renderLibrary(); }, 4000);
      renderLibrary();
      return;
    }
    studio.deleteArmed = '';
    clearTimeout(studio.deleteTimer);
    if (!saveLibrary(library().filter(entry => entry.id !== id))) return;
    if (studio.editingId === id) studio.editingId = '';
    status('Deleted from My faces. The face in use is unchanged.');
    render();
  }
  function useFace() {
    const face = valid(studio.draft);
    if (!store(KEY_FACE, face)) { status('Could not save on this phone. The clock is unchanged.'); return; }
    inUse = face;
    showInUse();
    // A face is an analog clock; using one while the countdown ring shows
    // switches the Timer page to the analog clock, or it would never show.
    // Hybrid also draws the face, so it stays Hybrid.
    const switched = !['analog', 'hybrid'].includes(document.body.dataset.clockFace);
    if (switched) window.phoneClockChoice?.('analog');
    markClean();
    status(switched ? `${face.name} is now the Timer clock. The Timer page now shows the analog clock.` : `${face.name} is now the Timer clock.`);
    render();
  }

  // -- Sharing (same format as the desktop: compact JSON to copy or share,
  // pretty JSON in a .lightsout-face.json file) ------------------------------
  function adoptOpened(result) {
    if (!result.ok) { status(OPEN_ERRORS[result.error] || 'Could not open that face.'); return; }
    studio.draft = result.face;
    studio.editingId = '';
    const parts = [`Opened ${result.face.name}.`];
    if (result.newerVersion) parts.push('It was made by a newer Lights Out.');
    if (result.ignored.length) parts.push(`Skipped: ${result.ignored.slice(0, 6).map(i => i.path).join(', ')}${result.ignored.length > 6 ? ', …' : ''}.`);
    parts.push('Not in use until you tap Use this face.');
    status(parts.join(' '));
    render();
    $('cs-preview-wrap')?.scrollIntoView({ block: 'nearest' });
  }
  const compact = () => CF.serializeFace(studio.draft);
  function shareFace() {
    if (!native('faceShare', { text: compact(), name: valid(studio.draft).name })) status('Phone controls are not ready. Reopen Lights Out.');
  }
  async function copyFace() {
    try { await request('faceCopy', { text: compact() }); status('Copied. Paste it into a message to share this face.'); }
    catch (e) { status(e.message || 'Could not copy.'); }
  }
  async function saveFile() {
    const face = valid(studio.draft);
    const base = face.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'clock-face';
    try {
      const result = await request('faceFileSave', { text: JSON.stringify(face, null, 2), fileName: `${base}.lightsout-face.json` });
      if (result && result.cancelled) return;
      status('Saved the face file.');
    } catch (e) { status(e.message || 'Could not save the file.'); }
  }
  async function openFile() {
    try {
      const result = await request('faceFileOpen');
      if (!result || result.cancelled) return;
      adoptOpened(CF.parseFaceText(String(result.text || '')));
    } catch (e) { status(e.message || 'Could not open the file.'); }
  }

  // -- Open, close, discard --------------------------------------------------
  let tick = null;
  function setNativeBack(open) { native('studioOpen', { open }); }
  function openStudio() {
    const sheet = $('clock-studio');
    if (!sheet) return;
    studio.opener = document.activeElement;
    studio.draft = clone(inUse);
    studio.editingId = '';
    studio.previewMinutes = null;
    markClean();
    hideDiscard();
    renderStarters();
    status(['analog', 'hybrid'].includes(document.body.dataset.clockFace) ? '' : 'Use this face also switches the Timer page from the countdown ring to the analog clock.');
    sheet.hidden = false;
    document.body.classList.add('studio-open');
    studio.open = true;
    setNativeBack(true);
    render();
    $('cs-body')?.scrollTo(0, 0);
    $('cs-title')?.focus();
  }
  function showDiscard() { const box = $('cs-discard'); if (box) { box.hidden = false; $('cs-discard-keep')?.focus(); } }
  function hideDiscard() { const box = $('cs-discard'); if (!box || box.hidden) return false; box.hidden = true; return true; }
  // Closing with edits that are neither saved nor in use asks first.
  function closeStudio(discard) {
    if (!studio.open) return false;
    if (!discard) {
      if (hideDiscard()) return false;
      if (dirty()) { showDiscard(); return false; }
    }
    hideDiscard();
    $('clock-studio').hidden = true;
    document.body.classList.remove('studio-open');
    studio.open = false;
    studio.deleteArmed = '';
    setNativeBack(false);
    redraw();
    if (studio.opener && typeof studio.opener.focus === 'function') studio.opener.focus();
    return true;
  }

  // One loop draws both clocks: smooth for a sweeping hand, once a second
  // for a ticking one, and not at all while hidden.
  function frame() {
    tick = null;
    if (document.hidden) return;
    const timerVisible = timerClock && timerHost && !timerHost.hidden && !studio.open;
    if (timerVisible) drawFace(timerClock, inUse, new Date());
    if (studio.open && studio.draft) drawFace(preview, studio.draft, previewDate());
    const face = studio.open ? studio.draft : inUse;
    if (!timerVisible && !studio.open) return;
    const smooth = face && face.secondHand.show && face.secondHand.motion === 'sweep' && !(studio.open && studio.previewMinutes !== null);
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    tick = setTimeout(frame, smooth && !reduce ? 50 : 1000 - (Date.now() % 1000) + 5);
  }
  function wake() { if (tick === null) frame(); }
  function redraw() { clearTimeout(tick); tick = null; frame(); }

  window.clockStudioUI = {
    back() { if (!closeStudio(false) && !studio.open) setNativeBack(false); },
    isOpen: () => studio.open,
    // phone.js calls this after it shows or hides the Timer clock.
    refresh() { redraw(); },
    // For tests and the desktop proof scripts.
    _draw: drawFace, _starters: STARTERS
  };

  // -- Wiring ----------------------------------------------------------------
  const edit = fn => () => { if (!studio.draft) return; fn(studio.draft); studio.draft = valid(studio.draft); render(); wake(); };
  $('btn-clock-studio')?.addEventListener('click', openStudio);
  $('cs-close')?.addEventListener('click', () => closeStudio(false));
  $('cs-style')?.addEventListener('change', edit(f => { f.style = $('cs-style').value; }));
  $('cs-dial')?.addEventListener('change', edit(f => { f.dial = $('cs-dial').value; }));
  $('cs-second-show')?.addEventListener('change', edit(f => { f.secondHand.show = $('cs-second-show').checked; }));
  $('cs-second-motion')?.addEventListener('change', edit(f => { f.secondHand.motion = $('cs-second-motion').value; }));
  $('cs-second-shape')?.addEventListener('change', edit(f => { f.secondHand.shape = $('cs-second-shape').value; }));
  $('cs-show-date')?.addEventListener('change', edit(f => { f.showDate = $('cs-show-date').checked; }));
  $('cs-scale')?.addEventListener('input', edit(f => { f.scale = clamp(Number($('cs-scale').value) || 1, 0.8, 1.35); }));
  $('cs-dim')?.addEventListener('change', edit(f => { f.dim.enabled = $('cs-dim').checked; }));
  $('cs-dim-after')?.addEventListener('change', edit(f => { const v = $('cs-dim-after').value; if (/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v)) f.dim.after = v; }));
  $('cs-dim-level')?.addEventListener('input', edit(f => { f.dim.level = clamp(Number($('cs-dim-level').value) || 0.45, 0.2, 1); }));
  $('cs-name')?.addEventListener('input', () => {
    if (!studio.draft) return;
    studio.draft.name = $('cs-name').value.trim().slice(0, 60) || CF.DEFAULT_FACE.name;
    studio.draft = valid(studio.draft);
  });
  $('cs-name')?.addEventListener('change', () => render());
  for (const part of Object.keys(PICKER_FALLBACK)) {
    $(`cs-color-${part}`)?.addEventListener('input', edit(f => { const v = $(`cs-color-${part}`).value; if (/^#[0-9a-f]{6}$/i.test(v)) f.colors[part] = v.toLowerCase(); }));
  }
  document.querySelectorAll('.cs-color-reset').forEach(button => {
    button.addEventListener('click', edit(f => { const part = button.dataset.part; f.colors[part] = part === 'minute' ? CF.DEFAULT_FACE.colors.minute : ''; }));
  });
  $('cs-time')?.addEventListener('input', () => { studio.previewMinutes = clamp(Math.round(Number($('cs-time').value) || 0), 0, 1439); render(); });
  $('cs-time-now')?.addEventListener('click', () => { studio.previewMinutes = null; render(); wake(); });
  $('cs-revert')?.addEventListener('click', () => {
    studio.draft = clone(inUse);
    studio.editingId = '';
    markClean();
    status('Back to the face in use.');
    render();
  });
  $('cs-save-as')?.addEventListener('click', saveAsNew);
  $('cs-save')?.addEventListener('click', saveChanges);
  $('cs-use')?.addEventListener('click', useFace);
  $('cs-discard-keep')?.addEventListener('click', () => { hideDiscard(); $('cs-title')?.focus(); });
  $('cs-discard-close')?.addEventListener('click', () => closeStudio(true));
  $('cs-share')?.addEventListener('click', shareFace);
  $('cs-copy')?.addEventListener('click', () => { void copyFace(); });
  $('cs-export')?.addEventListener('click', () => { void saveFile(); });
  $('cs-import')?.addEventListener('click', () => { void openFile(); });
  $('cs-paste-toggle')?.addEventListener('click', () => {
    const box = $('cs-paste');
    if (!box) return;
    box.hidden = !box.hidden;
    $('cs-paste-toggle').setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) $('cs-paste-text')?.focus();
  });
  $('cs-paste-open')?.addEventListener('click', () => adoptOpened(CF.parseFaceText(($('cs-paste-text')?.value || '').trim())));
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && studio.open) closeStudio(false); });
  document.addEventListener('visibilitychange', wake);

  showInUse();
  wake();
})();
