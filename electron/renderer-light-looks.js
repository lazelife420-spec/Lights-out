'use strict';

// Studio: Light looks (v11.8). Make a light colour design, save it, share it,
// and turn it into a light scene for the lights you have.
//
// A look is portable (lightLooks.js): colours or warm whites with a
// brightness each, spread across however many lights a home has. Nothing in
// this pane contacts a light. "Make it a light scene" asks main to save a
// normal scene for your configured lights (it reads the light list only);
// you apply that scene from the Lights page or a Mode, as with any scene.
//
// Uses renderer-store.js helpers (storeNode, storeEl, storeApi, storeStatus,
// storeClone, storePublish, storeError), which load first.

const lookStudio = {
  items: [],
  draft: null,
  editingId: '',
  baseline: '',
  pending: null,
  deleteArmed: '',
  deleteTimer: null,
  bulbs: 4
};

const LOOK_SWATCHES = ['#ff5a1f', '#ff8a3d', '#ffb347', '#ffd29a', '#fb7185', '#d94f70', '#a855f7', '#5b3cc4', '#2f6fd6', '#1f9bb3', '#22d3ee', '#34d399'];

function lookKey() { return JSON.stringify(lookStudio.draft); }
function lookDirty() { return Boolean(lookStudio.draft) && lookKey() !== lookStudio.baseline; }
function lookSetDraft(look, id) {
  const r = LightLooks.validateLook(storeClone(look));
  lookStudio.draft = r.ok ? r.look : storeClone(LightLooks.STARTERS[0]);
  lookStudio.editingId = id || '';
  lookStudio.baseline = lookKey();
  lookStudio.pending = null;
}
function lookGuard(action) {
  if (!lookDirty()) { action(); return; }
  lookStudio.pending = action;
  lookRenderActions();
  storeEl('ll-discard-keep')?.focus();
}
function lookTouch(rebuildEditor) {
  const r = LightLooks.validateLook(lookStudio.draft);
  if (r.ok) lookStudio.draft = r.look;
  lookRenderPreview();
  if (rebuildEditor) lookRenderEditor();
  lookRenderActions();
  lookRenderLibrary();
}

async function lookLoad() {
  const s = storeApi();
  if (!s || typeof s.looksGet !== 'function') return;
  try {
    const result = await s.looksGet();
    if (result && Array.isArray(result.items)) lookStudio.items = result.items;
  } catch { /* keep the last known */ }
}

function lookRenderPane() {
  const pane = storeEl('studio-pane-looks');
  if (!pane || typeof LightLooks === 'undefined') return;
  if (!lookStudio.draft) lookSetDraft(LightLooks.STARTERS[0], '');
  if (!pane.dataset.built) {
    pane.dataset.built = '1';
    pane.append(
      storeNode('div', { class: 'll-library', id: 'll-library' }),
      storeNode('div', { class: 'll-stage' }, [
        storeNode('div', { class: 'sc-title' }, [
          storeNode('input', { type: 'text', id: 'll-name', class: 'sc-name-input', maxlength: 60, spellcheck: 'false', 'aria-label': 'Look name', placeholder: 'Name this look' }),
          storeNode('span', { class: 'sc-kind', text: 'Light look' })
        ]),
        storeNode('div', { class: 'll-room', id: 'll-room', role: 'img' }),
        storeNode('div', { class: 'll-room-tools', id: 'll-room-tools' }),
        storeNode('div', { class: 'll-night', id: 'll-night', role: 'status' })
      ]),
      storeNode('div', { class: 'll-editor', id: 'll-editor' }),
      storeNode('div', { class: 'sc-actions', id: 'll-actions' })
    );
    const name = storeEl('ll-name');
    name.addEventListener('input', () => { lookStudio.draft.name = name.value.trim() || 'Untitled'; lookTouch(false); });
    const tools = storeEl('ll-room-tools');
    const range = storeNode('input', { type: 'range', id: 'll-bulbs', min: 1, max: 8, step: 1, value: lookStudio.bulbs });
    const count = storeNode('span', { id: 'll-bulbs-val', text: `${lookStudio.bulbs} lights` });
    range.addEventListener('input', () => { lookStudio.bulbs = Number(range.value); count.textContent = `${range.value} light${range.value === '1' ? '' : 's'}`; lookRenderPreview(); });
    tools.append(storeNode('label', { for: 'll-bulbs', text: 'Preview with' }), range, count);
  }
  void lookLoad().then(lookRenderLibrary);
  lookRenderLibrary();
  lookRenderPreview();
  lookRenderEditor();
  lookRenderActions();
}

function lookDots(look) {
  const dots = storeNode('span', { class: 'll-dots', 'aria-hidden': 'true' });
  for (const slot of look.colors) {
    const dot = storeNode('span', { class: 'll-dot' });
    dot.style.setProperty('--ll-c', LightLooks.slotHex(slot));
    dot.style.setProperty('--ll-a', String(0.35 + slot.level / 150));
    dots.appendChild(dot);
  }
  return dots;
}

function lookRenderLibrary() {
  const host = storeEl('ll-library');
  if (!host) return;
  const scroll = host.scrollTop;
  host.textContent = '';
  const row = (look, opts) => storeNode('button', {
    type: 'button', class: 'll-tile', 'aria-current': opts.current ? 'true' : null, title: look.name, onclick: opts.onclick
  }, [lookDots(look), storeNode('span', { class: 'll-tile-name', text: opts.current && lookStudio.draft ? lookStudio.draft.name : look.name })]);
  host.appendChild(storeNode('button', {
    type: 'button', class: 'btn-secondary btn-sm ll-new', text: '+ New look',
    onclick: () => lookGuard(() => {
      lookSetDraft({ lightsOutLightLook: 1, name: 'My light look', spread: 'spread', colors: [{ white: 2700, level: 50 }] }, '');
      storeStatus('New look. Pick colours on the right; the preview shows them on your lights.');
      lookRenderPane();
    })
  }));
  host.appendChild(storeNode('h3', { class: 'cs-heading', text: 'My looks' }));
  if (!lookStudio.items.length) host.appendChild(storeNode('p', { class: 'set-hint sc-empty', text: 'Looks you save appear here.' }));
  for (const entry of lookStudio.items) {
    const current = entry.id === lookStudio.editingId;
    host.appendChild(row(entry.look, { current, onclick: () => { if (!current) lookGuard(() => { lookSetDraft(entry.look, entry.id); storeStatus(`Editing ${entry.look.name}.`); lookRenderPane(); }); } }));
  }
  host.appendChild(storeNode('h3', { class: 'cs-heading', text: 'Presets' }));
  for (const look of LightLooks.STARTERS) {
    host.appendChild(row(look, { onclick: () => lookGuard(() => { lookSetDraft(look, ''); storeStatus(`Opened ${look.name}. Use it as it is, or change anything and save it as your own.`); lookRenderPane(); }) }));
  }
  host.scrollTop = scroll;
}

// Bulbs in a dark room: each glows in the colour it would get, as bright as
// its level. The room is an illustration of the look, not your real lights.
function lookRenderPreview() {
  const room = storeEl('ll-room');
  const look = lookStudio.draft;
  if (!room || !look) return;
  const name = storeEl('ll-name');
  if (name && document.activeElement !== name) name.value = look.name;
  room.textContent = '';
  const n = lookStudio.bulbs;
  let mix = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const slot = look.spread === 'same' ? look.colors[0] : look.colors[i % look.colors.length];
    const hex = LightLooks.slotHex(slot);
    const bulb = storeNode('span', { class: 'll-bulb' }, [storeNode('span', { class: 'll-bulb-glass' })]);
    bulb.style.setProperty('--ll-c', hex);
    bulb.style.setProperty('--ll-level', String(slot.level / 100));
    room.appendChild(bulb);
    const rgb = [1, 3, 5].map(k => parseInt(hex.slice(k, k + 2), 16) * slot.level / 100);
    mix = mix.map((v, k) => v + rgb[k] / n);
  }
  room.style.setProperty('--ll-wash', `rgb(${mix.map(v => Math.round(v)).join(', ')})`);
  room.setAttribute('aria-label', `Preview: ${n} lights showing ${look.name}`);
  const night = storeEl('ll-night');
  if (night) {
    const check = LightLooks.nightCheck(look);
    night.className = `ll-night ${check.friendly ? 'is-friendly' : 'is-note'}`;
    night.textContent = check.friendly ? 'Night-friendly: warm and low enough for late evening.' : `For late evening: ${check.notes.join(' ')}`;
  }
}

function lookSlotEditor(slot, index) {
  const look = lookStudio.draft;
  const card = storeNode('div', { class: 'll-slot' });
  const head = storeNode('div', { class: 'll-slot-head' }, [
    storeNode('span', { class: 'll-slot-swatch', 'aria-hidden': 'true' }),
    storeNode('span', { class: 'll-slot-title', text: look.spread === 'same' && index > 0 ? `Colour ${index + 1} (not used: every light gets colour 1)` : `Colour ${index + 1}` })
  ]);
  head.firstChild.style.setProperty('--ll-c', LightLooks.slotHex(slot));
  const kind = storeNode('div', { class: 'll-seg', role: 'group', 'aria-label': `Colour ${index + 1} kind` }, [
    storeNode('button', { type: 'button', 'aria-pressed': slot.color ? 'true' : 'false', text: 'Colour', onclick: () => { if (!slot.color) { delete slot.white; slot.color = '#ff8a3d'; lookTouch(true); } } }),
    storeNode('button', { type: 'button', 'aria-pressed': slot.white ? 'true' : 'false', text: 'White', onclick: () => { if (!slot.white) { delete slot.color; slot.white = 2700; lookTouch(true); } } })
  ]);
  head.appendChild(kind);
  if (look.colors.length > 1) head.appendChild(storeNode('button', { type: 'button', class: 'sc-mini sc-danger', text: '✕', title: 'Remove this colour', 'aria-label': `Remove colour ${index + 1}`, onclick: () => { look.colors.splice(index, 1); lookTouch(true); } }));
  card.appendChild(head);
  if (slot.color) {
    const swatches = storeNode('div', { class: 'll-swatches', role: 'group', 'aria-label': 'Quick colours' });
    for (const hex of LOOK_SWATCHES) {
      const b = storeNode('button', { type: 'button', class: 'll-swatch', title: hex, 'aria-label': `Use ${hex}`, 'aria-pressed': slot.color === hex ? 'true' : 'false', onclick: () => { slot.color = hex; lookTouch(true); } });
      b.style.setProperty('--ll-c', hex);
      swatches.appendChild(b);
    }
    const picker = storeNode('input', { type: 'color', value: slot.color, 'aria-label': `Colour ${index + 1}`, class: 'll-picker' });
    picker.addEventListener('input', () => { slot.color = picker.value.toLowerCase(); lookTouch(false); head.firstChild.style.setProperty('--ll-c', slot.color); });
    picker.addEventListener('change', () => lookTouch(true));
    swatches.appendChild(picker);
    card.appendChild(swatches);
  } else {
    const id = `ll-white-${index}`;
    const white = storeNode('input', { type: 'range', id, class: 'll-white', min: LightLooks.WHITE[0], max: LightLooks.WHITE[1], step: 100, value: slot.white });
    const val = storeNode('span', { text: `${slot.white} K` });
    white.addEventListener('input', () => { slot.white = Number(white.value); val.textContent = `${white.value} K`; lookTouch(false); head.firstChild.style.setProperty('--ll-c', LightLooks.slotHex(slot)); });
    card.appendChild(storeNode('div', { class: 'll-row' }, [storeNode('label', { for: id, text: 'Warm to cool' }), white, val]));
  }
  const lid = `ll-level-${index}`;
  const level = storeNode('input', { type: 'range', id: lid, min: LightLooks.LEVEL[0], max: LightLooks.LEVEL[1], step: 1, value: slot.level });
  const lval = storeNode('span', { text: `${slot.level}%` });
  level.addEventListener('input', () => { slot.level = Number(level.value); lval.textContent = `${level.value}%`; lookTouch(false); });
  card.appendChild(storeNode('div', { class: 'll-row' }, [storeNode('label', { for: lid, text: 'Brightness' }), level, lval]));
  return card;
}

function lookRenderEditor() {
  const host = storeEl('ll-editor');
  const look = lookStudio.draft;
  if (!host || !look) return;
  const scroll = host.scrollTop;
  host.textContent = '';
  host.appendChild(storeNode('h3', { class: 'cs-heading', text: 'Colours' }));
  look.colors.forEach((slot, i) => host.appendChild(lookSlotEditor(slot, i)));
  if (look.colors.length < LightLooks.MAX_COLORS) {
    host.appendChild(storeNode('button', { type: 'button', class: 'btn-secondary btn-sm', text: '+ Add a colour', onclick: () => { look.colors.push({ color: LOOK_SWATCHES[(look.colors.length * 3) % LOOK_SWATCHES.length], level: 50 }); lookTouch(true); } }));
  }
  host.appendChild(storeNode('h3', { class: 'cs-heading', text: 'On your lights' }));
  const spread = storeNode('div', { class: 'll-seg ll-spread', role: 'group', 'aria-label': 'How colours spread' }, [
    storeNode('button', { type: 'button', 'aria-pressed': look.spread === 'spread' ? 'true' : 'false', text: 'Spread the colours', onclick: () => { look.spread = 'spread'; lookTouch(true); } }),
    storeNode('button', { type: 'button', 'aria-pressed': look.spread === 'same' ? 'true' : 'false', text: 'Every light the same', onclick: () => { look.spread = 'same'; lookTouch(true); } })
  ]);
  host.appendChild(spread);
  const only = storeNode('input', { type: 'checkbox', id: 'll-only-on', checked: look.onlyLightsAlreadyOn });
  only.addEventListener('change', () => { look.onlyLightsAlreadyOn = only.checked; lookTouch(false); });
  host.appendChild(storeNode('label', { class: 'checkbox-label' }, [only, ' Only change lights that are already on']));
  const author = storeNode('input', { type: 'text', id: 'll-author', value: look.author, maxlength: 60, spellcheck: 'false', placeholder: 'Shown when you share' });
  author.addEventListener('input', () => { look.author = author.value; lookTouch(false); });
  host.appendChild(storeNode('div', { class: 'sc-field' }, [storeNode('label', { for: 'll-author', text: 'Made by' }), author]));
  if (look.remixOf) host.appendChild(storeNode('p', { class: 'set-hint', text: `Remixed from ${look.remixOf}.` }));
  host.appendChild(storeNode('p', { class: 'set-hint', text: 'A look holds colours only, never your light addresses, so it is safe to share. Nothing here changes a light.' }));
  host.scrollTop = scroll;
}

function lookRenderActions() {
  const host = storeEl('ll-actions');
  const look = lookStudio.draft;
  if (!host || !look) return;
  host.textContent = '';
  if (lookStudio.pending) {
    host.append(
      storeNode('p', { class: 'sc-discard-text', role: 'alert', text: `${lookStudio.editingId ? look.name : 'This new look'} has changes that are not saved.` }),
      storeNode('button', { type: 'button', class: 'btn-secondary', id: 'll-discard-keep', text: 'Keep editing', onclick: () => { lookStudio.pending = null; lookRenderActions(); } }),
      storeNode('button', { type: 'button', class: 'btn-secondary sc-danger', text: 'Discard changes', onclick: () => { const next = lookStudio.pending; lookStudio.pending = null; lookStudio.baseline = lookKey(); next(); } })
    );
    return;
  }
  const editing = lookStudio.editingId;
  const dirty = lookDirty();
  const armed = editing && lookStudio.deleteArmed === editing;
  host.append(...[
    storeNode('span', { class: 'sc-save-state', text: editing ? (dirty ? 'Unsaved changes' : 'Saved') : 'Not in My looks yet' }),
    editing ? storeNode('button', { type: 'button', class: `btn-secondary sc-danger${armed ? ' is-armed' : ''}`, text: armed ? 'Press again to delete' : 'Delete', onclick: () => lookDelete(editing) }) : null,
    storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Share…', onclick: () => storePublish('light', look, {}) }),
    storeNode('button', { type: 'button', class: 'btn-secondary', text: 'Copy share', onclick: () => storePublish('light', look, { copy: true }) }),
    storeNode('button', { type: 'button', class: 'btn-secondary', id: 'll-save', text: editing ? 'Save' : 'Save to My looks', disabled: Boolean(editing) && !dirty, onclick: () => lookSave() }),
    storeNode('button', { type: 'button', class: 'btn-primary', id: 'll-scene', text: 'Make it a light scene', title: 'Saves a scene for your lights. It does not turn any light on.', onclick: () => lookToScene() })
  ].filter(Boolean));
}

async function lookSave() {
  const s = storeApi();
  if (!s || typeof s.lookSave !== 'function') { storeStatus('Saving works in the desktop app, not in this browser preview.'); return null; }
  const result = await s.lookSave(lookStudio.draft, lookStudio.editingId || undefined);
  if (!result || !result.ok) { storeStatus(storeError(result, 'Could not save this look.')); return null; }
  lookStudio.items = result.state.items;
  lookStudio.draft = result.look;
  lookStudio.editingId = result.id;
  lookStudio.baseline = lookKey();
  storeStatus(`Saved ${result.look.name} to My looks.`);
  lookRenderPane();
  return result.id;
}

async function lookDelete(id) {
  if (lookStudio.deleteArmed !== id) {
    lookStudio.deleteArmed = id;
    clearTimeout(lookStudio.deleteTimer);
    lookStudio.deleteTimer = setTimeout(() => { lookStudio.deleteArmed = ''; lookRenderActions(); }, 4000);
    lookRenderActions();
    return;
  }
  lookStudio.deleteArmed = '';
  const s = storeApi();
  const result = s && typeof s.lookDelete === 'function' ? await s.lookDelete(id) : null;
  if (!result || !result.ok) { storeStatus('Could not delete this look.'); return; }
  lookStudio.items = result.state.items;
  lookStudio.editingId = '';
  lookStudio.baseline = lookKey();
  storeStatus('Deleted from My looks. It stays open here, so you can still save it again.');
  lookRenderPane();
}

async function lookToScene() {
  const s = storeApi();
  if (!s || typeof s.lookToScene !== 'function') { storeStatus('Light scenes are made in the desktop app, not in this browser preview.'); return; }
  let result;
  try { result = await s.lookToScene(lookStudio.draft, lookStudio.draft.name); } catch (error) { result = { message: error?.message }; }
  storeStatus(result && result.message ? result.message : 'Could not make a light scene.');
}

/* exported lookRenderPane, lookDirty, lookGuard, lookSetDraft */
