'use strict';

// Countdown steps on the Schedule page: light changes at set minutes left on
// the timer (countdownSteps.js runs them). Every write is textContent.
(() => {
  const api = window.electronAPI;
  const $ = id => document.getElementById(id);
  const section = $('sch-countdown-steps');
  if (!section || !api || !api.getCountdownSteps) { if (section) section.hidden = true; return; }

  let steps = [];
  let lights = [];
  const names = () => Object.fromEntries(lights.map(l => [l.id, l.name]));
  const STATE_WORDS = { done: 'Done tonight', failed: 'Did not work tonight', skipped: 'Skipped: the timer was shorter', 'test-mode': 'Test Mode: no light changed', running: 'Changing now', waiting: 'Waiting' };

  function status(text, tone) {
    const s = $('cstep-status');
    s.hidden = !text;
    s.textContent = text || '';
    if (tone) s.dataset.tone = tone; else delete s.dataset.tone;
  }

  function describe(step) {
    const n = names();
    const who = step.ids.length === 1 ? (n[step.ids[0]] || '1 light') : step.ids.every(id => n[id]) && step.ids.length <= 3 ? step.ids.map(id => n[id]).join(', ') : `${step.ids.length} lights`;
    const what = step.action === 'off' ? 'switch off' : step.action === 'dim' ? `dim to ${step.level}%` : 'warm white';
    return `${who}: ${what}`;
  }

  function render(run = []) {
    const list = $('cs-list');
    list.replaceChildren();
    const byId = new Map(run.map(r => [r.id, r]));
    for (const step of steps) {
      const li = document.createElement('li');
      li.className = 'lr-card cs-card';
      const when = document.createElement('span');
      when.className = 'cs-when';
      when.textContent = `${step.minutesLeft} min left`;
      const what = document.createElement('span');
      what.className = 'cs-what';
      what.textContent = describe(step);
      const r = byId.get(step.id);
      if (r) {
        const st = document.createElement('span');
        st.className = 'cs-state';
        st.textContent = STATE_WORDS[r.state] || '';
        what.append(st);
      }
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-quiet btn-compact';
      del.textContent = 'Remove';
      del.setAttribute('aria-label', `Remove the ${step.minutesLeft} minutes left step`);
      del.addEventListener('click', () => save(steps.filter(s => s.id !== step.id), 'Step removed.'));
      li.append(when, what, del);
      list.append(li);
    }
    list.hidden = steps.length === 0;
    $('cs-empty').hidden = steps.length > 0;
    $('btn-add-countdown-step').disabled = steps.length >= 6;
  }

  async function load() {
    try {
      const [r, l] = await Promise.all([api.getCountdownSteps(), api.listLights ? api.listLights() : null]);
      steps = (r && r.steps) || [];
      lights = (l && l.ready && Array.isArray(l.lights)) ? l.lights : [];
      render((r && r.run) || []);
    } catch { status('Countdown steps could not be read.', 'error'); }
  }

  async function save(next, okText) {
    const r = await api.setCountdownSteps(next.map(({ id, minutesLeft, ids, action, level }) => ({ id, minutesLeft, ids, action, level })));
    if (!r || !r.success) { status((r && r.message) || 'The step was not saved.', 'error'); return false; }
    steps = r.steps;
    render();
    status(r.note || okText, '');
    return true;
  }

  function openForm() {
    const form = $('cs-form');
    const box = $('cs-lights');
    box.querySelectorAll('label').forEach(n => n.remove());
    if (!lights.length) { status('Set up and verify your lights in Settings › Lights first.', 'warn'); return; }
    for (const l of lights) {
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = l.id;
      label.append(cb, document.createTextNode(l.room ? `${l.name} (${l.room})` : l.name));
      box.append(label);
    }
    form.hidden = false;
    $('btn-add-countdown-step').setAttribute('aria-expanded', 'true');
    $('cs-minutes').focus();
  }
  function closeForm() {
    $('cs-form').hidden = true;
    $('btn-add-countdown-step').setAttribute('aria-expanded', 'false');
    $('btn-add-countdown-step').focus();
  }

  $('btn-add-countdown-step').addEventListener('click', async () => { await load(); openForm(); });
  $('btn-cs-cancel').addEventListener('click', closeForm);
  $('cs-action').addEventListener('change', () => { $('cs-level-field').hidden = $('cs-action').value !== 'dim'; });
  $('cs-form').addEventListener('submit', async e => {
    e.preventDefault();
    const ids = [...$('cs-lights').querySelectorAll('input:checked')].map(i => i.value);
    const step = { id: `step-${Date.now().toString(36)}`, minutesLeft: Number($('cs-minutes').value), ids, action: $('cs-action').value };
    if (step.action === 'dim') step.level = Number($('cs-level').value);
    if (await save([...steps, step], 'Step saved. It runs on the next real timer.')) closeForm();
  });

  load();
  window.LightsOutCountdownSteps = { load, get steps() { return steps; } };
})();
