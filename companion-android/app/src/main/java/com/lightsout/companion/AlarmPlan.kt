package com.lightsout.companion

import android.app.AlarmManager
import android.content.Context
import org.json.JSONObject

/**
 * Plan from the phone's next alarm. Android tells apps the next alarm clock
 * any app set (usually the Clock app). The Timer page uses it to suggest
 * "lights out at 23:00 for 8 hours before your 07:00 alarm". It only suggests
 * a duration; nothing starts until the person presses Start.
 *
 * Lights Out's own alarms (First Light, calendar starts) are skipped: they are
 * not the person's wake-up alarm.
 */
object AlarmPlan {
    const val MIN_LEAD_MINUTES = 5L
    const val MAX_AHEAD_MS = 24L * 60 * 60 * 1000

    data class Plan(
        val alarmAtMs: Long,
        val lightsOutAtMs: Long,
        /** Minutes from now until lights out; 0 when it has already passed. */
        val minutesUntil: Long,
        /** Sleep the person gets if they go to bed now, in minutes. */
        val sleepIfNowMinutes: Long,
        val late: Boolean
    )

    /** Pure: the plan for an alarm at [alarmAtMs] and a sleep goal, or null when there is no useful plan. */
    fun plan(alarmAtMs: Long?, nowMs: Long, goalMinutes: Int): Plan? {
        if (alarmAtMs == null || alarmAtMs <= nowMs || alarmAtMs - nowMs > MAX_AHEAD_MS) return null
        if (goalMinutes !in 240..720) return null
        val lightsOut = alarmAtMs - goalMinutes * 60_000L
        val until = (lightsOut - nowMs) / 60_000L
        val sleepNow = (alarmAtMs - nowMs) / 60_000L
        val late = until < MIN_LEAD_MINUTES
        return Plan(alarmAtMs, lightsOut, if (late) 0 else until, sleepNow, late)
    }

    /** The next alarm another app set, or null. Never throws. */
    fun nextAlarmMs(c: Context): Long? = try {
        val info = (c.getSystemService(Context.ALARM_SERVICE) as AlarmManager).nextAlarmClock
        if (info == null || info.showIntent?.creatorPackage == c.packageName) null else info.triggerTime
    } catch (_: Exception) { null }

    /** For the Timer page: just the alarm time; the page computes the plan with its own goal. */
    fun json(c: Context): JSONObject? {
        val at = nextAlarmMs(c) ?: return null
        val now = System.currentTimeMillis()
        if (at <= now || at - now > MAX_AHEAD_MS) return null
        return JSONObject().put("alarmAtMs", at)
    }
}
