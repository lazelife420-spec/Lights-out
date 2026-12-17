// The night sky and the small personal touches (11.9).
//
// Pure functions only: the moon's phase, the season, a greeting for the hour
// and the streak milestones. Nothing here reads settings, touches the timer or
// reaches any power, lights or network code; the renderer and the custom face
// canvas only use the strings and numbers it returns.
//
// UMD: the tests and faceCanvas.js load it as a CommonJS module, the renderer as a
// plain script (window.NightSky).

/* global self */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NightSky = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Mean synodic month and a reference new moon (2000-01-06 18:14 UTC). The
  // mean phase is within about a day of the true one, which is plenty for a
  // clock face; it is never used to decide anything.
  const SYNODIC_DAYS = 29.530588853;
  const REF_NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);
  const DAY_MS = 86400000;

  const PHASES = Object.freeze([
    { until: 1.84566, key: 'new', name: 'New moon' },
    { until: 5.53699, key: 'waxing-crescent', name: 'Waxing crescent' },
    { until: 9.22831, key: 'first-quarter', name: 'First quarter' },
    { until: 12.91963, key: 'waxing-gibbous', name: 'Waxing gibbous' },
    { until: 16.61096, key: 'full', name: 'Full moon' },
    { until: 20.30228, key: 'waning-gibbous', name: 'Waning gibbous' },
    { until: 23.99361, key: 'last-quarter', name: 'Last quarter' },
    { until: 27.68493, key: 'waning-crescent', name: 'Waning crescent' },
    { until: Infinity, key: 'new', name: 'New moon' }
  ]);

  function validDate(date) {
    const d = date instanceof Date ? date : new Date(date === undefined ? Date.now() : date);
    return Number.isFinite(d.getTime()) ? d : new Date();
  }

  // fraction: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter.
  // illumination: the lit share of the disc, 0..1.
  function moonPhase(date) {
    const t = validDate(date).getTime();
    const days = (t - REF_NEW_MOON_MS) / DAY_MS;
    const age = ((days % SYNODIC_DAYS) + SYNODIC_DAYS) % SYNODIC_DAYS;
    const fraction = age / SYNODIC_DAYS;
    const illumination = (1 - Math.cos(2 * Math.PI * fraction)) / 2;
    const phase = PHASES.find(p => age < p.until);
    return { age, fraction, illumination, key: phase.key, name: phase.name, waxing: fraction < 0.5 };
  }

  // SVG path of the lit part of a moon of radius r at (cx, cy), seen from the
  // northern hemisphere (waxing lit on the right). '' at new moon.
  function moonLitPath(cx, cy, r, fraction) {
    const f = ((Number(fraction) % 1) + 1) % 1;
    const rx = Math.abs(Math.cos(2 * Math.PI * f)) * r;
    const n = v => Math.round(v * 100) / 100;
    if (Math.min(f, 1 - f) < 0.004) return '';
    const top = `${n(cx)} ${n(cy - r)}`;
    const bottom = `${n(cx)} ${n(cy + r)}`;
    if (f < 0.5) {
      // Right limb top to bottom, then the terminator back up: it bulges right
      // for a crescent, left for a gibbous moon.
      return `M ${top} A ${n(r)} ${n(r)} 0 0 1 ${bottom} A ${n(rx)} ${n(r)} 0 0 ${f < 0.25 ? 0 : 1} ${top} Z`;
    }
    return `M ${top} A ${n(r)} ${n(r)} 0 0 0 ${bottom} A ${n(rx)} ${n(r)} 0 0 ${f < 0.75 ? 0 : 1} ${top} Z`;
  }

  // Meteorological seasons, northern hemisphere.
  function seasonFor(date) {
    const m = validDate(date).getMonth();
    if (m === 11 || m <= 1) return 'Winter';
    if (m <= 4) return 'Spring';
    if (m <= 7) return 'Summer';
    return 'Autumn';
  }

  function greetingFor(date) {
    const h = validDate(date).getHours();
    if (h >= 5 && h < 12) return 'Good morning';
    if (h >= 12 && h < 17) return 'Good afternoon';
    if (h >= 17 && h < 22) return 'Good evening';
    return 'Late night';
  }

  // Streak milestones: a short, quiet line for the morning card. Only exact
  // counts, so each one shows on the one morning it is reached.
  const MILESTONES = Object.freeze({
    3: 'Three nights in a row. A habit is starting.',
    7: 'A full week of nights on time.',
    14: 'Two weeks in a row.',
    21: 'Three weeks. This is your routine now.',
    30: 'A month of nights on time.',
    50: 'Fifty nights in a row.',
    75: 'Seventy-five nights in a row.',
    100: 'One hundred nights in a row.',
    150: 'One hundred and fifty nights in a row.',
    200: 'Two hundred nights in a row.',
    365: 'A whole year of nights on time.'
  });

  function milestoneFor(streak) {
    const n = Math.floor(Number(streak));
    return Number.isFinite(n) && Object.prototype.hasOwnProperty.call(MILESTONES, n) ? { nights: n, line: MILESTONES[n] } : null;
  }

  return { SYNODIC_DAYS, moonPhase, moonLitPath, seasonFor, greetingFor, milestoneFor, MILESTONES };
}));
