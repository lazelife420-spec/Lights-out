'use strict';
// Plan from the phone's next alarm (Timer page). HomeActivity sends the next
// alarm another app set (usually the Clock app) as state.nextAlarm.alarmAtMs.
// This only suggests a duration; nothing starts until Start is pressed.
// Pure planner exported for electron/test/phone-alarm-plan.test.js.
const PhoneAlarmPlan = (() => {
  const GOALS = [420, 450, 480, 540];
  const DAY = 24 * 60 * 60 * 1000;
  function hm(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  // -> null, or { minutes, late, lightsOutAt, text, button }
  function plan(alarmAtMs, nowMs, goalMinutes, clock) {
    const at = Number(alarmAtMs);
    if (!Number.isFinite(at) || at <= nowMs || at - nowMs > DAY) return null;
    const goal = GOALS.includes(Number(goalMinutes)) ? Number(goalMinutes) : 480;
    const lightsOutAt = at - goal * 60000;
    const minutes = Math.floor((lightsOutAt - nowMs) / 60000);
    const sleepNow = Math.floor((at - nowMs) / 60000);
    const alarm = clock(at);
    if (minutes < 5) {
      return { minutes: 0, late: true, lightsOutAt,
        text: `Your alarm is at ${alarm}. ${hm(goal)} of sleep would mean lights out by ${clock(lightsOutAt)}; going now gives you ${hm(sleepNow)}.`,
        button: '' };
    }
    return { minutes: Math.min(1440, minutes), late: false, lightsOutAt,
      text: `Your alarm is at ${alarm}. For ${hm(goal)} of sleep, lights out at ${clock(lightsOutAt)}, in ${hm(minutes)}.`,
      button: `Use ${minutes} min` };
  }
  return { GOALS, plan, hm };
})();
if (typeof module === 'object' && module.exports) module.exports = PhoneAlarmPlan;
