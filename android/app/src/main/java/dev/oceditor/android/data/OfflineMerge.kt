package dev.oceditor.android.data

import dev.oceditor.android.protocol.CborJson
import dev.oceditor.android.protocol.CborMaps
import kotlinx.serialization.json.Json

/** 一次 commit.create 的待提交项：同一实体的多次修改只保留最新一条。 */
data class PendingBatch(val ops: List<PendingOp>) {
    val maxId: Long get() = ops.maxOf { it.id }
}

/**
 * 把 oplog 折叠成可提交批次：
 * - 同一 `kind + entityId` 只保留 id 最大的那条；
 * - 按 id 升序分批，这样 `acknowledge(maxId)` 只会删除“已提交或已被更新版本取代”的记录，
 *   进程在提交中途被杀也不会丢最新一版改动。
 */
object PendingBatchPlanner {
    const val MAX_PUTS_PER_COMMIT = 50

    fun plan(ops: List<PendingOp>): List<PendingBatch> {
        if (ops.isEmpty()) return emptyList()
        val latest = HashMap<String, PendingOp>(ops.size)
        for (op in ops) latest["${op.kind}\u0000${op.entityId}"] = op
        return latest.values
            .sortedBy { it.id }
            .chunked(MAX_PUTS_PER_COMMIT)
            .map { PendingBatch(it) }
    }
}

/**
 * 离线乐观更新与冷启动重放：未 ack 的 oplog 覆盖到服务端快照上。
 * 与服务端 commit 合并语义一致（同 id 覆盖），保证“杀进程后重开”仍能看到本地编辑。
 */
object OfflineMerge {
    private val json = Json { ignoreUnknownKeys = true }

    fun collectionOf(kind: String): String? = when (kind) {
        "character" -> "characters"
        "worldEntry" -> "worldEntries"
        "relation" -> "relations"
        "event" -> "events"
        "map" -> "maps"
        "document" -> "documents"
        else -> null
    }

    fun decodePayload(op: PendingOp): Map<String, Any?>? = runCatching {
        CborMaps.asMap(CborJson.fromJson(json.parseToJsonElement(op.payload)))
    }.getOrNull()

    fun apply(
        project: Map<String, Any?>,
        kind: String,
        entity: Map<String, Any?>
    ): Map<String, Any?> {
        val collection = collectionOf(kind) ?: return project
        val entities = CborMaps.asMap(project["entities"])?.toMutableMap() ?: mutableMapOf()
        val list = (entities[collection] as? List<Any?>)?.toMutableList() ?: mutableListOf()
        val index = list.indexOfFirst { CborMaps.asMap(it)?.get("id") == entity["id"] }
        if (index >= 0) list[index] = entity else list.add(entity)
        entities[collection] = list
        return project + ("entities" to entities)
    }

    fun replay(project: Map<String, Any?>, ops: List<PendingOp>): Map<String, Any?> {
        var merged = project
        for (op in ops) {
            val entity = decodePayload(op) ?: continue
            merged = apply(merged, op.kind, entity)
        }
        return merged
    }
}
