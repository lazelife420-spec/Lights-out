package com.lightsout.companion

/**
 * What the live Timer notification shows on the lock screen and shade. No Android
 * dependencies, so the wording, the ring's progress and the +5 min rule are unit-tested.
 */
object LiveTimerNotice {
    const val PLUS_SECONDS = 300L
    private const val MAX_MS = 86_400_000L

    data class View(
        val title: String,
        val text: String,
        /** How much of the run has passed, 0-100, for the progress bar. */
        val progress: Int,
        val paused: Boolean,
        val canAddFive: Boolean,
        /**
         * Level for the live logo in the status bar (res/drawable/ic_stat_live.xml):
         * 0-[RING_STEPS] is how much of the broken ring is left, [PAUSED_LEVEL] the
         * paused glyph.
         */
        val iconLevel: Int = RING_STEPS
    )

    const val RING_STEPS = 8
    const val PAUSED_LEVEL = 9

    /** Ring segments left, 0-[RING_STEPS], from how much of the run has passed (0-100). */
    fun ringLevel(progress: Int): Int {
        val left = 100 - progress.coerceIn(0, 100)
        return ((left * RING_STEPS + 50) / 100).coerceIn(0, RING_STEPS)
    }

    fun clock(seconds: Long): String {
        val s = seconds.coerceAtLeast(0)
        return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, (s % 3600) / 60, s % 60)
        else "%d:%02d".format(s / 60, s % 60)
    }

    fun view(t: PhoneTimer, leftMs: Long): View {
        val left = leftMs.coerceIn(0, MAX_MS)
        val seconds = (left + 999) / 1000
        val paused = t.phase == "paused"
        val name = t.label.trim().ifEmpty { "Timer" }
        val ending = if (t.offAtEnd && t.lightTargets.isNotEmpty()) "Lights off at the end" else "Reminder on this phone"
        val title = if (paused) "$name · paused" else name
        val text = if (paused) "${clock(seconds)} left · $ending" else ending
        val progress = if (t.totalMs > 0) (((t.totalMs - left) * 100) / t.totalMs).toInt().coerceIn(0, 100) else 0
        val active = t.phase == "running" || t.phase == "paused"
        val canAddFive = active && left > 0 && left + PLUS_SECONDS * 1000 <= MAX_MS
        val iconLevel = if (paused) PAUSED_LEVEL else ringLevel(progress)
        return View(title, text, progress, paused, canAddFive, iconLevel)
    }
}
