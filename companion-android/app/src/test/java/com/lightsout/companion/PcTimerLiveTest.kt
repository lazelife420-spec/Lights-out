package com.lightsout.companion

import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * The shade's protocol against the real desktop companion server, not a mock.
 * Runs only when a stand-in PC is listening:
 *
 *   node electron/scripts/fake-pc-for-phone-shade.js 58799 <secret>   (prints READY <phoneKey>)
 *   LO_PC_SHADE_PORT=58799 LO_PC_SHADE_KEY=<phoneKey> ./gradlew :app:testDebugUnitTest
 *
 * Skipped otherwise, so the normal suite needs no PC.
 */
class PcTimerLiveTest {
    private val port = System.getenv("LO_PC_SHADE_PORT")
    private val key = System.getenv("LO_PC_SHADE_KEY")
    private val http = OkHttpClient.Builder().readTimeout(0, TimeUnit.MILLISECONDS).build()

    private class Link(val ws: WebSocket, val frames: LinkedBlockingQueue<JSONObject>, val closed: LinkedBlockingQueue<Int>)

    private fun open(phoneKey: String): Link {
        val frames = LinkedBlockingQueue<JSONObject>()
        val closed = LinkedBlockingQueue<Int>()
        val ws = http.newWebSocket(Request.Builder().url("ws://127.0.0.1:$port/").build(), object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                val f = JSONObject(text)
                if (f.optString("type") == "challenge") {
                    PcTimerLink.authFrame(phoneKey, f.optString("nonce"))?.let { webSocket.send(it) }
                } else frames.add(f)
            }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { closed.add(code); webSocket.close(1000, null) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { closed.add(1006) }
        })
        return Link(ws, frames, closed)
    }

    private fun next(link: Link, type: String, match: (JSONObject) -> Boolean = { true }): JSONObject {
        val deadline = System.currentTimeMillis() + 10_000
        while (System.currentTimeMillis() < deadline) {
            val f = link.frames.poll(500, TimeUnit.MILLISECONDS) ?: continue
            if (f.optString("type") == type && match(f)) return f
        }
        throw AssertionError("no $type frame")
    }

    private fun ack(link: Link, id: String): JSONObject =
        next(link, "commandAck") { it.optString("requestId") == id && it.optString("status") != "accepted" }

    @Test fun snoozeThenRefusedSnoozeThenCancelOnTheRealServer() {
        assumeTrue(port != null && key != null)
        val link = open(key!!)
        next(link, "hello")
        val run = PcTimerLink.parseState(next(link, "state") { it.optBoolean("running") })!!
        assertTrue(run.active)
        assertEquals("TEST-PC", run.pcName)
        assertTrue(PcTimerLink.shade(run, 0, { "11:45 PM" }).title.startsWith("Test run: TEST-PC shuts down"))

        val first = PcTimerLink.requestId()
        link.ws.send(PcTimerLink.snoozeFrame(first))
        val done = ack(link, first)
        assertEquals("completed", done.getString("status"))
        assertEquals("Snoozed 5 minutes from your phone.", PcTimerLink.ackSentence("snooze", "completed", null, run, 0))

        val second = PcTimerLink.requestId()
        link.ws.send(PcTimerLink.snoozeFrame(second))
        val refused = ack(link, second)
        assertEquals("rejected", refused.getString("status"))
        assertEquals("snooze_refused", refused.getString("reason"))
        val words = PcTimerLink.ackSentence("snooze", "rejected", refused.getString("reason"), run, 0, { "11:45 PM" })!!
        assertTrue(words, words.contains("still shuts down at 11:45 PM"))

        val cancel = PcTimerLink.requestId()
        link.ws.send(PcTimerLink.cancelFrame(cancel))
        assertEquals("completed", ack(link, cancel).getString("status"))
        val after = PcTimerLink.parseState(next(link, "state") { !it.optBoolean("running") })!!
        assertTrue(!after.active)
        link.ws.close(1000, null)
    }

    @Test fun aWrongKeyEndsThePairingWithPolicyClose() {
        assumeTrue(port != null && key != null)
        val link = open("0".repeat(64))
        val code = link.closed.poll(10, TimeUnit.SECONDS)
        assertNotNull(code)
        assertTrue("close $code", PcTimerLink.pairingGone(code!!))
    }
}
