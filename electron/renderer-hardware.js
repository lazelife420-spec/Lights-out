/* global scheduleRules */
// The hardware on each page (hardware.css). Drawing only: it reads what the
// pages already show and never changes a light, a rule or a run.
//
// - Schedule: the week drum. Seven night lanes, noon to noon, with each weekly
//   rule's countdown as a lit block at its real time, and a needle at now.
// - Lights: the colour and level each lens glows with.
const HardwareModel = (() => {
  'use strict';
  const DAYS = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
  const DAY = 1440;

  // Percent along a noon-to-noon lane. A time before noon belongs to the
  // night that began the day before.
  function lanePlace(dayIndex, minuteOfDay) {
    const late = minuteOfDay < DAY / 2;
    return { lane: (dayIndex + (late ? 6 : 0)) % 7, at: ((minuteOfDay + DAY / 2) % DAY) / DAY * 100 };
  }

  // Weekly rules only: a monthly or one-date rule has no place on a week that
  // repeats, and the list under the drum still shows it.
  function weekBlocks(rules) {
    const out = [];
    for (const rule of Array.isArray(rules) ? rules : []) {
      if (!rule || (rule.repeat && rule.repeat !== 'weekly')) continue;
      const t = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(rule.time || '');
      if (!t) continue;
      const minutes = Math.max(5, Math.min(DAY, Number(rule.durationMinutes) || 60));
      for (const day of rule.days || []) {
        const index = DAYS.indexOf(day);
        if (index < 0) continue;
        const place = lanePlace(index, Number(t[1]) * 60 + Number(t[2]));
        out.push({
          lane: place.lane,
          at: place.at,
          width: Math.min(minutes / DAY * 100, 100 - place.at),
          on: rule.enabled !== false,
          test: rule.testMode === true,
          label: rule.label || 'Untitled'
        });
      }
    }
    return out;
  }

  // The colour a light shows: its own colour, or its white, as "r, g, b".
  function lampColor(light) {
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec((light && light.color) || '');
    if (hex) return hex.slice(1).map(h => parseInt(h, 16)).join(', ');
    return whiteColor(light && light.white);
  }
  // 2200 K to 6500 K, as a screen shows it: candle, warm, neutral, daylight.
  function whiteColor(kelvin) {
    const stops = [[2200, 255, 152, 62], [2700, 255, 178, 100], [4000, 255, 222, 182], [6500, 226, 236, 255]];
    const k = Math.max(2200, Math.min(6500, Number(kelvin) || 2700));
    const i = Math.max(1, stops.findIndex(s => s[0] >= k));
    const [a, b] = [stops[i - 1], stops[i]];
    const t = (k - a[0]) / (b[0] - a[0]);
    return [1, 2, 3].map(c => Math.round(a[c] + (b[c] - a[c]) * t)).join(', ');
  }

  return { DAYS, lanePlace, weekBlocks, lampColor, whiteColor };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = HardwareModel;

(() => {
  'use strict';
  if (typeof document === 'undefined') return;
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // ── Schedule ─────────────────────────────────────────────────────────────
  const drum = $('sch-drum');
  const list = $('schedule-rules-list');
  const NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function drawWeek() {
    if (!drum) return;
    const rules = typeof scheduleRules === 'undefined' ? [] : scheduleRules;
    const blocks = HardwareModel.weekBlocks(rules);
    const now = new Date();
    const here = HardwareModel.lanePlace(now.getDay(), now.getHours() * 60 + now.getMinutes());
    const lanes = NAMES.map((name, i) => {
      const lane = el('div', 'drum-lane');
      lane.classList.toggle('is-now', i === here.lane);
      const track = el('div', 'drum-track');
      for (const b of blocks.filter(x => x.lane === i)) {
        const block = el('i', 'drum-block');
        block.dataset.state = !b.on ? 'off' : b.test ? 'test' : 'on';
        block.style.left = `${b.at}%`;
        block.style.width = `${b.width}%`;
        block.title = b.label;
        track.append(block);
      }
      if (i === here.lane) {
        const needle = el('i', 'drum-needle');
        needle.style.left = `${here.at}%`;
        track.append(needle);
      }
      lane.append(el('span', 'drum-day', name), track);
      return lane;
    });
    const scale = el('div', 'drum-scale');
    for (const [at, hour] of [[0, 12], [25, 18], [50, 0], [75, 6]]) {
      const mark = el('span', null, new Date(2026, 0, 1, hour).toLocaleTimeString([], { hour: 'numeric' }));
      mark.style.left = `${at}%`;
      scale.append(mark);
    }
    drum.replaceChildren(scale, ...lanes);
  }
  if (drum && list) {
    new MutationObserver(drawWeek).observe(list, { childList: true });
    setInterval(() => { if (drum.offsetParent) drawWeek(); }, 60000);
    drawWeek();
  }

  // ── Lights ───────────────────────────────────────────────────────────────
  // While a fader is held the lens follows the hand; the bulb itself changes
  // on release, as before, and the row then shows what it really did.
  const lights = $('lights-list');
  lights?.addEventListener('input', event => {
    const row = event.target.closest('.light-row');
    const field = event.target.closest('.light-field');
    if (!row || !field) return;
    if (field.classList.contains('light-field--level')) row.style.setProperty('--lv', String(event.target.value / 100));
    else if (field.classList.contains('light-field--white')) row.style.setProperty('--bulb', HardwareModel.whiteColor(event.target.value));
    else if (field.classList.contains('light-field--color')) row.style.setProperty('--bulb', HardwareModel.lampColor({ color: event.target.value }));
  });
  window.lightsOutHardware = { lampColor: HardwareModel.lampColor, drawWeek };
})();
