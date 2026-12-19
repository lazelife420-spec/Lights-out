// Stay up and log it (the emergency override): stops the timer, logs a REAL
// night as an override (not a clean night), tells your friend if one is set up,
// and shows how much of the night is left.

const accountability = require('./accountability');
const streaks = require('./streaks');
const settingsStore = require('./settings');

function resolveWakeTime(appSettings) {
  try {
    const sleepDebt = require('./sleepDebt');
    const debt = sleepDebt.getDebtSummary();
    if (debt && /^([01]\d|2[0-3]):[0-5]\d$/.test(debt.wakeTime || '')) return debt.wakeTime;
  } catch {}
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(appSettings.wakeTime || '') ? appSettings.wakeTime : '07:00';
}

// Override consequences.
function getOverrideConsequences(timerState) {
  const appSettings = settingsStore.getSection('app') || {};
  const accConfig = settingsStore.getSection('accountability') || {};
  const bedtime = /^([01]\d|2[0-3]):[0-5]\d$/.test(appSettings.bedtime || '') ? appSettings.bedtime : '22:30';
  const now = new Date();
  const [bh, bm] = bedtime.split(':').map(Number);
  const bedMin = bh * 60 + bm;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  // Handle post-midnight overrides (e.g. 00:30 after a 22:30 bedtime = 120 min past).
  let deltaFromBed = nowMin - bedMin;
  if (deltaFromBed < -12 * 60) deltaFromBed += 24 * 60;
  const minutesPastBedtime = Math.max(0, deltaFromBed);

  // Calculate estimated sleep if they stay up another 30/60 min.
  const wakeTime = resolveWakeTime(appSettings);
  const [wh, wm] = wakeTime.split(':').map(Number);
  let wakeMin = wh * 60 + wm;
  if (wakeMin <= nowMin) wakeMin += 24 * 60; // next day

  const sleepIf30 = Math.max(0, (wakeMin - (nowMin + 30)) / 60);
  const sleepIf60 = Math.max(0, (wakeMin - (nowMin + 60)) / 60);

  const consequences = [];

  // 1. What the record will say. executeOverride logs a REAL override as a
  // snoozed 'override' night (the streak continues, the night isn't clean)
  // and writes nothing for a Test Mode run, so no streak consequence is
  // claimed in Test Mode and none is overstated in Real mode.
  const streak = streaks.getSummary()?.streak || 0;
  if (timerState?.dryRun) {
    // Always present in Test Mode: the modal states its own mode, and the
    // list is never empty (the renderer opens nothing for an empty list).
    consequences.push({
      type: 'testMode',
      severity: 'info',
      message: 'Test Mode: nothing is written to your streak or routine records.',
      icon: '\u{1F9EA}'
    });
  } else {
    consequences.push({
      type: 'streak',
      severity: 'high',
      message: `Tonight will be logged as an override, not a clean night${streak > 0 ? ` (current streak: ${streak})` : ''}.`,
      icon: '\u{1F525}'
    });
  }

  // 2. Accountability partner will be notified.
  const partner = accConfig.enabled ? (accConfig.partners || []).find(p => p && p.url) : null;
  if (!timerState?.dryRun && partner) {
    consequences.push({
      type: 'accountability',
      severity: 'high',
      message: `${String(partner.name || '').trim() || 'Your friend'} gets a message that you stayed up.`,
      icon: '\u{1F4E2}'
    });
  }

  // 3. Sleep math.
  if (sleepIf30 > 0 && sleepIf30 < 12) {
    consequences.push({
      type: 'math',
      severity: 'medium',
      message: `Up 30 more minutes leaves ${sleepIf30.toFixed(1)} h until ${wakeTime}. An hour leaves ${sleepIf60.toFixed(1)} h.`,
      icon: '\u{1F4CA}'
    });
  }

  // 4. Already past bedtime.
  if (minutesPastBedtime > 0) {
    consequences.push({
      type: 'time',
      severity: 'medium',
      message: `It is ${minutesPastBedtime} min past your ${bedtime} lights-out time.`,
      icon: '\u{23F0}'
    });
  }

  // 5. Sleep debt.
  try {
    const sleepDebt = require('./sleepDebt');
    const debt = sleepDebt.getDebtSummary();
    if (debt.netDebt > 0) {
      consequences.push({
        type: 'debt',
        severity: 'high',
        message: `Timer history estimates ${debt.netDebt}h of sleep debt this week; this is not measured sleep.`,
        icon: '\u{1F4B8}'
      });
    }
  } catch {}

  return {
    allowed: true, // you CAN override, but...
    consequences,
    minutesPastBedtime,
    sleepIf30,
    sleepIf60,
    streak
  };
}

// Execute the override: record the consequences.
async function executeOverride(reason, timerState) {
  // 1. Notify accountability partner.
  try {
    const accConfig = settingsStore.getSection('accountability') || {};
    if (!timerState?.dryRun && accConfig.enabled) {
      await accountability.notifyPartner('OVERRIDE', {
        config: accConfig,
        timerName: settingsStore.getSection('app')?.timerName || 'Last Call',
        remainingSeconds: timerState?.remainingSeconds,
        phase: timerState?.phase,
        // Partners see a Test Mode override labelled as such.
        testMode: timerState?.dryRun === true
      });
    }
  } catch {}

  // A Test Mode run is rehearsal: it never enters the routine record, so an
  // override of one must not write a streak event or a bedtime-deficit night
  // either (the record only holds real nights).
  if (!timerState?.dryRun) {
    // 2. Record the override event in streaks (with snooze=true to mark as "not clean").
    try {
      streaks.recordEvent(null, 'override', true);
    } catch {}

    // 3. Record the timer-derived bedtime-deficit estimate.
    try {
      const sleepDebt = require('./sleepDebt');
      const appSettings = settingsStore.getSection('app') || {};
      const wakeTime = resolveWakeTime(appSettings);
      const bedTime = new Date().toTimeString().slice(0, 5);
      const estimated = sleepDebt.estimateSleepHours(bedTime, wakeTime);
      // Timer-to-wake estimate only; never present this as measured sleep.
      sleepDebt.recordNight(bedTime, wakeTime, estimated);
    } catch {}
  }

  return {
    overridden: true,
    reason,
    timestamp: new Date().toISOString()
  };
}

module.exports = {
  getOverrideConsequences,
  executeOverride
};
