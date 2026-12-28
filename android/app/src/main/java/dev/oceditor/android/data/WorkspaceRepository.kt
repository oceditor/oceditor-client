package dev.oceditor.android.data

import android.content.Context
import dev.oceditor.android.log.AppLog
import dev.oceditor.android.net.OcClient
import dev.oceditor.android.net.OcException
import dev.oceditor.android.net.OcNotConnectedException
import dev.oceditor.android.net.OcRpcException
import dev.oceditor.android.protocol.CborJson
import dev.oceditor.android.protocol.CborMaps
import dev.oceditor.android.protocol.ProtocolConstants
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.Instant

data class FlushReport(val applied: Int, val remaining: Int, val message: String?)

/** 服务端运行日志条目（admin.logs.list 的 logs[]）。 */
data class ServerLogEntry(
    val seq: Long,
    val at: String,
    val level: String,
    val source: String,
    val message: String
)

/** admin.logs.list 响应：logs 按 seq 升序，hasMore 表示还有更多。 */
data class ServerLogPage(val logs: List<ServerLogEntry>, val hasMore: Boolean)

/**
 * 离线优先的工程仓储：
 * - 读：优先 v2 请求，失败或离线时退回 [ProjectCache] 的本地快照；
 * - 写：先落 [OplogStore]（durable），再做本地乐观更新，联网后按批次两阶段提交；
 * - 提交成功后先 ack 再继续，进程在提交中途被杀只会重放，不会损坏数据。
 */
class WorkspaceRepository(context: Context) {
    private val oplog = OplogStore(context)
    private val cache = ProjectCache(context)

    private val _projects = MutableStateFlow<List<Map<String, Any?>>>(emptyList())
    val projects: StateFlow<List<Map<String, Any?>>> = _projects.asStateFlow()

    private val _project = MutableStateFlow<Map<String, Any?>?>(null)
    val project: StateFlow<Map<String, Any?>?> = _project.asStateFlow()

    private val _pending = MutableStateFlow(0)
    val pending: StateFlow<Int> = _pending.asStateFlow()

    init {
        // 冷启动先给出本地缓存的工程列表，飞行模式下也能进入已有工程。
        _projects.value = cache.loadProjects()
    }

    /** @return true 表示列表来自服务端；false 表示离线/超时后退回本地缓存。 */
    suspend fun refreshProjects(client: OcClient): Boolean {
        if (!client.isReady) return localProjects() ?: throw OcNotConnectedException()
        return try {
            val result = client.request(ProtocolConstants.OpIds.PROJECTS_LIST, mapOf("trash" to false))
            val list = (result as? List<*>)?.mapNotNull { CborMaps.asMap(it) } ?: emptyList()
            _projects.value = list
            cache.saveProjects(list)
            AppLog.debug("data", "projects.list 成功（${list.size} 个工程）")
            true
        } catch (error: OcRpcException) {
            AppLog.warn("data", "projects.list 失败：${error.message}")
            throw error
        } catch (error: OcException) {
            val local = localProjects()
            if (local == null) {
                AppLog.warn("data", "projects.list 失败且无本地缓存：${error.message}")
                throw error
            }
            AppLog.info("data", "projects.list 离线回落本地缓存：${error.message}")
            local
        }
    }

    /** @return true 表示工程来自服务端；false 表示打开的是本地缓存。 */
    suspend fun openProject(client: OcClient, projectId: String): Boolean {
        var loaded: Map<String, Any?>? = null
        var fromServer = false
        if (client.isReady) {
            try {
                loaded = fetchProject(client, projectId)
                fromServer = true
                cache.saveProject(loaded)
            } catch (error: OcRpcException) {
                throw error
            } catch (error: OcException) {
                loaded = null
            }
        }
        val snapshot = loaded ?: cache.loadProject(projectId)
            ?: throw OcNotConnectedException("离线且没有该工程的本地缓存")
        _project.value = OfflineMerge.replay(snapshot, oplog.pending(projectId))
        _pending.value = oplog.count(projectId)
        AppLog.info("data", "打开工程 $projectId 来源=${if (fromServer) "服务端" else "本地缓存"} revision=${CborMaps.getLong(snapshot, "revision") ?: 0}")
        return fromServer
    }

    fun closeProject() {
        _project.value = null
        _pending.value = 0
    }

    fun pendingOps(projectId: String): List<PendingOp> = oplog.pending(projectId)

    fun pendingCount(projectId: String): Int = oplog.count(projectId)

    fun cachedBytes(): Long = cache.sizeBytes()

    /** 写操作先入 oplog，并立即做本地乐观更新，保证飞行模式下 UI 仍然可编辑。 */
    fun queuePut(projectId: String, kind: String, entity: Map<String, Any?>, baseRevision: Long) {
        val entityId = entity["id"] as? String ?: return
        val payload = CborJson.toJson(entity).toString()
        oplog.append(projectId, kind, entityId, baseRevision, payload, Instant.now().toString())
        _pending.value = oplog.count(projectId)
        _project.value = _project.value?.let { OfflineMerge.apply(it, kind, entity) }
        AppLog.debug("data", "变更入队 $kind/$entityId baseRev=$baseRevision 待同步=${_pending.value}")
    }

    /**
     * 把 oplog 折叠成批次提交。每批成功后立刻 ack（删除已提交记录），
     * 因此“杀进程”最多导致最后一批重放，不会出现提交了一半的本地状态。
     */
    suspend fun flush(client: OcClient, projectId: String): FlushReport {
        if (!client.isReady) {
            AppLog.info("data", "flush 跳过（离线）project=$projectId 待同步=${oplog.count(projectId)}")
            return FlushReport(0, oplog.count(projectId), "离线中：变更已保存在本地队列")
        }
        var applied = 0
        var revision = CborMaps.getLong(_project.value ?: emptyMap(), "revision") ?: 1L
        var rounds = 0
        AppLog.info("data", "flush 开始 project=$projectId baseRev=$revision 待同步=${oplog.count(projectId)}")

        while (rounds++ < 8) {
            val snapshot = oplog.pending(projectId)
            if (snapshot.isEmpty()) break
            for (batch in PendingBatchPlanner.plan(snapshot)) {
                var retried = false
                while (true) {
                    val puts = batch.ops.mapNotNull { op ->
                        OfflineMerge.decodePayload(op)?.let { entity ->
                            mapOf("kind" to op.kind, "entity" to entity)
                        }
                    }
                    try {
                        if (puts.isNotEmpty()) {
                            val result = client.request(
                                ProtocolConstants.OpIds.COMMIT_CREATE,
                                mapOf(
                                    "id" to projectId,
                                    "batch" to mapOf(
                                        "baseRevision" to revision,
                                        "puts" to puts,
                                        "deletes" to emptyList<Any?>()
                                    )
                                )
                            )
                            val map = CborMaps.asMap(result)
                            revision = (map?.get("revision") as? Number)?.toLong() ?: (revision + 1)
                        }
                        oplog.acknowledge(projectId, batch.maxId)
                        applied += batch.ops.size
                        _project.value = _project.value?.plus("revision" to revision)?.also { cache.saveProject(it) }
                        _pending.value = oplog.count(projectId)
                        break
                    } catch (error: OcRpcException) {
                        if (error.statusCode == ProtocolConstants.ErrorIds.REVISION_CONFLICT && !retried) {
                            AppLog.warn("data", "flush 版本冲突 project=$projectId baseRev=$revision，尝试拉取最新并重放")
                            val latest = runCatching { fetchProject(client, projectId) }.getOrNull()
                            val serverRevision = latest?.let { CborMaps.getLong(it, "revision") }
                            if (latest != null && serverRevision != null && serverRevision != revision) {
                                cache.saveProject(latest)
                                _project.value = OfflineMerge.replay(latest, oplog.pending(projectId))
                                revision = serverRevision
                                retried = true
                                continue
                            }
                        }
                        _pending.value = oplog.count(projectId)
                        AppLog.warn("data", "flush 失败 project=$projectId：${error.message}")
                        return FlushReport(applied, _pending.value, error.message)
                    } catch (error: OcNotConnectedException) {
                        AppLog.info("data", "flush 中断（连接断开）project=$projectId applied=$applied")
                        return FlushReport(applied, oplog.count(projectId), "连接断开：变更保留在本地队列")
                    } catch (error: OcException) {
                        AppLog.warn("data", "flush 失败 project=$projectId：${error.message}")
                        return FlushReport(applied, oplog.count(projectId), error.message)
                    }
                }
            }
            _pending.value = oplog.count(projectId)
        }
        _pending.value = oplog.count(projectId)
        val remaining = _pending.value
        AppLog.info("data", "flush 完成 project=$projectId applied=$applied remaining=$remaining rev=$revision")
        return FlushReport(applied, remaining, if (remaining > 0) "仍有 $remaining 项待同步" else null)
    }

    /** 查询服务端运行日志（admin.logs.list，需要 server.logs.read 权限；旧服务端返回 unknown_op）。 */
    suspend fun listServerLogs(
        client: OcClient,
        limit: Int = 200,
        level: String? = null,
        source: String? = null,
        text: String? = null,
        afterSeq: Long? = null,
        beforeSeq: Long? = null
    ): ServerLogPage {
        val payload = mutableMapOf<String, Any?>("limit" to limit.toLong())
        if (!level.isNullOrEmpty()) payload["level"] = level
        if (!source.isNullOrEmpty()) payload["source"] = source
        if (!text.isNullOrEmpty()) payload["text"] = text
        if (afterSeq != null) payload["afterSeq"] = afterSeq
        if (beforeSeq != null) payload["beforeSeq"] = beforeSeq
        val result = client.request(ProtocolConstants.OpIds.ADMIN_LOGS_LIST, payload)
        val map = CborMaps.asMap(CborMaps.stringKeys(result)) ?: emptyMap()
        val logs = CborMaps.maps(map, "logs").mapNotNull { row ->
            val seq = CborMaps.getLong(row, "seq") ?: return@mapNotNull null
            ServerLogEntry(
                seq = seq,
                at = CborMaps.getString(row, "at").orEmpty(),
                level = CborMaps.getString(row, "level") ?: "info",
                source = CborMaps.getString(row, "source") ?: "server",
                message = CborMaps.getString(row, "message").orEmpty()
            )
        }.sortedBy { it.seq }
        return ServerLogPage(logs, CborMaps.getBool(map, "hasMore") ?: false)
    }

    private suspend fun fetchProject(client: OcClient, projectId: String): Map<String, Any?> {
        val result = client.request(ProtocolConstants.OpIds.PROJECTS_GET, mapOf("id" to projectId))
        return CborMaps.asMap(result) ?: throw IllegalStateException("工程数据非法")
    }

    /** 返回本地缓存（无缓存时返回当前内存列表），调用方据此返回 false。 */
    private fun localProjects(): Boolean? {
        val cached = cache.loadProjects()
        if (cached.isNotEmpty()) {
            _projects.value = cached
            return false
        }
        return if (_projects.value.isNotEmpty()) false else null
    }

    companion object {
        fun collectionOf(kind: String): String? = OfflineMerge.collectionOf(kind)
    }
}
