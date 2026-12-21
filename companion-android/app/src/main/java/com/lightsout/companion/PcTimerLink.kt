package com.lightsout.companion

import java.security.SecureRandom
import java.text.DateFormat
import java.util.Date
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/**
 * The paired PC's timer in the notification shade: what the phone says to the
 * PC and what it shows. No Android dependencies, so the wording, the pairing
 * proof and every refusal are unit-tested.
 *
 * Speaks the same protocol as electron/companion.html: the PC sends a one-time
 * challenge, the phone answers HMAC(phoneKey, "lo-phone-auth-v1|nonce"), the PC
 * says hello and then sends a state frame about every 2 s. Commands are
 * protocol 3 with a fresh requestId; the PC answers each with a commandAck.
 * The phone key never leaves the phone.
 */
object PcTimerLink {
    const val SNOOZE_SECONDS = 300
    private const val AUTH_CONTEXT = "lo-phone-auth-v1"
    private val HEX64 = Regex("^[0-9a-f]{64}$")
    private val ID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    private val random = SecureRandom()

    fun validKey(key: String?): Boolean = key != null && HEX64.matches(key)

    fun hmacHex(key: String, message: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal(message.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    /** The answer to the PC's challenge, or null when the challenge is not one. */
    fun authFrame(phoneKey: String, nonce: String?): String? {
        if (!validKey(phoneKey) || nonce == null || !HEX64.matches(nonce)) return null
        return JSONObject().put("type", "auth").put("proof", hmacHex(phoneKey, "$AUTH_CONTEXT|$nonce")).toString()
    }

    fun requestId(): String = (1..24).map { ID_CHARS[random.nextInt(ID_CHARS.length)] }.joinToString("")

    fun snoozeFrame(requestId: String): String = JSONObject()
        .put("action", "snooze").put("seconds", SNOOZE_SECONDS)
        .put("protocolVersion", 3).put("requestId", requestId).toString()

    fun cancelFrame(requestId: String): String = JSONObject()
        .put("action", "cancel").put("protocolVersion", 3).put("requestId", requestId).toString()

    /** One state frame from the PC, as the shade needs it. */
    data class Run(
        val running: Boolean,
        val paused: Boolean,
        val remainingSeconds: Long,
        val totalSeconds: Long,
        val action: String,
        val test: Boolean,
        val pcName: String
    ) {
        val active: Boolean get() = running || paused
    }

    fun parseState(frame: JSONObject): Run? {
        if (frame.optString("type") != "state") return null
        val name = frame.optString("pcName").trim().take(40)
        return Run(
            running = frame.optBoolean("running"),
            paused = frame.optBoolean("paused"),
            remainingSeconds = frame.optLong("remainingSeconds", 0).coerceIn(0, 7 * 86_400L),
            totalSeconds = frame.optLong("totalSeconds", 0).coerceIn(0, 7 * 86_400L),
            action = frame.optString("action"),
            test = frame.optBoolean("dryRun"),
            pcName = if (name.isEmpty()) "Your PC" else name
        )
    }

    /** What the PC will do at the end, in the words the desktop uses. */
    fun ending(action: String): String = when (action) {
        "shutdown", "forceShutdown" -> "shuts down"
        "restart" -> "restarts"
        "sleep" -> "sleeps"
        "hibernate" -> "hibernates"
        "lock" -> "locks"
        "logoff", "signout" -> "signs out"
        "none", "" -> "ends the timer"
        else -> "ends the timer"
    }

    data class Shade(val title: String, val text: String, val progress: Int, val canAct: Boolean)

    /**
     * The shade's words. [endsAtMs] is the wall time the run ends at, for the
     * clock in the text; [format] turns it into the phone's own time format.
     */
    fun shade(run: Run, endsAtMs: Long, format: (Long) -> String = ::clockTime, note: String? = null): Shade {
        val test = if (run.test) "Test run: " else ""
        val title = when {
            run.paused -> "${test}${run.pcName} timer paused"
            else -> "${test}${run.pcName} ${ending(run.action)} at ${format(endsAtMs)}"
        }
        val text = note ?: when {
            run.test -> "Nothing will really happen to the PC. Snooze adds 5 minutes."
            run.paused -> "Paused on the PC with ${LiveTimerNotice.clock(run.remainingSeconds)} left."
            else -> "Snooze adds 5 minutes. Cancel stops it on the PC."
        }
        val total = run.totalSeconds.coerceAtLeast(run.remainingSeconds).coerceAtLeast(1)
        val progress = (((total - run.remainingSeconds) * 100) / total).toInt().coerceIn(0, 100)
        return Shade(title, text, progress, run.active)
    }

    fun clockTime(ms: Long): String = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(ms))

    /**
     * What to tell the person after the PC answered a command, or null when the
     * answer needs no words (accepted and still in progress).
     */
    fun ackSentence(action: String, status: String, reason: String?, run: Run?, endsAtMs: Long, format: (Long) -> String = ::clockTime): String? {
        val pc = run?.pcName ?: "The PC"
        return when (status) {
            "completed" -> if (action == "snooze") "Snoozed 5 minutes from your phone." else "Cancelled from your phone. $pc stays on."
            "rejected" -> when (reason) {
                "snooze_refused" -> if (run != null && run.active)
                    "The PC refused the snooze: you reached tonight's limit. It still ${ending(run.action)} at ${format(endsAtMs)}."
                else "The PC refused the snooze: you reached tonight's limit."
                "no_active_timer" -> if (action == "cancel") "Too late to cancel, or no timer is running on the PC now." else "No timer is running on the PC now."
                "upgrade_required", "unsupported_protocol_version" -> "Update Lights Out on the PC to control it from here."
                else -> "The PC did not do that. Open Lights Out to check."
            }
            else -> null
        }
    }

    /** Close codes the PC uses. 1008 means the pairing is gone; never retry it. */
    fun pairingGone(code: Int): Boolean = code == 1008
}
