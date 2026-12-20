package dev.oceditor.android.data

import dev.oceditor.android.protocol.CborJson
import dev.oceditor.android.protocol.CborMaps
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineMergeTest {
    private fun op(id: Long, kind: String, entityId: String, entity: Map<String, Any?>?): PendingOp =
        PendingOp(
            id = id,
            kind = kind,
            entityId = entityId,
            baseRevision = 1L,
            payload = entity?.let { CborJson.toJson(it).toString() } ?: "not-json",
            createdAt = ""
        )

    @Test
    fun plannerKeepsLatestEditPerEntityAndOrdersByOpId() {
        val ops = listOf(
            op(1, "character", "chr_a", mapOf("id" to "chr_a", "name" to "旧")),
            op(2, "document", "doc_a", mapOf("id" to "doc_a", "title" to "章节")),
            op(3, "character", "chr_a", mapOf("id" to "chr_a", "name" to "新"))
        )

        val batches = PendingBatchPlanner.plan(ops)

        assertEquals(1, batches.size)
        assertEquals(listOf(2L, 3L), batches.single().ops.map { it.id })
        val character = batches.single().ops.first { it.kind == "character" }
        assertEquals("新", CborMaps.getString(OfflineMerge.decodePayload(character)!!, "name"))
    }

    @Test
    fun plannerChunksWithoutLosingAckOrdering() {
        val ops = (1..120).map { index ->
            op(index.toLong(), "character", "chr_$index", mapOf("id" to "chr_$index"))
        }

        val batches = PendingBatchPlanner.plan(ops)

        assertEquals(listOf(50, 50, 20), batches.map { it.ops.size })
        val ids = batches.flatMap { it.ops }.map { it.id }
        assertEquals((1L..120L).toList(), ids)
        assertTrue(batches[0].maxId < batches[1].ops.minOf { it.id })
        assertEquals(120L, batches.last().maxId)
    }

    @Test
    fun replayAppliesPendingEditsOntoServerSnapshotAfterColdStart() {
        val project = mapOf(
            "id" to "prj_01",
            "revision" to 5L,
            "entities" to mapOf(
                "characters" to listOf(mapOf("id" to "chr_a", "name" to "服务端版本", "summary" to "")),
                "documents" to listOf(mapOf("id" to "doc_a", "title" to "已有章节"))
            )
        )
        val ops = listOf(
            op(1, "character", "chr_a", mapOf("id" to "chr_a", "name" to "本地版本", "summary" to "草稿")),
            op(2, "character", "chr_new", mapOf("id" to "chr_new", "name" to "离线新建"))
        )

        val merged = OfflineMerge.replay(project, ops)
        val characters = CborMaps.getMap(merged, "entities")!!["characters"] as List<*>

        assertEquals(5L, CborMaps.getLong(merged, "revision"))
        assertEquals(2, characters.size)
        val existing = CborMaps.asMap(characters.first { CborMaps.asMap(it)?.get("id") == "chr_a" })!!
        assertEquals("本地版本", existing["name"])
        assertEquals("草稿", existing["summary"])
        assertEquals(1, (CborMaps.getMap(merged, "entities")!!["documents"] as List<*>).size)
    }

    @Test
    fun replaySkipsCorruptPayloadInsteadOfDroppingProject() {
        val project = mapOf("id" to "prj_01", "revision" to 2L, "entities" to emptyMap<String, Any?>())
        val merged = OfflineMerge.replay(project, listOf(op(1, "character", "chr_bad", null)))
        assertEquals(project, merged)
    }
}
