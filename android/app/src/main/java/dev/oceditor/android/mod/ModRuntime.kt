package dev.oceditor.android.mod

import dev.oceditor.android.protocol.ModAbiConstants
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

class ModRunException(message: String, cause: Throwable? = null) : Exception(message, cause)

/**
 * Chicory 模组运行时：每个已启用模组一个宿主实例，事件调用在单线程执行器上运行并受墙钟限额约束。
 * 超时的实例会被直接丢弃（线程设为 daemon），并让调用方禁用该模组。
 */
class ModRuntime {
    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "ocmod-runner").apply { isDaemon = true }
    }
    private val hosts = ConcurrentHashMap<String, WasmModHost>()

    fun start(mod: InstalledMod, wasm: ByteArray): Int {
        stop(mod.id)
        val granted = mod.capabilities.mapNotNull { ModAbiConstants.CAPABILITY_DOMAINS[it] }.toSet()
        val options = ModHostOptions(granted = granted)
        val host = runWithTimeout { WasmModHost.load(wasm, options) }
        val ret = runWithTimeout { host.start() }
        if (ret != 0) {
            runCatching { host.stop() }
            throw ModRunException("模组启动返回 $ret")
        }
        hosts[mod.id] = host
        return ret
    }

    fun command(modId: String, name: String): ByteArray {
        val host = hosts[modId] ?: throw ModRunException("模组未运行")
        return runWithTimeout {
            val (ret, result) = host.event(ModAbiConstants.Events.COMMAND, name.toByteArray(Charsets.UTF_8))
            if (ret != 0) throw ModRunException("命令 $name 返回 $ret")
            result
        }
    }

    fun logs(modId: String): List<ModLogEntry> = hosts[modId]?.logs ?: emptyList()

    fun stop(modId: String) {
        val host = hosts.remove(modId) ?: return
        runCatching { runWithTimeout { host.stop() } }
    }

    fun stopAll() {
        for (id in hosts.keys.toList()) stop(id)
    }

    private fun <T> runWithTimeout(block: () -> T): T {
        val future = executor.submit(Callable { block() })
        return try {
            future.get(ModAbiConstants.WALL_CLOCK_MS.toLong(), TimeUnit.MILLISECONDS)
        } catch (error: TimeoutException) {
            future.cancel(true)
            throw ModRunException("模组执行超时（>${ModAbiConstants.WALL_CLOCK_MS}ms）")
        } catch (error: java.util.concurrent.ExecutionException) {
            throw error.cause ?: ModRunException("模组执行失败")
        }
    }
}
