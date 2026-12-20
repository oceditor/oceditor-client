package dev.oceditor.android.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import dev.oceditor.android.protocol.CborJson
import dev.oceditor.android.protocol.CborMaps
import kotlinx.serialization.json.Json

/**
 * 本地工程缓存：服务端工程列表与工程快照的副本。
 *
 * 权威数据仍在服务端，未提交的改动在 [OplogStore]；缓存只解决“飞行模式冷启动后
 * 没有网络也能浏览工程并继续编辑”。写入使用单条 INSERT OR REPLACE，进程随时被杀
 * 都只会留下“上一份完整快照”，不会出现半份工程。
 */
class ProjectCache(context: Context) : SQLiteOpenHelper(context, DB_NAME, null, 1) {
    private val appContext = context.applicationContext ?: context
    private val json = Json { ignoreUnknownKeys = true }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE project_list (
              slot INTEGER PRIMARY KEY CHECK (slot = 1),
              payload TEXT NOT NULL,
              updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE projects (
              project_id TEXT PRIMARY KEY,
              payload TEXT NOT NULL,
              revision INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // schema 只增不删：新增字段在此补列
    }

    @Synchronized
    fun saveProjects(projects: List<Map<String, Any?>>) {
        val values = ContentValues().apply {
            put("slot", 1)
            put("payload", encode(projects))
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.insertWithOnConflict(TABLE_LIST, null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    @Synchronized
    fun loadProjects(): List<Map<String, Any?>> {
        readableDatabase.rawQuery("SELECT payload FROM $TABLE_LIST WHERE slot = 1", null).use { cursor ->
            if (!cursor.moveToFirst()) return emptyList()
            val decoded = runCatching { decode(cursor.getString(0)) }.getOrNull() as? List<*> ?: return emptyList()
            return decoded.mapNotNull { CborMaps.asMap(it) }
        }
    }

    @Synchronized
    fun saveProject(project: Map<String, Any?>) {
        val projectId = CborMaps.getString(project, "id") ?: return
        val values = ContentValues().apply {
            put("project_id", projectId)
            put("payload", encode(project))
            put("revision", CborMaps.getLong(project, "revision") ?: 0L)
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.insertWithOnConflict(TABLE_PROJECTS, null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    @Synchronized
    fun loadProject(projectId: String): Map<String, Any?>? {
        readableDatabase.rawQuery(
            "SELECT payload FROM $TABLE_PROJECTS WHERE project_id = ?",
            arrayOf(projectId)
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return runCatching { CborMaps.asMap(decode(cursor.getString(0))) }.getOrNull()
        }
    }

    @Synchronized
    fun removeProject(projectId: String) {
        writableDatabase.delete(TABLE_PROJECTS, "project_id = ?", arrayOf(projectId))
    }

    @Synchronized
    fun clear() {
        writableDatabase.delete(TABLE_PROJECTS, null, null)
        writableDatabase.delete(TABLE_LIST, null, null)
    }

    /** 已缓存的工程快照总字节数，用于设置页展示与后续容量控制。 */
    @Synchronized
    fun sizeBytes(): Long {
        val dbFile = appContext.getDatabasePath(DB_NAME)
        return if (dbFile.exists()) dbFile.length() else 0L
    }

    private fun encode(value: Any?): String = CborJson.toJson(value).toString()

    private fun decode(text: String): Any? = CborJson.fromJson(json.parseToJsonElement(text))

    companion object {
        private const val DB_NAME = "oceditor-cache.db"
        private const val TABLE_LIST = "project_list"
        private const val TABLE_PROJECTS = "projects"
    }
}
