package dev.oceditor.android.log

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class AppLogTest {
    @Before
    fun setUp() {
        AppLog.setMinLevel(AppLog.Level.INFO)
        AppLog.clear()
    }

    @After
    fun tearDown() {
        AppLog.setMinLevel(AppLog.Level.INFO)
        AppLog.clear()
    }

    @Test
    fun ringBufferKeepsLatestCapacity() {
        for (index in 1..2100) AppLog.info("test", "line-$index")
        val entries = AppLog.entries.value
        assertEquals(2000, entries.size)
        assertEquals(1999L, entries.last().seq - entries.first().seq)
        assertEquals("line-101", entries.first().message)
        assertEquals("line-2100", entries.last().message)
    }

    @Test
    fun levelFilterDropsLowerLevels() {
        AppLog.setMinLevel(AppLog.Level.WARN)
        AppLog.debug("test", "d")
        AppLog.info("test", "i")
        AppLog.warn("test", "w")
        AppLog.error("test", "e")
        val messages = AppLog.entries.value.map { it.message }
        assertEquals(listOf("w", "e"), messages)
    }

    @Test
    fun redactMasksSecrets() {
        val raw = "token=ocb_abcdef123 password: hunter2 密码：秘密 邀请码 abcd-efgh-ijkl-mnop sessionToken=xyz"
        val redacted = AppLog.redact(raw)
        assertFalse(redacted.contains("ocb_abcdef123"))
        assertFalse(redacted.contains("hunter2"))
        assertFalse(redacted.contains("秘密"))
        assertFalse(redacted.contains("abcd-efgh-ijkl-mnop"))
        assertFalse(redacted.contains("sessionToken=xyz"))
        assertTrue(redacted.contains("token=***"))
        assertTrue(redacted.contains("密码=***"))
        assertTrue(redacted.contains("***-****-****-****"))
    }

    @Test
    fun writeRedactsBeforeStoring() {
        AppLog.error("auth", "登录失败 password=topsecret")
        val entry = AppLog.entries.value.single()
        assertFalse(entry.message.contains("topsecret"))
        assertEquals(AppLog.Level.ERROR, entry.level)
        assertEquals("auth", entry.source)
    }

    @Test
    fun formatAndExportUseMinecraftStyle() {
        AppLog.info("net", "连接成功")
        AppLog.warn("rpc", "请求超时")
        val entries = AppLog.entries.value
        val line = AppLog.formatLine(entries.first())
        assertTrue(line.matches(Regex("""^\[\d{2}:\d{2}:\d{2}] \[net/INFO] 连接成功$""")))
        val exported = AppLog.exportText(entries).lines()
        assertEquals(2, exported.size)
        assertTrue(exported[1].endsWith("[rpc/WARN] 请求超时"))
    }

    @Test
    fun clearEmptiesBuffer() {
        AppLog.info("test", "one")
        assertTrue(AppLog.entries.value.isNotEmpty())
        AppLog.clear()
        assertTrue(AppLog.entries.value.isEmpty())
    }
}
