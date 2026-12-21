package com.lightsout.companion

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PcTimerLinkTest {
    private val key = "a".repeat(64)
    private val nonce = "b".repeat(64)
    private val fixed: (Long) -> String = { "11:45 PM" }

    @Test fun answersTheChallengeExactlyLikeTheDesktop() {
        // electron/remoteControl.js phoneAuthProof('a'*64, 'b'*64)
        val frame = JSONObject(PcTimerLink.authFrame(key, nonce)!!)
        assertEquals("auth", frame.getString("type"))
        assertEquals("d1185e3b0df50cebb50e2f0c9cef04c36d5bc01b42fab68f6272f626abbc7b7c", frame.getString("proof"))
        assertFalse(frame.toString().contains(key))
    }

    @Test fun refusesBadKeysAndChallenges() {
        assertNull(PcTimerLink.authFrame("short", nonce))
        assertNull(PcTimerLink.authFrame(key, "nothex"))
        assertNull(PcTimerLink.authFrame(key, null))
        assertNull(PcTimerLink.authFrame(key.uppercase(), nonce))
    }

    @Test fun commandsUseProtocolThreeAndAValidRequestId() {
        val id = PcTimerLink.requestId()
        assertTrue(Regex("^[a-zA-Z0-9_-]{16,64}$").matches(id))
        val snooze = JSONObject(PcTimerLink.snoozeFrame(id))
        assertEquals("snooze", snooze.getString("action"))
        assertEquals(300, snooze.getInt("seconds"))
        assertEquals(3, snooze.getInt("protocolVersion"))
        assertEquals(id, snooze.getString("requestId"))
        val cancel = JSONObject(PcTimerLink.cancelFrame(id))
        assertEquals("cancel", cancel.getString("action"))
        assertFalse(cancel.has("seconds"))
        assertTrue(PcTimerLink.requestId() != PcTimerLink.requestId())
    }

    private fun state(running: Boolean, paused: Boolean = false, dryRun: Boolean = false, action: String = "shutdown") = JSONObject()
        .put("type", "state").put("running", running).put("paused", paused)
        .put("remainingSeconds", 900).put("totalSeconds", 3600).put("action", action)
        .put("dryRun", dryRun).put("pcName", "DESK")

    @Test fun readsOnlyStateFrames() {
        assertNull(PcTimerLink.parseState(JSONObject().put("type", "hello")))
        val run = PcTimerLink.parseState(state(true))!!
        assertTrue(run.active)
        assertEquals(900, run.remainingSeconds)
        assertFalse(PcTimerLink.parseState(state(false))!!.active)
        assertEquals("Your PC", PcTimerLink.parseState(state(true).put("pcName", "  "))!!.pcName)
    }

    @Test fun shadeSaysWhatThePcWillDoAndWhen() {
        val shade = PcTimerLink.shade(PcTimerLink.parseState(state(true))!!, 0, fixed)
        assertEquals("DESK shuts down at 11:45 PM", shade.title)
        assertEquals(75, shade.progress)
        assertTrue(shade.canAct)
        assertEquals("DESK sleeps at 11:45 PM", PcTimerLink.shade(PcTimerLink.parseState(state(true, action = "sleep"))!!, 0, fixed).title)
    }

    @Test fun aTestRunSaysNothingReallyHappens() {
        val shade = PcTimerLink.shade(PcTimerLink.parseState(state(true, dryRun = true))!!, 0, fixed)
        assertTrue(shade.title.startsWith("Test run: "))
        assertTrue(shade.text.contains("Nothing will really happen"))
    }

    @Test fun pausedRunSaysPausedAndTimeLeft() {
        val shade = PcTimerLink.shade(PcTimerLink.parseState(state(false, paused = true))!!, 0, fixed)
        assertEquals("DESK timer paused", shade.title)
        assertEquals("Paused on the PC with 15:00 left.", shade.text)
    }

    @Test fun refusedSnoozeSaysSoAndKeepsTheRealEndTime() {
        val run = PcTimerLink.parseState(state(true))!!
        val s = PcTimerLink.ackSentence("snooze", "rejected", "snooze_refused", run, 0, fixed)!!
        assertTrue(s.startsWith("The PC refused the snooze"))
        assertTrue(s.contains("still shuts down at 11:45 PM"))
        assertFalse(s.contains("Snoozed"))
    }

    @Test fun answersForEveryOutcome() {
        val run = PcTimerLink.parseState(state(true))!!
        assertEquals("Snoozed 5 minutes from your phone.", PcTimerLink.ackSentence("snooze", "completed", null, run, 0, fixed))
        assertEquals("Cancelled from your phone. DESK stays on.", PcTimerLink.ackSentence("cancel", "completed", null, run, 0, fixed))
        assertNull(PcTimerLink.ackSentence("snooze", "accepted", null, run, 0, fixed))
        assertTrue(PcTimerLink.ackSentence("cancel", "rejected", "no_active_timer", run, 0, fixed)!!.startsWith("Too late to cancel"))
        assertNotNull(PcTimerLink.ackSentence("snooze", "rejected", "upgrade_required", run, 0, fixed))
        assertTrue(PcTimerLink.ackSentence("snooze", "rejected", "something_new", run, 0, fixed)!!.contains("did not do that"))
    }

    @Test fun onlyPolicyCloseMeansThePairingIsGone() {
        assertTrue(PcTimerLink.pairingGone(1008))
        assertFalse(PcTimerLink.pairingGone(1006))
        assertFalse(PcTimerLink.pairingGone(1000))
    }
}
