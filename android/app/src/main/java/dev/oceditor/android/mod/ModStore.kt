package dev.oceditor.android.mod

import android.content.Context
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.time.Instant

data class InstalledMod(
    val id: String,
    val name: String,
    val version: String,
    val publisher: String,
    val capabilities: List<String>,
    val trust: String,
    val sha256: String,
    val entryWasm: String,
    val tabs: List<ModTab>,
    val commands: List<ModCommand>,
    val theme: Map<String, String>,
    val enabled: Boolean,
    val installedAt: String,
    val sizeBytes: Int,
    val dir: File
)

/**
 * 模组安装目录（等价于锁文件）：每个模组一个目录，含全部条目与 meta.json。
 * 安装前由 [ModPackages] 完成体积、路径、清单与哈希校验；未签名模组仅在开发者模式下放行。
 */
class ModStore(context: Context) {
    private val root = File(context.filesDir, "mods")
    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }

    fun list(): List<InstalledMod> {
        val dirs = root.listFiles() ?: return emptyList()
        return dirs.filter { it.isDirectory }.mapNotNull { readMeta(it) }.sortedBy { it.name }
    }

    fun install(bytes: ByteArray, developerMode: Boolean = true): InstalledMod {
        val pkg = ModPackages.open(bytes)
        val signature = pkg.manifest.signature
        val trust = when {
            !signature.isNullOrEmpty() -> "signed-unverified"
            developerMode -> "developer"
            else -> throw ModPackageException("模组未签名；请开启开发者模式或使用已签名发行包")
        }

        val dir = File(root, pkg.manifest.id)
        if (dir.exists()) dir.deleteRecursively()
        dir.mkdirs()
        for ((path, content) in pkg.files) {
            val target = File(dir, path)
            target.parentFile?.mkdirs()
            target.writeBytes(content)
        }
        val mod = InstalledMod(
            id = pkg.manifest.id,
            name = pkg.manifest.name,
            version = pkg.manifest.version,
            publisher = pkg.manifest.publisher,
            capabilities = pkg.manifest.capabilities,
            trust = trust,
            sha256 = pkg.sha256,
            entryWasm = pkg.manifest.entryWasm,
            tabs = pkg.tabs,
            commands = pkg.commands,
            theme = pkg.theme,
            enabled = true,
            installedAt = Instant.now().toString(),
            sizeBytes = pkg.totalBytes,
            dir = dir
        )
        writeMeta(mod)
        return mod
    }

    fun setEnabled(mod: InstalledMod, enabled: Boolean): InstalledMod {
        val next = mod.copy(enabled = enabled)
        writeMeta(next)
        return next
    }

    fun remove(mod: InstalledMod) {
        mod.dir.deleteRecursively()
    }

    fun wasmBytes(mod: InstalledMod): ByteArray = File(mod.dir, mod.entryWasm).readBytes()

    private fun writeMeta(mod: InstalledMod) {
        val meta = buildJsonObject {
            put("id", mod.id)
            put("name", mod.name)
            put("version", mod.version)
            put("publisher", mod.publisher)
            put("trust", mod.trust)
            put("sha256", mod.sha256)
            put("entryWasm", mod.entryWasm)
            put("enabled", mod.enabled)
            put("installedAt", mod.installedAt)
            put("sizeBytes", mod.sizeBytes)
            put("capabilities", JsonArray(mod.capabilities.map { kotlinx.serialization.json.JsonPrimitive(it) }))
            put("tabs", buildJsonArray {
                for (tab in mod.tabs) add(buildJsonObject {
                    put("id", tab.id)
                    put("titleKey", tab.titleKey)
                    put("icon", tab.icon)
                    put("placement", tab.placement)
                    put("viewType", tab.viewType)
                    put("entityKind", tab.entityKind)
                    put("fields", JsonArray(tab.fields.map { kotlinx.serialization.json.JsonPrimitive(it) }))
                })
            })
            put("commands", buildJsonArray {
                for (command in mod.commands) add(buildJsonObject {
                    put("id", command.id)
                    put("titleKey", command.titleKey)
                    put("actionName", command.actionName)
                })
            })
            put("theme", buildJsonObject { for ((key, value) in mod.theme) put(key, value) })
        }
        File(mod.dir, "meta.json").writeText(json.encodeToString(JsonObject.serializer(), meta))
    }

    private fun readMeta(dir: File): InstalledMod? {
        val file = File(dir, "meta.json")
        if (!file.exists()) return null
        return try {
            val meta = json.parseToJsonElement(file.readText()).jsonObject
            InstalledMod(
                id = meta.string("id") ?: return null,
                name = meta.string("name") ?: "",
                version = meta.string("version") ?: "",
                publisher = meta.string("publisher") ?: "",
                capabilities = meta["capabilities"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList(),
                trust = meta.string("trust") ?: "developer",
                sha256 = meta.string("sha256") ?: "",
                entryWasm = meta.string("entryWasm") ?: "main.wasm",
                tabs = meta["tabs"]?.jsonArray?.map { item ->
                    val obj = item.jsonObject
                    ModTab(
                        id = obj.string("id") ?: "",
                        titleKey = obj.string("titleKey") ?: "",
                        icon = obj.string("icon") ?: "tab",
                        placement = obj.string("placement") ?: "project",
                        viewType = obj.string("viewType") ?: "list",
                        entityKind = obj.string("entityKind"),
                        fields = obj["fields"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList()
                    )
                } ?: emptyList(),
                commands = meta["commands"]?.jsonArray?.map { item ->
                    val obj = item.jsonObject
                    ModCommand(
                        id = obj.string("id") ?: "",
                        titleKey = obj.string("titleKey") ?: "",
                        actionName = obj.string("actionName") ?: ""
                    )
                } ?: emptyList(),
                theme = meta["theme"]?.jsonObject?.mapValues { it.value.jsonPrimitive.content } ?: emptyMap(),
                enabled = meta["enabled"]?.jsonPrimitive?.booleanOrNull ?: false,
                installedAt = meta.string("installedAt") ?: "",
                sizeBytes = meta["sizeBytes"]?.jsonPrimitive?.content?.toIntOrNull() ?: 0,
                dir = dir
            )
        } catch (error: Exception) {
            null
        }
    }

    private fun JsonObject.string(key: String): String? =
        this[key]?.jsonPrimitive?.content?.takeIf { it.isNotEmpty() }
}
