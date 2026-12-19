'use strict';

// Proof › Nightly proof: the 30-night grid (sleepGrid.js via 'proof-grid').
// Free for everyone. Every write is textContent.
(() => {
  const api = window.electronAPI;
  const $ = id => document.getElementById(id);
  const box = $('sleep-grid');
  if (!box || !api || !api.getProofGrid) return;
  const ORDER = ['confirmed', 'ended', 'refuted', 'cancelled', 'test', 'none'];

  function dateWords(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!m) return String(key || '');
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  }

  async function render() {
    let g = null;
    try { g = await api.getProofGrid(); } catch { g = null; }
    const cells = $('sleep-grid-cells');
    const note = $('sleep-grid-note');
    cells.replaceChildren();
    $('sleep-grid-legend').replaceChildren();
    $('sleep-grid-sum').textContent = '';
    box.hidden = false;
    if (!g || !g.success) {
      cells.hidden = true;
      note.hidden = false;
      note.textContent = (g && g.message) || 'The night grid is not available right now.';
      return;
    }
    cells.hidden = false;
    note.hidden = true;
    const last = g.nights.length - 1;
    g.nights.forEach((n, i) => {
      const li = document.createElement('li');
      li.className = 'sg-cell';
      li.dataset.state = n.state;
      if (i === last) li.dataset.today = 'true';
      const words = `${dateWords(n.night)}: ${n.label}`;
      li.title = words;
      li.setAttribute('aria-label', words);
      cells.append(li);
    });
    const c = g.counts || {};
    $('sleep-grid-sum').textContent = `${c.confirmed || 0} confirmed by Windows · ${(c.confirmed || 0) + (c.ended || 0) + (c.refuted || 0)} nights with a real run`;
    for (const s of ORDER) {
      if (!c[s] && s !== 'confirmed' && s !== 'none') continue;
      const li = document.createElement('li');
      const sw = document.createElement('span');
      sw.className = 'sg-cell';
      sw.dataset.state = s;
      li.append(sw, document.createTextNode((g.labels && g.labels[s]) || s));
      $('sleep-grid-legend').append(li);
    }
  }

  render();
  api.onProStatusChanged?.(() => render());
  window.LightsOutSleepGrid = { render };
})();
