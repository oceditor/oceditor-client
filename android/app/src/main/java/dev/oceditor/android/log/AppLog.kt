package dev.oceditor.android.log

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicLong

/**
 * Android 端统一日志（Minecraft 风格）：2000 条内存环形缓冲，默认最低级别 INFO，
 * 级别持久化到 SharedPreferences("oceditor").log_level。仅内存，不落盘。
 */
object AppLog {
    enum class Level(val order: Int, val label: String) {
        DEBUG(0, "DEBUG"),
        INFO(1, "INFO"),
        WARN(2, "WARN"),
        ERROR(3, "ERROR");

        val key: String get() = name.lowercase(Locale.ROOT)

        companion object {
            fun parse(text: String?): Level? = when (text?.trim()?.lowercase(Locale.ROOT)) {
                "debug" -> DEBUG
                "info" -> INFO
                "warn", "warning" -> WARN
                "error" -> ERROR
                else -> null
            }
        }
    }

    data class Entry(
        val seq: Long,
        val at: Long,
        val level: Level,
        val source: String,
        val message: String
    )

    private const val CAPACITY = 2000
    private const val PREFS = "oceditor"
    private const val LEVEL_KEY = "log_level"

    private val seq = AtomicLong(0)
    private val buffer = ArrayDeque<Entry>()
    private val lock = Any()
    private val _entries = MutableStateFlow<List<Entry>>(emptyList())
    val entries: StateFlow<List<Entry>> = _entries

    @Volatile
    private var minLevel: Level = Level.INFO

    val currentLevel: Level get() = minLevel

    @Volatile
    private var prefs: SharedPreferences? = null

    private val tokenRegex = Regex("(ocb|ocp|oci)_[A-Za-z0-9_]+")
    private val passwordRegex = Regex("密码\\s*[:：=]\\s*\\S+")
    private val passwordAssignRegex = Regex("(password|passwd|pwd)\\s*[:=]\\s*\\S+", RegexOption.IGNORE_CASE)
    private val secretAssignRegex = Regex("(sessionToken|authKey|secret|token)\\s*[:=]\\s*\\S+", RegexOption.IGNORE_CASE)
    private val inviteRegex = Regex("\\b[a-z2-9]{4}(?:-[a-z2-9]{4}){3}\\b")

    fun configure(context: Context) {
        val shared = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs = shared
        minLevel = Level.parse(shared.getString(LEVEL_KEY, null)) ?: Level.INFO
    }

    fun setMinLevel(level: Level) {
        minLevel = level
        prefs?.edit()?.putString(LEVEL_KEY, level.key)?.apply()
    }

    fun write(level: Level, source: String, message: String) {
        if (level.order < minLevel.order) return
        val safeSource = source.ifBlank { "host" }.trim()
        val entry = Entry(seq.incrementAndGet(), System.currentTimeMillis(), level, safeSource, redact(message))
        synchronized(lock) {
            buffer.addLast(entry)
            while (buffer.size > CAPACITY) buffer.removeFirst()
            _entries.value = buffer.toList()
        }
    }

    fun debug(source: String, message: String) = write(Level.DEBUG, source, message)
    fun info(source: String, message: String) = write(Level.INFO, source, message)
    fun warn(source: String, message: String) = write(Level.WARN, source, message)
    fun error(source: String, message: String) = write(Level.ERROR, source, message)

    fun redact(text: String): String {
        if (text.isEmpty()) return text
        var result = tokenRegex.replace(text, "$1_***")
        result = passwordRegex.replace(result, "密码=***")
        result = passwordAssignRegex.replace(result, "$1=***")
        result = secretAssignRegex.replace(result, "$1=***")
        result = inviteRegex.replace(result, "***-****-****-****")
        return result
    }

    private val clockFormat = SimpleDateFormat("HH:mm:ss", Locale.ROOT)

    fun formatLine(entry: Entry): String =
        "[${clockFormat.format(Date(entry.at))}] [${entry.source}/${entry.level.label}] ${entry.message}"

    fun exportText(entries: List<Entry>): String = entries.joinToString("\n", transform = ::formatLine)

    fun clear() {
        synchronized(lock) {
            buffer.clear()
            _entries.value = emptyList()
        }
    }
}
