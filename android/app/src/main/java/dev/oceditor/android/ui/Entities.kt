package dev.oceditor.android.ui

import dev.oceditor.android.mod.InstalledMod
import java.time.Instant
import java.util.UUID

/** 实体构造与展示：字段形状与 core 的 factories.ts 对齐，服务端原样落库。 */
object Entities {
    val createKinds = listOf("character", "document")

    fun create(kind: String, name: String, summary: String): Map<String, Any?> {
        val now = Instant.now().toString()
        val title = name.trim().ifEmpty { if (kind == "character") "新角色" else "新章节" }
        return when (kind) {
            "character" -> mapOf(
                "id" to newId("chr"),
                "name" to title,
                "aliases" to emptyList<String>(),
                "tagline" to "",
                "summary" to summary,
                "fields" to emptyMap<String, Any?>(),
                "bio" to mapOf("type" to "doc", "content" to emptyList<Any?>()),
                "bioText" to "",
                "gallery" to emptyList<String>(),
                "tags" to emptyList<String>(),
                "status" to "concept",
                "createdAt" to now,
                "updatedAt" to now,
                "revision" to 1L
            )
            "document" -> mapOf(
                "id" to newId("doc"),
                "title" to title,
                "order" to 0L,
                "content" to mapOf("type" to "doc", "content" to emptyList<Any?>()),
                "contentText" to "",
                "wordCount" to 0L,
                "status" to "draft",
                "tags" to emptyList<String>(),
                "entityRefs" to emptyList<Any?>(),
                "summary" to summary,
                "createdAt" to now,
                "updatedAt" to now,
                "revision" to 1L
            )
            else -> throw IllegalArgumentException("暂不支持新建 $kind")
        }
    }

    fun edit(
        kind: String,
        existing: Map<String, Any?>,
        name: String,
        summary: String
    ): Map<String, Any?> {
        val next = existing.toMutableMap()
        val title = name.trim()
        if (kind == "character") {
            if (title.isNotEmpty()) next["name"] = title
        } else if (title.isNotEmpty()) {
            next["title"] = title
        }
        next["summary"] = summary
        next["updatedAt"] = Instant.now().toString()
        next["revision"] = (existing["revision"] as? Number)?.toLong()?.plus(1) ?: 1L
        return next
    }

    fun title(kind: String, entity: Map<String, Any?>): String {
        val raw = when (kind) {
            "character", "map" -> entity["name"]
            "relation" -> entity["typeId"]
            else -> entity["title"]
        } as? String
        if (!raw.isNullOrBlank()) return raw
        return entity["id"] as? String ?: "未命名"
    }

    fun subtitle(kind: String, entity: Map<String, Any?>): String {
        val text = when (kind) {
            "character" -> {
                val tagline = (entity["tagline"] as? String).orEmpty()
                if (tagline.isNotBlank()) tagline else entity["summary"] as? String
            }
            "document" -> entity["summary"] as? String
            else -> (entity["summary"] ?: entity["notes"]) as? String
        }
        return text.orEmpty()
    }

    /** 本地搜索：只扫已加载实体，5000 条量级在设备上应远低于 200ms。 */
    fun search(kind: String, entities: List<Map<String, Any?>>, query: String): List<Map<String, Any?>> {
        val needle = query.trim().lowercase()
        if (needle.isEmpty()) return entities
        return entities.filter { entity ->
            title(kind, entity).lowercase().contains(needle) ||
                subtitle(kind, entity).lowercase().contains(needle)
        }
    }

    fun display(entity: Map<String, Any?>, field: String): String {
        return when (val value = entity[field]) {
            null -> ""
            is String -> value.ifBlank { if (field == "name" || field == "title") entity["id"] as? String ?: "" else "" }
            is List<*> -> value.joinToString("、")
            else -> value.toString()
        }
    }

    fun kindForCollection(collection: String): String? = when (collection) {
        "characters" -> "character"
        "worldEntries" -> "worldEntry"
        "relations" -> "relation"
        "events" -> "event"
        "maps" -> "map"
        "documents" -> "document"
        else -> null
    }

    fun kindLabel(kind: String): String = when (kind) {
        "character" -> "角色"
        "worldEntry" -> "世界观"
        "relation" -> "关系"
        "event" -> "时间线"
        "map" -> "地图"
        "document" -> "正文"
        else -> kind
    }

    fun createLabel(kind: String): String = when (kind) {
        "character" -> "新建角色"
        "document" -> "新建章节"
        else -> "新建"
    }

    fun mergeTheme(mods: List<InstalledMod>): Map<String, String> {
        val merged = LinkedHashMap<String, String>()
        for (mod in mods.filter { it.enabled }) merged.putAll(mod.theme)
        return merged
    }

    private fun newId(prefix: String): String =
        "${prefix}_${UUID.randomUUID().toString().replace("-", "").take(12)}"
}
