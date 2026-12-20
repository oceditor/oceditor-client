package dev.oceditor.android.mod

import dev.oceditor.android.protocol.ModAbiConstants
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.security.MessageDigest

/**
 * 三端 ABI 一致性门禁（JVM 上跑 Chicory）。
 * 输入与期望都在 packages/oceditor-core/protocol/vectors/mod-abi/smoke.json，输出必须与 Web / C# 逐字节一致。
 */
class AbiSmokeTest {
    private fun repoRoot(): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            if (File(dir, "packages/oceditor-core/protocol/vectors/mod-abi/smoke.json").exists()) return dir
            dir = dir.parentFile
        }
        error("找不到仓库根（packages/oceditor-core/protocol/vectors）")
    }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    private fun decodeHex(text: String?): ByteArray {
        if (text.isNullOrEmpty()) return ByteArray(0)
        return ByteArray(text.length / 2) { text.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun sha256(text: String): String = sha256(text.toByteArray(Charsets.UTF_8))

    @Test
    fun smokeMatchesSharedVector() {
        val root = repoRoot()
        val vector = Json.parseToJsonElement(
            File(root, "packages/oceditor-core/protocol/vectors/mod-abi/smoke.json").readText()
        ).jsonObject

        val wasmFile = File(root, vector.getValue("wasm").jsonPrimitive.content)
        val wasm = wasmFile.readBytes()
        assertEquals(vector.getValue("wasmSha256").jsonPrimitive.content, sha256(wasm))

        val granted = vector.getValue("granted").jsonArray
            .map { ModAbiConstants.CAPABILITY_DOMAINS.getValue(it.jsonPrimitive.content) }
            .toSet()
        val handlers = vector.getValue("handlers").jsonArray.associate {
            it.jsonPrimitive.int to { _: ByteArray -> ModCallResult.EMPTY }
        }

        val host = WasmModHost.load(wasm, ModHostOptions(granted, handlers))
        val stepResults = mutableListOf<Triple<String, Int, ByteArray>>()

        for (step in vector.getValue("steps").jsonArray) {
            val name = step.jsonObject.getValue("name").jsonPrimitive.content
            when (val op = step.jsonObject.getValue("op").jsonPrimitive.content) {
                "start" -> stepResults.add(Triple(name, host.start(decodeHex(step.jsonObject["cfgHex"]?.jsonPrimitive?.contentOrNull)), ByteArray(0)))
                "event" -> {
                    val kind = step.jsonObject.getValue("kind").jsonPrimitive.int
                    val (ret, result) = host.event(kind, decodeHex(step.jsonObject["bodyHex"]?.jsonPrimitive?.contentOrNull))
                    stepResults.add(Triple(name, ret, result))
                }
                "resume" -> {
                    val token = step.jsonObject.getValue("token").jsonPrimitive.int
                    val (ret, result) = host.resume(token, decodeHex(step.jsonObject["bodyHex"]?.jsonPrimitive?.contentOrNull))
                    stepResults.add(Triple(name, ret, result))
                }
                "stop" -> {
                    host.stop()
                    stepResults.add(Triple(name, 0, ByteArray(0)))
                }
                else -> error("未知步骤：$op")
            }
        }

        val actual = buildJsonObject {
            put("abiVersion", host.abiVersion)
            putJsonArray("steps") {
                stepResults.forEach { (name, ret, result) ->
                    addJsonObject {
                        put("name", name)
                        put("ret", ret)
                        if (ret == 0 && result.isNotEmpty()) put("resultHex", hex(result))
                    }
                }
            }
            putJsonArray("logs") {
                host.logs.forEach { entry ->
                    addJsonObject {
                        put("level", entry.level)
                        put("hex", hex(entry.message))
                    }
                }
            }
            putJsonArray("calls") {
                host.calls.forEach { entry ->
                    addJsonObject {
                        put("apiId", entry.apiId)
                        put("hex", hex(entry.body))
                        put("ret", entry.ret)
                    }
                }
            }
            putJsonArray("emits") {
                host.emits.forEach { entry ->
                    addJsonObject {
                        put("topicHex", hex(entry.topic))
                        put("payloadHex", hex(entry.payload))
                    }
                }
            }
        }

        val expected = vector.getValue("expected")
        assertEquals(expected.toString(), actual.toString())
        assertEquals(vector.getValue("sha256").jsonPrimitive.content, sha256(actual.toString()))
    }
}
