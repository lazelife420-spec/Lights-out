package com.lightsout.companion

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/**
 * Keeps the paired PC's running timer in the notification shade, with Snooze
 * (+5 min) and Cancel, after the Lights Out app goes to the background.
 *
 * It starts only when the PC page last showed an active run, holds its own
 * connection to the PC (same pairing, same challenge answer as the page) and
 * stops by itself when the run ends, is cancelled, the pairing is gone, or the
 * PC has not answered for [GIVE_UP_MS]. It never starts a timer and never asks
 * for a stronger action: Snooze and Cancel are the only things it sends.
 */
class PcTimerService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val client by lazy {
        OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
    }
    private var socket: WebSocket? = null
    private var generation = 0
    private var authenticated = false
    private var run: PcTimerLink.Run? = null
    private var endsAtMs = 0L
    private var lastStateAt = 0L
    private var sawActive = false
    private var note: String? = null
    private var pending: Pair<String, String>? = null // requestId to action
    private var queued: String? = null // a tap made while reconnecting
    private var lastNotified: PcTimerLink.Shade? = null
    private var lastNotifiedEnds = 0L
    private var host = ""
    private var key = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val p = getSharedPreferences(PREFS, MODE_PRIVATE)
        host = p.getString(KEY_TOKEN_HOST, null).orEmpty()
        key = p.getString(KEY_TOKEN, null).orEmpty()
        try {
            startForeground(NOTICE, build(note ?: getString(R.string.pc_shade_checking), null))
        } catch (_: Exception) {
            stopSelf(); return START_NOT_STICKY
        }
        if (!PcTimerLink.validKey(key) || host.isEmpty() || !enabled(this)) {
            finish(null); return START_NOT_STICKY
        }
        when (intent?.action) {
            ACTION_SNOOZE -> send("snooze")
            ACTION_CANCEL -> send("cancel")
            ACTION_DISMISS -> { finish(null); return START_NOT_STICKY }
        }
        if (socket == null) connect()
        main.removeCallbacks(watchdog)
        main.postDelayed(watchdog, WATCH_MS)
        return START_NOT_STICKY
    }

    private fun connect() {
        val gen = ++generation
        authenticated = false
        socket?.cancel()
        val request = try {
            Request.Builder().url("ws://$host/").build()
        } catch (_: IllegalArgumentException) {
            finish(getString(R.string.pc_shade_lost)); return
        }
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                main.post { if (gen == generation) onFrame(webSocket, text) }
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                main.post { if (gen == generation) onDrop(code) }
            }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                main.post { if (gen == generation) onDrop(1006) }
            }
        })
    }

    private fun onFrame(ws: WebSocket, text: String) {
        val frame = try { JSONObject(text) } catch (_: Exception) { return }
        when (frame.optString("type")) {
            "challenge" -> if (!authenticated) {
                val answer = PcTimerLink.authFrame(key, frame.optString("nonce"))
                if (answer == null) { ws.close(1000, null); return }
                ws.send(answer)
            }
            "hello" -> {
                authenticated = true
                queued?.let { queued = null; send(it) }
            }
            "pairing-revoked" -> finish(getString(R.string.pc_shade_unpaired))
            "commandAck" -> onAck(frame)
            "state" -> onState(frame)
        }
    }

    private fun onState(frame: JSONObject) {
        val next = PcTimerLink.parseState(frame) ?: return
        lastStateAt = SystemClock.elapsedRealtime()
        if (!next.active) {
            // A run the shade never saw is not "ended": just go quietly.
            val prior = run
            run = next
            finish(if (sawActive && pending == null && prior != null) getString(R.string.pc_shade_ended, prior.pcName) else note)
            return
        }
        sawActive = true
        run = next
        endsAtMs = System.currentTimeMillis() + next.remainingSeconds * 1000
        show()
    }

    private fun onAck(frame: JSONObject) {
        val id = frame.optString("requestId")
        val mine = pending ?: return
        if (id != mine.first) return
        val status = frame.optString("status")
        if (status == "accepted") return
        pending = null
        val sentence = PcTimerLink.ackSentence(mine.second, status, frame.optString("reason").ifEmpty { null }, run, endsAtMs)
        if (status == "completed" && mine.second == "cancel") { finish(sentence); return }
        note = sentence
        main.removeCallbacks(clearNote)
        main.postDelayed(clearNote, NOTE_MS)
        show(force = true)
    }

    private fun onDrop(code: Int) {
        authenticated = false
        socket = null
        if (PcTimerLink.pairingGone(code)) { finish(getString(R.string.pc_shade_unpaired)); return }
        note = getString(R.string.pc_shade_reconnecting)
        show(force = true)
        main.postDelayed({ if (socket == null) connect() }, RETRY_MS)
    }

    private fun send(action: String) {
        val ws = socket
        if (ws == null || !authenticated) {
            queued = action
            note = getString(R.string.pc_shade_sending)
            show(force = true)
            return
        }
        val id = PcTimerLink.requestId()
        pending = id to action
        val frame = if (action == "snooze") PcTimerLink.snoozeFrame(id) else PcTimerLink.cancelFrame(id)
        if (!ws.send(frame)) {
            pending = null; queued = action; return
        }
        note = getString(if (action == "snooze") R.string.pc_shade_snoozing else R.string.pc_shade_cancelling)
        show(force = true)
        main.postDelayed({
            if (pending?.first == id) {
                pending = null
                note = getString(R.string.pc_shade_no_answer)
                show(force = true)
            }
        }, ACK_MS)
    }

    private val clearNote = Runnable { note = null; show(force = true) }

    private val watchdog = object : Runnable {
        override fun run() {
            val quiet = SystemClock.elapsedRealtime() - lastStateAt
            val sinceStart = SystemClock.elapsedRealtime() - startedAt
            // Never heard the PC at all: go quietly; the app shows the problem itself.
            if (!sawActive && lastStateAt == 0L && sinceStart > FIRST_STATE_MS) { finish(null); return }
            if (lastStateAt != 0L && quiet > GIVE_UP_MS) { finish(getString(R.string.pc_shade_lost)); return }
            main.postDelayed(this, WATCH_MS)
        }
    }
    private val startedAt = SystemClock.elapsedRealtime()

    private fun show(force: Boolean = false) {
        val r = run
        val shade = if (r != null && r.active) PcTimerLink.shade(r, endsAtMs, note = note) else null
        // State comes every ~2 s; only redraw when the words change or the end
        // time moved by more than a few seconds (the chronometer counts itself).
        if (!force && shade == lastNotified && Math.abs(endsAtMs - lastNotifiedEnds) < 5_000) return
        lastNotified = shade
        lastNotifiedEnds = endsAtMs
        post(build(note ?: getString(R.string.pc_shade_checking), shade))
    }

    private fun build(fallback: String, shade: PcTimerLink.Shade?): android.app.Notification {
        channel(this)
        val b = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_live)
            .setContentIntent(openApp())
            .setOnlyAlertOnce(true).setOngoing(true).setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        if (shade == null) {
            b.setContentTitle(getString(R.string.pc_shade_title)).setContentText(fallback)
            return b.build()
        }
        val r = run
        b.setContentTitle(shade.title).setContentText(shade.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(shade.text))
            .setProgress(100, shade.progress, false)
        if (r != null && r.running && !r.paused) {
            b.setWhen(endsAtMs).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
        }
        if (shade.canAct && pending == null) {
            b.addAction(0, getString(R.string.pc_shade_snooze), action(ACTION_SNOOZE, 1))
            b.addAction(0, getString(R.string.pc_shade_cancel), action(ACTION_CANCEL, 2))
        }
        return b.build()
    }

    private fun post(n: android.app.Notification) {
        try { NotificationManagerCompat.from(this).notify(NOTICE, n) } catch (_: SecurityException) { /* Notifications are off. */ }
    }

    /** Ends the shade. A last sentence, if any, stays as a plain dismissible notice. */
    private fun finish(lastWords: String?) {
        generation++
        socket?.close(1000, null)
        socket = null
        main.removeCallbacksAndMessages(null)
        stopForeground(STOP_FOREGROUND_REMOVE)
        if (lastWords != null) {
            channel(this)
            post(NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_stat_live)
                .setContentTitle(getString(R.string.pc_shade_title)).setContentText(lastWords)
                .setStyle(NotificationCompat.BigTextStyle().bigText(lastWords))
                .setContentIntent(openApp()).setAutoCancel(true).setSilent(true).build())
        }
        stopSelf()
    }

    // A tap in the shade may start the service again if it was stopped, so it
    // goes through startForegroundService (allowed for a notification tap).
    private fun action(name: String, code: Int): PendingIntent {
        val i = Intent(this, PcTimerService::class.java).setAction(name)
        val f = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getForegroundService(this, code, i, f)
    }

    private fun openApp(): PendingIntent = PendingIntent.getActivity(
        this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    override fun onDestroy() {
        generation++
        socket?.cancel()
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        const val NOTICE = 61
        const val CHANNEL = "pc_timer_shade"
        const val ACTION_SNOOZE = "com.lightsout.companion.PC_SNOOZE"
        const val ACTION_CANCEL = "com.lightsout.companion.PC_CANCEL"
        const val ACTION_DISMISS = "com.lightsout.companion.PC_DISMISS"
        // Same store MainActivity writes when it pairs.
        private const val PREFS = "lightsout"
        private const val KEY_TOKEN = "companion_token"
        private const val KEY_TOKEN_HOST = "companion_token_host"
        const val KEY_ENABLED = "pc_timer_in_shade"
        private const val WATCH_MS = 15_000L
        private const val FIRST_STATE_MS = 20_000L
        private const val GIVE_UP_MS = 10 * 60_000L
        private const val RETRY_MS = 5_000L
        private const val ACK_MS = 8_000L
        private const val NOTE_MS = 12_000L

        fun enabled(c: Context): Boolean =
            c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, true)

        fun setEnabled(c: Context, on: Boolean) {
            c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit { putBoolean(KEY_ENABLED, on) }
            if (!on) {
                c.stopService(Intent(c, PcTimerService::class.java))
                NotificationManagerCompat.from(c).cancel(NOTICE)
            }
        }

        /** Called when the app goes to the background with an active PC run. */
        fun follow(c: Context) {
            if (!enabled(c)) return
            try { ContextCompat.startForegroundService(c, Intent(c, PcTimerService::class.java)) } catch (_: Exception) { }
        }

        fun channel(c: Context) {
            val nm = c.getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(CHANNEL) != null) return
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "PC timer", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "The paired PC's running timer, with Snooze and Cancel. Never makes a sound."
                setSound(null, null)
                enableVibration(false)
            })
        }
    }
}
