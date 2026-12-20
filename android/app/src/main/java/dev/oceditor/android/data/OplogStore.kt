package dev.oceditor.android.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

data class PendingOp(
    val id: Long,
    val kind: String,
    val entityId: String,
    val baseRevision: Long,
    val payload: String,
    val createdAt: String
)

/**
 * 离线操作日志：先写 oplog 再应用，进程被杀后可按顺序重放。
 * 与服务端 schema v3 解耦，仅存本地待提交变更。
 */
class OplogStore(context: Context) : SQLiteOpenHelper(context, "oceditor-oplog.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE oplog (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              project_id TEXT NOT NULL,
              entity_kind TEXT NOT NULL,
              entity_id TEXT NOT NULL,
              base_revision INTEGER NOT NULL,
              payload TEXT NOT NULL,
              created_at TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_oplog_project ON oplog(project_id, id)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // schema 只增不删：新增字段在此补列
    }

    fun append(projectId: String, kind: String, entityId: String, baseRevision: Long, payload: String, createdAt: String) {
        writableDatabase.execSQL(
            "INSERT INTO oplog(project_id, entity_kind, entity_id, base_revision, payload, created_at) VALUES (?,?,?,?,?,?)",
            arrayOf(projectId, kind, entityId, baseRevision, payload, createdAt)
        )
    }

    fun pending(projectId: String): List<PendingOp> {
        val result = mutableListOf<PendingOp>()
        readableDatabase.rawQuery(
            "SELECT id, entity_kind, entity_id, base_revision, payload, created_at FROM oplog WHERE project_id = ? ORDER BY id LIMIT 500",
            arrayOf(projectId)
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result += PendingOp(
                    id = cursor.getLong(0),
                    kind = cursor.getString(1),
                    entityId = cursor.getString(2),
                    baseRevision = cursor.getLong(3),
                    payload = cursor.getString(4),
                    createdAt = cursor.getString(5)
                )
            }
        }
        return result
    }

    fun count(projectId: String): Int {
        readableDatabase.rawQuery(
            "SELECT COUNT(*) FROM oplog WHERE project_id = ?",
            arrayOf(projectId)
        ).use { cursor ->
            return if (cursor.moveToFirst()) cursor.getInt(0) else 0
        }
    }

    fun acknowledge(projectId: String, upToId: Long) {
        writableDatabase.execSQL(
            "DELETE FROM oplog WHERE project_id = ? AND id <= ?",
            arrayOf(projectId, upToId)
        )
    }

    fun clear(projectId: String) {
        writableDatabase.execSQL("DELETE FROM oplog WHERE project_id = ?", arrayOf(projectId))
    }
}
