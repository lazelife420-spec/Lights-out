'use strict';
// Weekly recap: adds what the Routine report did not count to "This week":
// missed runs, missed or skipped schedules, light schedule results, snoozes
// and Still here? pauses. Every number is a count of stored records (run
// receipts and the routine ledger); nothing is scored or inferred.
//
// Also decides when the once-a-week recap notification is due (opt-in,
// app.weeklyRecapNotify). Pure: main.js supplies the records and the clock.

const RECAP_DAY = 0;        // Sunday
const RECAP_HOUR = 10;      // from 10:00 local time
const MISSED_LEDGER = new Set(['missed', 'interrupted', 'failed']);

function inWeek(value, { weekStart, weekEnd, nightKey }) {
  if (!value) return false;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return false;
  const key = nightKey(at);
  return key >= weekStart && key <= weekEnd;
}

function isLightEntry(entry) {
  return Array.isArray(entry && entry.actions) && entry.actions.some(a => a && a.type === 'lights.set');
}

function summarize({ receipts = [], entries = [], weekStart, weekEnd, nightKey } = {}) {
  const win = { weekStart, weekEnd, nightKey };
  const recap = {
    missedRuns: 0,
    missedSchedules: 0,
    lightSchedules: { done: 0, missed: 0, skipped: 0, failed: 0 },
    snoozes: 0,
    stillHerePauses: 0
  };
  const countedReceipts = new Set();
  for (const r of Array.isArray(receipts) ? receipts : []) {
    if (!r || !inWeek(r.endedAt || r.startedAt, win)) continue;
    if (r.dryRun === true) continue; // Test Mode runs are rehearsals, never misses
    if (r.result === 'missed') { recap.missedRuns++; if (r.id) countedReceipts.add(r.id); }
    recap.snoozes += Math.max(0, Number(r.snoozeCount) || 0);
    if (r.stillHerePaused === true) recap.stillHerePauses++;
  }
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || !inWeek(e.scheduledFor || e.at, win)) continue;
    if (isLightEntry(e)) {
      if (e.status === 'done' || e.status === 'partial') recap.lightSchedules.done++;
      else if (e.status === 'missed' || e.status === 'interrupted') recap.lightSchedules.missed++;
      else if (e.status === 'skipped' || e.status === 'blocked') recap.lightSchedules.skipped++;
      else if (e.status === 'failed') recap.lightSchedules.failed++;
      continue;
    }
    // A timer schedule whose run has a receipt is already counted above.
    if (e.timerReceiptId && countedReceipts.has(e.timerReceiptId)) continue;
    if (MISSED_LEDGER.has(e.status)) recap.missedSchedules++;
  }
  return recap;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function recapLines(recap) {
  if (!recap) return [];
  const lines = [];
  const missed = recap.missedRuns + recap.missedSchedules;
  if (missed > 0) {
    const parts = [];
    if (recap.missedRuns) parts.push(`${plural(recap.missedRuns, 'run')} the PC slept through`);
    if (recap.missedSchedules) parts.push(`${plural(recap.missedSchedules, 'schedule')} that did not start`);
    lines.push(`Missed this week: ${parts.join(' and ')}.`);
  } else {
    lines.push('No missed runs or schedules this week.');
  }
  const ls = recap.lightSchedules || {};
  const lightTotal = (ls.done || 0) + (ls.missed || 0) + (ls.skipped || 0) + (ls.failed || 0);
  if (lightTotal > 0) {
    const extra = [];
    if (ls.missed) extra.push(`${ls.missed} missed`);
    if (ls.skipped) extra.push(`${ls.skipped} skipped`);
    if (ls.failed) extra.push(`${ls.failed} not confirmed by the lights`);
    lines.push(`Light schedules: ${ls.done || 0} of ${lightTotal} ran${extra.length ? ` (${extra.join(', ')})` : ''}.`);
  }
  if (recap.snoozes > 0) lines.push(`Snoozes used: ${recap.snoozes}.`);
  if (recap.stillHerePauses > 0) lines.push(`Still here? paused ${plural(recap.stillHerePauses, 'run')} while you were using the PC.`);
  return lines;
}

// One short line for the weekly notification.
function headline(report, recap) {
  const nights = Number(report && report.nightsThisWeek) || 0;
  const streak = Number(report && report.streak) || 0;
  const parts = [`${nights} of the last 7 nights logged`];
  parts.push(streak > 0 ? `${streak}-night streak` : 'no streak yet');
  const missed = recap ? recap.missedRuns + recap.missedSchedules : 0;
  parts.push(missed > 0 ? `${missed} missed` : 'nothing missed');
  return `${parts.join(' · ')}.`;
}

// Due once per week: on Sunday from 10:00 local time, or on a later day when
// Sunday was missed (the PC was off). lastSentDay is the local YYYY-MM-DD key
// of the day it was last shown; today is today's key.
function notificationDue({ enabled, now = new Date(), today, lastSentDay } = {}) {
  if (enabled !== true || !today) return false;
  if (lastSentDay && lastSentDay >= today) return false;
  const d = new Date(now);
  if (d.getDay() === RECAP_DAY) return d.getHours() >= RECAP_HOUR;
  if (!lastSentDay) return false;
  const days = Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${lastSentDay}T12:00:00`)) / 86400000);
  return Number.isFinite(days) && days >= 7;
}

module.exports = { summarize, recapLines, headline, notificationDue, RECAP_DAY, RECAP_HOUR };
