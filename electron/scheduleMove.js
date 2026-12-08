/* Move one Schedule start from the Timer ring (renderer-hero.js drag).

   Pure: takes the built-in rule list and returns a new one; never writes,
   never starts anything. The caller saves through the Schedule page's own
   persistScheduleRules() path, so main re-reads the rules as after any edit.

   scope 'once' (just this one): a one-time rule is simply re-timed; a
   repeating rule gets this date in skipDates (calendarRecurrence.matchesDate
   then leaves it out) and a new one-time rule with the same label, length,
   ending, routine and Test Mode is added at the new time.
   scope 'all' (every time): the rule's time changes. Not offered when the
   move crosses midnight, because that would also change which days it runs.

   planSkip / planDelay are the one-tap "Skip next" and "30 min later"
   buttons under the ring: the same skipDates and one-time-rule moves. */
(function (root) {
  'use strict';

  const SNAP_MINUTES = 5;
  const MAX_SHIFT_MINUTES = 6 * 60;
  const MIN_LEAD_MS = 60 * 1000;

  function pad(n) { return String(n).padStart(2, '0'); }
  function dateKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function hhmm(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }

  // The occurrence uid main builds for a built-in rule (calendarProviders.js).
  function occurrenceUid(ruleId, key) { return `lo-default-${ruleId || 'rule'}-${key}`; }

  function findRuleForEvent(rules, evt) {
    if (!evt || evt.source !== 'builtin' || typeof evt.uid !== 'string') return null;
    const key = dateKey(new Date(evt.start));
    return (Array.isArray(rules) ? rules : []).find(r => r && occurrenceUid(r.id, key) === evt.uid) || null;
  }

  // A pointer angle (degrees clockwise from 12) on the 12-hour dial, read as
  // the time nearest the original start (within 6 h either way), snapped.
  function timeFromAngle(angle, originalStart) {
    const start = new Date(originalStart);
    const startDial = ((start.getHours() % 12) * 60 + start.getMinutes());
    const target = ((Number(angle) % 360) + 360) % 360 / 360 * 720;
    let delta = target - startDial;
    while (delta > 360) delta -= 720;
    while (delta <= -360) delta += 720;
    delta = Math.round(delta / SNAP_MINUTES) * SNAP_MINUTES;
    const next = new Date(start.getTime() + delta * 60000);
    next.setSeconds(0, 0);
    return next;
  }

  function shiftMinutes(date, minutes) {
    const next = new Date(new Date(date).getTime() + minutes * 60000);
    next.setSeconds(0, 0);
    return next;
  }

  // What the ring may offer for this move.
  function moveOptions(evt, rule, newStart, now = new Date()) {
    if (!rule || !evt) return { ok: false, reason: 'not-builtin' };
    const start = new Date(evt.start);
    const next = new Date(newStart);
    if (!Number.isFinite(next.getTime())) return { ok: false, reason: 'invalid' };
    if (next.getTime() - now.getTime() < MIN_LEAD_MS) return { ok: false, reason: 'past' };
    if (Math.abs(next - start) > MAX_SHIFT_MINUTES * 60000) return { ok: false, reason: 'too-far' };
    if (next.getTime() === start.getTime()) return { ok: false, reason: 'unchanged' };
    const sameDay = dateKey(next) === dateKey(start);
    const repeating = (rule.repeat || 'weekly') !== 'once';
    return { ok: true, once: true, all: repeating && sameDay, repeating };
  }

  function planMove(rules, { evt, newStart, scope, now = new Date(), newId } = {}) {
    const list = JSON.parse(JSON.stringify(Array.isArray(rules) ? rules : []));
    const rule = findRuleForEvent(list, evt);
    const opts = moveOptions(evt, rule, newStart, now);
    if (!opts.ok) return { ok: false, reason: opts.reason };
    const next = new Date(newStart);
    const time = hhmm(next);
    if (scope === 'all') {
      if (!opts.all) return { ok: false, reason: 'scope' };
      rule.time = time;
      return { ok: true, rules: list, rule };
    }
    if (scope !== 'once') return { ok: false, reason: 'scope' };
    if (!opts.repeating) {
      rule.time = time;
      rule.date = dateKey(next);
      return { ok: true, rules: list, rule };
    }
    const today = dateKey(now);
    const skip = dateKey(new Date(evt.start));
    rule.skipDates = [...new Set([...(Array.isArray(rule.skipDates) ? rule.skipDates : []), skip])]
      .filter(k => typeof k === 'string' && k >= today).sort();
    const added = {
      id: newId || `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      label: rule.label || 'Lights out',
      time,
      durationMinutes: rule.durationMinutes,
      action: rule.action,
      days: Array.isArray(rule.days) ? [...rule.days] : undefined,
      repeat: 'once',
      date: dateKey(next),
      monthDays: [],
      months: Array.isArray(rule.months) ? [...rule.months] : undefined,
      profileId: rule.profileId || null,
      testMode: Boolean(rule.testMode),
      enabled: true,
      movedFrom: rule.id
    };
    for (const k of Object.keys(added)) if (added[k] === undefined) delete added[k];
    list.push(added);
    return { ok: true, rules: list, rule, added };
  }

  // One tap: skip the next start. A repeating rule gets that date in
  // skipDates (it runs again on its next day); a one-time rule is switched
  // off, kept in the list so it can be switched back on.
  function planSkip(rules, { evt, now = new Date() } = {}) {
    const list = JSON.parse(JSON.stringify(Array.isArray(rules) ? rules : []));
    const rule = findRuleForEvent(list, evt);
    if (!rule) return { ok: false, reason: 'not-builtin' };
    const start = new Date(evt.start);
    if (!Number.isFinite(start.getTime())) return { ok: false, reason: 'invalid' };
    if (start.getTime() <= now.getTime()) return { ok: false, reason: 'past' };
    if ((rule.repeat || 'weekly') === 'once') {
      rule.enabled = false;
      return { ok: true, rules: list, rule, kind: 'disabled' };
    }
    const today = dateKey(now);
    rule.skipDates = [...new Set([...(Array.isArray(rule.skipDates) ? rule.skipDates : []), dateKey(start)])]
      .filter(k => typeof k === 'string' && k >= today).sort();
    return { ok: true, rules: list, rule, kind: 'skipped' };
  }

  // One tap: start the next one later, just this once (the same path as
  // dragging the ring marker and pressing "Just this one").
  const DELAY_MINUTES = 30;
  function planDelay(rules, { evt, minutes = DELAY_MINUTES, now = new Date(), newId } = {}) {
    const m = Math.round(Number(minutes));
    if (!Number.isFinite(m) || m <= 0 || m > MAX_SHIFT_MINUTES) return { ok: false, reason: 'invalid' };
    if (!evt) return { ok: false, reason: 'not-builtin' };
    return planMove(rules, { evt, newStart: shiftMinutes(evt.start, m), scope: 'once', now, newId });
  }

  const api = { SNAP_MINUTES, MAX_SHIFT_MINUTES, DELAY_MINUTES, dateKey, hhmm, occurrenceUid, findRuleForEvent, timeFromAngle, shiftMinutes, moveOptions, planMove, planSkip, planDelay };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ScheduleMove = api;
})(globalThis);
