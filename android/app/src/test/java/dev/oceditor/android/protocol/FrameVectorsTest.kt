package dev.oceditor.android.protocol

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 协议 v2 一致性向量门禁：解码 packages/oceditor-core/protocol/vectors/cases.json 的 expectedHex，
 * 再编码必须逐字节一致；同时抽查握手、模组 op、未知字段与压缩载荷。
 */
class FrameVectorsTest {
    private fun repoRoot(): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            if (File(dir, "packages/oceditor-core/protocol/vectors/cases.json").exists()) return dir
            dir = dir.parentFile
        }
        error("找不到仓库根（packages/oceditor-core/protocol/vectors）")
    }

    private fun hexToBytes(text: String): ByteArray =
        ByteArray(text.length / 2) { text.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }

    private fun cases(): List<kotlinx.serialization.json.JsonObject> {
        val root = Json.parseToJsonElement(File(repoRoot(), "packages/oceditor-core/protocol/vectors/cases.json").readText()).jsonObject
        return root.getValue("cases").jsonArray.map { it.jsonObject }
    }

    @Test
    fun decodesAndReencodesEveryVector() {
        val cases = cases()
        assertTrue("向量集不能为空", cases.isNotEmpty())
        for (case in cases) {
            val name = case.getValue("name").jsonPrimitive.content
            val expected = case.getValue("expectedHex").jsonPrimitive.content
            val frame = FrameCodec.decode(hexToBytes(expected))
            val actual = FrameCodec.encode(frame).toHex()
            assertEquals("向量 $name 重编码不一致", expected, actual)
        }
    }

    @Test
    fun helloCarriesTokenInPayload() {
        val hello = cases().first { it.getValue("name").jsonPrimitive.content == "hello" }
        val frame = FrameCodec.decode(hexToBytes(hello.getValue("expectedHex").jsonPrimitive.content))
        assertEquals(ProtocolConstants.FrameTypes.HELLO, frame.type)
        val payload = CborMaps.asMap(CborMaps.stringKeys(Cbor.decode(frame.payload)))
        assertNotNull(payload)
        assertEquals("0123456789abcdef", CborMaps.getString(payload!!, "token"))
        assertEquals("windows", CborMaps.getString(payload, "platform"))
    }

    @Test
    fun modOpAndUnknownFieldsSurviveRoundTrip() {
        val modOp = cases().first { it.getValue("name").jsonPrimitive.content == "mod-op" }
        val frame = FrameCodec.decode(hexToBytes(modOp.getValue("expectedHex").jsonPrimitive.content))
        assertEquals(2147549191L, frame.opId)
        assertTrue((frame.opId and ProtocolConstants.MOD_OP_FLAG) != 0L)

        val unknown = cases().first { it.getValue("name").jsonPrimitive.content == "unknown-field" }
        val decoded = FrameCodec.decode(hexToBytes(unknown.getValue("expectedHex").jsonPrimitive.content))
        val payload = CborMaps.asMap(CborMaps.stringKeys(Cbor.decode(decoded.payload)))
        assertEquals(2L, (payload?.get("3") as? Number)?.toLong())
        assertEquals(1L, (payload?.get("5000") as? Number)?.toLong())
    }

    @Test
    fun compressedPayloadInflatesToCbor() {
        val case = cases().first { it.getValue("name").jsonPrimitive.content == "compressed-deflate" }
        val frame = FrameCodec.decode(hexToBytes(case.getValue("expectedHex").jsonPrimitive.content))
        assertTrue(frame.flags.compressed)
        val inflated = FrameCodec.inflateFrame(frame)
        val payload = CborMaps.asMap(CborMaps.stringKeys(Cbor.decode(inflated.payload)))
        assertEquals("prj_01", CborMaps.getString(payload!!, "id"))
    }

    @Test
    fun clientStringKeyedRequestMatchesDecodedShape() {
        val payload = mapOf("id" to "prj_01", "batch" to mapOf("baseRevision" to 3L, "puts" to emptyList<Any?>()))
        val frame = Frame(
            type = ProtocolConstants.FrameTypes.REQ,
            connEpoch = 7L,
            opId = ProtocolConstants.OpIds.COMMIT_CREATE.toLong(),
            reqId = 42L,
            payload = Cbor.encode(payload),
            flags = FrameFlags(idempotent = false)
        )
        val decoded = FrameCodec.decode(FrameCodec.encode(frame))
        assertEquals(7L, decoded.connEpoch)
        assertEquals(ProtocolConstants.OpIds.COMMIT_CREATE.toLong(), decoded.opId)
        assertEquals(42L, decoded.reqId)
        val body = CborMaps.asMap(CborMaps.stringKeys(Cbor.decode(decoded.payload)))
        assertEquals("prj_01", CborMaps.getString(body!!, "id"))
        assertEquals(3L, CborMaps.getLong(CborMaps.getMap(body, "batch")!!, "baseRevision"))
    }

    @Test
    fun rejectsMalformedFrames() {
        val badMagic = byteArrayOf(0, 0, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0)
        assertThrowsFrame { FrameCodec.decode(badMagic) }
        val short = ByteArray(4)
        assertThrowsFrame { FrameCodec.decode(short) }
        val reserved = byteArrayOf(79, 67, 2, 3, 0, 0, 1, 0, 0, 0, 0, 0)
        assertThrowsFrame { FrameCodec.decode(reserved) }
    }

    private fun assertThrowsFrame(block: () -> Unit) {
        try {
            block()
            throw AssertionError("应当抛出 FrameException")
        } catch (expected: FrameException) {
            assertTrue(expected.message!!.isNotEmpty())
        }
    }
}
