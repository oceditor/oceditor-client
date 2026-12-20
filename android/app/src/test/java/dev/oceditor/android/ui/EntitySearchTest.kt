package dev.oceditor.android.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EntitySearchTest {
    private fun characters(count: Int): List<Map<String, Any?>> = (1..count).map { index ->
        mapOf(
            "id" to "chr_$index",
            "name" to "角色 $index",
            "summary" to "第 $index 号角色的简介",
            "tags" to listOf("tag-${index % 10}")
        )
    }

    @Test
    fun filtersByNameAndSummary() {
        val entities = characters(50)
        assertEquals(1, Entities.search("character", entities, "角色 42").size)
        assertTrue(Entities.search("character", entities, "号角色").isNotEmpty())
        assertEquals(entities, Entities.search("character", entities, "  "))
    }

    @Test
    fun fiveThousandEntitySearchStaysUnderBudget() {
        val entities = characters(5000)
        Entities.search("character", entities, "warmup")
        val started = System.nanoTime()
        val hits = Entities.search("character", entities, "角色 4999")
        val elapsedMs = (System.nanoTime() - started) / 1_000_000
        assertEquals(1, hits.size)
        assertTrue("5000 实体本地搜索耗时 ${elapsedMs}ms，超过 200ms 预算", elapsedMs < 200)
    }
}
