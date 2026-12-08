package com.lightsout.companion

import org.junit.Assert.*
import org.junit.Test

class AlarmPlanTest {
    private val hour = 60 * 60 * 1000L
    private val now = 1_800_000_000_000L

    @Test fun `alarm in 9 hours with an 8 hour goal means lights out in an hour`() {
        val p = AlarmPlan.plan(now + 9 * hour, now, 480)!!
        assertEquals(60L, p.minutesUntil)
        assertEquals(now + hour, p.lightsOutAtMs)
        assertEquals(540L, p.sleepIfNowMinutes)
        assertFalse(p.late)
    }

    @Test fun `too late for the goal says so and suggests nothing to wait for`() {
        val p = AlarmPlan.plan(now + 6 * hour, now, 480)!!
        assertTrue(p.late)
        assertEquals(0L, p.minutesUntil)
        assertEquals(360L, p.sleepIfNowMinutes)
    }

    @Test fun `no alarm, a past alarm or one more than a day away gives no plan`() {
        assertNull(AlarmPlan.plan(null, now, 480))
        assertNull(AlarmPlan.plan(now - 1, now, 480))
        assertNull(AlarmPlan.plan(now + 25 * hour, now, 480))
    }

    @Test fun `a goal outside 4 to 12 hours is refused`() {
        assertNull(AlarmPlan.plan(now + 9 * hour, now, 120))
        assertNull(AlarmPlan.plan(now + 9 * hour, now, 800))
    }

    @Test fun `under five minutes of lead counts as late`() {
        val p = AlarmPlan.plan(now + 8 * hour + 4 * 60_000L, now, 480)!!
        assertTrue(p.late)
    }
}
