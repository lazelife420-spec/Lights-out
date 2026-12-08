package com.lightsout.companion

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

/**
 * Byte-level checks for Clock Studio face files on the phone. A face is
 * appearance only and is validated field by field in the page by
 * clock-faces.js (the desktop clockFaces.js, bundled byte-for-byte); native
 * code only bounds the size, insists on UTF-8 text and never interprets it.
 */
object ClockFaceFiles {
    /** Same limit as clockFaces.MAX_IMPORT_BYTES on the desktop. */
    const val MAX_BYTES = 8 * 1024
    private const val BOM = 0xFEFF // a leading byte-order mark, dropped as the desktop does
    private val NAME = Regex("[a-z0-9-]{1,40}\\.lightsout-face\\.json")

    /** Reads at most [MAX_BYTES]; anything longer is refused, not truncated. */
    fun read(input: InputStream): String {
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(2048)
        while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            require(output.size() + n <= MAX_BYTES) { "That is over 8 KB, so it is not a face file." }
            output.write(buffer, 0, n)
        }
        return decode(output.toByteArray())
    }

    fun decode(bytes: ByteArray): String {
        require(bytes.size <= MAX_BYTES) { "That is over 8 KB, so it is not a face file." }
        val text = try {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes)).toString()
        } catch (_: Exception) {
            throw IllegalArgumentException("That is not a text face file.")
        }
        return if (text.isNotEmpty() && text[0].code == BOM) text.substring(1) else text
    }

    /** Text the page asks to copy, share or save: bounded, never empty. */
    fun outgoing(text: String?): String {
        require(!text.isNullOrBlank()) { "There is no face to share." }
        require(text.toByteArray(Charsets.UTF_8).size <= MAX_BYTES) { "That face is too large to share." }
        return text
    }

    /** A safe suggested file name, as the desktop's export uses. */
    fun fileName(requested: String?): String =
        if (requested != null && NAME.matches(requested)) requested else "clock-face.lightsout-face.json"
}
