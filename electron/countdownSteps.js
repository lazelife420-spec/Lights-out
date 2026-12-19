'use strict';

// Countdown steps: light changes at set minutes left on tonight's timer,
// e.g. "gaming lights off at 30 min left, ceiling dim at 20, lamp warm at 10".
// Revived from the June multi-trigger idea (f0ec699) on today's light
// control: every change goes through lightControl.setLights, so it is checked
// against the verified setup and the light leaves the countdown dim the same
// way a change made by hand does (it stays as the step set it, cancel included).
//
// Rules:
// - each step fires at most once per run, when the countdown crosses it;
// - a step at or above the run's full length is skipped (a 20-minute timer
//   never fires a "30 min left" step at start);
// - Test Mode never touches a light: the step is recorded as "would have";
// - a snooze that moves the countdown back above a fired step does not fire
//   it again; a new run starts fresh.
// Pure and injected: no Electron, no providers.

const MAX_STEPS = 6;
const MAX_LIGHTS = 24;
const MINUTES = Object.freeze([1, 240]);
const DIM_LEVEL = Object.freeze([10, 90]);
const ACTIONS = Object.freeze(['off', 'dim', 'warm']);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function changeFor(step) {
  if (step.action === 'off') return { on: false };
  if (step.action === 'dim') return { on: true, level: step.level };
  return { on: true, white: 2200 };
}

function describe(step, names = {}) {
  const who = step.ids.length === 1 ? (names[step.ids[0]] || '1 light') : `${step.ids.length} lights`;
  const what = step.action === 'off' ? 'off' : step.action === 'dim' ? `dim to ${step.level}%` : 'warm';
  return `${step.minutesLeft} min left: ${who} ${what}`;
}

function validateStep(input, index = 0) {
  if (!isObj(input)) return { success: false, code: 'INVALID_STEP', message: 'A countdown step is not valid.' };
  const minutesLeft = Number(input.minutesLeft);
  if (!Number.isInteger(minutesLeft) || minutesLeft < MINUTES[0] || minutesLeft > MINUTES[1]) {
    return { success: false, code: 'INVALID_MINUTES', message: `Minutes left must be a whole number from ${MINUTES[0]} to ${MINUTES[1]}.` };
  }
  const ids = Array.isArray(input.ids) ? [...new Set(input.ids.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 64))] : [];
  if (!ids.length) return { success: false, code: 'NO_LIGHTS', message: 'Choose at least one light for this step.' };
  if (ids.length > MAX_LIGHTS) return { success: false, code: 'TOO_MANY_LIGHTS', message: `A step can change at most ${MAX_LIGHTS} lights.` };
  if (!ACTIONS.includes(input.action)) return { success: false, code: 'INVALID_ACTION', message: 'A step switches lights off, dims them or warms them.' };
  const step = { id: typeof input.id === 'string' && /^[a-z0-9-]{1,40}$/.test(input.id) ? input.id : `step-${index + 1}`, minutesLeft, ids, action: input.action };
  if (input.action === 'dim') {
    const level = Number(input.level);
    if (!Number.isInteger(level) || level < DIM_LEVEL[0] || level > DIM_LEVEL[1]) {
      return { success: false, code: 'INVALID_LEVEL', message: `Dim to a level from ${DIM_LEVEL[0]}% to ${DIM_LEVEL[1]}%.` };
    }
    step.level = level;
  }
  return { success: true, step };
}

function validateSteps(input) {
  const list = isObj(input) && Array.isArray(input.steps) ? input.steps : Array.isArray(input) ? input : null;
  if (!list) return { success: false, code: 'INVALID_STEPS', message: 'The countdown steps are not valid.' };
  if (list.length > MAX_STEPS) return { success: false, code: 'TOO_MANY_STEPS', message: `At most ${MAX_STEPS} countdown steps.` };
  const steps = [];
  const seen = new Set();
  for (let i = 0; i < list.length; i++) {
    const r = validateStep(list[i], i);
    if (!r.success) return r;
    let id = r.step.id;
    while (seen.has(id)) id = `${id}-x`;
    seen.add(id);
    steps.push({ ...r.step, id });
  }
  steps.sort((a, b) => b.minutesLeft - a.minutesLeft);
  return { success: true, steps };
}

// Steps that should fire now, given the run's length and what already fired.
function dueSteps(steps, { remainingSeconds, totalSeconds, done }) {
  const remaining = Number(remainingSeconds);
  if (!Number.isFinite(remaining) || remaining <= 0) return [];
  return steps.filter(s => !done.has(s.id)
    && s.minutesLeft * 60 < Number(totalSeconds)
    && remaining <= s.minutesLeft * 60);
}

function createCountdownSteps({ getSteps, apply, log = () => {} }) {
  let run = null;
  function start({ totalSeconds, dryRun }) {
    const v = validateSteps(getSteps() || []);
    const steps = v.success ? v.steps : [];
    run = { totalSeconds: Number(totalSeconds) || 0, dryRun: Boolean(dryRun), steps, done: new Set(), results: new Map() };
    for (const s of steps) if (s.minutesLeft * 60 >= run.totalSeconds) run.results.set(s.id, { state: 'skipped', note: 'The timer was shorter than this step.' });
    return summary();
  }
  async function tick(remainingSeconds) {
    if (!run || !run.steps.length) return [];
    const due = dueSteps(run.steps, { remainingSeconds, totalSeconds: run.totalSeconds, done: run.done });
    const fired = [];
    for (const s of due) {
      run.done.add(s.id);
      if (run.dryRun) {
        run.results.set(s.id, { state: 'test-mode', note: 'Test Mode: no light was changed.' });
        log(`countdown step ${s.id} (Test Mode, not applied)`);
        fired.push(s.id);
        continue;
      }
      run.results.set(s.id, { state: 'running' });
      let r = null;
      try { r = await apply({ ids: s.ids, change: changeFor(s) }); } catch (e) { r = { success: false, message: e && e.message }; }
      run.results.set(s.id, r && r.success ? { state: 'done', note: r.message || '' } : { state: 'failed', note: (r && r.message) || 'The lights did not answer.' });
      log(`countdown step ${s.id} ${r && r.success ? 'applied' : 'failed'}`);
      fired.push(s.id);
    }
    return fired;
  }
  function stop() { const last = summary(); run = null; return last; }
  function summary() {
    if (!run) return [];
    return run.steps.map(s => ({ id: s.id, minutesLeft: s.minutesLeft, action: s.action, ...(run.results.get(s.id) || { state: 'waiting' }) }));
  }
  return { start, tick, stop, summary, active: () => Boolean(run && run.steps.length) };
}

module.exports = { MAX_STEPS, ACTIONS, validateStep, validateSteps, dueSteps, changeFor, describe, createCountdownSteps };
