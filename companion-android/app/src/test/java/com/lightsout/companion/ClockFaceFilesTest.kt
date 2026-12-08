package com.lightsout.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File

class ClockFaceFilesTest {
    @Test
    fun readsSmallUtf8AndDropsBom() {
        val text = "\uFEFF{\"lightsOutFace\":1,\"name\":\"Nuit é\"}"
        assertEquals("{\"lightsOutFace\":1,\"name\":\"Nuit é\"}", ClockFaceFiles.read(ByteArrayInputStream(text.toByteArray())))
    }

    @Test
    fun refusesOversizeAndNonUtf8() {
        assertThrows(IllegalArgumentException::class.java) { ClockFaceFiles.read(ByteArrayInputStream(ByteArray(ClockFaceFiles.MAX_BYTES + 1) { 'a'.code.toByte() })) }
        assertThrows(IllegalArgumentException::class.java) { ClockFaceFiles.decode(byteArrayOf(0xC3.toByte(), 0x28)) }
        assertEquals(ClockFaceFiles.MAX_BYTES, ClockFaceFiles.read(ByteArrayInputStream(ByteArray(ClockFaceFiles.MAX_BYTES) { 'a'.code.toByte() })).length)
    }

    @Test
    fun outgoingTextIsBoundedAndNamesAreSafe() {
        assertThrows(IllegalArgumentException::class.java) { ClockFaceFiles.outgoing("") }
        assertThrows(IllegalArgumentException::class.java) { ClockFaceFiles.outgoing("x".repeat(ClockFaceFiles.MAX_BYTES + 1)) }
        assertEquals("paper.lightsout-face.json", ClockFaceFiles.fileName("paper.lightsout-face.json"))
        assertEquals("clock-face.lightsout-face.json", ClockFaceFiles.fileName("../evil.json"))
        assertEquals("clock-face.lightsout-face.json", ClockFaceFiles.fileName(null))
    }

    @Test
    fun bundledFaceModelIsTheDesktopFile() {
        val phone = File("src/main/assets/phone/clock-faces.js")
        val desktop = File("../../electron/clockFaces.js")
        assertTrue("Expected bundled clock-faces.js", phone.isFile)
        // Isolated Android QA copies only companion-android; the desktop
        // suite (electron/test/clock-faces.test.js) checks the same pair.
        assumeTrue(desktop.isFile)
        assertTrue("Phone face model must be the desktop file byte-for-byte", phone.readBytes().contentEquals(desktop.readBytes()))
    }
}
