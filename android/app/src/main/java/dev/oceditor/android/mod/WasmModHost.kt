package dev.oceditor.android.mod

import com.dylibso.chicory.runtime.HostFunction
import com.dylibso.chicory.runtime.ImportValues
import com.dylibso.chicory.runtime.Instance
import com.dylibso.chicory.runtime.WasmFunctionHandle
import com.dylibso.chicory.wasm.Parser
import com.dylibso.chicory.wasm.types.FunctionType
import com.dylibso.chicory.wasm.types.ValType
import dev.oceditor.android.log.AppLog
import dev.oceditor.android.protocol.ModAbiConstants
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** 单次 oc_call 的宿主结果。空数组表示成功且无返回。 */
class ModCallResult(val body: ByteArray) {
    companion object {
        val EMPTY = ModCallResult(ByteArray(0))
    }
}

data class ModLogEntry(val level: Int, val message: ByteArray)

data class ModEmitEntry(val topic: ByteArray, val payload: ByteArray)

data class ModCallRecord(val apiId: Int, val body: ByteArray, val ret: Int)

/** 能力默认拒绝：只有 granted 覆盖的能力域才会分发到 handler。 */
class ModHostOptions(
    val granted: Set<Int>,
    val handlers: Map<Int, (ByteArray) -> ModCallResult> = emptyMap(),
    val onLog: ((Int, ByteArray) -> Unit)? = null,
    val onEmit: ((ByteArray, ByteArray) -> Unit)? = null,
    /** 模组 id，仅用于统一日志前缀 [modId]。 */
    val modId: String = ""
)

/**
 * 基于 Chicory 的模组宿主。与 Web(WebAssembly) / Windows(Wasmtime) 宿主共享同一份 mod-abi.yaml。
 */
class WasmModHost private constructor(
    private val instance: Instance,
    private val options: ModHostOptions
) {
    val logs = mutableListOf<ModLogEntry>()
    val calls = mutableListOf<ModCallRecord>()
    val emits = mutableListOf<ModEmitEntry>()

    val abiVersion: Int
        get() = instance.export("oc_abi_version").apply(*LongArray(0))[0].toInt()

    private fun read(ptr: Int, len: Int): ByteArray = instance.memory().readBytes(ptr, len)

    private fun write(ptr: Int, bytes: ByteArray) {
        instance.memory().write(ptr, bytes, 0, bytes.size)
    }

    private fun alloc(size: Int): Int {
        if (size < 0 || size > ModAbiConstants.MEMORY_BYTES) {
            throw ModRunException("模组申请内存超过上限：$size")
        }
        return instance.export("oc_alloc").apply(size.toLong())[0].toInt()
    }

    private fun free(ptr: Int, size: Int) = instance.export("oc_free").apply(ptr.toLong(), size.toLong())

    private fun handleCall(instance: Instance, apiId: Int, reqPtr: Int, reqLen: Int, outPtr: Int, outCap: Int): Int {
        if (apiId < 0) return -2
        if (reqLen < 0 || reqLen > ModAbiConstants.MAX_BODY_BYTES || outCap < 0) return -2
        val memory = instance.memory()
        val request = memory.readBytes(reqPtr, reqLen)
        val allowed = ModAbiConstants.API_IDS.containsKey(apiId) && options.granted.contains(apiId ushr 8)
        if (!allowed) {
            calls.add(ModCallRecord(apiId, request, -1))
            return -1
        }
        val handler = options.handlers[apiId]
        val result = if (handler != null) handler.invoke(request) else ModCallResult.EMPTY
        if (result.body.size > outCap) {
            calls.add(ModCallRecord(apiId, request, -4))
            return -4
        }
        if (result.body.isNotEmpty()) memory.write(outPtr, result.body, 0, result.body.size)
        calls.add(ModCallRecord(apiId, request, result.body.size))
        return result.body.size
    }

    fun start(cfg: ByteArray = ByteArray(0)): Int {
        val size = maxOf(cfg.size, 1)
        val ptr = alloc(size)
        if (cfg.isNotEmpty()) write(ptr, cfg)
        return instance.export("oc_start").apply(ptr.toLong(), cfg.size.toLong())[0].toInt()
    }

    /** 按 mod-abi.yaml 编码事件帧：u8 kind | u32 LE bodyLen | body。 */
    fun event(kind: Int, body: ByteArray = ByteArray(0)): Pair<Int, ByteArray> {
        if (body.size > ModAbiConstants.MAX_BODY_BYTES) {
            throw ModRunException("事件载荷超过上限：${body.size}")
        }
        val frame = ByteBuffer.allocate(5 + body.size).order(ByteOrder.LITTLE_ENDIAN)
            .put(kind.toByte())
            .putInt(body.size)
            .put(body)
            .array()
        val ptr = alloc(frame.size)
        write(ptr, frame)
        val ret = instance.export("oc_on_event").apply(ptr.toLong(), frame.size.toLong())[0].toInt()
        val result = takeResult()
        free(ptr, frame.size)
        return ret to result
    }

    fun resume(token: Int, body: ByteArray = ByteArray(0)): Pair<Int, ByteArray> {
        val size = maxOf(body.size, 1)
        val ptr = alloc(size)
        if (body.isNotEmpty()) write(ptr, body)
        val ret = instance.export("oc_on_resume")
            .apply(token.toLong(), ptr.toLong(), body.size.toLong())[0].toInt()
        val result = takeResult()
        free(ptr, size)
        return ret to result
    }

    fun takeResult(): ByteArray {
        val packed = instance.export("oc_take_result").apply(*LongArray(0))[0]
        if (packed == 0L) return ByteArray(0)
        val ptr = (packed ushr 32).toInt()
        val len = packed.toInt()
        if (len == 0) return ByteArray(0)
        if (len < 0 || len > ModAbiConstants.OUTPUT_BYTES) {
            throw ModRunException("模组输出超过上限：$len")
        }
        return read(ptr, len)
    }

    fun stop() {
        instance.export("oc_stop").apply(*LongArray(0))
    }

    companion object {
        fun load(bytes: ByteArray, options: ModHostOptions): WasmModHost {
            var host: WasmModHost? = null

            fun hostFunction(name: String, type: FunctionType, body: (Instance, LongArray) -> LongArray) =
                HostFunction(
                    ModAbiConstants.IMPORT_MODULE,
                    name,
                    type,
                    WasmFunctionHandle { instance, args -> body(instance, args) }
                )

            val i32 = ValType.I32
            val i64 = ValType.I64
            val imports = ImportValues.builder()
                .addFunction(
                    hostFunction(
                        "oc_call",
                        FunctionType.of(arrayOf(i32, i32, i32, i32, i32), arrayOf(i32))
                    ) { instance, args ->
                        longArrayOf(
                            host!!.handleCall(
                                instance,
                                args[0].toInt(), args[1].toInt(), args[2].toInt(), args[3].toInt(), args[4].toInt()
                            ).toLong()
                        )
                    },
                    hostFunction(
                        "oc_log",
                        FunctionType.of(arrayOf(i32, i32, i32), arrayOf(i32))
                    ) { instance, args ->
                        val message = instance.memory().readBytes(args[1].toInt(), args[2].toInt())
                        val level = args[0].toInt()
                        host!!.logs.add(ModLogEntry(level, message))
                        host!!.options.onLog?.invoke(level, message)
                        val modId = host!!.options.modId.ifBlank { "?" }
                        AppLog.write(AppLog.Level.entries[level.coerceIn(0, 3)], "mod", "[$modId] ${String(message, Charsets.UTF_8)}")
                        longArrayOf(0)
                    },
                    hostFunction(
                        "oc_now_ms",
                        FunctionType.of(arrayOf(), arrayOf(i64))
                    ) { _, _ -> longArrayOf(System.currentTimeMillis()) },
                    hostFunction(
                        "oc_emit",
                        FunctionType.of(arrayOf(i32, i32, i32, i32), arrayOf(i32))
                    ) { instance, args ->
                        val memory = instance.memory()
                        val topic = memory.readBytes(args[0].toInt(), args[1].toInt())
                        val payload = memory.readBytes(args[2].toInt(), args[3].toInt())
                        host!!.emits.add(ModEmitEntry(topic, payload))
                        host!!.options.onEmit?.invoke(topic, payload)
                        val modId = host!!.options.modId.ifBlank { "?" }
                        AppLog.debug("mod", "[$modId] emit ${String(topic, Charsets.UTF_8)} (${payload.size}B)")
                        longArrayOf(0)
                    },
                    hostFunction(
                        "oc_rand",
                        FunctionType.of(arrayOf(i32, i32), arrayOf(i32))
                    ) { instance, args ->
                        val len = args[1].toInt()
                        instance.memory().write(args[0].toInt(), ByteArray(len), 0, len)
                        longArrayOf(len.toLong())
                    }
                )
                .build()

            val instance = Instance.builder(Parser.parse(bytes))
                .withImportValues(imports)
                .build()
            host = WasmModHost(instance, options)
            check(host.abiVersion == ModAbiConstants.MAJOR) {
                "ABI 主版本不匹配：guest=${host.abiVersion} host=${ModAbiConstants.MAJOR}"
            }
            return host
        }
    }
}
