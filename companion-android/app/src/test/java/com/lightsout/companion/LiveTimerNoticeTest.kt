package com.lightsout.companion

import org.junit.Assert.*
import org.junit.Test

class LiveTimerNoticeTest {
    private fun running(seconds: Long = 600) = PhoneTimer().command("start", seconds, 0, 0, 1, "run")

    @Test fun `running timer names itself and shows how much has passed`() {
        val v = LiveTimerNotice.view(running(600), 450_000)
        assertEquals("Timer", v.title)
        assertEquals("Reminder on this phone", v.text)
        assertEquals(25, v.progress)
        assertFalse(v.paused)
        assertTrue(v.canAddFive)
    }

    @Test fun `paused timer shows the time left on the lock screen`() {
        val paused = running(600).command("pause", 0, 60_000, 60_000, 1, "")
        val v = LiveTimerNotice.view(paused.copy(label = "Wind down"), 540_000)
        assertEquals("Wind down · paused", v.title)
        assertEquals("9:00 left · Reminder on this phone", v.text)
        assertTrue(v.paused)
    }

    @Test fun `lights ending is named only when it has lights`() {
        val t = running().copy(offAtEnd = true, lightTargets = listOf("192.168.1.20"))
        assertEquals("Lights off at the end", LiveTimerNotice.view(t, 1000).text)
        assertEquals("Reminder on this phone", LiveTimerNotice.view(t.copy(lightTargets = emptyList()), 1000).text)
    }

    @Test fun `plus five is offered only while the 24 hour limit allows it`() {
        assertTrue(LiveTimerNotice.view(running(86_400), 86_100_000).canAddFive)
        assertFalse(LiveTimerNotice.view(running(86_400), 86_200_000).canAddFive)
        assertFalse(LiveTimerNotice.view(PhoneTimer(), 0).canAddFive)
        assertFalse(LiveTimerNotice.view(running(), 0).canAddFive)
    }

    @Test fun `plus five matches the timer's own snooze rule`() {
        val t = running(600)
        val after = t.command("snooze", LiveTimerNotice.PLUS_SECONDS, 0, 0, 1, "")
        assertEquals(900_000, after.remaining(0, 0, 1))
    }

    @Test fun `clock formats minutes and hours`() {
        assertEquals("0:00", LiveTimerNotice.clock(-5))
        assertEquals("4:05", LiveTimerNotice.clock(245))
        assertEquals("1:00:01", LiveTimerNotice.clock(3601))
    }

    @Test fun `progress stays in range`() {
        assertEquals(0, LiveTimerNotice.view(running(600), 900_000).progress)
        assertEquals(100, LiveTimerNotice.view(running(600), 0).progress)
        assertEquals(0, LiveTimerNotice.view(PhoneTimer(), 0).progress)
    }

    @Test fun `status bar logo empties with the run and shows pause`() {
        assertEquals(LiveTimerNotice.RING_STEPS, LiveTimerNotice.view(running(600), 600_000).iconLevel)
        assertEquals(6, LiveTimerNotice.view(running(600), 450_000).iconLevel)
        assertEquals(0, LiveTimerNotice.view(running(600), 0).iconLevel)
        val paused = running(600).command("pause", 0, 60_000, 60_000, 1, "")
        assertEquals(LiveTimerNotice.PAUSED_LEVEL, LiveTimerNotice.view(paused, 540_000).iconLevel)
        assertEquals(0, LiveTimerNotice.ringLevel(150))
        assertEquals(LiveTimerNotice.RING_STEPS, LiveTimerNotice.ringLevel(-5))
    }
}
