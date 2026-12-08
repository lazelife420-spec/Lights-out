'use strict';

// Clock Studio (v1 step 4, docs/CLOCK_STUDIO_V1.md): design the idle analog
// clock beside a live preview, start from a starter face, save faces with a
// name, and switch between them.
//
// Appearance only. A face reaches the main process as app.clockStudioFace and
// app.clockFaceLibrary, where clockFaces.js validates every field; nothing here
// touches a timer, a power action, lights or any other setting.
//
// The preview is drawn by the idle clock's own code (applyFaceLook and the
// dial builders in renderer-settings.js / renderer.js), so the preview and the
// Timer page clock cannot draw a face differently.

const STUDIO_DEFAULT_FACE = Object.freeze({
  lightsOutFace: 1,
  name: 'My face',
  author: '',
  license: '',
  style: 'modern',
  dial: 'bars',
  colors: { hour: '', minute: '#9b93d6', second: '', dial: '', markers: '' },
  secondHand: { show: true, motion: 'sweep', shape: 'lollipop' },
  showDate: false,
  scale: 1,
  dim: { enabled: false, after: '22:00', level: 0.45 }
});

// Night-friendly starting points. Each only lists what differs from the
// default face; amber and red stay reserved for Test Mode and danger.
const CLOCK_STUDIO_STARTERS = [
  { name: 'Night Instrument', face: {} },
  { name: 'Bold Night', face: { style: 'bold', colors: { hour: '#f2f7f8', minute: '#c9c4ee', second: '#64fff0', markers: '#f2f7f8' }, secondHand: { shape: 'counterweight' } } },
  { name: 'Quiet Minimal', face: { style: 'minimal', colors: { hour: '#8a96a3', minute: '#8a96a3', markers: '#5b6672' }, secondHand: { show: false } } },
  { name: 'Neon Glow', face: { style: 'neon', dial: 'minutes', colors: { minute: '#64fff0', second: '#c9c4ee' } } },
  { name: 'Classic Roman', face: { style: 'classic', dial: 'roman', colors: { hour: '#e8dcc2', minute: '#e8dcc2', second: '#c9a96e', dial: '#14110d', markers: '#c9a96e' }, secondHand: { motion: 'tick', shape: 'needle' } } },
  { name: 'Paper', face: { dial: 'arabic', colors: { hour: '#2b2622', minute: '#6a5fc1', second: '#0b8f7c', dial: '#f4efe6', markers: '#6b5d4f' } } }
];

// What a colour picker shows while the part follows the theme or style.
const STUDIO_PICKER_FALLBACK = { hour: '#f2f7f8', minute: '#9b93d6', second: '#64fff0', dial: '#0b0f14', markers: '#8a96a3' };
const STUDIO_HEX = /^#[0-9a-f]{6}$/i;

const clockStudio = {
  draft: null,      // the face being edited
  original: null,   // the face in use when Studio opened (Revert)
  tick: null,       // preview clock interval
  opener: null,     // focus returns here on close
  deleteArmed: '',  // id waiting for a second Delete press
  previewMinutes: null, // null = live time; else minutes after midnight
  deleteTimer: null,
  editingId: '',    // the saved face the draft came from ('' = none)
  baseline: ''      // the draft as last opened or saved (unsaved-edit check)
};

function studioClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function studioFaceKey(face) {
  return JSON.stringify(studioMergeFace(face));
}

// Remember the draft as it is now, so closing only asks about later edits.
function studioMarkClean() {
  clockStudio.baseline = clockStudio.draft ? studioFaceKey(clockStudio.draft) : '';
}

function studioIsDirty() {
  return Boolean(clockStudio.draft) && studioFaceKey(clockStudio.draft) !== clockStudio.baseline;
}

function studioEditingEntry() {
  if (!clockStudio.editingId) return null;
  const library = Array.isArray(state.clockFaceLibrary) ? state.clockFaceLibrary : [];
  return library.find(entry => entry && entry.id === clockStudio.editingId) || null;
}

function studioMergeFace(partial) {
  const base = studioClone(STUDIO_DEFAULT_FACE);
  const p = partial && typeof partial === 'object' ? partial : {};
  return {
    ...base,
    ...p,
    colors: { ...base.colors, ...(p.colors || {}) },
    secondHand: { ...base.secondHand, ...(p.secondHand || {}) },
    dim: { ...base.dim, ...(p.dim || {}) },
    lightsOutFace: 1
  };
}

// The face in use. Main always sends one (settings.js derives it); the
// browser preview, which has no main process, builds it from the clock keys.
function studioCurrentFace() {
  if (state.clockStudioFace && typeof state.clockStudioFace === 'object') return studioMergeFace(state.clockStudioFace);
  return studioMergeFace({
    style: state.clockStyle,
    dial: state.clockDial,
    colors: {
      hour: state.clockHourColor || '',
      minute: effectiveClockHandColor(state.clockHandColor),
      second: state.clockSecondColor || '',
      dial: state.clockDialColor || '',
      markers: state.clockMarkerColor || ''
    },
    secondHand: { show: state.clockSeconds !== false, motion: state.clockSweep !== false ? 'sweep' : 'tick', shape: sanitizeClockSecondShape(state.clockSecondShape) },
    showDate: Boolean(state.clockShowDate),
    scale: clamp(Number(state.clockScale) || 1, 0.8, 1.35)
  });
}

// The clock* keys a face sets. Mirrors clockFaces.legacySettingsFromFace
// (test/clock-studio.test.js keeps the two identical).
function studioLegacyFromFace(face) {
  const f = studioMergeFace(face);
  return {
    clockStyle: f.style,
    clockDial: f.dial,
    clockHandColor: f.colors.minute || STUDIO_DEFAULT_FACE.colors.minute,
    clockSecondColor: f.colors.second,
    clockHourColor: f.colors.hour,
    clockDialColor: f.colors.dial,
    clockMarkerColor: f.colors.markers,
    clockSecondShape: f.secondHand.shape,
    clockSeconds: f.secondHand.show,
    clockSweep: f.secondHand.motion === 'sweep',
    clockShowDate: f.showDate,
    clockScale: f.scale
  };
}

function studioLookFromFace(face) {
  const dial = face.dial === 'auto' ? (face.style === 'classic' ? 'roman' : 'bars') : face.dial;
  return {
    style: face.style,
    dial,
    handColor: face.colors.minute || STUDIO_DEFAULT_FACE.colors.minute,
    secondColor: face.colors.second,
    hourColor: face.colors.hour,
    dialColor: face.colors.dial,
    markerColor: face.colors.markers,
    secondShape: face.secondHand.shape,
    showSeconds: face.secondHand.show
  };
}

// A hand or marker colour too close to the dial is hard to read at night.
// With no dial fill the theme's own background is the dial.
const STUDIO_MIN_CONTRAST = 1.8;
function studioContrastWarnings(face) {
  const theme = document.body?.dataset?.theme === 'dawn' ? '#f4efe6' : '#0b0f14';
  const dial = face.colors.dial || theme;
  const parts = [['hour', 'hour hand'], ['minute', 'minute hand'], ['second', 'second hand'], ['markers', 'ticks and numerals']];
  const weak = [];
  for (const [key, label] of parts) {
    const color = face.colors[key];
    if (!color || (key === 'second' && !face.secondHand.show)) continue;
    if (hexContrast(color, dial) < STUDIO_MIN_CONTRAST) weak.push(label);
  }
  return weak;
}

function studioSlug(name) {
  const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'face';
  return `${base}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
}

// The armed Night Mode's own face, when one is attached and still saved.
// A missing face falls back to the face in use, silently (step 7).
function modeFaceOverride() {
  const modeId = state.armedNightMode && state.armedNightMode.nightModeId;
  const map = state.clockFaceByMode;
  if (!modeId || !map || typeof map !== 'object' || !Object.prototype.hasOwnProperty.call(map, modeId)) return null;
  const library = Array.isArray(state.clockFaceLibrary) ? state.clockFaceLibrary : [];
  const entry = library.find(item => item && item.id === map[modeId]);
  return entry ? studioMergeFace(entry.face) : null;
}

let studioModes = null; // the Night Modes catalogue, fetched once per open

async function loadStudioModes() {
  try {
    const raw = await api.getNightModesCatalogue();
    studioModes = (Array.isArray(raw) ? raw : []).filter(mode => mode && typeof mode.id === 'string' && typeof mode.title === 'string');
  } catch {
    studioModes = [];
  }
  renderClockStudioModes();
}

function renderClockStudioModes() {
  const host = studioEl('cs-mode-faces');
  if (!host) return;
  host.textContent = '';
  const library = Array.isArray(state.clockFaceLibrary) ? state.clockFaceLibrary : [];
  if (!studioModes || !studioModes.length) {
    const p = document.createElement('p');
    p.className = 'set-hint';
    p.textContent = studioModes ? 'No modes to show.' : 'Loading modes…';
    host.appendChild(p);
    return;
  }
  for (const mode of studioModes) {
    const id = `cs-mode-${mode.id}`;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = mode.title;
    const select = document.createElement('select');
    select.id = id;
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'The face in use';
    select.appendChild(none);
    for (const entry of library) {
      const option = document.createElement('option');
      option.value = entry.id;
      option.textContent = entry.face.name;
      select.appendChild(option);
    }
    const current = state.clockFaceByMode && Object.prototype.hasOwnProperty.call(state.clockFaceByMode, mode.id) ? state.clockFaceByMode[mode.id] : '';
    select.value = library.some(entry => entry.id === current) ? current : '';
    select.disabled = library.length === 0;
    select.addEventListener('change', () => { void studioSetModeFace(mode, select.value); });
    host.append(label, select);
  }
}

async function studioSetModeFace(mode, faceId) {
  const map = { ...(state.clockFaceByMode || {}) };
  if (faceId) map[mode.id] = faceId;
  else delete map[mode.id];
  try {
    const app = await studioSaveApp({ clockFaceByMode: map });
    state.clockFaceByMode = app && app.clockFaceByMode && typeof app.clockFaceByMode === 'object' ? app.clockFaceByMode : map;
    applyClockStyle();
    render();
    studioSetStatus(faceId ? `${mode.title} now has its own face.` : `${mode.title} uses the face in use.`);
  } catch (error) {
    studioSetStatus(`Could not save: ${error?.message || 'unknown error'}.`);
  }
}

function studioEl(id) {
  return document.getElementById(id);
}

function studioPreviewGroups(svg) {
  return {
    ticks: svg.querySelector('.analog-ticks'),
    numerals: svg.querySelector('.analog-numerals'),
    arabic: svg.querySelector('.analog-arabic')
  };
}

function studioPreviewDate() {
  const now = new Date();
  if (clockStudio.previewMinutes === null) return now;
  const d = new Date(now);
  d.setHours(Math.floor(clockStudio.previewMinutes / 60), clockStudio.previewMinutes % 60, 0, 0);
  return d;
}

function studioDrawHands(now = studioPreviewDate()) {
  const svg = studioEl('cs-preview');
  if (!svg) return;
  applyNightDim(svg, clockStudio.draft?.dim, now);
  const sec = now.getSeconds();
  const min = now.getMinutes();
  const hr = now.getHours() % 12;
  svg.querySelector('.analog-hand.hour')?.setAttribute('transform', `rotate(${hr * 30 + min * 0.5} 50 50)`);
  svg.querySelector('.analog-hand.minute')?.setAttribute('transform', `rotate(${min * 6 + sec * 0.1} 50 50)`);
  svg.querySelector('.analog-hand.second')?.setAttribute('transform', `rotate(${sec * 6} 50 50)`);
  const hybrid = clockStudio.showAs === 'hybrid';
  const digital = svg.querySelector('.analog-digital');
  if (digital) digital.textContent = hybrid ? (typeof formatIdleClockTime === 'function' ? formatIdleClockTime(now, false) : now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) : '';
  const date = svg.querySelector('.analog-date');
  if (date) {
    date.setAttribute('y', hybrid ? '78' : '70');
    date.textContent = clockStudio.draft?.showDate ? now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  }
}

// v11.8: a face shows as Analog (hands only) or Hybrid (hands plus the time
// in numbers). Use this face puts the Timer page on the chosen one.
function studioSetShowAs(value) {
  clockStudio.showAs = value === 'hybrid' ? 'hybrid' : 'analog';
  document.querySelectorAll('.cs-show-as-choice').forEach(button => {
    button.setAttribute('aria-pressed', button.dataset.showAs === clockStudio.showAs ? 'true' : 'false');
  });
  studioDrawHands();
  studioSetStatus(studioShowAsNote());
}

function studioShowAsNote() {
  if (state.clockFace === clockStudio.showAs) return '';
  const label = clockStudio.showAs === 'hybrid' ? 'Hybrid' : 'Analog';
  return `Use this face also sets the Timer page clock to ${label}.`;
}

function studioSetStatus(text) {
  const status = studioEl('cs-status');
  if (status) status.textContent = text || '';
}

// Draw the preview and set every control from the draft.
function renderClockStudio() {
  const face = clockStudio.draft;
  if (!face) return;
  const svg = studioEl('cs-preview');
  if (svg) {
    applyFaceLook(svg, studioLookFromFace(face), studioPreviewGroups(svg));
    studioDrawHands();
  }
  const set = (id, value) => { const el = studioEl(id); if (el && el.value !== value) el.value = value; };
  set('cs-style', face.style);
  set('cs-dial', face.dial);
  set('cs-second-motion', face.secondHand.motion);
  set('cs-second-shape', face.secondHand.shape === 'none' ? 'lollipop' : face.secondHand.shape);
  set('cs-scale', String(face.scale));
  const scaleVal = studioEl('cs-scale-val');
  if (scaleVal) scaleVal.textContent = `${Math.round(face.scale * 100)}%`;
  const name = studioEl('cs-name');
  if (name && document.activeElement !== name) name.value = face.name;
  const show = studioEl('cs-second-show');
  if (show) show.checked = face.secondHand.show;
  const date = studioEl('cs-show-date');
  if (date) date.checked = face.showDate;
  const dim = studioEl('cs-dim');
  if (dim) dim.checked = face.dim.enabled;
  set('cs-dim-after', face.dim.after);
  set('cs-dim-level', String(face.dim.level));
  const dimVal = studioEl('cs-dim-level-val');
  if (dimVal) dimVal.textContent = `${Math.round(face.dim.level * 100)}%`;
  for (const id of ['cs-dim-after', 'cs-dim-level']) { const el = studioEl(id); if (el) el.disabled = !face.dim.enabled; }
  const when = studioPreviewDate();
  set('cs-time', String(when.getHours() * 60 + Math.floor(when.getMinutes() / 5) * 5));
  const timeVal = studioEl('cs-time-val');
  if (timeVal) timeVal.textContent = clockStudio.previewMinutes === null ? 'Now' : when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const nowBtn = studioEl('cs-time-now');
  if (nowBtn) nowBtn.disabled = clockStudio.previewMinutes === null;
  for (const part of Object.keys(STUDIO_PICKER_FALLBACK)) {
    const input = studioEl(`cs-color-${part}`);
    const value = face.colors[part];
    if (input) input.value = value || STUDIO_PICKER_FALLBACK[part];
    const reset = document.querySelector(`.cs-color-reset[data-part="${part}"]`);
    if (reset) reset.disabled = part === 'minute' ? value === STUDIO_DEFAULT_FACE.colors.minute : !value;
  }
  const weak = studioContrastWarnings(face);
  const note = studioEl('cs-contrast');
  if (note) {
    note.hidden = weak.length === 0;
    note.textContent = weak.length ? `Hard to see on this dial: ${weak.join(', ')}.` : '';
  }
  const saveBtn = studioEl('cs-save');
  if (saveBtn) {
    const entry = studioEditingEntry();
    saveBtn.hidden = !entry;
    saveBtn.title = entry ? `Save these changes to ${entry.face.name} in My faces` : '';
  }
  renderClockStudioLibrary();
}

function renderClockStudioStarters() {
  const host = studioEl('cs-starters');
  if (!host || host.childNodes.length) return;
  for (const starter of CLOCK_STUDIO_STARTERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cs-chip';
    button.textContent = starter.name;
    button.addEventListener('click', () => {
      clockStudio.draft = studioMergeFace({ ...starter.face, name: starter.name });
      clockStudio.editingId = '';
      studioSetStatus(`Started from ${starter.name}. Not in use until you press Use this face.`);
      renderClockStudio();
    });
    host.appendChild(button);
  }
}

function renderClockStudioLibrary() {
  const host = studioEl('cs-library');
  const empty = studioEl('cs-library-empty');
  if (!host) return;
  const library = Array.isArray(state.clockFaceLibrary) ? state.clockFaceLibrary : [];
  host.textContent = '';
  if (empty) empty.hidden = library.length > 0;
  for (const entry of library) {
    const row = document.createElement('div');
    row.className = 'cs-library-row';
    row.setAttribute('role', 'listitem');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'cs-chip';
    open.textContent = entry.face.name; // textContent: a name is never HTML
    open.title = 'Edit this face';
    if (entry.id === clockStudio.editingId) open.setAttribute('aria-current', 'true');
    open.addEventListener('click', () => {
      clockStudio.draft = studioMergeFace(studioClone(entry.face));
      clockStudio.editingId = entry.id;
      studioMarkClean();
      studioSetStatus(`Editing ${entry.face.name}. Save changes keeps it in My faces; it is not in use until you press Use this face.`);
      renderClockStudio();
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn-secondary btn-sm cs-delete';
    const armed = clockStudio.deleteArmed === entry.id;
    del.textContent = armed ? 'Press again to delete' : 'Delete';
    del.setAttribute('aria-label', armed ? `Press again to delete ${entry.face.name}` : `Delete ${entry.face.name}`);
    del.addEventListener('click', () => studioDelete(entry.id));
    row.append(open, del);
    host.appendChild(row);
  }
}

async function studioSaveApp(patch) {
  const saved = await api.saveAppSettings({ app: patch });
  return saved && saved.app ? saved.app : null;
}

// After a save: take main's validated values (or ours in the browser preview).
function studioAdopt(app, legacy) {
  for (const [key, value] of Object.entries(legacy || {})) {
    state[key] = app && Object.prototype.hasOwnProperty.call(app, key) ? app[key] : value;
  }
  if (app && app.clockStudioFace) state.clockStudioFace = app.clockStudioFace;
  if (app && Array.isArray(app.clockFaceLibrary)) state.clockFaceLibrary = app.clockFaceLibrary;
  if (els.czClockStyle) els.czClockStyle.value = state.clockStyle;
  if (els.czClockDial) els.czClockDial.value = state.clockDial;
  if (els.czClockScale) els.czClockScale.value = String(state.clockScale);
  if (els.czClockScaleVal) els.czClockScaleVal.textContent = `${Math.round(Number(state.clockScale) * 100)}%`;
  if (els.czClockHands) els.czClockHands.value = effectiveClockHandColor(state.clockHandColor);
  if (els.czClockDate) els.czClockDate.checked = Boolean(state.clockShowDate);
  if (els.czClockSeconds) els.czClockSeconds.checked = state.clockSeconds !== false;
  if (els.czClockSweep) els.czClockSweep.checked = state.clockSweep !== false;
  if (els.analogClock) els.analogClock.classList.remove('sweep');
  applyClockStyle();
  render();
}

async function studioUse() {
  const face = studioMergeFace(clockStudio.draft);
  const legacy = studioLegacyFromFace(face);
  // A face is drawn by the Analog and Hybrid clocks: putting one in use sets
  // the Timer page to the style picked under Show as, or the face would
  // never show on the Digital clock.
  const target = clockStudio.showAs === 'hybrid' ? 'hybrid' : 'analog';
  const switchToAnalog = state.clockFace !== target;
  try {
    const app = await studioSaveApp({ clockStudioFace: face, ...legacy, ...(switchToAnalog ? { clockFace: target, clockHybrid: target === 'hybrid' } : {}) });
    state.clockStudioFace = face;
    if (switchToAnalog) {
      state.clockFace = target;
      if (els.czClockFace) els.czClockFace.value = target;
      if (typeof updateClockStyleVisibility === 'function') updateClockStyleVisibility();
    }
    studioAdopt(app, legacy);
    clockStudio.original = studioCurrentFace();
    // A classic face in use replaces a custom clock face (Studio Store).
    if (typeof storeUseCustom === 'function' && studioStore.custom.clockId) void storeUseCustom('clock', '');
    studioMarkClean();
    studioSetStatus(switchToAnalog
      ? `${face.name} is now the Timer page clock, shown as ${target === 'hybrid' ? 'Hybrid' : 'Analog'}.`
      : `${face.name} is now the Timer page clock.`);
  } catch (error) {
    studioSetStatus(`Could not save: ${error?.message || 'unknown error'}. The clock is unchanged.`);
  }
}

async function studioSaveAs() {
  const face = studioMergeFace(clockStudio.draft);
  const library = Array.isArray(state.clockFaceLibrary) ? state.clockFaceLibrary.slice() : [];
  if (library.length >= 24) {
    studioSetStatus('You have 24 saved faces, the most there is room for. Delete one first.');
    return;
  }
  const id = studioSlug(face.name);
  library.push({ id, face });
  try {
    const app = await studioSaveApp({ clockFaceLibrary: library });
    state.clockFaceLibrary = app && Array.isArray(app.clockFaceLibrary) ? app.clockFaceLibrary : library;
    if (state.clockFaceLibrary.some(entry => entry && entry.id === id)) clockStudio.editingId = id;
    studioMarkClean();
    studioSetStatus(`Saved ${face.name} to My faces.`);
    renderClockStudio();
    renderClockStudioLibrary();
    renderClockStudioModes();
  } catch (error) {
    studioSetStatus(`Could not save: ${error?.message || 'unknown error'}.`);
  }
}

// Save the draft over the saved face it was opened from (a new name renames
// it). The face in use and mode links are unchanged.
async function studioSaveChanges() {
  const entry = studioEditingEntry();
  if (!entry) return;
  const face = studioMergeFace(clockStudio.draft);
  const library = (Array.isArray(state.clockFaceLibrary) ? state.clockFaceLibrary : []).map(item => (item && item.id === entry.id ? { id: entry.id, face } : item));
  try {
    const app = await studioSaveApp({ clockFaceLibrary: library });
    state.clockFaceLibrary = app && Array.isArray(app.clockFaceLibrary) ? app.clockFaceLibrary : library;
    studioMarkClean();
    const renamed = entry.face.name !== face.name ? ` (was ${entry.face.name})` : '';
    studioSetStatus(`Saved changes to ${face.name}${renamed}.`);
    // A mode showing this face picks up the change.
    applyClockStyle();
    render();
    renderClockStudio();
    renderClockStudioModes();
  } catch (error) {
    studioSetStatus(`Could not save: ${error?.message || 'unknown error'}.`);
  }
}

async function studioDelete(id) {
  if (clockStudio.deleteArmed !== id) {
    clockStudio.deleteArmed = id;
    clearTimeout(clockStudio.deleteTimer);
    clockStudio.deleteTimer = setTimeout(() => { clockStudio.deleteArmed = ''; renderClockStudioLibrary(); }, 4000);
    renderClockStudioLibrary();
    return;
  }
  clockStudio.deleteArmed = '';
  clearTimeout(clockStudio.deleteTimer);
  const library = (Array.isArray(state.clockFaceLibrary) ? state.clockFaceLibrary : []).filter(entry => entry.id !== id);
  if (clockStudio.editingId === id) clockStudio.editingId = '';
  // Night Modes that showed this face go back to the face in use.
  const map = Object.fromEntries(Object.entries(state.clockFaceByMode || {}).filter(([, faceId]) => faceId !== id));
  try {
    const app = await studioSaveApp({ clockFaceLibrary: library, clockFaceByMode: map });
    state.clockFaceLibrary = app && Array.isArray(app.clockFaceLibrary) ? app.clockFaceLibrary : library;
    state.clockFaceByMode = app && app.clockFaceByMode && typeof app.clockFaceByMode === 'object' ? app.clockFaceByMode : map;
    applyClockStyle();
    studioSetStatus('Deleted from My faces. The face in use is unchanged.');
    renderClockStudio();
    renderClockStudioModes();
  } catch (error) {
    studioSetStatus(`Could not delete: ${error?.message || 'unknown error'}.`);
  }
  renderClockStudioLibrary();
}

// -- Sharing (step 6) ----------------------------------------------------------
const STUDIO_OPEN_ERRORS = {
  TOO_LARGE: 'That is over 8 KB, so it is not a face file.',
  NOT_TEXT: 'That is not a text face file.',
  NOT_JSON: 'That is not a face file.',
  NOT_AN_OBJECT: 'That is not a Lights Out face.',
  NOT_A_FACE: 'That is not a Lights Out face.',
  BAD_VERSION: 'That face file has an unknown version.',
  PREVIEW_ONLY: 'Files open in the desktop app, not in this browser preview.',
  WRITE_FAILED: 'Could not write the file.'
};

// Show an opened face as the draft. It is not in use until Use this face.
function studioAdoptOpened(result) {
  if (!result || result.cancelled) return;
  if (!result.ok) {
    studioSetStatus(STUDIO_OPEN_ERRORS[result.error] || 'Could not open that face.');
    return;
  }
  clockStudio.draft = studioMergeFace(result.face);
  clockStudio.editingId = '';
  const parts = [`Opened ${clockStudio.draft.name}.`];
  if (result.newerVersion) parts.push('It was made by a newer Lights Out.');
  const ignored = Array.isArray(result.ignored) ? result.ignored : [];
  if (ignored.length) parts.push(`Skipped: ${ignored.slice(0, 6).map(i => i.path).join(', ')}${ignored.length > 6 ? ', …' : ''}.`);
  parts.push('Not in use until you press Use this face.');
  studioSetStatus(parts.join(' '));
  renderClockStudio();
}

async function studioOpenFile() {
  try { studioAdoptOpened(await api.clockFaceOpen()); } catch (error) { studioSetStatus(`Could not open: ${error?.message || 'unknown error'}.`); }
}

async function studioExportFile() {
  try {
    const result = await api.clockFaceExport(studioMergeFace(clockStudio.draft));
    if (result?.cancelled) return;
    studioSetStatus(result?.ok ? 'Exported.' : (STUDIO_OPEN_ERRORS[result?.error] || 'Could not export.'));
  } catch (error) {
    studioSetStatus(`Could not export: ${error?.message || 'unknown error'}.`);
  }
}

async function studioCopy() {
  try {
    await navigator.clipboard.writeText(JSON.stringify(studioMergeFace(clockStudio.draft)));
    studioSetStatus('Copied. Paste it into a message to share this face.');
  } catch {
    studioSetStatus('Could not copy to the clipboard.');
  }
}

async function studioOpenPasted() {
  const text = studioEl('cs-paste-text')?.value || '';
  try { studioAdoptOpened(await api.clockFaceParse(text.trim())); } catch (error) { studioSetStatus(`Could not open: ${error?.message || 'unknown error'}.`); }
}

function openClockStudio() {
  const modal = studioEl('clock-studio');
  if (!modal) return;
  clockStudio.opener = document.activeElement;
  clockStudio.original = studioCurrentFace();
  clockStudio.draft = studioClone(clockStudio.original);
  clockStudio.editingId = '';
  studioMarkClean();
  studioHideDiscard();
  clockStudio.previewMinutes = null;
  studioModes = null;
  renderClockStudioStarters();
  renderClockStudioModes();
  void loadStudioModes();
  clockStudio.showAs = state.clockFace === 'hybrid' ? 'hybrid' : 'analog';
  document.querySelectorAll('.cs-show-as-choice').forEach(button => {
    button.setAttribute('aria-pressed', button.dataset.showAs === clockStudio.showAs ? 'true' : 'false');
  });
  studioSetStatus(studioShowAsNote());
  modal.classList.add('active');
  if (typeof storeSetTab === 'function' && typeof studioStore !== 'undefined') storeSetTab(studioStore.tab || 'custom');
  renderClockStudio();
  clearInterval(clockStudio.tick);
  clockStudio.tick = setInterval(() => { if (!document.hidden) studioDrawHands(); }, 1000);
  studioEl('clock-studio-title')?.focus();
}

function studioShowDiscard() {
  const box = studioEl('cs-discard');
  if (!box) return;
  box.hidden = false;
  box.closest('.cs-footer')?.classList.add('is-confirming');
  studioEl('cs-discard-keep')?.focus();
}

function studioHideDiscard() {
  const box = studioEl('cs-discard');
  if (!box) return false;
  const wasShown = !box.hidden;
  box.hidden = true;
  box.closest('.cs-footer')?.classList.remove('is-confirming');
  return wasShown;
}

// Closing with edits that are neither saved nor in use asks first; pass
// { discard: true } to close anyway. Returns true when Studio closed.
function closeClockStudio(options) {
  const modal = studioEl('clock-studio');
  if (!modal) return false;
  if (!(options && options.discard) && modal.classList.contains('active')) {
    // A second Escape (or ×) while asking means keep editing.
    if (studioHideDiscard()) { studioEl('clock-studio-title')?.focus(); return false; }
    if (studioIsDirty()) { studioShowDiscard(); return false; }
    // The layer editor asks inside its own pane (renderer-store.js).
    if (typeof storeDirty === 'function' && storeDirty() && typeof storeGuard === 'function' && typeof storeSetTab === 'function') {
      storeSetTab('custom');
      storeGuard(() => closeClockStudio({ discard: true }), 'close Studio');
      return false;
    }
  }
  studioHideDiscard();
  modal.classList.remove('active');
  clearInterval(clockStudio.tick);
  clockStudio.tick = null;
  clockStudio.deleteArmed = '';
  if (clockStudio.opener && typeof clockStudio.opener.focus === 'function') clockStudio.opener.focus();
  return true;
}

function isClockStudioOpen() {
  return Boolean(studioEl('clock-studio')?.classList.contains('active'));
}

function setupClockStudio() {
  studioEl('btn-open-clock-studio')?.addEventListener('click', openClockStudio);
  studioEl('clock-studio-close')?.addEventListener('click', closeClockStudio);
  studioEl('clock-studio')?.addEventListener('click', event => { if (event.target?.id === 'clock-studio') closeClockStudio(); });
  const edit = fn => () => { if (!clockStudio.draft) return; fn(clockStudio.draft); renderClockStudio(); };
  studioEl('cs-style')?.addEventListener('change', edit(f => { f.style = studioEl('cs-style').value; }));
  studioEl('cs-dial')?.addEventListener('change', edit(f => { f.dial = studioEl('cs-dial').value; }));
  studioEl('cs-second-motion')?.addEventListener('change', edit(f => { f.secondHand.motion = studioEl('cs-second-motion').value; }));
  studioEl('cs-second-shape')?.addEventListener('change', edit(f => { f.secondHand.shape = studioEl('cs-second-shape').value; }));
  studioEl('cs-second-show')?.addEventListener('change', edit(f => { f.secondHand.show = studioEl('cs-second-show').checked; }));
  studioEl('cs-show-date')?.addEventListener('change', edit(f => { f.showDate = studioEl('cs-show-date').checked; }));
  studioEl('cs-scale')?.addEventListener('input', edit(f => { f.scale = clamp(Number(studioEl('cs-scale').value) || 1, 0.8, 1.35); }));
  studioEl('cs-dim')?.addEventListener('change', edit(f => { f.dim.enabled = studioEl('cs-dim').checked; }));
  studioEl('cs-dim-after')?.addEventListener('change', edit(f => {
    const value = studioEl('cs-dim-after').value;
    if (/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) f.dim.after = value;
  }));
  studioEl('cs-dim-level')?.addEventListener('input', edit(f => { f.dim.level = clamp(Number(studioEl('cs-dim-level').value) || 0.45, 0.2, 1); }));
  // Preview time: moves the preview only, never the Timer page clock.
  studioEl('cs-time')?.addEventListener('input', () => {
    clockStudio.previewMinutes = clamp(Math.round(Number(studioEl('cs-time').value) || 0), 0, 1439);
    renderClockStudio();
  });
  studioEl('cs-time-now')?.addEventListener('click', () => {
    clockStudio.previewMinutes = null;
    renderClockStudio();
  });
  studioEl('cs-name')?.addEventListener('input', () => {
    if (!clockStudio.draft) return;
    clockStudio.draft.name = studioEl('cs-name').value.trim().slice(0, 60) || STUDIO_DEFAULT_FACE.name;
  });
  for (const part of Object.keys(STUDIO_PICKER_FALLBACK)) {
    studioEl(`cs-color-${part}`)?.addEventListener('input', edit(f => {
      const value = studioEl(`cs-color-${part}`).value;
      if (STUDIO_HEX.test(value)) f.colors[part] = value.toLowerCase();
    }));
  }
  document.querySelectorAll('.cs-color-reset').forEach(button => {
    button.addEventListener('click', edit(f => {
      const part = button.dataset.part;
      f.colors[part] = part === 'minute' ? STUDIO_DEFAULT_FACE.colors.minute : '';
    }));
  });
  studioEl('cs-revert')?.addEventListener('click', () => {
    clockStudio.draft = studioClone(clockStudio.original || studioCurrentFace());
    clockStudio.editingId = '';
    studioMarkClean();
    studioSetStatus('Back to the face in use.');
    renderClockStudio();
  });
  studioEl('cs-save-as')?.addEventListener('click', () => { void studioSaveAs(); });
  studioEl('cs-save')?.addEventListener('click', () => { void studioSaveChanges(); });
  studioEl('cs-discard-keep')?.addEventListener('click', () => { studioHideDiscard(); studioEl('clock-studio-title')?.focus(); });
  studioEl('cs-discard-close')?.addEventListener('click', () => { closeClockStudio({ discard: true }); });
  studioEl('cs-export')?.addEventListener('click', () => { void studioExportFile(); });
  studioEl('cs-import')?.addEventListener('click', () => { void studioOpenFile(); });
  studioEl('cs-copy')?.addEventListener('click', () => { void studioCopy(); });
  studioEl('cs-paste-toggle')?.addEventListener('click', () => {
    const box = studioEl('cs-paste');
    if (!box) return;
    box.hidden = !box.hidden;
    studioEl('cs-paste-toggle').setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) studioEl('cs-paste-text')?.focus();
  });
  studioEl('cs-paste-open')?.addEventListener('click', () => { void studioOpenPasted(); });
  studioEl('cs-use')?.addEventListener('click', () => { void studioUse(); });
  document.querySelectorAll('.cs-show-as-choice').forEach(button => button.addEventListener('click', () => studioSetShowAs(button.dataset.showAs)));
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupClockStudio);
  else setupClockStudio();
}

/* exported openClockStudio, closeClockStudio, isClockStudioOpen, studioLegacyFromFace, CLOCK_STUDIO_STARTERS, modeFaceOverride */
