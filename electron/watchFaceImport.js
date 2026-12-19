'use strict';
/* Opens a watch face saved in Google's Watch Face Format (the XML that Wear OS
   faces are made of) as a Lights Out custom face.

   Accepts watchface.xml on its own (its pictures are read from the drawable
   folders beside it) or the package it was exported in (.zip, .apk, .aab).
   Nothing is unpacked to disk and nothing in the file runs: the XML is read by
   the small parser below, without entities or external references, and the
   result goes through FaceCanvas.validateFace like any other face.

   What carries over: hands, pictures, shapes, text, time, date and moon. Spots
   for watch apps show tonight's timer instead. The rest (health, weather,
   animation, picture fonts) is left out and said so in `notes`. */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const faceCanvas = require('./faceCanvas');

const MAX_FILE = 40 * 1024 * 1024;
const MAX_ENTRIES = 6000;
const MAX_XML = 2 * 1024 * 1024;
const MAX_PICTURE = 8 * 1024 * 1024;
const MAX_NODES = 12000;
const MAX_DEPTH = 40;
const fail = code => { const e = new Error(code); e.code = code; return e; };

// -- the package ------------------------------------------------------------------
function readZip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw fail('NOT_A_PACKAGE');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  if (count > MAX_ENTRIES || count === 0xffff || at === 0xffffffff) throw fail('TOO_LARGE');
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw fail('NOT_A_PACKAGE');
    const n = buf.readUInt16LE(at + 28);
    entries.set(buf.toString('utf8', at + 46, at + 46 + n), {
      flags: buf.readUInt16LE(at + 8), method: buf.readUInt16LE(at + 10), size: buf.readUInt32LE(at + 20), full: buf.readUInt32LE(at + 24), start: buf.readUInt32LE(at + 42)
    });
    at += 46 + n + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  const read = (name, max) => {
    const e = entries.get(name);
    if (!e || e.flags & 1 || e.full > max || e.start + 30 > buf.length || buf.readUInt32LE(e.start) !== 0x04034b50) return null;
    const from = e.start + 30 + buf.readUInt16LE(e.start + 26) + buf.readUInt16LE(e.start + 28);
    const body = buf.subarray(from, from + e.size);
    try { return e.method === 0 ? Buffer.from(body) : e.method === 8 ? zlib.inflateRawSync(body, { maxOutputLength: max }) : null; } catch { return null; }
  };
  return { names: [...entries.keys()], read };
}

// -- the XML ----------------------------------------------------------------------
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unescapeXml = s => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, name) => {
  if (name[0] !== '#') return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
// A node is { name, attrs, kids, text }. DOCTYPE, comments and processing
// instructions are skipped, so there are no entities to expand.
function parseXml(source) {
  const text = source.replace(/^\ufeff/, '');
  const rootNode = { name: '', attrs: {}, kids: [], text: '' };
  const stack = [rootNode];
  const tag = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g;
  let last = 0, count = 0, m;
  while ((m = tag.exec(text))) {
    const top = stack[stack.length - 1];
    top.text += unescapeXml(text.slice(last, m.index));
    last = tag.lastIndex;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      if (stack.length < 2 || top.name !== m[2]) throw fail('BAD_XML');
      stack.pop();
    } else if (m[3]) {
      if (++count > MAX_NODES || stack.length > MAX_DEPTH) throw fail('TOO_LARGE');
      const node = { name: m[3], attrs: {}, kids: [], text: '' };
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[a[1]] = unescapeXml(a[2] ?? a[3]);
      top.kids.push(node);
      if (!m[5]) stack.push(node);
    }
  }
  if (stack.length !== 1 || !rootNode.kids.length) throw fail('BAD_XML');
  return rootNode.kids[0];
}

// -- the face ---------------------------------------------------------------------
const TIME_WORDS = { hh: '{hh}', h: '{h}', mm: '{mm}', m: '{mm}', ss: '{ss}', s: '{ss}', a: '{ampm}' };
const SOURCES = {
  HOUR_0_23: '{h}', HOUR_1_24: '{h}', HOUR_1_12: '{h}', HOUR_0_11: '{h}', HOUR_0_23_Z: '{hh}', HOUR_1_24_Z: '{hh}', HOUR_1_12_Z: '{hh}', HOUR_0_11_Z: '{hh}',
  MINUTE: '{mm}', MINUTE_Z: '{mm}', SECOND: '{ss}', SECOND_Z: '{ss}', AMPM_STRING: '{ampm}',
  DAY: '{day}', DAY_Z: '{day}', DAY_OF_WEEK_F: '{weekday}', DAY_OF_WEEK_S: '{wd}', MONTH_F: '{month}', MONTH_S: '{mon}', YEAR: '{year}', MOON_PHASE_TYPE_STRING: '{moon}'
};
// Where a watch shows an app's data, Lights Out shows tonight's, in this order.
const SLOT_TEXT = ['{plan}', '{ends}', '{next}', '{wd} {day}', '{moon}'];
const WEIGHTS = { THIN: '300', EXTRA_LIGHT: '300', LIGHT: '300', NORMAL: '400', MEDIUM: '600', SEMI_BOLD: '600', BOLD: '800', EXTRA_BOLD: '800', BLACK: '800', EXTRA_BLACK: '800' };
const kid = (node, name) => node.kids.find(k => k.name === name);
const num = (v, def = 0) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) ? n : def; };

// picture(name, under): a data URL FaceCanvas accepts, or null.
function convert(root, { name, picture }) {
  if (root.name !== 'WatchFace') throw fail('NOT_A_WATCH_FACE');
  const scene = kid(root, 'Scene');
  const width = num(root.attrs.width), height = num(root.attrs.height);
  if (!scene || !(width > 0) || !(height > 0)) throw fail('NOT_A_WATCH_FACE');
  const unit = 100 / Math.min(width, height);
  const X = v => (v - width / 2) * unit + 50, Y = v => (v - height / 2) * unit + 50, L = v => v * unit;
  const notes = new Set(), images = {}, layers = [], known = new Map();
  let slots = 0;

  // The maker's default choice for each option the watch would offer.
  const config = new Map();
  for (const c of kid(root, 'UserConfigurations')?.kids || []) {
    const pick = c.kids.find(o => o.attrs.id === c.attrs.defaultValue) || c.kids[0];
    config.set(c.attrs.id, c.name === 'ColorConfiguration' ? { colors: String(pick?.attrs.colors || '').trim().split(/\s+/) } : { id: c.attrs.defaultValue });
  }
  // '#AARRGGBB', '#RRGGBB' or [CONFIGURATION.id.n] as { hex, alpha }.
  function color(value, def = '#ffffff') {
    const ref = /^\[CONFIGURATION\.([\w-]+)(?:\.(\d+))?\]$/.exec(String(value || '').trim());
    const raw = ref ? config.get(ref[1])?.colors?.[Number(ref[2] || 0)] : String(value || '').trim();
    const m = /^#([0-9a-f]{2})?([0-9a-f]{6})$/i.exec(raw || '');
    if (!m) { if (value) notes.add('Colours that change by themselves keep one colour.'); return { hex: def, alpha: 1 }; }
    return { hex: `#${m[2].toLowerCase()}`, alpha: m[1] ? parseInt(m[1], 16) / 255 : 1 };
  }
  function paint(node) {
    const grad = node.kids.find(k => /Gradient$/.test(k.name));
    const list = grad ? String(grad.attrs.colors || '').trim().split(/\s+/) : [];
    if (!grad || list.length < 2 || grad.name === 'SweepGradient') return { paint: color(node.attrs.color).hex, alpha: color(node.attrs.color).alpha };
    const at = String(grad.attrs.positions || '').trim().split(/\s+/).map(Number);
    const keep = list.length <= 4 ? list.map((_, i) => i) : [0, Math.round((list.length - 1) / 3), Math.round((list.length - 1) * 2 / 3), list.length - 1];
    const stops = keep.map(i => ({ at: Number.isFinite(at[i]) && at.length === list.length ? at[i] : i / (list.length - 1), color: color(list[i]).hex }));
    const g = grad.attrs, angle = Math.atan2(num(g.endY) - num(g.startY), num(g.endX) - num(g.startX)) * 180 / Math.PI + 90;
    return { paint: { type: grad.name === 'RadialGradient' ? 'radial' : 'linear', angle: (angle + 360) % 360, stops }, alpha: 1 };
  }
  const back = color(scene.attrs.backgroundColor, '#000000').hex;
  // `under`: the colour behind a picture that fills the face first, so it can
  // be stored without clear parts and keep its detail.
  function imageId(resource, under) {
    const key = String(resource || '').replace(/^@?drawable\//, '');
    if (known.has(key)) return known.get(key);
    let id = null;
    if (Object.keys(images).length >= faceCanvas.MAX_IMAGES) notes.add(`It has more than ${faceCanvas.MAX_IMAGES} pictures. The first ${faceCanvas.MAX_IMAGES} are used.`);
    else {
      const url = /^\w+$/.test(key) ? picture(key, under) : null;
      if (url) { id = `p${Object.keys(images).length + 1}`; images[id] = url; } else notes.add('A picture is missing or could not be read.');
    }
    known.set(key, id);
    return id;
  }
  const add = (type, at, more) => layers.push({ type, opacity: at.alpha, rotate: at.angle || 0, ...more });
  const turnOf = text => (/\[SECOND|_SECOND\b|MILLISECOND/.test(text) ? 'second' : /\[MINUTE/.test(text) ? 'minute' : /\[HOUR/.test(text) ? 'hour' : 'none');

  function drawImage(node, at, resource, turn) {
    const a = node.attrs, w = num(a.width), h = num(a.height), x = at.x + num(a.x), y = at.y + num(a.y);
    const id = imageId(resource, !layers.length && w >= width * 0.95 && h >= height * 0.95 ? back : '');
    if (a.tintColor) notes.add('Tinted pictures show their own colours.');
    if (!id) return;
    add('image', at, { image: id, x: X(x + w / 2), y: Y(y + h / 2), w: L(w), h: L(h), fit: 'contain', turn, px: X(x + w * num(a.pivotX, 0.5)), py: Y(y + h * num(a.pivotY, 0.5)) });
  }

  function drawText(node, at, box, font, value, align) {
    const c = color(node.attrs.tintColor || font?.attrs.color);
    const side = { START: 'start', LEFT: 'start', END: 'end', RIGHT: 'end' }[align] || 'middle';
    const x = side === 'start' ? box.x : side === 'end' ? box.x + box.w : box.x + box.w / 2;
    if (!/^(SYNC_TO_DEVICE)?$/.test(font?.attrs.family || '')) notes.add('Text uses a Windows font in place of the watch one.');
    add('text', { ...at, alpha: at.alpha * c.alpha }, { text: value, x: X(x), y: Y(box.y + box.h / 2), size: L(num(font?.attrs.size, box.h * 0.7)), weight: WEIGHTS[font?.attrs.weight] || '400', color: c.hex, align: side });
  }

  // The words of a Text node: plain words, or a template filled from the sources.
  function wordsOf(node) {
    const template = node.kids.find(k => k.name === 'Template') || node.kids.map(k => kid(k, 'Template')).find(Boolean);
    if (!template) return node.kids.reduce((s, k) => s + k.text, node.text).replace(/\s+/g, ' ').trim();
    const values = template.kids.filter(k => k.name === 'Parameter').map(p => {
      const e = String(p.attrs.expression || '').trim();
      const source = /^\[(\w+)\]$/.exec(e);
      if (source) return SOURCES[source[1]] || null;
      return /[[\]()]/.test(e) ? null : e.replace(/^"|"$/g, '');
    });
    if (values.includes(null)) return null;
    let i = 0;
    return template.text.replace(/%(?:0?\d*)[sd]/g, () => values[i++] ?? '').replace(/\s+/g, ' ').trim();
  }

  const DRAW = {
    Group(node, at) { walk(node, { ...at, x: at.x + num(node.attrs.x), y: at.y + num(node.attrs.y) }); },
    PartImage(node, at) {
      const img = kid(node, 'Image') || kid(node, 'Images')?.kids[0];
      if (!img) return;
      const spin = node.kids.find(k => k.name === 'Transform' && k.attrs.target === 'angle');
      drawImage(node, at, img.attrs.resource, spin ? turnOf(String(spin.attrs.value)) : 'none');
    },
    PartDraw(node, at) {
      const ox = at.x + num(node.attrs.x), oy = at.y + num(node.attrs.y);
      for (const s of node.kids) {
        const a = s.attrs, fill = kid(s, 'Fill'), line = kid(s, 'Stroke');
        if (!fill && !line) { if (['Arc', 'Ellipse', 'Rectangle', 'RoundRectangle', 'Line'].includes(s.name)) notes.add('Some fine line styles are left out.'); continue; }
        const f = fill ? paint(fill) : { paint: '', alpha: 1 }, c = line ? color(line.attrs.color) : { hex: '', alpha: 1 };
        const look = { ...at, alpha: at.alpha * (fill ? f.alpha : c.alpha) };
        const edge = { stroke: c.hex, strokeWidth: line ? L(num(line.attrs.thickness, 1)) : 0 };
        const w = num(a.width), h = num(a.height), mid = { x: X(ox + num(a.x) + w / 2), y: Y(oy + num(a.y) + h / 2) };
        if (s.name === 'Ellipse' && Math.abs(w - h) <= 1) add('circle', look, { ...mid, r: L(w / 2), fill: f.paint, ...edge });
        else if (s.name === 'Rectangle' || s.name === 'RoundRectangle' || s.name === 'Ellipse') add('rect', look, { ...mid, w: L(w), h: L(h), rx: s.name === 'Ellipse' ? L(Math.min(w, h) / 2) : L(num(a.cornerRadiusX)), fill: f.paint, ...edge });
        else if (s.name === 'Arc') {
          const start = num(a.startAngle), end = num(a.endAngle, 360);
          const sweep = kid(s, 'Transform') ? null : Math.min(360, Math.abs(end - start));
          if (sweep === null) { notes.add('Rings that follow watch data are left out.'); continue; }
          add('arc', look, { x: X(ox + num(a.centerX)), y: Y(oy + num(a.centerY)), r: L(w / 2), width: edge.strokeWidth, start: Math.min(start, end) % 360, sweep, color: c.hex, cap: line.attrs.cap === 'ROUND' ? 'round' : 'butt' });
        } else if (s.name === 'Line') {
          const dx = num(a.endX) - num(a.startX), dy = num(a.endY) - num(a.startY);
          add('rect', { ...look, angle: (look.angle || 0) + Math.atan2(dy, dx) * 180 / Math.PI }, { x: X(ox + (num(a.startX) + num(a.endX)) / 2), y: Y(oy + (num(a.startY) + num(a.endY)) / 2), w: L(Math.hypot(dx, dy)), h: edge.strokeWidth, rx: line.attrs.cap === 'ROUND' ? edge.strokeWidth / 2 : 0, fill: c.hex });
        }
      }
    },
    PartText(node, at) {
      const t = kid(node, 'Text');
      if (!t) { notes.add('Text that runs around a circle is left out.'); return; }
      const font = kid(t, 'Font') || t.kids.map(k => kid(k, 'Font')).find(Boolean);
      const words = wordsOf(font || t);
      if (words === null) { notes.add('Health, weather and other watch data are left out.'); return; }
      const a = node.attrs;
      if (words) drawText(node, at, { x: at.x + num(a.x), y: at.y + num(a.y), w: num(a.width), h: num(a.height) }, font, words, t.attrs.align);
    },
    DigitalClock(node, at) {
      for (const t of node.kids.filter(k => k.name === 'TimeText')) {
        const a = t.attrs, parts = String(a.format || '').split(/([a-z]+(?:_\d+)?)/i);
        const value = parts.map((p, i) => (i % 2 ? TIME_WORDS[p] ?? null : p));
        if (num(a.alpha, 255) === 0) continue;
        if (value.includes(null)) { notes.add('A clock made of single picture digits is left out.'); continue; }
        drawText(t, { ...at, alpha: at.alpha * num(a.alpha, 255) / 255 }, { x: at.x + num(node.attrs.x) + num(a.x), y: at.y + num(node.attrs.y) + num(a.y), w: num(a.width), h: num(a.height) }, kid(t, 'Font'), value.join(''), a.align || 'START');
      }
    },
    AnalogClock(node, at) {
      for (const [tag, turn] of [['HourHand', 'hour'], ['MinuteHand', 'minute'], ['SecondHand', 'second']]) {
        for (const hand of node.kids.filter(k => k.name === tag)) {
          const alpha = num(hand.attrs.alpha, 255) / 255;
          if (alpha) drawImage(hand, { ...at, x: at.x + num(node.attrs.x), y: at.y + num(node.attrs.y), alpha: at.alpha * alpha }, hand.attrs.resource, turn);
        }
      }
    },
    ComplicationSlot(node, at) {
      const text = SLOT_TEXT[slots++], a = node.attrs, w = num(a.width), h = num(a.height);
      notes.add('Spots for watch apps show tonight\u2019s timer, the date or the moon.');
      if (text) add('text', at, { text, x: X(at.x + num(a.x) + w / 2), y: Y(at.y + num(a.y) + h / 2), size: Math.max(3, Math.min(L(h) * 0.34, L(w) * 0.2)), weight: '600', color: '#f2f7f8', align: 'middle' });
    },
    Condition(node, at) { const d = kid(node, 'Default'); notes.add('Parts that change with a condition show their usual state.'); if (d) walk(d, at); },
    ListConfiguration(node, at) { option(node, at, 'ListOption'); },
    BooleanConfiguration(node, at) { option(node, at, 'BooleanOption'); }
  };
  function option(node, at, tag) {
    const want = config.get(node.attrs.id)?.id, list = node.kids.filter(k => k.name === tag);
    const chosen = list.find(o => o.attrs.id === want) || list[0];
    if (chosen) walk(chosen, at);
  }
  function walk(node, at) {
    for (const k of node.kids) {
      if (!Object.hasOwn(DRAW, k.name)) {
        if (!['Variant', 'Transform', 'Fill', 'Stroke', 'Metadata', 'BoundingOval', 'BoundingBox'].includes(k.name)) notes.add('Some watch-only parts are left out.');
        continue;
      }
      // Fully clear means it only shows on the watch's always-on screen.
      const alpha = num(k.attrs.alpha, 255) / 255;
      if (alpha <= 0) continue;
      if (k.kids.some(t => t.name === 'Transform' && (t.attrs.target !== 'angle' || kid(t, 'Animation')))) notes.add('Moving parts other than hands stay still.');
      const angle = num(k.attrs.angle);
      if (angle && k.name === 'Group') notes.add('Turned groups are shown upright.');
      DRAW[k.name](k, { ...at, alpha: at.alpha * alpha, angle: k.name === 'Group' ? at.angle : at.angle + angle });
    }
  }
  walk(scene, { x: 0, y: 0, alpha: 1, angle: 0 });
  if (!layers.length) throw fail('NOTHING_TO_SHOW');
  if (layers.length > faceCanvas.MAX_LAYERS) notes.add(`It has more than ${faceCanvas.MAX_LAYERS} parts. The first ${faceCanvas.MAX_LAYERS} are used.`);
  const clamp = (v, spec) => Math.min(spec.max, Math.max(spec.min, v));
  layers.forEach((layer, i) => {   // keep every number inside the format's own range
    layer.id = `w${i + 1}`;
    for (const [key, kind, opts] of [...faceCanvas.COMMON, ...faceCanvas.LAYER_TYPES[layer.type].fields]) if (kind === 'num' && typeof layer[key] === 'number') layer[key] = clamp(layer[key], opts);
  });
  const result = faceCanvas.validateFace({ lightsOutCustomFace: 1, for: 'clock', name: name || 'Watch face', background: back, images, layers: layers.slice(0, faceCanvas.MAX_LAYERS) });
  if (!result.ok) throw fail(result.error);
  return { face: result.face, notes: [...notes] };
}

// The best picture for a drawable name: the sharpest folder first.
const DENSITY = ['nodpi', 'xxxhdpi', 'xxhdpi', 'xhdpi', 'hdpi'];
const rank = folder => { const i = DENSITY.findIndex(d => folder.endsWith(d)); return i < 0 ? DENSITY.length : i; };

// encode(bytes, under): turns picture bytes into an accepted data URL, or null;
// laid on the colour `under` when one is given.
function openWatchFace(filePath, encode) {
  try {
    const info = fs.statSync(filePath);
    if (!info.isFile()) throw fail('NOT_A_WATCH_FACE');
    if (info.size > MAX_FILE) throw fail('TOO_LARGE');
    const bytes = fs.readFileSync(filePath);
    const base = path.basename(filePath).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    let xml, find;
    if (bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50) {
      const zip = readZip(bytes);
      const sheet = zip.names.filter(n => /(^|\/)res\/raw\/watchface\.xml$/i.test(n)).sort((a, b) => a.length - b.length)[0] || zip.names.find(n => /(^|\/)watchface\.xml$/i.test(n));
      if (!sheet) throw fail('NOT_A_WATCH_FACE');
      xml = zip.read(sheet, MAX_XML);
      const pictures = new Map();
      for (const n of zip.names) {
        const m = /(?:^|\/)(drawable[\w-]*|mipmap[\w-]*)\/(\w+)\.(?:png|webp|jpe?g)$/i.exec(n);
        if (m && (!pictures.has(m[2]) || rank(m[1]) < rank(pictures.get(m[2]).folder))) pictures.set(m[2], { folder: m[1], n });
      }
      find = key => (pictures.has(key) ? zip.read(pictures.get(key).n, MAX_PICTURE) : null);
    } else {
      if (bytes.length > MAX_XML) throw fail('TOO_LARGE');
      xml = bytes;
      const res = path.dirname(path.dirname(filePath));
      let folders = [];
      try { folders = fs.readdirSync(res, { withFileTypes: true }).filter(d => d.isDirectory() && /^drawable[\w-]*$/.test(d.name)).map(d => d.name).sort((a, b) => rank(a) - rank(b)); } catch { /* no pictures beside it */ }
      find = key => {
        for (const folder of folders) for (const ext of ['png', 'webp', 'jpg', 'jpeg']) {
          const f = path.join(res, folder, `${key}.${ext}`);
          try { const s = fs.lstatSync(f); if (s.isFile() && s.size <= MAX_PICTURE) return fs.readFileSync(f); } catch { /* next */ }
        }
        return null;
      };
    }
    if (!xml) throw fail('NOT_A_WATCH_FACE');
    const picture = (key, under) => {
      const found = find(key);
      const header = found && faceCanvas.pictureHeader(found);
      if (!header || faceCanvas.pictureSizeProblem(header)) return null;
      const url = encode(found, under);
      return url && faceCanvas.checkImage(url).ok ? url : null;
    };
    const name = /^(watchface|app release|base)$/i.test(base) ? 'Watch face' : base.slice(0, 60);
    return { ok: true, ...convert(parseXml(xml.toString('utf8')), { name, picture }) };
  } catch (e) {
    return { ok: false, error: typeof e.code === 'string' && /^[A-Z_]+$/.test(e.code) && !/^E[A-Z]+$/.test(e.code) ? e.code : 'NOT_A_WATCH_FACE' };
  }
}

module.exports = { openWatchFace, parseXml, convert, readZip };
