package dev.oceditor.android.mod

import dev.oceditor.android.protocol.ModAbiConstants
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 示例 .ocmod 必须能被 Android 载入，并跑通同一条 Chicory 命令链路。 */
class ModPackageTest {
    private fun repoRoot(): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            if (File(dir, "mods/examples/dist").exists()) return dir
            dir = dir.parentFile
        }
        error("找不到仓库根（mods/examples）")
    }

    private fun packageFile(name: String): File {
        val file = File(repoRoot(), "mods/examples/dist/$name")
        assertTrue("缺少示例模组 $name", file.exists())
        return file
    }

    @Test
    fun opensNotesPlusPackage() {
        val pkg = ModPackages.open(packageFile("example.notes-plus-1.0.0.ocmod").readBytes())
        assertEquals("example.notes-plus", pkg.manifest.id)
        assertEquals(ModAbiConstants.MAJOR, pkg.manifest.abiMajor)
        assertEquals(1, pkg.tabs.size)
        val tab = pkg.tabs.single()
        assertEquals("notes.list", tab.id)
        assertEquals("list", tab.viewType)
        assertEquals("character", tab.entityKind)
        assertEquals(listOf("name", "tagline", "summary"), tab.fields)
        assertEquals("ping", pkg.commands.single().actionName)
        assertEquals(ModPackages.sha256Hex(pkg.wasm), pkg.manifest.entrySha256)
        assertTrue(pkg.files.containsKey("manifest.json"))
    }

    @Test
    fun opensThemePackage() {
        val pkg = ModPackages.open(packageFile("example.theme-sakura-1.0.0.ocmod").readBytes())
        assertEquals("example.theme-sakura", pkg.manifest.id)
        assertEquals("#c2476f", pkg.theme["accent"])
        assertEquals("#fbe7ee", pkg.theme["accent-soft"])
        assertTrue(pkg.manifest.capabilities.contains("theme"))
    }

    @Test
    fun chicoryCommandReturnsPong() {
        val pkg = ModPackages.open(packageFile("example.notes-plus-1.0.0.ocmod").readBytes())
        val runner = ModRuntime()
        val mod = InstalledMod(
            id = pkg.manifest.id,
            name = pkg.manifest.name,
            version = pkg.manifest.version,
            publisher = pkg.manifest.publisher,
            capabilities = pkg.manifest.capabilities,
            trust = "developer",
            sha256 = pkg.sha256,
            entryWasm = pkg.manifest.entryWasm,
            tabs = pkg.tabs,
            commands = pkg.commands,
            theme = pkg.theme,
            enabled = true,
            installedAt = "",
            sizeBytes = pkg.totalBytes,
            dir = repoRoot()
        )
        try {
            runner.start(mod, pkg.wasm)
            val result = runner.command(mod.id, "ping")
            assertEquals("pong", String(result, Charsets.UTF_8))
        } finally {
            runner.stopAll()
        }
    }
}
