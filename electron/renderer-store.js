'use strict';

// Studio Store v1 (docs/STORE_V1.md), renderer side. Adds three tabs to Clock
// Studio and draws custom faces on the Timer page:
//
//   Custom faces   a layer editor for clock faces (idle) and timer faces (while
//                  a timer runs): shapes, rings and progress arcs, ticks,
//                  numbers, hands, text with live data, pictures; fonts,
//                  gradients, position, size, rotation and opacity.
//   Timer presets  name, icon, colour, length, ending, warning, ring and sound;
//                  Save as Mode, Publish, or bundle with faces as a Set.
//   Store          browse the built-in and online catalogs, open or paste a
//                  share, see who signed it, Install.
//
// Drawing is FaceCanvas.render (faceCanvas.js), the same code for the editor
// preview, the store cards and the Timer page. Everything sent to main is
// validated there again (storeService.js); nothing here starts a timer.

const studioStore = {
  tab: 'custom',
  custom: { items: [], clockId: '', timerId: '' },
  draft: null,          // custom face being edited
  editingId: '',        // saved custom face the draft came from
  baseline: '',
  history: { stack: [], index: -1, at: 0, layer: '' }, // undo and redo
  pending: null,        // action waiting on the discard question
  deleteArmed: '',      // saved face waiting for a second Delete press
  deleteTimer: null,
  publishArmed: 0,      // first Share press without a maker key explains, second signs
  selected: '',         // selected layer id
  previewLeft: 0.62,    // timer preview: fraction left
  drag: null,
  preset: null,         // timer preset being edited
  catalog: null,
  filter: 'all',
  query: '',
  detail: null,         // store item open in the detail view
  maker: null
};

const STORE_KIND_LABELS = { face: 'Classic face', custom: 'Custom face', mode: 'Timer setup', set: 'Set' };
const STORE_ERRORS = {
  TOO_LARGE: 'That is too large to be a Lights Out share.',
  NOT_JSON: 'That is not a Lights Out share.',
  NOT_TEXT: 'That is not a text file.',
  NOT_A_SHARE: 'That is not a Lights Out face, timer or set.',
  NOT_AN_OBJECT: 'That is not a Lights Out face, timer or set.',
  BAD_SIGNATURE: 'Its signature does not match. It was changed after it was signed, so it was not opened.',
  BAD_SIGNER: 'Its signer key is not valid, so it was not opened.',
  NEWER_SHARE: 'It was made by a newer Lights Out. Update to open it.',
  UNKNOWN_FIELD: 'It has fields this version does not know, so it was not opened.',
  LIBRARY_FULL: 'Your library is full. Delete one first.',
  KEY_LOCKED: 'Your signing key is locked by Windows on this account, so publishing is paused.',
  KEY_UNREADABLE: 'Your signing key could not be read, so publishing is paused. It was not replaced.',
  KEY_MISMATCH: 'Your signing key file does not match itself, so publishing is paused.',
  BAD_URL: 'Use an https:// address.',
  HTTP_ERROR: 'The catalog address answered with an error.',
  TIMEOUT: 'The catalog did not answer within 10 seconds.',
  FETCH_FAILED: 'Could not reach the catalog.',
  NOT_A_CATALOG: 'That address is not a Lights Out catalog.',
  PICTURE_TOO_LARGE: 'That picture file is over 8 MB.',
  NOT_A_PICTURE: 'That file is not a picture Lights Out can read.',
  NOT_A_WATCH_FACE: 'No watch face was found in that file. Use a watchface.xml, or the .zip, .apk or .aab it was saved in.',
  NOT_A_PACKAGE: 'That package could not be read.',
  BAD_XML: 'That watch face file is damaged.',
  NOTHING_TO_SHOW: 'Nothing in that watch face can be drawn here.',
  PREVIEW_ONLY: 'This works in the desktop app, not in the browser preview.'
};
const PRESET_COLORS = [['#5b8cff', 'Blue'], ['#a855f7', 'Purple'], ['#22d3ee', 'Cyan'], ['#34d399', 'Green'], ['#f59e0b', 'Amber'], ['#fb7185', 'Rose']];
const PRESET_ENDINGS = [['none', 'No PC action (timer only)'], ['sleep', 'Sleep'], ['lock', 'Lock'], ['logout', 'Sign out'], ['hibernate', 'Hibernate'], ['restart', 'Restart'], ['shutdown', 'Shut down']];
const PRESET_RINGS = [['', 'My Appearance setting'], ['glow', 'Clean ring'], ['neon', 'Neon'], ['midnight', 'Midnight'], ['solid', 'Solid'], ['minimal', 'Minimal']];
const PRESET_SOUNDS = [['', 'My Appearance setting'], ['off', 'Silence'], ['rain', 'Rain'], ['whitenoise', 'White noise'], ['brownnoise', 'Brown noise'], ['crickets', 'Crickets'], ['ocean', 'Ocean waves']];
const PRESET_STARTERS = [
  { lightsOutTimer: 1, name: 'Movie night', icon: '🎬', color: '#a855f7', length: { mode: 'duration', minutes: 150, at: '23:30' }, ending: 'sleep', warningMinutes: 5, ring: 'midnight', sound: 'off', description: 'A film and then sleep.' },
  { lightsOutTimer: 1, name: 'Power nap', icon: '⚡', color: '#34d399', length: { mode: 'duration', minutes: 20, at: '23:30' }, ending: 'none', warningMinutes: 1, ring: 'neon', sound: 'brownnoise', description: 'Twenty minutes, no PC action.' },
  { lightsOutTimer: 1, name: 'Deep work', icon: '◎', color: '#22d3ee', length: { mode: 'duration', minutes: 50, at: '23:30' }, ending: 'lock', warningMinutes: 2, ring: 'minimal', sound: 'whitenoise', description: 'Fifty focused minutes, then lock.' },
  { lightsOutTimer: 1, name: 'Rain and sleep', icon: '🌧', color: '#5b8cff', length: { mode: 'duration', minutes: 45, at: '23:30' }, ending: 'sleep', warningMinutes: 3, ring: 'glow', sound: 'rain', description: 'Rain sounds, then sleep.' },
  { lightsOutTimer: 1, name: 'Shut down at midnight', icon: '🌙', color: '#f59e0b', length: { mode: 'clock', minutes: 60, at: '00:00' }, ending: 'shutdown', warningMinutes: 5, ring: 'solid', sound: '', description: 'Ends at 12:00 AM every time.' }
];

function storeApi() {
  return (typeof api !== 'undefined' && api && api.studio) ? api.studio : null;
}
function storeEl(id) { return document.getElementById(id); }
function storeClone(v) { return JSON.parse(JSON.stringify(v)); }
function storeNode(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'class') node.className = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of [].concat(children || [])) if (child) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  return node;
}
function storeSvg(id, size) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  if (id) svg.id = id;
  svg.setAttribute('viewBox', '0 0 100 100');
  if (size) { svg.setAttribute('width', size); svg.setAttribute('height', size); }
  svg.setAttribute('class', 'fc-svg');
  return svg;
}
function storeStatus(text) {
  const el = storeEl('studio-store-status');
  if (el) el.textContent = text || '';
}
function storeError(result, fallback) {
  return STORE_ERRORS[result && result.error] || fallback || 'Something went wrong.';
}

// -- live data for text layers and arcs -------------------------------------
function storeNextSchedule(now) {
  try {
    if (typeof scheduleRules === 'undefined' || !Array.isArray(scheduleRules) || typeof CalendarRecurrence === 'undefined') return '';
    let best = null;
    for (let d = 0; d < 8; d++) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
      for (const rule of scheduleRules) {
        if (!rule || rule.enabled === false || !/^\d{2}:\d{2}$/.test(String(rule.time || ''))) continue;
        if (!CalendarRecurrence.matchesDate(rule, date)) continue;
        const [h, m] = rule.time.split(':').map(Number);
        const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m);
        if (at > now && (!best || at < best)) best = at;
      }
      if (best) break;
    }
    if (!best) return '';
    const sameDay = best.toDateString() === now.toDateString();
    const time = best.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: storeHour12() });
    return sameDay ? time : `${best.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
  } catch {
    return '';
  }
}
function storeHour12() {
  try { return typeof uses12HourClock === 'function' ? uses12HourClock() : true; } catch { return true; }
}
function storeMinutesLabel(seconds) {
  const mins = Math.round((Number(seconds) || 0) / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
function storeLiveData(now, preview) {
  const s = typeof state !== 'undefined' ? state : {};
  const running = Boolean(s.running || s.paused);
  let plan = 0;
  try { plan = typeof planSecondsNow === 'function' ? planSecondsNow() : 0; } catch { plan = 0; }
  const data = {
    plan: plan ? storeMinutesLabel(plan) : '',
    planFraction: Math.min(1, plan / (3 * 3600)),
    next: storeNextSchedule(now),
    name: (s.timerName || '').trim(),
    ending: typeof actionLabel === 'function' ? actionLabel(s.action) : '',
    state: s.paused ? 'Paused' : s.running ? 'Running' : 'Ready'
  };
  if (running) {
    const left = Math.max(0, Number(s.remainingSeconds) || 0);
    const total = Math.max(1, Number(s.totalSeconds) || 1);
    data.left = typeof formatTime === 'function' ? formatTime(left) : String(left);
    data.leftFraction = left / total;
    const ends = new Date(now.getTime() + left * 1000);
    data.ends = ends.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: storeHour12() });
  } else if (preview) {
    const total = plan || 45 * 60;
    const left = Math.round(total * studioStore.previewLeft);
    data.left = typeof formatTime === 'function' ? formatTime(left) : String(left);
    data.leftFraction = studioStore.previewLeft;
    data.ends = new Date(now.getTime() + left * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: storeHour12() });
    if (!data.name) data.name = 'Movie night';
    if (!data.ending || data.ending === 'No PC action') data.ending = data.ending || 'Sleep';
  }
  return data;
}
function storeRender(svg, face, opts = {}) {
  const now = opts.now || new Date();
  FaceCanvas.render(svg, face, { now, hour12: storeHour12(), data: storeLiveData(now, opts.preview), selectedId: opts.selectedId || '' });
}

// A classic Clock Studio face drawn with layers, for store cards only.
function storeClassicAsCustom(face) {
  const c = face.colors || {};
  const L = (type, p) => Object.assign(FaceCanvas.defaultLayer(type), p);
  const layers = [
    L('ticks', { id: 't', r: 46, color: c.markers || '#8a96a3', majorColor: c.markers || '#f2f7f8' })
  ];
  if (face.dial === 'roman' || face.dial === 'arabic') layers.push(L('numerals', { id: 'n', set: face.dial === 'roman' ? 'roman' : 'arabic', color: c.markers || '#f2f7f8', size: 6.5 }));
  layers.push(L('hand', { id: 'h', hand: 'hour', length: 24, width: 3.2, color: c.hour || '#f2f7f8' }));
  layers.push(L('hand', { id: 'm', hand: 'minute', length: 38, width: 2.4, color: c.minute || '#9b93d6' }));
  if (!face.secondHand || face.secondHand.show !== false) layers.push(L('hand', { id: 's', hand: 'second', shape: 'lollipop', length: 38, tail: 8, width: 0.6, color: c.second || '#64fff0' }));
  return FaceCanvas.validateFace({ lightsOutCustomFace: 1, name: face.name, background: c.dial || '#0b0f14', layers }).face;
}

// ============================================================================
// Tabs
// ============================================================================
function storeSetTab(tab) {
  studioStore.tab = tab;
  for (const button of document.querySelectorAll('#studio-tabs [role="tab"]')) {
    const on = button.dataset.studioTab === tab;
    button.setAttribute('aria-selected', on ? 'true' : 'false');
    button.tabIndex = on ? 0 : -1;
  }
  const classic = tab === 'classic';
  for (const sel of ['.clock-studio .cs-body', '.clock-studio .cs-footer']) {
    const el = document.querySelector(sel);
    if (el) el.hidden = !classic;
  }
  for (const pane of ['custom', 'looks', 'presets', 'store']) {
    const el = storeEl(`studio-pane-${pane}`);
    if (el) el.hidden = tab !== pane;
  }
  const modal = document.querySelector('.clock-studio');
  if (modal) modal.dataset.studioTab = tab;
  if (tab === 'custom') storeRenderCustomPane();
  if (tab === 'looks' && typeof lookRenderPane === 'function') lookRenderPane();
  if (tab === 'presets') storeRenderPresetPane();
  if (tab === 'store') void storeLoadCatalog();
}

async function storeLoadCustom() {
  const s = storeApi();
  if (!s) return studioStore.custom;
  try {
    const result = await s.customGet();
    if (result && Array.isArray(result.items)) studioStore.custom = result;
  } catch { /* keep the last known */ }
  return studioStore.custom;
}

// ============================================================================
// Custom faces: the layer editor
// ============================================================================
function storeDraftKey() { return JSON.stringify(studioStore.draft); }
function storeDirty() { return studioStore.draft && storeDraftKey() !== studioStore.baseline; }
function storeSetDraft(face, id) {
  studioStore.draft = FaceCanvas.validateFace(storeClone(face)).face;
  studioStore.editingId = id || '';
  studioStore.selected = '';
  // A face just opened (saved, preset or template) has no edits yet. A new
  // face that was never saved still counts as unsaved once it is changed.
  studioStore.baseline = storeDraftKey();
  studioStore.history = { stack: [studioStore.baseline], index: 0, at: 0, layer: '' };
  studioStore.pending = null;
}

// -- undo and redo ---------------------------------------------------------------
// One step per gesture: changes to the same layer within 600 ms (a slider
// drag, typing) fold into one step.
function storeRecord() {
  const h = studioStore.history;
  const key = storeDraftKey();
  if (h.stack[h.index] === key) return;
  const now = Date.now();
  const fold = h.index > 0 && now - h.at < 600 && h.layer === studioStore.selected && !studioStore.drag;
  h.stack.length = h.index + 1;
  if (fold) h.stack[h.index] = key;
  else { h.stack.push(key); h.index++; }
  if (h.stack.length > 200) { h.stack.shift(); h.index--; }
  h.at = now;
  h.layer = studioStore.selected;
}
function storeSyncUndo() {
  const h = studioStore.history;
  const undo = storeEl('sc-undo');
  const redo = storeEl('sc-redo');
  if (undo) undo.disabled = h.index <= 0;
  if (redo) redo.disabled = h.index >= h.stack.length - 1;
}
function storeUndoRedo(delta) {
  const h = studioStore.history;
  const to = h.index + delta;
  if (!studioStore.draft || to < 0 || to >= h.stack.length) return;
  h.index = to;
  h.at = 0;
  studioStore.draft = JSON.parse(h.stack[to]);
  if (!storeLayer()) studioStore.selected = '';
  storeTouch(true, true);
  storeRenderPreviewTools();
  storeRenderTitle();
  storeStatus(delta < 0 ? 'Undone.' : 'Redone.');
}

// -- the discard question, inside Studio instead of a system dialog -------------
function storeGuard(action, what) {
  if (!storeDirty()) { action(); return; }
  studioStore.pending = { action, what };
  storeRenderCustomActions();
  storeEl('sc-discard-keep')?.focus();
}
function storeLayer() { return studioStore.draft && studioStore.draft.layers.find(l => l.id === studioStore.selected); }
function storeTouch(redrawControls, fromHistory) {
  // Keep the draft valid at every step: the validator clamps what a control sent.
  const checked = FaceCanvas.validateFace(studioStore.draft);
  if (checked.ok) studioStore.draft = checked.face;
  if (!fromHistory) storeRecord();
  storeDrawPreview();
  storeRenderTitle();
  storeSyncUndo();
  storeRenderLayerList();
  if (redrawControls) storeRenderInspector();
  storeRenderCustomActions();
}

function storeRenderCustomPane() {
  const pane = storeEl('studio-pane-custom');
  if (!pane) return;
  if (!studioStore.draft) storeSetDraft(FaceCanvas.TEMPLATES[0].face, '');
  if (!pane.dataset.built) {
    pane.dataset.built = '1';
    pane.append(
      storeNode('div', { class: 'sc-library', id: 'sc-library' }),
      storeNode('div', { class: 'sc-stage' }, [
        storeNode('div', { class: 'sc-title', id: 'sc-title' }),
        storeNode('div', { class: 'sc-preview-wrap', id: 'sc-preview-wrap' }),
        storeNode('div', { class: 'sc-preview-tools', id: 'sc-preview-tools' })
      ]),
      storeNode('div', { class: 'sc-side' }, [
        storeNode('div', { class: 'sc-layers', id: 'sc-layers' }),
        storeNode('div', { class: 'sc-inspector', id: 'sc-inspector' })
      ]),
      storeNode('div', { class: 'sc-actions', id: 'sc-actions' })
    );
    const svg = storeSvg('sc-preview');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Preview of this face. Click a part to select it, drag to move it, drag the corner handle to resize and the round handle to turn. Arrow keys nudge, Delete removes.');
    svg.tabIndex = 0;
    storeEl('sc-preview-wrap').appendChild(svg);
    storeBindDrag(svg);
    pane.addEventListener('keydown', storeEditorKeys);
  }
  void storeLoadCustom().then(() => { storeRenderLibrary(); storeRenderCustomActions(); });
  storeRenderLibrary();
  storeRenderTitle();
  storeDrawPreview();
  storeRenderPreviewTools();
  storeRenderLayerList();
  storeRenderInspector();
  storeRenderCustomActions();
}

// Ctrl+Z / Ctrl+Y anywhere in the editor except while typing in a text box.
function storeEditorKeys(event) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const typing = event.target && event.target.matches && event.target.matches('input[type="text"], input[type="number"], textarea');
  if (typing) return;
  const key = event.key.toLowerCase();
  if (key === 'z' && !event.shiftKey) { storeUndoRedo(-1); event.preventDefault(); }
  else if (key === 'y' || (key === 'z' && event.shiftKey)) { storeUndoRedo(1); event.preventDefault(); }
  else if (key === 'd' && storeLayer()) { storeDuplicateLayer(studioStore.draft.layers.indexOf(storeLayer())); event.preventDefault(); }
}

// The face's name, editable right above the preview (rename in place).
function storeRenderTitle() {
  const host = storeEl('sc-title');
  if (!host || !studioStore.draft) return;
  const face = studioStore.draft;
  let input = storeEl('sc-name');
  if (!input) {
    host.textContent = '';
    input = storeNode('input', { type: 'text', id: 'sc-name', class: 'sc-name-input', maxlength: 60, spellcheck: 'false', 'aria-label': 'Face name', placeholder: 'Name this face' });
    input.addEventListener('input', () => { studioStore.draft.name = input.value.trim() || 'Untitled'; storeTouch(false); storeRenderLibrary(); });
    host.append(input, storeNode('span', { class: 'sc-kind', id: 'sc-kind' }));
  }
  if (document.activeElement !== input) input.value = face.name;
  const kind = storeEl('sc-kind');
  if (kind) kind.textContent = face.for === 'timer' ? 'Timer face' : 'Clock face';
  let anim = storeEl('sc-animated');
  if (!anim) { anim = storeNode('span', { class: 'sc-kind sc-animated', id: 'sc-animated', text: 'Animated' }); host.appendChild(anim); }
  const animated = storeFaceAnimated(face);
  anim.hidden = !animated;
  anim.title = animated ? 'Moves every second. On battery it redraws once a minute (a running timer face once a second), to keep it light.' : '';
}

function storeThumb(face, size = 56) {
  const svg = storeSvg('', size);
  svg.setAttribute('aria-hidden', 'true');
  try { storeRender(svg, face, { preview: true }); } catch { /* a bad face draws nothing */ }
  return svg;
}

function storeOpenFace(face, id, message) {
  storeGuard(() => {
    storeSetDraft(face, id || '');
    storeStatus(message);
    storeRenderCustomPane();
  }, 'open another face');
}

function storeRenderLibrary() {
  const host = storeEl('sc-library');
  if (!host) return;
  const scroll = host.scrollTop;
  host.textContent = '';
  const tile = (face, opts) => storeNode('button', {
    type: 'button', class: `sc-thumb${opts.cls ? ` ${opts.cls}` : ''}`, role: 'listitem', title: opts.title || face.name,
    'aria-current': opts.current ? 'true' : null,
    onclick: opts.onclick
  }, [storeThumb(face), storeNode('span', { class: 'sc-thumb-name', text: opts.label || face.name }), opts.sub ? storeNode('span', { class: 'sc-thumb-sub', text: opts.sub }) : null, opts.badge ? storeNode('span', { class: 'sc-badge', text: opts.badge }) : null]);
  const section = (title, tiles, emptyText) => {
    host.appendChild(storeNode('h3', { class: 'cs-heading', text: title }));
    const list = storeNode('div', { class: 'sc-thumbs', role: 'list', 'aria-label': title });
    if (!tiles.length && emptyText) list.appendChild(storeNode('p', { class: 'set-hint sc-empty', text: emptyText }));
    tiles.forEach(t => list.appendChild(t));
    host.appendChild(list);
  };
  section('New face', FaceCanvas.TEMPLATES.map(t => tile(t.face, {
    cls: `sc-template${t.key === 'blank' ? ' sc-template-blank' : ''}`, label: t.name, sub: t.hint, title: `New face: ${t.name}. ${t.hint}.`,
    onclick: () => storeOpenFace(t.face, '', t.key === 'blank' ? 'Blank face. Add layers from the right, then drag them into place.' : `New ${t.name} face. Change anything: click a part on the preview, or pick a layer on the right.`)
  })));
  host.append(
    storeNode('button', { type: 'button', class: 'btn-secondary btn-sm sc-open-watch', id: 'sc-open-watch', text: 'Open a watch face file', onclick: () => void storeOpenWatchFace() }),
    storeNode('p', { class: 'set-hint sc-empty', text: 'Google\u2019s Watch Face Format: watchface.xml, .zip, .apk or .aab. Open only faces you made or may use.' })
  );
  const mine = studioStore.custom.items || [];
  section('My faces', mine.map(entry => {
    const inUse = (studioStore.custom.clockId === entry.id && 'Clock') || (studioStore.custom.timerId === entry.id && 'Timer') || '';
    const current = entry.id === studioStore.editingId;
    const face = current && studioStore.draft ? studioStore.draft : entry.face;
    return tile(face, {
      current, sub: entry.face.for === 'timer' ? 'Timer face' : 'Clock face', badge: inUse ? 'In use' : '',
      onclick: () => { if (!current) storeOpenFace(entry.face, entry.id, `Editing ${entry.face.name}. Changes are kept when you press Save.`); }
    });
  }), 'Nothing saved yet. Make a face and press Save: it lands here.');
  section('Presets', FaceCanvas.STARTERS.map(st => tile(st.face, {
    sub: st.face.for === 'timer' ? 'Timer face' : 'Clock face',
    onclick: () => storeOpenFace(st.face, '', `Opened ${st.face.name}. Use it as it is, or change anything and save it as your own.`)
  })));
  host.appendChild(storeNode('button', { type: 'button', class: 'link-btn sc-more', text: 'More presets in the Store', onclick: () => storeSetTab('store') }));
  host.scrollTop = scroll;
}

function storeDrawPreview() {
  const svg = storeEl('sc-preview');
  if (!svg || !studioStore.draft) return;
  storeRender(svg, studioStore.draft, { preview: true, selectedId: studioStore.selected });
  storeDrawHandles(svg);
  const wrap = storeEl('sc-preview-wrap');
  if (wrap) wrap.dataset.for = studioStore.draft.for;
}

function storeRenderPreviewTools() {
  const host = storeEl('sc-preview-tools');
  if (!host || !studioStore.draft) return;
  host.textContent = '';
  const h = studioStore.history;
  host.append(
    storeNode('button', { type: 'button', class: 'sc-tool', id: 'sc-undo', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', text: '↶', disabled: h.index <= 0, onclick: () => storeUndoRedo(-1) }),
    storeNode('button', { type: 'button', class: 'sc-tool', id: 'sc-redo', title: 'Redo (Ctrl+Y)', 'aria-label': 'Redo', text: '↷', disabled: h.index >= h.stack.length - 1, onclick: () => storeUndoRedo(1) })
  );
  if (studioStore.draft.for === 'timer') {
    const range = storeNode('input', { type: 'range', id: 'sc-preview-left', min: 0, max: 100, step: 1, value: Math.round(studioStore.previewLeft * 100) });
    range.addEventListener('input', () => { studioStore.previewLeft = Number(range.value) / 100; storeDrawPreview(); });
    host.append(storeNode('label', { for: 'sc-preview-left', text: 'Preview time left' }), range);
  } else {
    host.appendChild(storeNode('p', { class: 'set-hint', text: 'Shows on the Timer page while no timer runs.' }));
  }
}

// -- direct editing on the preview: selection box, resize and turn handles ------
// Which numbers grow when a layer is resized from its corner handle.
const STORE_SIZE_KEYS = {
  circle: ['r', 'strokeWidth'], rect: ['w', 'h', 'rx', 'strokeWidth'], arc: ['r', 'width'], ticks: ['r', 'length', 'width', 'majorLength', 'majorWidth'],
  numerals: ['r', 'size'], hand: ['length', 'tail', 'width'], text: ['size', 'spacing'], image: ['w', 'h']
};
function storeScaleLayer(layer, base, factor) {
  const fields = FaceCanvas.LAYER_TYPES[layer.type].fields;
  for (const key of STORE_SIZE_KEYS[layer.type] || []) {
    const spec = fields.find(f => f[0] === key);
    if (!spec || typeof base[key] !== 'number') continue;
    const { min, max, step } = spec[2];
    const v = Math.min(max, Math.max(min, base[key] * factor));
    layer[key] = Math.round(v / step) * step;
    layer[key] = Number(layer[key].toFixed(2));
  }
}
function storeDrawHandles(svg) {
  const layer = storeLayer();
  const g = layer && svg.querySelector(`[data-layer="${CSS.escape(layer.id)}"]`);
  if (!g || layer.hidden) return;
  let box;
  try { box = g.getBBox(); } catch { return; }
  if (!box || (!box.width && !box.height)) return;
  const NS = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };
  const pad = 1.2;
  const x1 = box.x - pad, y1 = box.y - pad, x2 = box.x + box.width + pad, y2 = box.y + box.height + pad;
  const overlay = make('g', { class: 'sc-handles' });
  const transform = g.getAttribute('transform');
  if (transform) overlay.setAttribute('transform', transform);
  overlay.appendChild(make('rect', { class: 'sc-box', x: x1, y: y1, width: x2 - x1, height: y2 - y1, rx: 1 }));
  const midX = (x1 + x2) / 2;
  overlay.appendChild(make('line', { class: 'sc-box-stem', x1: midX, y1, x2: midX, y2: y1 - 5 }));
  overlay.appendChild(make('circle', { class: 'sc-handle sc-handle-turn', 'data-handle': 'turn', cx: midX, cy: y1 - 5, r: 1.9 }));
  overlay.appendChild(make('rect', { class: 'sc-handle sc-handle-size', 'data-handle': 'size', x: x2 - 1.8, y: y2 - 1.8, width: 3.6, height: 3.6, rx: 0.6 }));
  svg.appendChild(overlay);
}

const STORE_LAYER_ICONS = { circle: '●', rect: '▬', arc: '◠', ticks: '┊', numerals: '12', hand: '╱', text: 'Aa', image: '▣' };

function storeRenderLayerList() {
  const host = storeEl('sc-layers');
  if (!host || !studioStore.draft) return;
  host.textContent = '';
  const add = storeNode('div', { class: 'sc-add', role: 'group', 'aria-label': 'Add a layer' });
  for (const type of Object.keys(FaceCanvas.LAYER_TYPES)) {
    add.appendChild(storeNode('button', {
      type: 'button', class: 'sc-add-btn', title: `Add ${FaceCanvas.LAYER_TYPES[type].label.toLowerCase()}`,
      onclick: () => storeAddLayer(type)
    }, [storeNode('span', { class: 'sc-add-icon', 'aria-hidden': 'true', text: STORE_LAYER_ICONS[type] }), storeNode('span', { text: FaceCanvas.LAYER_TYPES[type].label })]));
  }
  host.append(storeNode('h3', { class: 'cs-heading', text: 'Layers' }), add);
  const list = storeNode('ol', { class: 'sc-layer-list', 'aria-label': 'Layers, top drawn last' });
  const face = studioStore.draft;
  list.appendChild(storeNode('li', { class: `sc-layer-row${studioStore.selected === '' ? ' is-selected' : ''}` }, [
    storeNode('button', { type: 'button', class: 'sc-layer-name', text: 'Face settings and background', onclick: () => { studioStore.selected = ''; storeTouch(true); } })
  ]));
  face.layers.forEach((layer, index) => {
    const label = layer.label || storeLayerSummary(layer);
    const row = storeNode('li', { class: `sc-layer-row${layer.id === studioStore.selected ? ' is-selected' : ''}${layer.hidden ? ' is-hidden' : ''}` }, [
      storeNode('button', { type: 'button', class: 'sc-layer-name', 'aria-current': layer.id === studioStore.selected ? 'true' : null, onclick: () => { studioStore.selected = layer.id; storeTouch(true); } }, [
        storeNode('span', { class: 'sc-layer-icon', 'aria-hidden': 'true', text: STORE_LAYER_ICONS[layer.type] }), storeNode('span', { text: label })
      ]),
      storeNode('button', { type: 'button', class: 'sc-mini', title: layer.hidden ? 'Show' : 'Hide', 'aria-label': `${layer.hidden ? 'Show' : 'Hide'} ${label}`, text: layer.hidden ? '◌' : '◉', onclick: () => { layer.hidden = !layer.hidden || undefined; if (!layer.hidden) delete layer.hidden; storeTouch(false); } }),
      storeNode('button', { type: 'button', class: 'sc-mini', title: 'Move up (drawn later)', 'aria-label': `Move ${label} up`, text: '↑', disabled: index === face.layers.length - 1, onclick: () => storeMoveLayer(index, 1) }),
      storeNode('button', { type: 'button', class: 'sc-mini', title: 'Move down (drawn earlier)', 'aria-label': `Move ${label} down`, text: '↓', disabled: index === 0, onclick: () => storeMoveLayer(index, -1) }),
      storeNode('button', { type: 'button', class: 'sc-mini', title: 'Duplicate', 'aria-label': `Duplicate ${label}`, text: '⧉', onclick: () => storeDuplicateLayer(index) }),
      storeNode('button', { type: 'button', class: 'sc-mini sc-danger', title: 'Delete', 'aria-label': `Delete ${label}`, text: '✕', onclick: () => storeDeleteLayer(index) })
    ]);
    list.appendChild(row);
  });
  host.appendChild(list);
  host.appendChild(storeNode('p', { class: 'set-hint', text: `${face.layers.length} of ${FaceCanvas.MAX_LAYERS} layers. Later layers draw on top.` }));
}

function storeLayerSummary(layer) {
  if (layer.type === 'text') return `Text: ${layer.text}`;
  if (layer.type === 'hand') return `${layer.hand[0].toUpperCase()}${layer.hand.slice(1)} hand`;
  if (layer.type === 'arc' && layer.bind !== 'none') return `Arc: ${FaceCanvas.BIND_LABELS[layer.bind]}`;
  return FaceCanvas.LAYER_TYPES[layer.type].label;
}

function storeNewLayerId(type) {
  const taken = new Set(studioStore.draft.layers.map(l => l.id));
  let i = 1;
  while (taken.has(`${type}-${i}`)) i++;
  return `${type}-${i}`;
}
function storeAddLayer(type) {
  const face = studioStore.draft;
  if (face.layers.length >= FaceCanvas.MAX_LAYERS) { storeStatus(`A face holds at most ${FaceCanvas.MAX_LAYERS} layers.`); return; }
  if (type === 'image') { void storeAddPicture(); return; }
  const layer = FaceCanvas.defaultLayer(type);
  layer.id = storeNewLayerId(type);
  if (type === 'text' && face.for === 'timer') layer.text = '{left}';
  if (type === 'arc' && face.for === 'timer') layer.bind = 'left';
  face.layers.push(layer);
  studioStore.selected = layer.id;
  storeTouch(true);
}
async function storeAddPicture(replaceLayer) {
  const s = storeApi();
  if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
  const face = studioStore.draft;
  if (!replaceLayer && Object.keys(face.images).length >= FaceCanvas.MAX_IMAGES) { storeStatus(`A face holds at most ${FaceCanvas.MAX_IMAGES} pictures.`); return; }
  const result = await s.pickPicture();
  if (!result || result.cancelled) return;
  if (!result.ok) { storeStatus(storeError(result)); return; }
  let id = 1;
  while (face.images[`pic-${id}`]) id++;
  const picId = `pic-${id}`;
  face.images[picId] = result.dataUrl;
  if (replaceLayer) {
    replaceLayer.image = picId;
  } else {
    const layer = FaceCanvas.defaultLayer('image');
    layer.id = storeNewLayerId('image');
    layer.image = picId;
    face.layers.push(layer);
    studioStore.selected = layer.id;
  }
  storeStatus('Picture added. It is stored inside the face, so it travels with it when you share.');
  storeTouch(true);
}
function storeMoveLayer(index, delta) {
  const layers = studioStore.draft.layers;
  const to = index + delta;
  if (to < 0 || to >= layers.length) return;
  [layers[index], layers[to]] = [layers[to], layers[index]];
  storeTouch(false);
}
function storeDuplicateLayer(index) {
  const face = studioStore.draft;
  if (face.layers.length >= FaceCanvas.MAX_LAYERS) return;
  const copy = storeClone(face.layers[index]);
  copy.id = storeNewLayerId(copy.type);
  copy.x = Math.min(150, copy.x + 3);
  copy.y = Math.min(150, copy.y + 3);
  face.layers.splice(index + 1, 0, copy);
  studioStore.selected = copy.id;
  storeTouch(true);
}
function storeDeleteLayer(index) {
  const [removed] = studioStore.draft.layers.splice(index, 1);
  if (removed && removed.id === studioStore.selected) studioStore.selected = '';
  storeTouch(true);
}

// -- inspector ----------------------------------------------------------------
const STORE_FIELD_LABELS = {
  x: 'Across', y: 'Down', rotate: 'Turn', opacity: 'Opacity', r: 'Radius', fill: 'Fill', stroke: 'Outline', strokeWidth: 'Outline width',
  w: 'Width', h: 'Height', rx: 'Corner round', width: 'Thickness', start: 'Starts at (degrees)', sweep: 'Length (degrees)', color: 'Colour',
  track: 'Track colour', cap: 'Ends', bind: 'Fills with', count: 'Marks', length: 'Length', major: 'Big marks', majorLength: 'Big mark length',
  majorWidth: 'Big mark width', majorColor: 'Big mark colour', set: 'Numbers', font: 'Font', size: 'Size', weight: 'Weight', upright: 'Keep numbers upright',
  hand: 'Shows', shape: 'Shape', tail: 'Tail', motion: 'Motion', text: 'Text', align: 'Anchor', spacing: 'Letter spacing', upper: 'Capital letters', image: 'Picture', fit: 'Fit', turn: 'Turns with', px: 'Turns around, across', py: 'Turns around, down'
};
const STORE_ENUM_LABELS = {
  round: 'Round', butt: 'Flat', hours: 'Every hour', quarters: 'Quarters only', none: 'None', arabic: '1 to 12', roman: 'I to XII',
  'roman-quarters': 'XII, III, VI, IX', '24h': '1 to 24', hour: 'Hours', minute: 'Minutes', second: 'Seconds', taper: 'Taper', line: 'Line', sword: 'Sword',
  dauphine: 'Dauphine', lollipop: 'Lollipop', arrow: 'Arrow', tick: 'One tick a second', sweep: 'Smooth sweep', middle: 'Centre', start: 'Left', end: 'Right',
  contain: 'Fit inside', cover: 'Fill the box', 300: 'Light', 400: 'Regular', 600: 'Semibold', 800: 'Heavy', 60: '60', 12: '12', 24: '24', 4: '4'
};

function storeFieldId(key) { return `sc-f-${key}`; }

function storeColorInput(id, value, fallback, onChange, allowNone) {
  const wrap = storeNode('div', { class: 'sc-color' });
  const input = storeNode('input', { type: 'color', id, value: value || fallback || '#ffffff' });
  input.addEventListener('input', () => onChange(input.value.toLowerCase()));
  wrap.appendChild(input);
  if (allowNone) {
    const none = storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', text: value ? 'None' : 'Add', onclick: () => onChange(value ? '' : (fallback || '#ffffff'), true) });
    wrap.appendChild(none);
  }
  return wrap;
}

// paint: '' | '#rrggbb' | { type, angle, stops }
function storePaintEditor(id, paint, onChange) {
  const wrap = storeNode('div', { class: 'sc-paint' });
  const kind = !paint ? 'none' : typeof paint === 'string' ? 'solid' : paint.type;
  const select = storeNode('select', { id, 'aria-label': 'Paint' }, [['none', 'None'], ['solid', 'Solid colour'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient']].map(([v, t]) => storeNode('option', { value: v, text: t, selected: v === kind })));
  select.addEventListener('change', () => {
    const first = typeof paint === 'string' && paint ? paint : (paint && paint.stops ? paint.stops[0].color : '#9b93d6');
    if (select.value === 'none') onChange('', true);
    else if (select.value === 'solid') onChange(first, true);
    else onChange({ type: select.value, angle: paint && paint.angle !== undefined ? paint.angle : 135, stops: paint && paint.stops ? paint.stops : [{ at: 0, color: first }, { at: 1, color: '#64fff0' }] }, true);
  });
  wrap.appendChild(select);
  if (kind === 'solid') wrap.appendChild(storeColorInput(`${id}-c`, paint, '#9b93d6', v => onChange(v)));
  if (kind === 'linear' || kind === 'radial') {
    const g = storeClone(paint);
    const stops = storeNode('div', { class: 'sc-stops' });
    g.stops.forEach((stop, i) => {
      const at = storeNode('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(stop.at * 100), 'aria-label': `Stop ${i + 1} position` });
      at.addEventListener('input', () => { g.stops[i].at = Number(at.value) / 100; onChange(storeClone(g)); });
      const remove = g.stops.length > 2 ? storeNode('button', { type: 'button', class: 'sc-mini', text: '✕', 'aria-label': `Remove colour ${i + 1}`, onclick: () => { g.stops.splice(i, 1); onChange(storeClone(g), true); } }) : null;
      stops.appendChild(storeNode('div', { class: 'sc-stop' }, [storeColorInput(`${id}-s${i}`, stop.color, '#ffffff', v => { g.stops[i].color = v; onChange(storeClone(g)); }), at, remove]));
    });
    if (g.stops.length < 4) stops.appendChild(storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Add colour', onclick: () => { g.stops.push({ at: 0.5, color: '#ffffff' }); onChange(storeClone(g), true); } }));
    wrap.appendChild(stops);
    if (kind === 'linear') {
      const angle = storeNode('input', { type: 'range', min: 0, max: 360, step: 5, value: g.angle, 'aria-label': 'Gradient direction' });
      angle.addEventListener('input', () => { g.angle = Number(angle.value); onChange(storeClone(g)); });
      wrap.append(storeNode('span', { class: 'sc-sub', text: 'Direction' }), angle);
    }
  }
  return wrap;
}

function storeFieldControl(target, key, kind, opts, onDone) {
  const id = storeFieldId(key);
  const value = target[key];
  const set = (v, rebuild) => { target[key] = v; onDone(rebuild); };
  if (kind === 'num') {
    const row = storeNode('div', { class: 'sc-num' });
    const range = storeNode('input', { type: 'range', id, min: opts.min, max: opts.max, step: opts.step, value });
    const box = storeNode('input', { type: 'number', min: opts.min, max: opts.max, step: opts.step, value, 'aria-label': `${STORE_FIELD_LABELS[key] || key} value` });
    range.addEventListener('input', () => { box.value = range.value; set(Number(range.value)); });
    box.addEventListener('change', () => { const v = Number(box.value); if (Number.isFinite(v)) { range.value = String(v); set(v); } });
    row.append(range, box);
    return row;
  }
  if (kind === 'enum' || kind === 'font') {
    const values = kind === 'font' ? FaceCanvas.FONT_KEYS : opts.values;
    const select = storeNode('select', { id }, values.map(v => storeNode('option', {
      value: v, selected: v === value,
      text: kind === 'font' ? FaceCanvas.FONT_LABELS[v] : (key === 'bind' ? FaceCanvas.BIND_LABELS[v] : (STORE_ENUM_LABELS[v] || v))
    })));
    if (kind === 'font') select.style.fontFamily = FaceCanvas.FONTS[value];
    select.addEventListener('change', () => set(select.value, kind === 'font'));
    return select;
  }
  if (kind === 'color') return storeColorInput(id, value, opts.def || '#ffffff', (v, rebuild) => set(v, rebuild), true);
  if (kind === 'paint') return storePaintEditor(id, value, (v, rebuild) => set(v, rebuild));
  if (kind === 'bool') {
    const box = storeNode('input', { type: 'checkbox', id, checked: Boolean(value) });
    box.addEventListener('change', () => set(box.checked));
    return box;
  }
  if (kind === 'text') {
    const wrap = storeNode('div', { class: 'sc-text' });
    const input = storeNode('input', { type: 'text', id, value, maxlength: opts.max, spellcheck: 'false' });
    input.addEventListener('input', () => set(input.value));
    const chips = storeNode('div', { class: 'sc-tokens', role: 'group', 'aria-label': 'Insert live data' });
    for (const [token, label] of Object.entries(FaceCanvas.TOKENS)) {
      chips.appendChild(storeNode('button', {
        type: 'button', class: 'sc-token', title: label, text: token,
        onclick: () => {
          const pos = input.selectionStart ?? input.value.length;
          input.value = `${input.value.slice(0, pos)}${token}${input.value.slice(input.selectionEnd ?? pos)}`.slice(0, opts.max);
          set(input.value);
          input.focus();
        }
      }));
    }
    wrap.append(input, chips);
    return wrap;
  }
  if (kind === 'image') {
    return storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', id, text: 'Choose another picture', onclick: () => { void storeAddPicture(target); } });
  }
  return storeNode('span');
}

function storeRenderInspector() {
  const host = storeEl('sc-inspector');
  if (!host || !studioStore.draft) return;
  host.textContent = '';
  const face = studioStore.draft;
  const layer = storeLayer();
  const field = (label, control, forId) => storeNode('div', { class: 'sc-field' }, [storeNode('label', { for: forId, text: label }), control]);
  if (!layer) {
    host.appendChild(storeNode('h3', { class: 'cs-heading', text: 'Face' }));
    const author = storeNode('input', { type: 'text', id: 'sc-author', value: face.author, maxlength: 60, spellcheck: 'false', placeholder: 'Shown when you share' });
    author.addEventListener('input', () => { face.author = author.value; storeTouch(false); });
    const target = storeNode('select', { id: 'sc-for' }, [storeNode('option', { value: 'clock', text: 'Clock face (no timer running)', selected: face.for === 'clock' }), storeNode('option', { value: 'timer', text: 'Timer face (while a timer runs)', selected: face.for === 'timer' })]);
    target.addEventListener('change', () => { face.for = target.value; storeTouch(true); storeRenderPreviewTools(); storeRenderTitle(); storeRenderCustomActions(); });
    const license = storeNode('select', { id: 'sc-license' }, FaceCanvas.LICENSES.map(v => storeNode('option', { value: v, text: v || 'No licence', selected: v === face.license })));
    license.addEventListener('change', () => { face.license = license.value; storeTouch(false); });
    host.append(
      field('Shows as', target, 'sc-for'),
      field('Background', storePaintEditor('sc-bg', face.background, (v, rebuild) => { face.background = v; storeTouch(Boolean(rebuild)); }), 'sc-bg'),
      field('Made by', author, 'sc-author'),
      ...(face.remixOf ? [storeNode('p', { class: 'set-hint', text: `Remix of ${face.remixOf}. The credit travels with anything you share.` })] : []),
      field('Licence when shared', license, 'sc-license')
    );
    const dimOn = storeNode('input', { type: 'checkbox', id: 'sc-dim', checked: face.dim.enabled });
    dimOn.addEventListener('change', () => { face.dim.enabled = dimOn.checked; storeTouch(false); });
    const after = storeNode('input', { type: 'time', id: 'sc-dim-after', value: face.dim.after, step: 300 });
    after.addEventListener('change', () => { if (/^\d{2}:\d{2}$/.test(after.value)) { face.dim.after = after.value; storeTouch(false); } });
    const until = storeNode('input', { type: 'time', id: 'sc-dim-until', value: face.dim.until || '06:00', step: 300 });
    until.addEventListener('change', () => { if (/^\d{2}:\d{2}$/.test(until.value)) { face.dim.until = until.value; storeTouch(false); } });
    const level = storeNode('input', { type: 'range', id: 'sc-dim-level', min: 0.2, max: 1, step: 0.05, value: face.dim.level });
    level.addEventListener('input', () => { face.dim.level = Number(level.value); storeTouch(false); });
    for (const input of [after, until, level]) input.disabled = !face.dim.enabled;
    dimOn.addEventListener('change', () => { for (const input of [after, until, level]) input.disabled = !dimOn.checked; });
    const dimBox = storeNode('fieldset', { class: 'sc-dim' }, [
      storeNode('legend', { text: 'Night dim' }),
      storeNode('label', { class: 'checkbox-label' }, [dimOn, ' Dim this face at night']),
      storeNode('div', { class: 'sc-dim-times' }, [field('From', after, 'sc-dim-after'), field('Until', until, 'sc-dim-until')]),
      field('Brightness while dimmed', level, 'sc-dim-level'),
      storeNode('p', { class: 'set-hint', text: 'Only the face dims. Screen brightness and Windows settings stay as they are.' })
    ]);
    host.appendChild(dimBox);
    host.appendChild(storeNode('p', { class: 'set-hint', text: 'Tip: click any part of the face to select it. Drag to move, use the corner handle to resize, the round handle to turn. Ctrl+Z undoes.' }));
    return;
  }
  const spec = FaceCanvas.LAYER_TYPES[layer.type];
  host.appendChild(storeNode('h3', { class: 'cs-heading', text: spec.label }));
  const label = storeNode('input', { type: 'text', id: 'sc-layer-label', value: layer.label || '', maxlength: 30, placeholder: storeLayerSummary(layer) });
  label.addEventListener('input', () => { if (label.value.trim()) layer.label = label.value; else delete layer.label; storeTouch(false); });
  host.appendChild(field('Layer name', label, 'sc-layer-label'));
  const done = rebuild => storeTouch(Boolean(rebuild));
  for (const [key, kind, opts] of spec.fields) {
    if (key === 'motion' && layer.hand !== 'second') continue;
    if (layer.type === 'ticks' && key.startsWith('major') && key !== 'major' && layer.major === 'none') continue;
    host.appendChild(field(STORE_FIELD_LABELS[key] || key, storeFieldControl(layer, key, kind, opts, done), storeFieldId(key)));
    if (key === 'hand' || key === 'major') host.lastChild.querySelector('select')?.addEventListener('change', () => storeRenderInspector());
  }
  const common = storeNode('details', { class: 'sc-common', open: true }, [storeNode('summary', { text: 'Position, turn and opacity' })]);
  for (const [key, kind, opts] of FaceCanvas.COMMON) common.appendChild(field(STORE_FIELD_LABELS[key], storeFieldControl(layer, key, kind, opts, done), storeFieldId(key)));
  host.appendChild(common);
}

// -- drag to move -----------------------------------------------------------------
function storeSvgPoint(svg, event) {
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y };
}
function storeBindDrag(svg) {
  svg.addEventListener('pointerdown', event => {
    if (!studioStore.draft) return;
    const handle = event.target.closest && event.target.closest('[data-handle]');
    const current = storeLayer();
    if (handle && current) {
      // Resize or turn around the layer's own centre (x, y).
      const start = storeSvgPoint(svg, event);
      const dist = Math.hypot(start.x - current.x, start.y - current.y) || 1;
      studioStore.drag = { id: current.id, mode: handle.getAttribute('data-handle'), dist, base: storeClone(current),
        angle: Math.atan2(start.y - current.y, start.x - current.x) * 180 / Math.PI };
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    const g = event.target.closest && event.target.closest('[data-layer]');
    const id = g ? g.getAttribute('data-layer') : '';
    studioStore.selected = id || '';
    const layer = storeLayer();
    storeTouch(true);
    if (!layer) return;
    const start = storeSvgPoint(svg, event);
    studioStore.drag = { id: layer.id, mode: 'move', dx: layer.x - start.x, dy: layer.y - start.y };
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', event => {
    const drag = studioStore.drag;
    if (!drag) return;
    const layer = storeLayer();
    if (!layer || layer.id !== drag.id) return;
    const p = storeSvgPoint(svg, event);
    if (drag.mode === 'size') {
      const factor = Math.max(0.05, Math.hypot(p.x - layer.x, p.y - layer.y) / drag.dist);
      storeScaleLayer(layer, drag.base, factor);
    } else if (drag.mode === 'turn') {
      const angle = Math.atan2(p.y - layer.y, p.x - layer.x) * 180 / Math.PI;
      let turn = drag.base.rotate + angle - drag.angle;
      turn = ((turn + 540) % 360) - 180;
      layer.rotate = Math.round(turn / (event.shiftKey ? 15 : 1)) * (event.shiftKey ? 15 : 1);
    } else {
      const snap = event.shiftKey ? 5 : 0.5;
      layer.x = Math.round((p.x + drag.dx) / snap) * snap;
      layer.y = Math.round((p.y + drag.dy) / snap) * snap;
      // Snap to the centre lines: a face is mostly laid out around them.
      if (Math.abs(layer.x - 50) < 1.2) layer.x = 50;
      if (Math.abs(layer.y - 50) < 1.2) layer.y = 50;
    }
    storeDrawPreview();
  });
  const end = () => {
    if (!studioStore.drag) return;
    studioStore.drag = null;
    studioStore.history.at = 0; // a gesture is always its own undo step
    storeTouch(true);
    storeRenderPreviewTools();
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  // The mouse wheel over the preview resizes the selected layer.
  svg.addEventListener('wheel', event => {
    const layer = storeLayer();
    if (!layer) return;
    event.preventDefault();
    storeScaleLayer(layer, storeClone(layer), event.deltaY < 0 ? 1.05 : 1 / 1.05);
    storeTouch(true);
    storeRenderPreviewTools();
  }, { passive: false });
  svg.addEventListener('keydown', event => {
    const layer = storeLayer();
    if (!layer) return;
    const step = event.shiftKey ? 5 : 0.5;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key]) {
      layer.x += moves[event.key][0];
      layer.y += moves[event.key][1];
      event.preventDefault();
      storeTouch(true);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      storeDeleteLayer(studioStore.draft.layers.indexOf(layer));
      event.preventDefault();
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      storeScaleLayer(layer, storeClone(layer), event.key === '-' ? 1 / 1.05 : 1.05);
      storeTouch(true);
    } else if (event.key === 'Escape' && studioStore.selected) {
      studioStore.selected = '';
      storeTouch(true);
      event.stopPropagation();
    }
  });
}

// -- custom face actions ------------------------------------------------------------
function storeRenderCustomActions() {
  const host = storeEl('sc-actions');
  if (!host || !studioStore.draft) return;
  host.textContent = '';
  const face = studioStore.draft;
  if (studioStore.pending) {
    const name = studioStore.editingId ? face.name : 'This new face';
    host.append(
      storeNode('p', { class: 'sc-discard-text', role: 'alert', text: `${name} has changes that are not saved.` }),
      storeNode('button', { type: 'button', class: 'btn-secondary', id: 'sc-discard-keep', text: 'Keep editing', onclick: () => { studioStore.pending = null; storeRenderCustomActions(); } }),
      storeNode('button', { type: 'button', class: 'btn-secondary', id: 'sc-discard-save', text: 'Save, then continue', onclick: async () => {
        const next = studioStore.pending;
        studioStore.pending = null;
        const id = await storeSaveCustom(studioStore.editingId);
        if (id && next) next.action();
      } }),
      storeNode('button', { type: 'button', class: 'btn-secondary sc-danger', id: 'sc-discard-go', text: 'Discard changes', onclick: () => { const next = studioStore.pending; studioStore.pending = null; studioStore.baseline = storeDraftKey(); if (next) next.action(); } })
    );
    return;
  }
  const target = face.for;
  const inUseId = target === 'clock' ? studioStore.custom.clockId : studioStore.custom.timerId;
  const editing = studioStore.editingId;
  const dirty = storeDirty();
  const deleteArmed = studioStore.deleteArmed === editing && editing;
  host.append(...[
    storeNode('span', { class: 'sc-save-state', text: editing ? (dirty ? 'Unsaved changes' : 'Saved') : (dirty ? 'New face, not saved yet' : 'Not in My faces yet') }),
    editing ? storeNode('button', { type: 'button', class: deleteArmed ? 'btn-secondary sc-danger is-armed' : 'btn-secondary sc-danger', text: deleteArmed ? 'Press again to delete' : 'Delete', onclick: () => storeDeleteCustom(editing) }) : null,
    storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Share…', title: 'Sign it with your maker key and save a share file anyone can open', onclick: () => storePublish('custom', face, {}) }),
    storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Copy share', title: 'Copy a signed share to paste in a message', onclick: () => storePublish('custom', face, { copy: true }) }),
    editing ? storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Duplicate', title: 'Save a copy in My faces and edit the copy', onclick: () => storeDuplicateCustom() }) : null,
    storeNode('button', { type: 'button', class: 'btn-secondary', id: 'sc-save', text: editing ? 'Save' : 'Save to My faces', disabled: Boolean(editing) && !dirty, onclick: () => storeSaveCustom(editing) }),
    inUseId && inUseId === editing && !dirty
      ? storeNode('button', { type: 'button', class: 'btn-secondary', text: target === 'clock' ? 'Stop using (back to the standard clock)' : 'Stop using (back to the ring)', onclick: () => storeUseCustom(target, '') })
      : storeNode('button', { type: 'button', class: 'btn-primary', id: 'sc-use', text: target === 'clock' ? 'Save and use as my clock' : 'Save and use as my timer', onclick: () => storeUseCustom(target, null) })
  ].filter(Boolean));
}

async function storeDuplicateCustom() {
  const copy = storeClone(studioStore.draft);
  copy.name = `${copy.name} copy`.slice(0, 60);
  studioStore.draft = copy;
  const id = await storeSaveCustom('');
  if (id) storeStatus(`Saved ${copy.name}. You are editing the copy now.`);
}

async function storeSaveCustom(id) {
  const s = storeApi();
  if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return null; }
  const result = await s.customSave(studioStore.draft, id || undefined);
  if (!result || !result.ok) { storeStatus(storeError(result, 'Could not save this face.')); return null; }
  studioStore.custom = result.state;
  // Keep the undo history and the selection: saving is not a new start.
  const selected = studioStore.selected;
  studioStore.draft = FaceCanvas.validateFace(storeClone(result.face)).face;
  studioStore.editingId = result.id;
  studioStore.baseline = storeDraftKey();
  const h = studioStore.history;
  h.stack[h.index] = studioStore.baseline;
  studioStore.selected = storeLayer() ? selected : '';
  storeStatus(`Saved ${result.face.name} to My faces.`);
  storeRenderCustomPane();
  storeRefreshTimerPage();
  return result.id;
}
async function storeDeleteCustom(id) {
  const s = storeApi();
  if (!s) return;
  if (studioStore.deleteArmed !== id) {
    studioStore.deleteArmed = id;
    clearTimeout(studioStore.deleteTimer);
    studioStore.deleteTimer = setTimeout(() => { studioStore.deleteArmed = ''; storeRenderCustomActions(); }, 4000);
    storeRenderCustomActions();
    return;
  }
  studioStore.deleteArmed = '';
  clearTimeout(studioStore.deleteTimer);
  const result = await s.customDelete(id);
  if (result && result.ok) {
    studioStore.custom = result.state;
    storeSetDraft(studioStore.draft, '');
    storeStatus('Deleted from My faces. It stays open here, so you can still save it again.');
    storeRenderCustomPane();
    storeRefreshTimerPage();
  }
}
async function storeUseCustom(target, id) {
  const s = storeApi();
  if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
  let useId = id;
  if (useId === null) {
    useId = studioStore.editingId;
    if (!useId || storeDirty()) useId = await storeSaveCustom(storeDirty() ? studioStore.editingId : '');
    if (!useId) return;
  }
  const result = await s.customUse(target, useId);
  if (!result || !result.ok) { storeStatus(storeError(result, 'Could not use this face.')); return; }
  studioStore.custom = result.state;
  storeStatus(useId
    ? (target === 'clock' ? 'This is now your clock while no timer runs.' : 'This now shows while a timer runs.')
    : (target === 'clock' ? 'Back to the classic clock.' : 'Back to the countdown ring.'));
  storeRenderLibrary();
  storeRenderCustomActions();
  storeRefreshTimerPage();
}

async function storePublish(kind, item, options) {
  const s = storeApi();
  if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
  const maker = await s.maker();
  if (!maker.exists && Date.now() - studioStore.publishArmed > 8000) {
    studioStore.publishArmed = Date.now();
    storeStatus('Sharing signs your work with a maker key made on this PC. People who open it see the key\'s short fingerprint, so they know it is yours. Press again to make the key and share.');
    return;
  }
  studioStore.publishArmed = 0;
  const result = await s.publish(kind, item, { copy: Boolean(options.copy), name: item.author || '' });
  if (!result || result.cancelled) return;
  if (!result.ok) { storeStatus(storeError(result, 'Could not publish.')); return; }
  studioStore.maker = { exists: true, fingerprint: result.fingerprint };
  storeStatus(result.copied
    ? `Signed and copied (maker ${result.fingerprint}). Paste it anywhere; people open it in Store → Paste.`
    : `Signed and saved (maker ${result.fingerprint}). To list it in the community store, open a pull request adding the file to store/items/ on GitHub.`);
}

// ============================================================================
// Timer presets
// ============================================================================
function storeRenderPresetPane() {
  const pane = storeEl('studio-pane-presets');
  if (!pane) return;
  if (!studioStore.preset) studioStore.preset = storeClone(PRESET_STARTERS[0]);
  pane.textContent = '';
  const p = studioStore.preset;
  const left = storeNode('div', { class: 'sp-start' }, [storeNode('h3', { class: 'cs-heading', text: 'Start from' })]);
  for (const starter of PRESET_STARTERS) {
    left.appendChild(storeNode('button', { type: 'button', class: 'sp-starter', style: `--sp-color:${starter.color}`, onclick: () => { studioStore.preset = storeClone(starter); storeRenderPresetPane(); } }, [
      storeNode('span', { class: 'sp-icon', text: starter.icon }), storeNode('span', { text: starter.name })
    ]));
  }
  const modes = (typeof state !== 'undefined' && Array.isArray(state.profiles) ? state.profiles : []).filter(m => m && m.kind !== 'family');
  if (modes.length) {
    const select = storeNode('select', { id: 'sp-from-mode', 'aria-label': 'Start from one of my Modes' }, [storeNode('option', { value: '', text: 'One of my Modes…' })].concat(modes.map(m => storeNode('option', { value: m.id, text: m.name }))));
    select.addEventListener('change', async () => {
      const s = storeApi();
      if (!s || !select.value) return;
      const r = await s.presetFromMode(select.value);
      if (r && r.ok) { studioStore.preset = r.preset; storeRenderPresetPane(); }
    });
    left.appendChild(select);
  }

  const card = storeNode('div', { class: 'sp-card', style: `--sp-color:${p.color}` }, [
    storeNode('div', { class: 'sp-card-icon', text: p.icon || '◷' }),
    storeNode('div', { class: 'sp-card-name', text: p.name }),
    storeNode('div', { class: 'sp-card-length', text: p.length.mode === 'clock' ? `Until ${p.length.at}` : storeMinutesLabel(p.length.minutes * 60) }),
    storeNode('div', { class: `sp-card-ending${['shutdown', 'restart', 'hibernate', 'logout'].includes(p.ending) ? ' is-strong' : ''}`, text: `Then: ${(PRESET_ENDINGS.find(e => e[0] === p.ending) || PRESET_ENDINGS[0])[1]}` }),
    storeNode('div', { class: 'sp-card-meta', text: [p.ring ? `${(PRESET_RINGS.find(r => r[0] === p.ring) || [])[1]} ring` : '', p.sound ? (PRESET_SOUNDS.find(r => r[0] === p.sound) || [])[1] : '', p.warningMinutes ? `${p.warningMinutes} min warning` : ''].filter(Boolean).join(' · ') }),
    p.description ? storeNode('p', { class: 'sp-card-desc', text: p.description }) : null
  ]);

  const form = storeNode('div', { class: 'sp-form' });
  const field = (label, control, id) => storeNode('div', { class: 'sc-field' }, [storeNode('label', { for: id, text: label }), control]);
  const text = (id, key, max, placeholder) => {
    const input = storeNode('input', { type: 'text', id, value: p[key] || '', maxlength: max, placeholder });
    input.addEventListener('change', () => { p[key] = input.value; storeRenderPresetPane(); });
    return input;
  };
  const select = (id, options, value, onChange) => {
    const el = storeNode('select', { id }, options.map(([v, t]) => storeNode('option', { value: v, text: t, selected: v === value })));
    el.addEventListener('change', () => { onChange(el.value); storeRenderPresetPane(); });
    return el;
  };
  const minutes = storeNode('input', { type: 'number', id: 'sp-minutes', min: 1, max: 1440, value: p.length.minutes });
  minutes.addEventListener('change', () => { p.length.minutes = Math.max(1, Math.min(1440, Math.round(Number(minutes.value) || 30))); storeRenderPresetPane(); });
  const at = storeNode('input', { type: 'time', id: 'sp-at', value: p.length.at, step: 300 });
  at.addEventListener('change', () => { if (/^\d{2}:\d{2}$/.test(at.value)) { p.length.at = at.value; storeRenderPresetPane(); } });
  const warning = storeNode('input', { type: 'number', id: 'sp-warning', min: 0, max: 15, value: p.warningMinutes });
  warning.addEventListener('change', () => { p.warningMinutes = Math.max(0, Math.min(15, Math.round(Number(warning.value) || 0))); storeRenderPresetPane(); });
  const colors = storeNode('div', { class: 'sp-colors', role: 'radiogroup', 'aria-label': 'Colour' }, PRESET_COLORS.map(([c, name]) => storeNode('button', {
    type: 'button', class: 'sp-swatch', role: 'radio', 'aria-checked': c === p.color ? 'true' : 'false', 'aria-label': name, style: `--sp-color:${c}`,
    onclick: () => { p.color = c; storeRenderPresetPane(); }
  })));
  form.append(
    field('Name', text('sp-name', 'name', 60), 'sp-name'),
    field('Icon (an emoji or a letter)', text('sp-icon', 'icon', 8, '🌙'), 'sp-icon'),
    storeNode('div', { class: 'sc-field' }, [storeNode('span', { class: 'sc-sub', text: 'Colour' }), colors]),
    field('Length', select('sp-mode', [['duration', 'A set time'], ['clock', 'Until a clock time']], p.length.mode, v => { p.length.mode = v; }), 'sp-mode'),
    p.length.mode === 'clock' ? field('Ends at', at, 'sp-at') : field('Minutes', minutes, 'sp-minutes'),
    field('When it ends', select('sp-ending', PRESET_ENDINGS, p.ending, v => { p.ending = v; }), 'sp-ending'),
    field('Warning before the end (minutes)', warning, 'sp-warning'),
    field('Ring look', select('sp-ring', PRESET_RINGS, p.ring, v => { p.ring = v; }), 'sp-ring'),
    field('Sound while it runs', select('sp-sound', PRESET_SOUNDS, p.sound, v => { p.sound = v; }), 'sp-sound'),
    field('Description', text('sp-desc', 'description', 140, 'Shown in the store'), 'sp-desc'),
    field('Made by', text('sp-author', 'author', 60, 'Shown when you share'), 'sp-author'),
    storeNode('p', { class: 'set-hint', text: 'Saved Modes never start on their own and never use Force close. Test Mode still applies.' })
  );

  // A set: this preset plus one clock face and one timer face that go together.
  const mine = studioStore.custom.items || [];
  const clockOpts = [['', 'No clock face']].concat(mine.filter(e => e.face.for === 'clock').map(e => [e.id, e.face.name]));
  const timerOpts = [['', 'No timer face']].concat(mine.filter(e => e.face.for === 'timer').map(e => [e.id, e.face.name]));
  const setClock = storeNode('select', { id: 'sp-set-clock' }, clockOpts.map(([v, t]) => storeNode('option', { value: v, text: t })));
  const setTimer = storeNode('select', { id: 'sp-set-timer' }, timerOpts.map(([v, t]) => storeNode('option', { value: v, text: t })));
  const looks = typeof lookStudio !== 'undefined' ? lookStudio.items : [];
  const lookOpts = [['', 'No light look']].concat(looks.map(e => [e.id, e.look.name]));
  const setLook = storeNode('select', { id: 'sp-set-look' }, lookOpts.map(([v, t]) => storeNode('option', { value: v, text: t })));
  const buildSet = () => {
    const item = { lightsOutSet: 1, name: p.name, author: p.author || '', license: p.license || 'CC0', preset: p };
    const clock = mine.find(e => e.id === setClock.value);
    const timer = mine.find(e => e.id === setTimer.value);
    if (clock) item.clock = clock.face;
    if (timer) item.timer = timer.face;
    const look = looks.find(e => e.id === setLook.value);
    if (look) item.light = look.look;
    return item;
  };
  const setBox = storeNode('details', { class: 'sp-set' }, [
    storeNode('summary', { text: 'Make a set (this timer + faces + a light look)' }),
    storeNode('p', { class: 'set-hint', text: 'A set shares a clock face, a timer face, a light look and this timer setup together, like a whole "Movie night". Save faces and looks first.' }),
    field('Clock face', setClock, 'sp-set-clock'),
    field('Timer face', setTimer, 'sp-set-timer'),
    field('Light look', setLook, 'sp-set-look'),
    storeNode('div', { class: 'sp-set-actions' }, [
      storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Publish set…', onclick: () => storePublish('set', buildSet(), {}) }),
      storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Copy set', onclick: () => storePublish('set', buildSet(), { copy: true }) })
    ])
  ]);

  const actions = storeNode('div', { class: 'sc-actions' }, [
    storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Publish…', onclick: () => storePublish('mode', { ...p, license: p.license || 'CC0' }, {}) }),
    storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Copy share', onclick: () => storePublish('mode', { ...p, license: p.license || 'CC0' }, { copy: true }) }),
    storeNode('button', { type: 'button', class: 'btn-primary', text: 'Save as Mode', onclick: () => storeSavePresetAsMode(p) })
  ]);
  pane.append(left, storeNode('div', { class: 'sp-middle' }, [card, setBox]), form, actions);
}

async function storeSavePresetAsMode(preset) {
  const s = storeApi();
  if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
  const result = await s.saveMode(preset);
  if (!result || !result.ok) { storeStatus(storeError(result, 'Could not save the Mode.')); return; }
  storeStatus(`Saved as the Mode "${result.name}". Find it in My Modes; it starts only when you press Start.`);
  if (typeof loadProfiles === 'function') void loadProfiles();
}

// ============================================================================
// Store
// ============================================================================
async function storeLoadCatalog() {
  const pane = storeEl('studio-pane-store');
  if (!pane) return;
  const s = storeApi();
  if (s) {
    try { studioStore.catalog = await s.catalogGet(); } catch { studioStore.catalog = null; }
    try { studioStore.maker = await s.maker(); } catch { /* optional */ }
  }
  storeRenderStore();
}

function storeItemName(entry) {
  return (entry.item && entry.item.name) || 'Untitled';
}
function storeItemKindLabel(entry) {
  if (entry.kind === 'custom') return entry.item.for === 'timer' ? 'Timer face' : 'Clock face';
  return STORE_KIND_LABELS[entry.kind] || entry.kind;
}
function storeItemFilterKey(entry) {
  if (entry.kind === 'custom') return entry.item.for === 'timer' ? 'timer-faces' : 'clock-faces';
  if (entry.kind === 'face') return 'clock-faces';
  if (entry.kind === 'mode') return 'presets';
  if (entry.kind === 'light') return 'looks';
  return 'sets';
}
function storeSignerLine(entry) {
  if (entry.source === 'built-in') return 'Built into Lights Out';
  if (!entry.signed) return 'Unsigned: no maker signature';
  const name = entry.signer.name ? `${entry.signer.name} · ` : '';
  return `Signed by ${name}${entry.signer.fingerprint}`;
}
function storePreviewFor(entry, size) {
  const wrap = storeNode('div', { class: 'st-preview' });
  if (entry.kind === 'custom') wrap.appendChild(storeThumb(entry.item, size));
  else if (entry.kind === 'face') wrap.appendChild(storeThumb(storeClassicAsCustom(entry.item), size));
  else if (entry.kind === 'set') {
    if (entry.item.clock) wrap.appendChild(storeThumb(entry.item.clock, size * (size > 160 ? 0.62 : 0.48)));
    if (entry.item.timer) wrap.appendChild(storeThumb(entry.item.timer, size * (size > 160 ? 0.62 : 0.48)));
    if (entry.item.preset) wrap.appendChild(storeNode('div', { class: 'st-preset-chip', style: `--sp-color:${entry.item.preset.color}`, text: entry.item.preset.icon || '◷' }));
    if (entry.item.light && typeof lookDots === 'function') wrap.appendChild(lookDots(entry.item.light));
  } else if (entry.kind === 'light' && typeof lookDots === 'function') {
    const big = storeNode('div', { class: 'st-look' }, [lookDots(entry.item)]);
    big.style.setProperty('--st-size', `${Math.round(size * 0.9)}px`);
    wrap.appendChild(big);
  } else if (entry.kind === 'mode') {
    wrap.appendChild(storeNode('div', { class: 'st-preset-big', style: `--sp-color:${entry.item.color}` }, [
      storeNode('span', { class: 'sp-icon', text: entry.item.icon || '◷' }),
      storeNode('span', { text: entry.item.length.mode === 'clock' ? `until ${entry.item.length.at}` : storeMinutesLabel(entry.item.length.minutes * 60) })
    ]));
  }
  return wrap;
}
function storeEndingWarning(entry) {
  const preset = entry.kind === 'mode' ? entry.item : entry.kind === 'set' ? entry.item.preset : null;
  if (!preset) return null;
  const label = (PRESET_ENDINGS.find(e => e[0] === preset.ending) || PRESET_ENDINGS[0])[1];
  const strong = ['shutdown', 'restart', 'hibernate', 'logout'].includes(preset.ending);
  return storeNode('p', { class: `st-ending${strong ? ' is-strong' : ''}`, text: `When it ends: ${label}. Installing adds a Mode; it never starts on its own.` });
}

function storeRenderStore() {
  const pane = storeEl('studio-pane-store');
  if (!pane) return;
  pane.textContent = '';
  const cat = studioStore.catalog;
  const filters = [['all', 'All'], ['clock-faces', 'Clock faces'], ['timer-faces', 'Timer faces'], ['looks', 'Light looks'], ['presets', 'Timer setups'], ['sets', 'Sets']];
  const search = storeNode('input', { type: 'search', id: 'st-search', placeholder: 'Search', value: studioStore.query, 'aria-label': 'Search the store' });
  search.addEventListener('input', () => { studioStore.query = search.value; storeRenderGrid(); });
  const bar = storeNode('div', { class: 'st-bar' }, [
    storeNode('div', { class: 'st-filters', role: 'tablist', 'aria-label': 'Show' }, filters.map(([key, label]) => storeNode('button', {
      type: 'button', role: 'tab', class: 'st-filter', 'aria-selected': studioStore.filter === key ? 'true' : 'false', text: label,
      onclick: () => { studioStore.filter = key; storeRenderStore(); }
    }))),
    search,
    storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Open file', onclick: () => { void storeOpenShareFile(); } }),
    storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Paste', onclick: () => { const box = storeEl('st-paste'); if (box) { box.hidden = !box.hidden; box.querySelector('textarea')?.focus(); } } }),
    storeNode('button', { type: 'button', class: 'btn-primary btn-sm', id: 'st-refresh', text: 'Check for new items', onclick: () => { void storeRefreshCatalog(); } })
  ]);
  const pasteText = storeNode('textarea', { rows: 3, 'aria-label': 'Paste a shared face, timer preset or set', spellcheck: 'false' });
  const paste = storeNode('div', { class: 'st-paste', id: 'st-paste', hidden: true }, [
    pasteText,
    storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Open pasted share', onclick: async () => {
      const s = storeApi();
      if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
      const r = await s.shareParse(pasteText.value.trim());
      storeShowOpened(r, JSON.parse(storeSafeJson(pasteText.value)));
    } })
  ]);
  const about = storeNode('details', { class: 'st-about' }, [
    storeNode('summary', { text: 'How the store works' }),
    storeNode('p', { text: 'Everything here is free. Items come from the catalog built into Lights Out and, after you press Check for new items, from the online catalog below. Lights Out only goes online when you press that button.' }),
    storeNode('p', { text: 'Each shared item is signed by its maker. The short code after "Signed by" is the maker\'s key fingerprint: the same code always means the same maker. An item changed after signing is refused.' }),
    storeNode('p', { text: studioStore.maker && studioStore.maker.exists ? `Your maker fingerprint: ${studioStore.maker.fingerprint}` : 'You get a maker key the first time you publish.' }),
    storeNode('div', { class: 'sc-field' }, [
      storeNode('label', { for: 'st-url', text: 'Online catalog address' }),
      storeNode('div', { class: 'st-url-row' }, [
        storeNode('input', { type: 'url', id: 'st-url', value: cat ? cat.catalogUrl : '', spellcheck: 'false' }),
        storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Save', onclick: async () => {
          const s = storeApi();
          if (!s) return;
          const r = await s.catalogSetUrl(storeEl('st-url').value.trim());
          storeStatus(r && r.ok ? 'Catalog address saved. Press Check for new items to load it.' : storeError(r));
          if (r && r.ok) void storeLoadCatalog();
        } }),
        storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Default', onclick: async () => { const s = storeApi(); if (s) { await s.catalogSetUrl(''); void storeLoadCatalog(); } } })
      ])
    ]),
    storeNode('p', { class: 'set-hint', text: 'Anyone can host a catalog: it is one JSON file. See docs/STORE_V1.md.' })
  ]);
  pane.append(bar, paste, storeNode('div', { class: 'st-grid', id: 'st-grid', role: 'list' }), storeNode('div', { class: 'st-detail', id: 'st-detail', hidden: true }), about);
  if (cat && cat.fetchedAt) pane.insertBefore(storeNode('p', { class: 'set-hint st-fetched', text: `Online catalog ${cat.remoteName ? `"${cat.remoteName}" ` : ''}checked ${new Date(cat.fetchedAt).toLocaleString()}.` }), pane.children[2]);
  storeRenderGrid();
}

function storeSafeJson(text) {
  try { JSON.parse(text); return text; } catch { return 'null'; }
}

function storeFilteredItems() {
  const cat = studioStore.catalog;
  const items = cat && Array.isArray(cat.items) ? cat.items : storeFallbackItems();
  const q = studioStore.query.trim().toLowerCase();
  return items.filter(entry => (studioStore.filter === 'all' || storeItemFilterKey(entry) === studioStore.filter)
    && (!q || `${storeItemName(entry)} ${entry.item.author || ''} ${entry.item.description || ''} ${storeItemKindLabel(entry)}`.toLowerCase().includes(q)));
}

// Browser preview (no main process): the starters, so the layout can be checked.
function storeFallbackItems() {
  return FaceCanvas.STARTERS.map(s => ({ kind: 'custom', item: s.face, signed: false, source: 'built-in', share: s.face, installed: false }))
    .concat(PRESET_STARTERS.map(p => ({ kind: 'mode', item: p, signed: false, source: 'built-in', share: p, installed: false })));
}

function storeRenderGrid() {
  const grid = storeEl('st-grid');
  if (!grid) return;
  grid.textContent = '';
  const items = storeFilteredItems();
  if (!items.length) grid.appendChild(storeNode('p', { class: 'set-hint', text: 'Nothing here yet.' }));
  for (const entry of items) {
    grid.appendChild(storeNode('div', { class: 'st-card', role: 'listitem' }, [
      storeNode('button', { type: 'button', class: 'st-card-open', 'aria-label': `Details for ${storeItemName(entry)}`, onclick: () => storeShowDetail(entry) }, [
        storePreviewFor(entry, 120),
        storeNode('span', { class: 'st-name', text: storeItemName(entry) }),
        storeNode('span', { class: 'st-kind', text: storeItemKindLabel(entry) }),
        storeNode('span', { class: `st-signer${entry.signed ? ' is-signed' : ''}`, text: storeSignerLine(entry) })
      ]),
      storeNode('button', { type: 'button', class: entry.installed ? 'btn-secondary btn-sm' : 'btn-primary btn-sm', text: entry.installed ? 'Installed' : 'Install', disabled: entry.installed, onclick: () => storeInstall(entry) })
    ]));
  }
}

function storeShowDetail(entry) {
  const box = storeEl('st-detail');
  if (!box) return;
  box.hidden = false;
  box.textContent = '';
  box.dataset.name = storeItemName(entry);
  const item = entry.item;
  const rows = [
    storeNode('h3', { text: storeItemName(entry) }),
    storeNode('p', { class: 'st-kind', text: storeItemKindLabel(entry) }),
    item.description ? storeNode('p', { text: item.description }) : null,
    storeNode('p', { class: `st-signer${entry.signed ? ' is-signed' : ''}`, text: storeSignerLine(entry) }),
    entry.signedAt ? storeNode('p', { class: 'set-hint', text: `Signed ${new Date(entry.signedAt).toLocaleDateString()}` }) : null,
    item.license ? storeNode('p', { class: 'set-hint', text: `Licence: ${item.license}` }) : null,
    item.author ? storeNode('p', { class: 'set-hint', text: `Made by ${item.author}` }) : null,
    item.remixOf ? storeNode('p', { class: 'set-hint', text: `Remix of ${item.remixOf}` }) : null,
    storeEndingWarning(entry),
    storeSafetyLabel(entry),
    entry.ignored && entry.ignored.length ? storeNode('p', { class: 'set-hint', text: `Skipped fields this version does not use: ${entry.ignored.slice(0, 6).map(i => i.path).join(', ')}${entry.ignored.length > 6 ? ', …' : ''}` }) : null
  ];
  box.append(
    storeNode('div', { class: 'st-detail-preview' }, [storePreviewFor(entry, 240)]),
    storeNode('div', { class: 'st-detail-text' }, rows.concat([
      storeNode('div', { class: 'sc-actions' }, [
        storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Close', onclick: () => { box.hidden = true; } }),
        entry.kind === 'custom' ? storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Remix in editor', onclick: () => { storeSetTab('custom'); storeOpenFace(storeRemix(item), '', `Opened a copy of ${item.name}. Change anything and save it as your own; the original maker stays credited.`); } }) : null,
        entry.kind === 'light' && typeof lookSetDraft === 'function' ? storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Remix in editor', onclick: () => { storeSetTab('looks'); lookGuard(() => { lookSetDraft(storeRemix(item), ''); lookRenderPane(); storeStatus(`Opened a copy of ${item.name}. The original maker stays credited.`); }); } }) : null,
        entry.installed && ['custom', 'light'].includes(entry.kind) ? storeNode('button', { type: 'button', class: 'btn-primary', text: entry.kind === 'light' ? 'Open Light looks' : 'Open My faces', onclick: () => storeSetTab(entry.kind === 'light' ? 'looks' : 'custom') }) : null,
        storeNode('button', { type: 'button', class: entry.installed ? 'btn-secondary' : 'btn-primary', text: entry.installed ? 'Install again' : (entry.kind === 'mode' ? 'Install as a Mode' : 'Install'), onclick: () => storeInstall(entry) })
      ])
    ]))
  );
  box.scrollIntoView({ block: 'nearest' });
}

// Remix: your copy keeps a credit line to the original and its maker, and
// the credit travels inside anything you share from it (it is signed with it).
function storeRemix(item) {
  const copy = storeClone(item);
  const credit = `${item.name}${item.author ? ` by ${item.author}` : ''}`;
  copy.remixOf = item.remixOf ? `${credit} (from ${item.remixOf})`.slice(0, 120) : credit;
  copy.author = '';
  copy.name = `${item.name} remix`.slice(0, 60);
  return copy;
}

// A plain "what this will and will not do" label, worked out from the item
// itself, on every store item.
function storeSafetyLabel(entry) {
  const will = [];
  const kinds = entry.kind === 'set' ? ['clock', 'timer', 'preset', 'light'].filter(k => entry.item[k]) : [entry.kind];
  for (const kind of kinds) {
    const timerFace = kind === 'timer' || (kind === 'custom' && entry.item.for === 'timer');
    if (timerFace) will.push('Adds a timer face. It shows while a timer runs, once you choose Use.');
    else if (kind === 'custom' || kind === 'face' || kind === 'clock') will.push('Adds a clock face. It shows only after you choose Use.');
    if (kind === 'mode' || kind === 'preset') {
      const p = entry.kind === 'mode' ? entry.item : entry.item.preset;
      const ending = (PRESET_ENDINGS.find(e => e[0] === p.ending) || PRESET_ENDINGS[0])[1].toLowerCase();
      will.push(`Adds a Mode. When you start it, it runs ${p.length.mode === 'clock' ? `until ${p.length.at}` : storeMinutesLabel(p.length.minutes * 60)} and then: ${ending}.`);
    }
    if (kind === 'light') will.push('Adds a light look. It changes no light; you can make a scene from it later.');
  }
  const wont = ['Run code: items are data only, with no scripts, links or programs.', 'Start a timer or change lights, Wi-Fi or settings on its own.'];
  if (kinds.some(k => k === 'mode' || k === 'preset')) wont.push('Use Force close or skip Test Mode.');
  if (kinds.includes('light')) wont.push('Carry anyone\'s light addresses.');
  const list = items => storeNode('ul', {}, [...new Set(items)].map(t => storeNode('li', { text: t })));
  return storeNode('div', { class: 'st-safety' }, [
    storeNode('div', {}, [storeNode('p', { class: 'st-safety-head', text: 'Will do' }), list(will)]),
    storeNode('div', {}, [storeNode('p', { class: 'st-safety-head', text: 'Will not do' }), list(wont)])
  ]);
}

async function storeInstall(entry) {
  const s = storeApi();
  if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
  const result = await s.install(entry.share);
  if (!result || (!result.ok && !result.partial)) { storeStatus(storeError({ error: result && (result.error || (result.errors && result.errors[0])) }, 'Could not install.')); return; }
  if (result.custom) studioStore.custom = result.custom;
  if (result.looks && typeof lookStudio !== 'undefined') lookStudio.items = result.looks.items;
  const names = result.installed.map(i => `${i.name} (${i.kind === 'mode' ? 'Mode' : i.kind === 'face' ? 'classic face' : i.kind === 'light' ? 'light look' : (i.for === 'timer' ? 'timer face' : 'clock face')})`);
  storeStatus(`Installed ${names.join(', ')}.${result.partial ? ' Some parts could not be installed.' : ''} Faces are in My faces, looks in Light looks, timers in My Modes.`);
  if (result.installed.some(i => i.kind === 'mode') && typeof loadProfiles === 'function') void loadProfiles();
  if (result.installed.some(i => i.kind === 'face') && typeof api !== 'undefined' && api.getAppSettings) {
    try { const app = await api.getAppSettings(); if (app && Array.isArray(app.clockFaceLibrary)) state.clockFaceLibrary = app.clockFaceLibrary; } catch { /* next open */ }
  }
  entry.installed = true;
  storeRenderGrid();
  const open = storeEl('st-detail');
  if (open && !open.hidden && open.dataset.name === storeItemName(entry)) storeShowDetail(entry);
}

async function storeOpenWatchFace() {
  const s = storeApi();
  if (!s?.watchFaceOpen) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
  const result = await s.watchFaceOpen();
  if (!result || result.cancelled) return;
  if (!result.ok) { storeStatus(result.error === 'TOO_LARGE' ? 'That watch face is too large to open.' : storeError(result, 'Could not open that watch face.')); return; }
  storeOpenFace(result.face, '', `Opened ${result.face.name}. Press Save to keep it.${result.notes.length ? ` ${result.notes.join(' ')}` : ''}`);
}

async function storeOpenShareFile() {
  const s = storeApi();
  if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
  const result = await s.shareOpen();
  if (!result || result.cancelled) return;
  storeShowOpened(result, null);
}

function storeShowOpened(result, raw) {
  if (!result || !result.ok) { storeStatus(storeError(result, 'Could not open that.')); return; }
  const entry = { ...result, source: 'file', installed: false, share: raw || storeRebuildShare(result) };
  storeShowDetail(entry);
  storeStatus(result.signed ? `Opened. Signature checked: ${result.signer.fingerprint}.` : 'Opened. It has no maker signature.');
}

// A file opened through main comes back validated; re-wrap it for install.
// Signed shares are re-verified from the original text only when pasted; an
// opened file installs as the validated item (its signature was checked in main).
function storeRebuildShare(result) {
  if (result.kind === 'face') return result.item;
  if (result.kind === 'custom') return result.item;
  if (result.kind === 'mode') return result.item;
  return result.item;
}

async function storeRefreshCatalog() {
  const s = storeApi();
  if (!s) { storeStatus(STORE_ERRORS.PREVIEW_ONLY); return; }
  const button = storeEl('st-refresh');
  if (button) { button.disabled = true; button.textContent = 'Checking…'; }
  const result = await s.catalogRefresh();
  if (button) { button.disabled = false; button.textContent = 'Check for new items'; }
  if (!result || !result.ok) { storeStatus(storeError(result, 'Could not load the catalog.')); return; }
  studioStore.catalog = result.catalog;
  storeStatus(`Catalog loaded: ${result.count} signed item${result.count === 1 ? '' : 's'}${result.skipped ? `, ${result.skipped} skipped (unsigned or invalid)` : ''}.`);
  storeRenderStore();
}

// ============================================================================
// Timer page: draw the custom clock and timer faces
// ============================================================================
const storeDisplay = { timer: null, last: '', onBattery: false };

// Light faces stay light: on battery, a clock face redraws once a minute (on
// the minute) instead of every second or ten times a second, and a running
// timer face once a second with no smooth sweep. Plugged in, faces animate.
function storeFacePeriod(face, running) {
  const smooth = FaceCanvas.needsSmoothFrames(face);
  if (storeDisplay.onBattery) return running ? 1000 : 'minute';
  return smooth ? 100 : 500;
}
function storeScheduleRedraw(period) {
  clearInterval(storeDisplay.timer);
  clearTimeout(storeDisplay.timer);
  storeDisplay.period = period;
  const draw = () => { if (!document.hidden) storeDrawTimerPage(); };
  if (period === 'minute') {
    const tick = () => { draw(); storeDisplay.timer = setTimeout(tick, 60000 - (Date.now() % 60000) + 50); };
    storeDisplay.timer = setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
  } else {
    storeDisplay.timer = setInterval(draw, period);
  }
}
// Does the face move more than once a minute? Shown as "Animated" in Studio.
function storeFaceAnimated(face) {
  return FaceCanvas.needsSmoothFrames(face) || face.layers.some(l => !l.hidden && ((l.type === 'hand' && l.hand === 'second') || (l.type === 'text' && /\{(ss|left)\}/.test(l.text))));
}

function storeActiveFace() {
  const s = typeof state !== 'undefined' ? state : {};
  const running = Boolean(s.running || s.paused);
  const outcomeHold = !running && (s.lastOutcome === 'completed' || s.lastOutcome === 'dryrun');
  if (outcomeHold || s.fullscreenClock) return null;
  const id = running ? studioStore.custom.timerId : studioStore.custom.clockId;
  if (!id) return null;
  const entry = (studioStore.custom.items || []).find(e => e.id === id);
  return entry ? entry.face : null;
}

function storeDrawTimerPage() {
  const svg = storeEl('custom-face');
  if (!svg) return;
  const face = storeActiveFace();
  const on = Boolean(face);
  document.body.classList.toggle('custom-face-on', on);
  svg.toggleAttribute('hidden', !on);
  if (!on) return;
  storeRender(svg, face, {});
  const s = typeof state !== 'undefined' ? state : {};
  const next = storeFacePeriod(face, Boolean(s.running || s.paused));
  if (storeDisplay.period !== next) storeScheduleRedraw(next);
}

function storeRefreshTimerPage() {
  storeDrawTimerPage();
  storeSyncFaceChoice();
}

// The Timer page's Digital / Analog / Hybrid switch gains "My face": it puts
// your latest clock face back in use, or opens Studio when there is none yet.
// Picking Digital, Analog or Hybrid while your face shows stops using it.
function storeSyncFaceChoice() {
  const mine = storeEl('clock-face-mine');
  if (!mine) return;
  const on = Boolean(studioStore.custom.clockId);
  mine.setAttribute('aria-pressed', on ? 'true' : 'false');
  const entry = on && (studioStore.custom.items || []).find(e => e.id === studioStore.custom.clockId);
  // Until there is a face to show, the button says what it opens.
  const made = (studioStore.custom.items || []).some(e => e.face.for === 'clock');
  const label = on || made ? 'My face' : 'Studio';
  if (mine.textContent !== label) mine.textContent = label;
  mine.title = !made && !on ? 'Make your own clock face in Clock Studio' : entry ? `Showing ${entry.face.name}. Press again to edit it in Clock Studio.` : 'A face you made in Clock Studio';
  if (document.body.classList.contains('custom-clock-chosen') !== on) {
    document.body.classList.toggle('custom-clock-chosen', on);
    if (typeof render === 'function') render();
  }
}
function storeBindFaceChoice() {
  const mine = storeEl('clock-face-mine');
  if (mine && !mine.dataset.bound) {
    mine.dataset.bound = '1';
    mine.addEventListener('click', async () => {
      const items = (studioStore.custom.items || []).filter(e => e.face.for === 'clock');
      const s = storeApi();
      if (studioStore.custom.clockId || !items.length || !s) {
        const entry = items.find(e => e.id === studioStore.custom.clockId);
        if (typeof openClockStudio === 'function') openClockStudio();
        storeSetTab('custom');
        if (entry && entry.id !== studioStore.editingId) storeOpenFace(entry.face, entry.id, `Editing ${entry.face.name}.`);
        return;
      }
      const result = await s.customUse('clock', items[items.length - 1].id);
      if (result && result.ok) studioStore.custom = result.state;
      storeRefreshTimerPage();
    });
  }
  document.querySelectorAll('[data-clock-choice]').forEach(button => {
    if (button.dataset.mineBound) return;
    button.dataset.mineBound = '1';
    button.addEventListener('click', async () => {
      const s = storeApi();
      if (!studioStore.custom.clockId || !s) return;
      const result = await s.customUse('clock', '');
      if (result && result.ok) studioStore.custom = result.state;
      storeRefreshTimerPage();
    });
  });
  storeSyncFaceChoice();
}

async function setupStudioStore() {
  const tabs = storeEl('studio-tabs');
  if (tabs) {
    tabs.addEventListener('click', event => {
      const button = event.target.closest('[role="tab"]');
      if (button) storeSetTab(button.dataset.studioTab);
    });
    tabs.addEventListener('keydown', event => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const list = [...tabs.querySelectorAll('[role="tab"]')];
      const i = list.findIndex(b => b.getAttribute('aria-selected') === 'true');
      const next = list[(i + (event.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
      next.focus();
      storeSetTab(next.dataset.studioTab);
    });
  }
  storeEl('btn-open-clock-studio')?.addEventListener('click', () => storeSetTab('custom'));
  await storeLoadCustom();
  storeScheduleRedraw(500);
  const studioApi = storeApi();
  if (studioApi && typeof studioApi.powerState === 'function') {
    const apply = info => {
      const on = Boolean(info && info.onBattery);
      if (on === storeDisplay.onBattery) return;
      storeDisplay.onBattery = on;
      storeDisplay.period = null; // reschedule on the next draw
      storeDrawTimerPage();
      if (!storeActiveFace()) storeScheduleRedraw(on ? 'minute' : 500);
    };
    try { apply(await studioApi.powerState()); } catch { /* stays animated */ }
    if (typeof studioApi.onPowerChange === 'function') studioApi.onPowerChange(apply);
  }
  storeDrawTimerPage();
  storeBindFaceChoice();
}

if (typeof document !== 'undefined' && typeof FaceCanvas !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { void setupStudioStore(); });
  else void setupStudioStore();
}

// -- Modes from timer presets: ring look and sound ----------------------------
function storeCurrentProfile() {
  const s = typeof state !== 'undefined' ? state : {};
  return Array.isArray(s.profiles) ? s.profiles.find(p => p && p.id === s.currentProfileId) : null;
}
function storeApplyProfileLook(profile) {
  const ring = profile && profile.ringStyle;
  const fallback = typeof sanitizeRingStyle === 'function' && typeof state !== 'undefined' ? sanitizeRingStyle(state.customization && state.customization.ringStyle) : 'glow';
  document.body.dataset.ring = ring || fallback;
}
function storeProfileSoundscape() {
  const profile = storeCurrentProfile();
  return profile && profile.soundscape ? profile.soundscape : '';
}
