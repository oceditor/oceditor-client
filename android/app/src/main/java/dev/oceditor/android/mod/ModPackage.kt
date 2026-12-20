package dev.oceditor.android.mod

import dev.oceditor.android.protocol.ModAbiConstants
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.ByteArrayInputStream
import java.security.MessageDigest
import java.util.zip.ZipInputStream

class ModPackageException(message: String) : Exception(message)

data class ModTab(
    val id: String,
    val titleKey: String,
    val icon: String,
    val placement: String,
    val viewType: String,
    val entityKind: String?,
    val fields: List<String>
)

data class ModCommand(val id: String, val titleKey: String, val actionName: String)

data class ModManifest(
    val schemaVersion: Int,
    val id: String,
    val name: String,
    val version: String,
    val publisher: String,
    val minHost: String,
    val abiMajor: Int,
    val capabilities: List<String>,
    val entryWasm: String,
    val entrySha256: String,
    val signature: String?
)

data class ModPackage(
    val manifest: ModManifest,
    val tabs: List<ModTab>,
    val commands: List<ModCommand>,
    val theme: Map<String, String>,
    val files: Map<String, ByteArray>,
    val wasm: ByteArray,
    val sha256: String,
    val totalBytes: Int
)

/**
 * 打开并校验 .ocmod：解压上限、路径穿越、清单、ABI、入口哈希与声明式 UI。
 * 规则与 packages/oceditor-core/src/mod/package.ts 保持一致，保证同一文件三端都能载入。
 */
object ModPackages {
    private const val MAX_COMPRESSED_BYTES = 16 * 1024 * 1024
    private const val MAX_TOTAL_BYTES = 32 * 1024 * 1024
    private const val MAX_RATIO = 100
    private const val MAX_FILES = 256

    private val MOD_ID = Regex("^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$")
    private val SEMVER = Regex("^\\d+\\.\\d+\\.\\d+$")
    private val SHA256 = Regex("^[a-f0-9]{64}$")
    private val WASM_MAGIC = byteArrayOf(0x00, 0x61, 0x73, 0x6d)
    private val ENTITY_KINDS = setOf("character", "worldEntry", "relation", "event", "map", "document")
    private val VIEW_TYPES = setOf("list", "detail", "form", "table", "markdown")
    private val THEME_TOKENS = setOf(
        "bg", "surface", "raised", "line", "ink", "muted",
        "accent", "accent-soft", "danger", "fontSizeBase", "fontFamily", "radius"
    )
    private val json = Json { ignoreUnknownKeys = true }

    fun open(bytes: ByteArray): ModPackage {
        if (bytes.isEmpty()) throw ModPackageException("模组包为空")
        if (bytes.size > MAX_COMPRESSED_BYTES) throw ModPackageException("模组包超过压缩体积上限")

        val files = LinkedHashMap<String, ByteArray>()
        var totalBytes = 0
        try {
            ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    if (entry.isDirectory) {
                        zip.closeEntry()
                        continue
                    }
                    assertSafePath(entry.name)
                    if (files.size >= MAX_FILES) throw ModPackageException("模组包文件数超过上限")
                    val content = zip.readBytes()
                    totalBytes += content.size
                    if (totalBytes > MAX_TOTAL_BYTES) throw ModPackageException("模组包解压体积超过上限")
                    files[entry.name] = content
                    zip.closeEntry()
                }
            }
        } catch (error: ModPackageException) {
            throw error
        } catch (error: Exception) {
            throw ModPackageException(".ocmod 不是合法的 ZIP 包")
        }
        if (files.isEmpty()) throw ModPackageException("模组包没有文件")
        if (totalBytes.toLong() > bytes.size.toLong() * MAX_RATIO) {
            throw ModPackageException("模组包压缩比异常（疑似 zip bomb）")
        }

        val manifest = parseManifest(files)
        if (manifest.abiMajor != ModAbiConstants.MAJOR) {
            throw ModPackageException("模组 ABI 版本不匹配：需要 ${ModAbiConstants.MAJOR}，实际 ${manifest.abiMajor}")
        }
        val wasm = files[manifest.entryWasm] ?: throw ModPackageException("缺少入口文件 ${manifest.entryWasm}")
        if (wasm.size < WASM_MAGIC.size || WASM_MAGIC.indices.any { wasm[it] != WASM_MAGIC[it] }) {
            throw ModPackageException("入口文件不是合法的 WebAssembly 模块")
        }
        if (sha256Hex(wasm) != manifest.entrySha256) {
            throw ModPackageException("入口文件 sha256 与清单不一致")
        }

        val (tabs, commands) = parseUi(files)
        val theme = parseTheme(files)
        return ModPackage(
            manifest = manifest,
            tabs = tabs,
            commands = commands,
            theme = theme,
            files = files,
            wasm = wasm,
            sha256 = sha256Hex(bytes),
            totalBytes = totalBytes
        )
    }

    private fun assertSafePath(path: String) {
        if (path.isEmpty() || path.length > 200) throw ModPackageException("模组包包含非法路径")
        if (path.startsWith("/") || path.startsWith("\\")) throw ModPackageException("模组包包含绝对路径")
        if (path.contains('\\') || path.contains(':')) throw ModPackageException("模组包路径包含非法字符")
        if (path.split('/').any { it.isEmpty() || it == "." || it == ".." }) {
            throw ModPackageException("模组包路径包含越界片段")
        }
    }

    private fun parseManifest(files: Map<String, ByteArray>): ModManifest {
        val root = parseObject(files["manifest.json"] ?: throw ModPackageException("缺少 manifest.json"))
        val schemaVersion = root["schemaVersion"]?.jsonPrimitive?.intOrNull ?: 0
        if (schemaVersion != 1) throw ModPackageException("不支持的清单版本：$schemaVersion")

        val id = root.string("id") ?: throw ModPackageException("清单缺少 id")
        if (!MOD_ID.matches(id)) throw ModPackageException("模组 ID 必须是小写点分标识")
        val version = root.string("version") ?: throw ModPackageException("清单缺少 version")
        if (!SEMVER.matches(version)) throw ModPackageException("版本必须是 x.y.z")
        val minHost = root.string("minHost") ?: throw ModPackageException("清单缺少 minHost")
        if (!SEMVER.matches(minHost)) throw ModPackageException("minHost 必须是 x.y.z")
        val abiMajor = root["abiMajor"]?.jsonPrimitive?.intOrNull ?: 0
        val entry = root["entry"]?.jsonObject ?: throw ModPackageException("清单缺少 entry")
        val entryWasm = entry.string("wasm") ?: throw ModPackageException("entry.wasm 缺失")
        val entrySha = entry.string("sha256") ?: throw ModPackageException("entry.sha256 缺失")
        if (!SHA256.matches(entrySha)) throw ModPackageException("entry.sha256 格式错误")

        val capabilities = root["capabilities"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }
            ?: emptyList()
        for (capability in capabilities) {
            if (!ModAbiConstants.CAPABILITY_DOMAINS.containsKey(capability)) {
                throw ModPackageException("未知能力：$capability")
            }
        }

        return ModManifest(
            schemaVersion = schemaVersion,
            id = id,
            name = root.string("name") ?: id,
            version = version,
            publisher = root.string("publisher") ?: "",
            minHost = minHost,
            abiMajor = abiMajor,
            capabilities = capabilities,
            entryWasm = entryWasm,
            entrySha256 = entrySha,
            signature = root.string("signature")
        )
    }

    private fun parseUi(files: Map<String, ByteArray>): Pair<List<ModTab>, List<ModCommand>> {
        val bytes = files["ui/tabs.json"] ?: return emptyList<ModTab>() to emptyList()
        val root = parseObject(bytes)
        val tabs = root["tabs"]?.jsonArray?.map { item ->
            val obj = item.jsonObject
            val view = obj["view"]?.jsonObject ?: throw ModPackageException("标签页缺少 view")
            val viewType = view.string("type") ?: throw ModPackageException("view.type 缺失")
            if (viewType !in VIEW_TYPES) throw ModPackageException("不支持的 view.type：$viewType")
            val source = view["source"]?.jsonObject
            val entityKind = source?.string("entityKind")
            if (source != null) {
                if (source.string("kind") != "entity") throw ModPackageException("目前只支持 entity 数据源")
                if (entityKind !in ENTITY_KINDS) throw ModPackageException("未知 entityKind：$entityKind")
            }
            val fields = view["fields"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList()
            if (fields.size > 32) throw ModPackageException("view.fields 超过上限")
            val id = obj.string("id") ?: throw ModPackageException("标签页缺少 id")
            if (!MOD_ID.matches(id)) throw ModPackageException("标签页 id 非法：$id")
            ModTab(
                id = id,
                titleKey = obj.string("titleKey") ?: id,
                icon = obj.string("icon") ?: "tab",
                placement = obj.string("placement") ?: "project",
                viewType = viewType,
                entityKind = entityKind,
                fields = fields
            )
        } ?: emptyList()

        val commands = root["commands"]?.jsonArray?.map { item ->
            val obj = item.jsonObject
            val action = obj["action"]?.jsonObject ?: throw ModPackageException("命令缺少 action")
            val name = action.string("name") ?: throw ModPackageException("action.name 缺失")
            ModCommand(
                id = obj.string("id") ?: throw ModPackageException("命令缺少 id"),
                titleKey = obj.string("titleKey") ?: name,
                actionName = name
            )
        } ?: emptyList()
        return tabs to commands
    }

    private fun parseTheme(files: Map<String, ByteArray>): Map<String, String> {
        val bytes = files["theme/tokens.json"] ?: return emptyMap()
        val root = parseObject(bytes)
        val theme = LinkedHashMap<String, String>()
        for ((key, value) in root) {
            if (key !in THEME_TOKENS) throw ModPackageException("不允许覆盖主题 token：$key")
            theme[key] = value.jsonPrimitive.content
        }
        return theme
    }

    private fun parseObject(bytes: ByteArray): JsonObject {
        return try {
            json.parseToJsonElement(bytes.toString(Charsets.UTF_8)).jsonObject
        } catch (error: Exception) {
            throw ModPackageException("模组包内 JSON 非法")
        }
    }

    private fun JsonObject.string(key: String): String? =
        this[key]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotEmpty() }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val out = StringBuilder(digest.size * 2)
        for (byte in digest) out.append("%02x".format(byte))
        return out.toString()
    }
}
