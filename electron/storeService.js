// Studio Store v1 (docs/STORE_V1.md): the main-process side of Clock Studio's
// custom faces, timer presets, signed sharing and the catalog.
//
// Everything a renderer sends is validated again here (faceCanvas.js,
// timerPresets.js, clockFaces.js, storeShare.js); the renderer is never
// trusted to have done it. Pictures are re-encoded through Electron's own
// decoder before they are saved. Installing never starts anything: a timer
// preset becomes a Mode with auto-start, Force and Mute off.
//
// Files (userData/studio/):
//   custom-faces.json   { v: 1, clockId, timerId, items: [{ id, face }] }
//   light-looks.json    { v: 1, items: [{ id, look }] } (lightLooks.js)
//   store-state.json    { v: 1, catalogUrl, fetchedAt, installed: [hash] }
//   remote-catalog.json the last fetched catalog text, verified on every read
//   maker-key.json      the maker's Ed25519 signing key (DPAPI-wrapped when
//                       Windows offers it). Never shown, exported or sent.
//
// The network is touched only by catalog-refresh, which the user presses.

'use strict';

const fs = require('fs');
const path = require('path');
const { writeTmpVerifyRename, safeLoadJson } = require('./durableJsonStore');
const { openWatchFace } = require('./watchFaceImport');
const faceCanvas = require('./faceCanvas');
const clockFaces = require('./clockFaces');
const timerPresets = require('./timerPresets');
const share = require('./storeShare');
const lightLooks = require('./lightLooks');

const DEFAULT_CATALOG_URL = 'https://raw.githubusercontent.com/lazelife420-spec/Lights-out/main/store/catalog.json';
const FETCH_TIMEOUT_MS = 10000;
const MAX_PICK_BYTES = 8 * 1024 * 1024;
const BACKDROP_SIDE = 800;
const MAX_INSTALLED = 2000;
const CUSTOM_LIBRARY_MAX = 32;

function slug(text, taken) {
  const base = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'face';
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  return id;
}

function cleanUrl(value) {
  if (typeof value !== 'string' || value.length > 500) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return url.toString();
}

function createStoreService(deps) {
  const { getUserDataPath, nativeImage, safeStorage, profiles, settingsStore } = deps;
  const dir = () => path.join(getUserDataPath(), 'studio');
  let appWindow = () => null;   // set by register()
  const file = name => path.join(dir(), name);
  const ensureDir = () => fs.mkdirSync(dir(), { recursive: true });
  const fetchImpl = deps.fetch || (typeof fetch === 'function' ? fetch : null);

  // -- custom faces -------------------------------------------------------------
  function loadCustom() {
    const { data } = safeLoadJson(file('custom-faces.json'), v => v && typeof v === 'object' && !Array.isArray(v));
    const raw = data || {};
    const items = faceCanvas.validateLibrary(raw.items).slice(0, CUSTOM_LIBRARY_MAX);
    const ids = new Set(items.map(i => i.id));
    const pick = (id, target) => (typeof id === 'string' && ids.has(id) && items.find(i => i.id === id).face.for === target ? id : '');
    return { v: 1, clockId: pick(raw.clockId, 'clock'), timerId: pick(raw.timerId, 'timer'), items };
  }
  function saveCustom(state) {
    ensureDir();
    if (!writeTmpVerifyRename(file('custom-faces.json'), state)) throw new Error('Could not save custom faces');
    return state;
  }

  // Re-encode every picture through Electron's decoder: what is saved is pixels
  // Electron produced, with no metadata. A picture that does not pass
  // checkImage (type, bytes, declared size) is never handed to the decoder. A
  // picture that does not decode, or will not fit, is dropped, and its layers
  // with it (validateFace drops image layers whose picture is gone). Nothing
  // un-re-encoded is ever saved: without a decoder, every picture is dropped.
  function sanitizePictures(face) {
    if (!face.images || !Object.keys(face.images).length) return face;
    const images = {};
    if (nativeImage) {
      for (const [id, dataUrl] of Object.entries(face.images)) {
        if (!faceCanvas.checkImage(dataUrl).ok) continue;
        const clean = reencode(nativeImage.createFromDataURL(dataUrl));
        if (clean && faceCanvas.checkImage(clean).ok) images[id] = clean;
      }
    }
    const result = faceCanvas.validateFace({ ...face, images });
    if (result.ok) return result.face;
    const bare = faceCanvas.validateFace({ ...face, images: {} });
    return bare.ok ? bare.face : null;
  }

  function hasClearParts(img) {
    if (typeof img.toBitmap !== 'function') return false;
    const bits = img.toBitmap();
    for (let i = 3; i < bits.length; i += 4) if (bits[i] < 250) return true;
    return false;
  }

  // The picture on a plain colour, with no clear parts left.
  function layOn(img, hex) {
    if (!img || img.isEmpty()) return img;
    const size = img.getSize(), bits = img.toBitmap();   // blue, green, red, alpha (premultiplied)
    const under = [5, 3, 1].map(i => parseInt(hex.slice(i, i + 2), 16));
    for (let i = 0; i < bits.length; i += 4) {
      const rest = (255 - bits[i + 3]) / 255;
      for (let c = 0; c < 3; c++) bits[i + c] = Math.min(255, Math.round(bits[i + c] + under[c] * rest));
      bits[i + 3] = 255;
    }
    return nativeImage.createFromBitmap(bits, size);
  }

  function reencode(img) {
    if (!img || img.isEmpty()) return null;
    let current = img;
    const { width, height } = current.getSize();
    const longest = Math.max(width, height);
    if (longest > 512) current = current.resize(width >= height ? { width: 512 } : { height: 512 });
    // JPEG has no clear parts, so a picture that has some only ever shrinks.
    const clear = hasClearParts(current);
    for (let attempt = 0; attempt < (clear ? 10 : 6); attempt++) {
      const png = current.toPNG();
      if (png.length <= faceCanvas.MAX_IMAGE_BYTES) return `data:image/png;base64,${png.toString('base64')}`;
      const jpeg = clear ? null : current.toJPEG(82);
      if (jpeg && jpeg.length <= faceCanvas.MAX_IMAGE_BYTES) return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
      const size = current.getSize();
      current = current.resize({ width: Math.max(32, Math.round(size.width * 0.7)) });
    }
    return null;
  }

  function saveCustomFace(face, id) {
    const result = faceCanvas.validateFace(face);
    if (!result.ok) return { ok: false, error: result.error };
    const clean = sanitizePictures(result.face);
    if (!clean) return { ok: false, error: 'BAD_PICTURE' };
    const state = loadCustom();
    const existing = typeof id === 'string' ? state.items.findIndex(i => i.id === id) : -1;
    if (existing >= 0) {
      state.items[existing] = { id, face: clean };
    } else {
      if (state.items.length >= CUSTOM_LIBRARY_MAX) return { ok: false, error: 'LIBRARY_FULL' };
      id = slug(clean.name, new Set(state.items.map(i => i.id)));
      state.items.push({ id, face: clean });
    }
    // A face that changed from clock to timer cannot stay in use as the other.
    if (state.clockId === id && clean.for !== 'clock') state.clockId = '';
    if (state.timerId === id && clean.for !== 'timer') state.timerId = '';
    saveCustom(state);
    return { ok: true, id, face: clean, state };
  }

  function deleteCustomFace(id) {
    const state = loadCustom();
    state.items = state.items.filter(i => i.id !== id);
    if (state.clockId === id) state.clockId = '';
    if (state.timerId === id) state.timerId = '';
    saveCustom(state);
    return { ok: true, state };
  }

  function useCustomFace(target, id) {
    if (target !== 'clock' && target !== 'timer') return { ok: false, error: 'BAD_TARGET' };
    const state = loadCustom();
    if (id && !state.items.some(i => i.id === id && i.face.for === target)) return { ok: false, error: 'NOT_FOUND' };
    state[target === 'clock' ? 'clockId' : 'timerId'] = id || '';
    saveCustom(state);
    return { ok: true, state };
  }

  // Electron's main process reads PNG and JPEG only. A WebP is turned into a PNG
  // by the app's own window, which can read it, once its header has been checked.
  async function webpToPng(bytes) {
    const header = faceCanvas.pictureHeader(bytes);
    if (!header || header.kind !== 'webp' || faceCanvas.pictureSizeProblem(header)) return null;
    try {
      const out = await appWindow().webContents.executeJavaScript(`(async () => {
        const raw = Uint8Array.from(atob('${bytes.toString('base64')}'), c => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([raw], { type: 'image/webp' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
        let text = '';
        for (let i = 0; i < png.length; i += 32768) text += String.fromCharCode(...png.subarray(i, i + 32768));
        return btoa(text);
      })()`);
      const png = Buffer.from(String(out), 'base64');
      return faceCanvas.pictureHeader(png)?.kind === 'png' ? png : null;
    } catch { return null; }
  }
  // The PNG of a picked WebP file, or null when the file is not one.
  async function webpFile(filePath) {
    try {
      const info = fs.statSync(filePath);
      return info.isFile() && info.size <= MAX_PICK_BYTES ? await webpToPng(fs.readFileSync(filePath)) : null;
    } catch { return null; }
  }

  // First pass: which pictures the face uses. Second: the face, with each WebP
  // among them already turned into a PNG.
  const PLACEHOLDER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  async function openWatch(filePath) {
    const used = new Map();
    const first = openWatchFace(filePath, bytes => { used.set(bytes.toString('base64'), bytes); return PLACEHOLDER; });
    if (!first.ok) return first;
    for (const [key, bytes] of used) used.set(key, await webpToPng(bytes) || bytes);
    return openWatchFace(filePath, (bytes, under) => {
      const img = nativeImage.createFromBuffer(used.get(bytes.toString('base64')) || bytes);
      return reencode(under ? layOn(img, under) : img);
    });
  }

  function pickPicture(filePath, png) {
    const info = fs.statSync(filePath);
    if (!info.isFile() || info.size > MAX_PICK_BYTES) return { ok: false, error: 'PICTURE_TOO_LARGE' };
    const bytes = fs.readFileSync(filePath);
    // Check the declared kind and size from the header before anything decodes it.
    const header = faceCanvas.pictureHeader(bytes);
    if (!header) return { ok: false, error: 'NOT_A_PICTURE' };
    if (faceCanvas.pictureSizeProblem(header)) return { ok: false, error: 'PICTURE_TOO_LARGE' };
    const clean = reencode(nativeImage.createFromBuffer(png || bytes));
    return clean ? { ok: true, dataUrl: clean } : { ok: false, error: 'NOT_A_PICTURE' };
  }

  // -- the timer's own background --------------------------------------------------
  // One picture, cut square from its middle and re-encoded here, so nothing of
  // the original file (place, camera, date) is kept.
  // place: 'glass' (a square) or 'room' (16 by 10, around the dial).
  const PLACES = { glass: { name: 'backdrop.json', width: BACKDROP_SIDE, ratio: 1 }, room: { name: 'room.json', width: 1680, ratio: 1.6 } };
  const placeOf = place => PLACES[place === 'room' ? 'room' : 'glass'];
  function loadBackdrop(place) {
    const { data } = safeLoadJson(file(placeOf(place).name), v => v && typeof v === 'object' && typeof v.dataUrl === 'string');
    return { dataUrl: data ? data.dataUrl : '' };
  }
  function setBackdrop(filePath, place, png) {
    const { name, width: wide, ratio } = placeOf(place);
    const info = fs.statSync(filePath);
    if (!info.isFile()) return { ok: false, error: 'NOT_A_PICTURE' };
    if (info.size > MAX_PICK_BYTES) return { ok: false, error: 'PICTURE_TOO_LARGE' };
    const bytes = fs.readFileSync(filePath);
    const header = faceCanvas.pictureHeader(bytes);
    if (!header) return { ok: false, error: 'NOT_A_PICTURE' };
    if (faceCanvas.pictureSizeProblem(header)) return { ok: false, error: 'PICTURE_TOO_LARGE' };
    let img = nativeImage.createFromBuffer(png || bytes);
    if (!img || img.isEmpty()) return { ok: false, error: 'NOT_A_PICTURE' };
    const { width, height } = img.getSize();
    const w = Math.floor(Math.min(width, height * ratio)), h = Math.floor(w / ratio);
    img = img.crop({ x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), width: w, height: h });
    if (w > wide) img = img.resize({ width: wide, height: Math.round(wide / ratio), quality: 'best' });
    const dataUrl = `data:image/jpeg;base64,${img.toJPEG(86).toString('base64')}`;
    try {
      ensureDir();
      if (!writeTmpVerifyRename(file(name), { v: 1, dataUrl })) return { ok: false, error: 'NOT_SAVED' };
    } catch { return { ok: false, error: 'NOT_SAVED' }; }
    return { ok: true, dataUrl };
  }

  // -- maker key ------------------------------------------------------------------
  function readKey() {
    const { data } = safeLoadJson(file('maker-key.json'), v => v && typeof v === 'object' && typeof v.publicKey === 'string');
    if (!data) return null;
    try {
      let pem;
      if (data.protection === 'dpapi') {
        if (!safeStorage || !safeStorage.isEncryptionAvailable()) return { error: 'KEY_LOCKED', publicKey: data.publicKey };
        pem = safeStorage.decryptString(Buffer.from(data.key, 'base64'));
      } else {
        pem = data.key;
      }
      if (share.publicKeyFromPrivate(pem) !== data.publicKey) return { error: 'KEY_MISMATCH', publicKey: data.publicKey };
      return { publicKey: data.publicKey, privateKeyPem: pem };
    } catch {
      return { error: 'KEY_UNREADABLE', publicKey: data.publicKey };
    }
  }

  // An existing key that cannot be read is never replaced: the maker's
  // identity would silently change. Publishing pauses instead.
  function getOrCreateKey() {
    if (fs.existsSync(file('maker-key.json'))) return readKey() || { error: 'KEY_UNREADABLE' };
    const pair = share.generateKeyPair();
    const wrapped = safeStorage && safeStorage.isEncryptionAvailable();
    const record = {
      v: 1,
      publicKey: pair.publicKey,
      protection: wrapped ? 'dpapi' : 'none',
      key: wrapped ? safeStorage.encryptString(pair.privateKeyPem).toString('base64') : pair.privateKeyPem,
      createdAt: new Date().toISOString()
    };
    ensureDir();
    if (!writeTmpVerifyRename(file('maker-key.json'), record)) return { error: 'KEY_WRITE_FAILED' };
    return pair;
  }

  function makerInfo() {
    if (!fs.existsSync(file('maker-key.json'))) return { exists: false, fingerprint: '' };
    const key = readKey();
    return { exists: true, fingerprint: key && key.publicKey ? share.fingerprint(key.publicKey) : '', locked: Boolean(key && key.error) };
  }

  function publish(kind, item, name) {
    const checked = share.validateItem(kind, item);
    if (!checked.ok) return { ok: false, error: checked.error };
    const key = getOrCreateKey();
    if (!key || key.error) return { ok: false, error: (key && key.error) || 'KEY_UNREADABLE' };
    const signed = share.signShare({ kind, item: checked.item, privateKeyPem: key.privateKeyPem, name });
    return { ok: true, share: signed, fingerprint: share.fingerprint(key.publicKey), text: JSON.stringify(signed) };
  }

  // -- store state and catalog ----------------------------------------------------
  function loadState() {
    const { data } = safeLoadJson(file('store-state.json'), v => v && typeof v === 'object' && !Array.isArray(v));
    const raw = data || {};
    return {
      v: 1,
      catalogUrl: cleanUrl(raw.catalogUrl) || DEFAULT_CATALOG_URL,
      fetchedAt: typeof raw.fetchedAt === 'string' ? raw.fetchedAt : '',
      installed: Array.isArray(raw.installed) ? raw.installed.filter(h => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)).slice(-MAX_INSTALLED) : []
    };
  }
  function saveState(state) {
    ensureDir();
    writeTmpVerifyRename(file('store-state.json'), state);
    return state;
  }

  function builtInCatalog() {
    try {
      const text = fs.readFileSync(path.join(__dirname, 'store', 'catalog.json'), 'utf8');
      const parsed = share.parseCatalogText(text, { source: 'built-in' });
      return parsed.ok ? parsed.items : [];
    } catch {
      return [];
    }
  }

  function remoteCatalog() {
    try {
      const text = fs.readFileSync(file('remote-catalog.json'), 'utf8');
      const parsed = share.parseCatalogText(text, { requireSigned: true, source: 'online' });
      return parsed.ok ? parsed : null;
    } catch {
      return null;
    }
  }

  function getCatalog() {
    const state = loadState();
    const remote = remoteCatalog();
    const items = builtInCatalog();
    const seen = new Set(items.map(i => i.hash));
    if (remote) for (const item of remote.items) if (!seen.has(item.hash)) { seen.add(item.hash); items.push(item); }
    const installed = new Set(state.installed);
    return {
      ok: true,
      catalogUrl: state.catalogUrl,
      defaultUrl: DEFAULT_CATALOG_URL,
      fetchedAt: state.fetchedAt,
      remoteName: remote ? remote.name : '',
      items: items.map(i => ({ kind: i.kind, item: i.item, signed: i.signed, signer: i.signer, signedAt: i.signedAt, hash: i.hash, source: i.source, share: i.share, installed: installed.has(i.hash) }))
    };
  }

  async function readCapped(response, max) {
    if (!response.body || typeof response.body.getReader !== 'function') {
      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > max) throw new Error('TOO_LARGE');
      return text;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error('TOO_LARGE'); }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  async function refreshCatalog(urlInput) {
    const state = loadState();
    const url = urlInput === undefined || urlInput === null || urlInput === '' ? state.catalogUrl : cleanUrl(urlInput);
    if (!url) return { ok: false, error: 'BAD_URL' };
    if (!fetchImpl) return { ok: false, error: 'NO_NETWORK' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let text;
    try {
      const response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow', headers: { Accept: 'application/json' } });
      if (!response.ok) return { ok: false, error: 'HTTP_ERROR', status: response.status };
      text = await readCapped(response, share.MAX_CATALOG_BYTES);
    } catch (error) {
      return { ok: false, error: error && error.message === 'TOO_LARGE' ? 'TOO_LARGE' : (error && error.name === 'AbortError' ? 'TIMEOUT' : 'FETCH_FAILED') };
    } finally {
      clearTimeout(timer);
    }
    const parsed = share.parseCatalogText(text, { requireSigned: true, source: 'online' });
    if (!parsed.ok) return { ok: false, error: parsed.error };
    ensureDir();
    fs.writeFileSync(file('remote-catalog.json'), text, 'utf8');
    state.catalogUrl = url;
    state.fetchedAt = new Date().toISOString();
    saveState(state);
    return { ok: true, count: parsed.items.length, skipped: parsed.skipped, catalog: getCatalog() };
  }

  function setCatalogUrl(urlInput) {
    const url = urlInput ? cleanUrl(urlInput) : DEFAULT_CATALOG_URL;
    if (!url) return { ok: false, error: 'BAD_URL' };
    const state = loadState();
    if (state.catalogUrl !== url) {
      state.catalogUrl = url;
      state.fetchedAt = '';
      try { fs.unlinkSync(file('remote-catalog.json')); } catch { /* none yet */ }
    }
    saveState(state);
    return { ok: true, catalogUrl: url };
  }

  // -- light looks ----------------------------------------------------------------
  // Portable light designs. Saving one never contacts a light; main.js turns a
  // look into a saved scene for this home's lights only when asked.
  function loadLooks() {
    const { data } = safeLoadJson(file('light-looks.json'), v => v && typeof v === 'object' && !Array.isArray(v));
    return { v: 1, items: lightLooks.validateLibrary((data || {}).items) };
  }
  function saveLook(look, id) {
    const r = lightLooks.validateLook(look);
    if (!r.ok) return { ok: false, error: r.error };
    const state = loadLooks();
    const existing = typeof id === 'string' ? state.items.findIndex(i => i.id === id) : -1;
    if (existing >= 0) state.items[existing] = { id, look: r.look };
    else {
      if (state.items.length >= lightLooks.MAX_LIBRARY) return { ok: false, error: 'LIBRARY_FULL' };
      id = slug(r.look.name, new Set(state.items.map(i => i.id)));
      state.items.push({ id, look: r.look });
    }
    ensureDir();
    if (!writeTmpVerifyRename(file('light-looks.json'), state)) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true, id, look: r.look, state };
  }
  function deleteLook(id) {
    const state = loadLooks();
    state.items = state.items.filter(i => i.id !== id);
    ensureDir();
    if (!writeTmpVerifyRename(file('light-looks.json'), state)) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true, state };
  }
  function installLook(look) {
    const r = saveLook(look);
    return r.ok ? { ok: true, kind: 'light', id: r.id, name: r.look.name } : r;
  }

  // -- install --------------------------------------------------------------------
  function uniqueModeName(name) {
    const taken = new Set(profiles.getAll().map(p => String(p.name).toLowerCase()));
    const base = Array.from(name).slice(0, 28).join('');
    let candidate = base;
    for (let i = 2; taken.has(candidate.toLowerCase()); i++) candidate = `${base} (${i})`;
    return candidate;
  }

  function installMode(preset) {
    const profile = timerPresets.toProfile(preset);
    if (!profile) return { ok: false, error: 'NOT_A_TIMER' };
    profile.name = uniqueModeName(profile.name);
    const result = profiles.create(profile);
    return result && result.success ? { ok: true, kind: 'mode', id: result.profile.id, name: result.profile.name } : { ok: false, error: 'SAVE_FAILED' };
  }

  function installClassicFace(face) {
    const app = settingsStore.getSection('app') || {};
    const library = clockFaces.validateFaceLibrary(app.clockFaceLibrary);
    if (library.length >= clockFaces.MAX_LIBRARY_FACES) return { ok: false, error: 'LIBRARY_FULL' };
    const id = slug(face.name, new Set(library.map(e => e.id))).slice(0, 40);
    library.push({ id, face });
    settingsStore.updateSection('app', { clockFaceLibrary: library }, { requireSave: true });
    return { ok: true, kind: 'face', id, name: face.name };
  }

  function installCustom(face) {
    const r = saveCustomFace(face);
    return r.ok ? { ok: true, kind: 'custom', id: r.id, name: r.face.name, for: r.face.for } : r;
  }

  // `input` is a share (signed or plain) exactly as the catalog or a file had
  // it; it is verified again here.
  function install(input) {
    const parsed = share.parseShareValue(input);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const done = [];
    const fail = [];
    const run = r => (r.ok ? done.push(r) : fail.push(r.error));
    if (parsed.kind === 'face') run(installClassicFace(parsed.item));
    else if (parsed.kind === 'custom') run(installCustom(parsed.item));
    else if (parsed.kind === 'mode') run(installMode(parsed.item));
    else if (parsed.kind === 'set') {
      if (parsed.item.clock) run(installCustom(parsed.item.clock));
      if (parsed.item.timer) run(installCustom(parsed.item.timer));
      if (parsed.item.preset) run(installMode(parsed.item.preset));
      if (parsed.item.light) run(installLook(parsed.item.light));
    } else if (parsed.kind === 'light') run(installLook(parsed.item));
    if (done.length) {
      const state = loadState();
      if (!state.installed.includes(parsed.hash)) state.installed.push(parsed.hash);
      saveState(state);
    }
    return { ok: done.length > 0 && fail.length === 0, partial: done.length > 0 && fail.length > 0, installed: done, errors: fail, custom: loadCustom(), looks: loadLooks() };
  }

  // -- IPC --------------------------------------------------------------------------
  function register(ipcMain, { dialog, getWindow, clipboard }) {
    const win = () => (typeof getWindow === 'function' ? getWindow() : null);
    appWindow = win;
    ipcMain.handle('studio-custom-get', () => loadCustom());
    ipcMain.handle('studio-custom-save', (e, face, id) => saveCustomFace(face, id));
    ipcMain.handle('studio-custom-delete', (e, id) => deleteCustomFace(id));
    ipcMain.handle('studio-custom-use', (e, target, id) => useCustomFace(target, id));
    ipcMain.handle('studio-looks-get', () => loadLooks());
    ipcMain.handle('studio-look-save', (e, look, id) => saveLook(look, id));
    ipcMain.handle('studio-look-delete', (e, id) => deleteLook(id));
    ipcMain.handle('studio-picture-pick', async () => {
      const result = await dialog.showOpenDialog(win(), { title: 'Add a picture', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
      if (result.canceled || result.filePaths.length !== 1) return { ok: false, cancelled: true };
      try { return pickPicture(result.filePaths[0], await webpFile(result.filePaths[0])); } catch { return { ok: false, error: 'NOT_A_PICTURE' }; }
    });
    ipcMain.handle('studio-backdrop-get', (e, place) => loadBackdrop(place));
    ipcMain.handle('studio-backdrop-pick', async (e, place) => {
      const result = await dialog.showOpenDialog(win(), { title: 'Choose a background', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
      if (result.canceled || result.filePaths.length !== 1) return { ok: false, cancelled: true };
      try { return setBackdrop(result.filePaths[0], place, await webpFile(result.filePaths[0])); } catch { return { ok: false, error: 'NOT_A_PICTURE' }; }
    });
    ipcMain.handle('studio-timer-preset-check', (e, preset) => timerPresets.validateTimer(preset));
    ipcMain.handle('studio-timer-preset-from-mode', (e, id) => {
      const profile = profiles.getById(id);
      return profile ? { ok: true, preset: timerPresets.fromProfile(profile) } : { ok: false, error: 'NOT_FOUND' };
    });
    ipcMain.handle('studio-mode-save', (e, preset) => installMode(preset));
    ipcMain.handle('studio-share-parse', (e, text) => share.parseShareText(text));
    ipcMain.handle('studio-share-open', async () => {
      const result = await dialog.showOpenDialog(win(), { title: 'Open a shared face or timer', properties: ['openFile'], filters: [{ name: 'Lights Out share', extensions: ['json'] }] });
      if (result.canceled || result.filePaths.length !== 1) return { ok: false, cancelled: true };
      const info = fs.statSync(result.filePaths[0]);
      if (!info.isFile() || info.size > share.MAX_SHARE_BYTES) return { ok: false, error: 'TOO_LARGE' };
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(result.filePaths[0])); } catch { return { ok: false, error: 'NOT_TEXT' }; }
      return share.parseShareText(text);
    });
    ipcMain.handle('studio-watchface-open', async () => {
      const result = await dialog.showOpenDialog(win(), { title: 'Open a watch face', properties: ['openFile'], filters: [{ name: 'Watch Face Format', extensions: ['xml', 'zip', 'apk', 'aab'] }] });
      if (result.canceled || result.filePaths.length !== 1) return { ok: false, cancelled: true };
      return openWatch(result.filePaths[0]);
    });
    ipcMain.handle('studio-maker', () => makerInfo());
    ipcMain.handle('studio-publish', async (e, kind, item, options = {}) => {
      const result = publish(kind, item, typeof options.name === 'string' ? options.name : '');
      if (!result.ok) return result;
      if (options.copy) {
        clipboard.writeText(result.text);
        return { ok: true, copied: true, fingerprint: result.fingerprint };
      }
      const label = share.validateItem(kind, item).item.name || 'share';
      const base = String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'share';
      const saved = await dialog.showSaveDialog(win(), { title: 'Publish', defaultPath: `${base}.lightsout-share.json`, filters: [{ name: 'Lights Out share', extensions: ['json'] }] });
      if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
      if (!writeTmpVerifyRename(saved.filePath, JSON.stringify(result.share, null, 2))) return { ok: false, error: 'WRITE_FAILED' };
      return { ok: true, saved: true, fingerprint: result.fingerprint };
    });
    ipcMain.handle('studio-catalog-get', () => getCatalog());
    ipcMain.handle('studio-catalog-refresh', (e, url) => refreshCatalog(url));
    ipcMain.handle('studio-catalog-set-url', (e, url) => setCatalogUrl(url));
    ipcMain.handle('studio-install', (e, input) => install(input));
  }

  return {
    loadCustom, saveCustomFace, deleteCustomFace, useCustomFace, publish, makerInfo, loadLooks, saveLook, deleteLook,
    getCatalog, refreshCatalog, setCatalogUrl, install, installMode, register, reencode, pickPicture, sanitizePictures, loadBackdrop, setBackdrop, openWatch, webpFile
  };
}

module.exports = { createStoreService, DEFAULT_CATALOG_URL, cleanUrl };
