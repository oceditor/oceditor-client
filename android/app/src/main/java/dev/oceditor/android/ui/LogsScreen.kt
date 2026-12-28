package dev.oceditor.android.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import dev.oceditor.android.log.AppLog
import java.io.File
import java.text.SimpleDateFormat
import java.time.Instant
import java.util.Date
import java.util.Locale

private data class LogDisplayRow(
    val key: String,
    val atMillis: Long,
    val level: AppLog.Level,
    val source: String,
    val message: String,
    val remote: Boolean
)

/**
 * 统一日志页（全屏覆盖）：合并本机 AppLog 环形缓冲与服务端运行日志（admin.logs.list 每 1.5 秒增量轮询）；
 * 支持最低级别 / 来源 / 关键字筛选、清空本机与导出到应用 filesDir/logs/。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LogsScreen(viewModel: WorkspaceViewModel, workspace: WorkspaceUiState) {
    val localEntries by AppLog.entries.collectAsState()
    val context = LocalContext.current
    var minFilter by remember { mutableStateOf<AppLog.Level?>(null) }
    var sourceFilter by remember { mutableStateOf<String?>(null) }
    var keyword by remember { mutableStateOf("") }
    var status by remember { mutableStateOf<String?>(null) }

    val rows = remember(localEntries, workspace.serverLogs, minFilter, sourceFilter, keyword) {
        val combined = mutableListOf<LogDisplayRow>()
        for (entry in localEntries) {
            combined.add(LogDisplayRow("L:${entry.seq}", entry.at, entry.level, entry.source, entry.message, false))
        }
        for (entry in workspace.serverLogs) {
            val at = runCatching { Instant.parse(entry.at).toEpochMilli() }.getOrDefault(0L)
            val level = AppLog.Level.parse(entry.level) ?: AppLog.Level.INFO
            combined.add(LogDisplayRow("S:${entry.seq}", at, level, entry.source, entry.message, true))
        }
        val needle = keyword.trim()
        combined
            .filter { minFilter == null || it.level.order >= minFilter!!.order }
            .filter { sourceFilter == null || it.source == sourceFilter }
            .filter { needle.isEmpty() || it.message.contains(needle, ignoreCase = true) || it.source.contains(needle, ignoreCase = true) }
            .sortedBy { it.atMillis }
            .takeLast(1000)
    }
    val sources = remember(localEntries, workspace.serverLogs) {
        (localEntries.map { it.source } + workspace.serverLogs.map { it.source }).distinct().sorted()
    }

    val statusText = when {
        workspace.serverLogsError != null -> workspace.serverLogsError
        workspace.serverLogsFollowing -> "跟随服务端日志中 · 每 1.5 秒增量拉取（已收 ${workspace.serverLogs.size} 条）"
        !workspace.connected -> "未连接服务器：仅显示本机日志"
        workspace.connection.identity?.hasPermission("server.logs.read") != true ->
            "当前账号缺少 server.logs.read 权限，仅显示本机日志；可请管理员在角色权限中授予"
        else -> "仅显示本机日志；服务端日志级别由服务端 config.yml 的 log-level 决定"
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("日志") },
                navigationIcon = {
                    TextButton(onClick = viewModel::closeLogs) { Text("← 返回") }
                },
                actions = {
                    Text(
                        "级别 ${workspace.logLevel.key}",
                        style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier.padding(end = 12.dp)
                    )
                }
            )
        }
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Text(
                status ?: statusText,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
            )
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                FilterChip(
                    selected = minFilter == null,
                    onClick = { minFilter = null },
                    label = { Text("全部") }
                )
                for (level in listOf(AppLog.Level.DEBUG, AppLog.Level.INFO, AppLog.Level.WARN, AppLog.Level.ERROR)) {
                    FilterChip(
                        selected = minFilter == level,
                        onClick = { minFilter = if (minFilter == level) null else level },
                        label = { Text("≥${level.key}") }
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                FilterChip(
                    selected = sourceFilter == null,
                    onClick = { sourceFilter = null },
                    label = { Text("全部来源") }
                )
                for (source in sources) {
                    FilterChip(
                        selected = sourceFilter == source,
                        onClick = { sourceFilter = if (sourceFilter == source) null else source },
                        label = { Text(source) }
                    )
                }
            }
            OutlinedTextField(
                value = keyword,
                onValueChange = { keyword = it },
                label = { Text("搜索（不区分大小写）") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)
            )
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(onClick = {
                    AppLog.clear()
                    status = "已清空本机日志（服务端日志仍在轮询缓冲中）"
                }) { Text("清空本机") }
                Spacer(Modifier.padding(4.dp))
                Button(onClick = {
                    try {
                        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(Date())
                        val dir = File(context.filesDir, "logs").apply { mkdirs() }
                        val file = File(dir, "oceditor-log-$stamp.log")
                        val text = rows.joinToString("\n") { row ->
                            "[${fullTime(row.atMillis)}] [${row.source}/${row.level.label}] ${row.originLabel()} ${row.message}"
                        }
                        file.writeText(text)
                        status = "已导出 ${rows.size} 行到 ${file.absolutePath}"
                        AppLog.info("host", "导出日志到 ${file.absolutePath}（${rows.size} 行）")
                    } catch (error: Exception) {
                        status = "导出失败：${error.message}"
                        AppLog.warn("host", "导出日志失败：${error.message}")
                    }
                }) { Text("导出") }
            }
            Spacer(Modifier.height(8.dp))
            if (rows.isEmpty()) {
                Text(
                    "暂无日志。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp)
                )
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    items(rows, key = { it.key }) { row ->
                        Text(
                            text = "[${row.originLabel()}] [${clock(row.atMillis)}] [${row.source}/${row.level.label}] ${row.message}",
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace,
                            color = levelColor(row.level),
                            modifier = Modifier.fillMaxWidth().padding(vertical = 1.dp)
                        )
                    }
                    item { Spacer(Modifier.height(24.dp)) }
                }
            }
        }
    }
}

private fun LogDisplayRow.originLabel(): String = if (remote) "服务端" else "本机"

private fun clock(atMillis: Long): String =
    SimpleDateFormat("HH:mm:ss", Locale.ROOT).format(Date(atMillis))

private fun fullTime(atMillis: Long): String =
    SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).format(Date(atMillis))

@Composable
private fun levelColor(level: AppLog.Level): Color = when (level) {
    AppLog.Level.DEBUG -> MaterialTheme.colorScheme.onSurfaceVariant
    AppLog.Level.INFO -> MaterialTheme.colorScheme.onSurface
    AppLog.Level.WARN -> Color(0xFFB36B00)
    AppLog.Level.ERROR -> MaterialTheme.colorScheme.error
}
