package dev.oceditor.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.oceditor.android.data.LoginMethod
import dev.oceditor.android.data.WorkspaceRepository
import dev.oceditor.android.log.AppLog
import dev.oceditor.android.mod.InstalledMod
import dev.oceditor.android.mod.ModTab as DeclarativeTab
import dev.oceditor.android.net.OcPhase
import dev.oceditor.android.net.TlsDecision
import dev.oceditor.android.protocol.CborMaps
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation

private const val TAB_SETTINGS = "settings"

private data class ProjectTab(
    val id: String,
    val title: String,
    val kind: String? = null,
    val mod: InstalledMod? = null,
    val modTab: DeclarativeTab? = null
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceScreen(viewModel: WorkspaceViewModel) {
    val state by viewModel.state.collectAsState()
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(state.message) {
        state.message?.let {
            snackbar.showSnackbar(it)
            viewModel.dismissMessage()
        }
    }
    if (state.logsOpen) {
        LogsScreen(viewModel, state)
        return
    }
    if (state.adminOpen) {
        AdminScreen(viewModel, state)
        return
    }
    val project = state.project
    val title = when {
        project != null -> CborMaps.getString(project, "name") ?: "工程"
        state.selectedTab == TAB_SETTINGS -> "设置"
        else -> "OCEditor"
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title) },
                navigationIcon = {
                    if (project != null) {
                        TextButton(onClick = viewModel::closeProject) { Text("← 工程") }
                    }
                },
                actions = { ConnectionBadge(state) }
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = {
            if (project == null && !state.adminOpen) {
                NavigationBar {
                    NavigationBarItem(
                        selected = state.selectedTab != TAB_SETTINGS,
                        onClick = { viewModel.selectTab(WorkspaceUiState.TAB_OVERVIEW) },
                        icon = { Text("工") },
                        label = { Text("工程") }
                    )
                    NavigationBarItem(
                        selected = state.selectedTab == TAB_SETTINGS,
                        onClick = { viewModel.selectTab(TAB_SETTINGS) },
                        icon = { Text("设") },
                        label = { Text("设置") }
                    )
                }
            }
        }
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            when {
                project != null -> ProjectScreen(state, viewModel)
                state.selectedTab == TAB_SETTINGS -> SettingsScreen(state, viewModel)
                else -> ProjectsScreen(state, viewModel)
            }
        }
    }

    // TLS 证书不受信任时的确认弹窗（仅在用户明确选择后才会信任）
    state.connection.tlsChallenge?.let { challenge ->
        AlertDialog(
            onDismissRequest = { viewModel.resolveTlsChallenge(TlsDecision.CANCEL) },
            title = { Text("服务器证书不受信任") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("主机：${challenge.host}", style = MaterialTheme.typography.bodySmall)
                    Text("主题：${challenge.subject}", style = MaterialTheme.typography.bodySmall)
                    Text("有效期：${challenge.validityText}", style = MaterialTheme.typography.bodySmall)
                    Text("SHA-256：${challenge.sha256}", style = MaterialTheme.typography.labelSmall)
                    Text(
                        "问题：${challenge.problemsText}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
                    Text(
                        "仅在确认这是你的服务器证书后继续；「仅本次」不会写入信任列表。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            },
            confirmButton = {
                if (challenge.canPersistTrust) {
                    TextButton(onClick = { viewModel.resolveTlsChallenge(TlsDecision.TRUST_AND_CONTINUE) }) {
                        Text("信任并继续")
                    }
                } else {
                    TextButton(onClick = { viewModel.resolveTlsChallenge(TlsDecision.CONTINUE_ONCE) }) {
                        Text("仅本次继续")
                    }
                }
            },
            dismissButton = {
                Row {
                    if (challenge.canPersistTrust) {
                        TextButton(onClick = { viewModel.resolveTlsChallenge(TlsDecision.CONTINUE_ONCE) }) {
                            Text("仅本次继续")
                        }
                    }
                    TextButton(onClick = { viewModel.resolveTlsChallenge(TlsDecision.CANCEL) }) {
                        Text("取消")
                    }
                }
            }
        )
    }
}

@Composable
private fun ConnectionBadge(state: WorkspaceUiState) {
    val label = when (state.connection.phase) {
        OcPhase.READY -> "已连接"
        OcPhase.CONNECTING -> "连接中"
        OcPhase.RECONNECTING -> "重连中"
        OcPhase.ERROR -> "连接错误"
        OcPhase.TLS_TRUST_REQUIRED -> "需确认证书"
        OcPhase.DISCONNECTED -> "未连接"
    }
    Text(
        text = "● $label",
        color = if (state.connected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelMedium,
        modifier = Modifier.padding(end = 12.dp)
    )
}

/* -------------------------------- 工程列表 -------------------------------- */

@Composable
private fun ProjectsScreen(state: WorkspaceUiState, viewModel: WorkspaceViewModel) {
    var showCreate by remember { mutableStateOf(false) }
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ConnectionPanel(state, viewModel) }
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("工程", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.weight(1f))
                TextButton(onClick = { showCreate = true }) { Text("新建工程") }
            }
        }
        if (!state.connected && state.projects.isNotEmpty()) {
            item {
                Text(
                    "离线：显示本地缓存的工程，编辑会先进入本地队列。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
        if (state.projects.isEmpty()) {
            item {
                Text(
                    if (state.connected) "暂无工程，先新建一个。" else "离线且没有本地缓存；连接服务器后加载工程列表。",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
        items(state.projects) { project ->
            val name = CborMaps.getString(project, "name") ?: "未命名工程"
            val description = CborMaps.getString(project, "description").orEmpty()
            val revision = CborMaps.getLong(project, "revision") ?: 0
            val entityCount = CborMaps.getLong(project, "entityCount") ?: 0
            Card(modifier = Modifier.fillMaxWidth().clickable {
                CborMaps.getString(project, "id")?.let(viewModel::openProject)
            }) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(name, style = MaterialTheme.typography.titleMedium)
                    if (description.isNotBlank()) Text(description, style = MaterialTheme.typography.bodySmall)
                    Text(
                        "rev $revision · $entityCount 个实体",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }

    if (showCreate) {
        var name by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showCreate = false },
            title = { Text("新建工程") },
            text = {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("工程名称") },
                    singleLine = true
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.createProject(name)
                    showCreate = false
                }) { Text("创建") }
            },
            dismissButton = {
                TextButton(onClick = { showCreate = false }) { Text("取消") }
            }
        )
    }
}

@Composable
private fun ConnectionPanel(state: WorkspaceUiState, viewModel: WorkspaceViewModel) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("服务器（协议 v2）", style = MaterialTheme.typography.titleSmall)
            OutlinedTextField(
                value = state.serverUrl,
                onValueChange = viewModel::updateServerUrl,
                label = { Text("WebSocket 地址") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { viewModel.updateLoginMethod(LoginMethod.PASSWORD) },
                    enabled = state.loginMethod != LoginMethod.PASSWORD
                ) { Text("账号密码") }
                Button(
                    onClick = { viewModel.updateLoginMethod(LoginMethod.API_KEY) },
                    enabled = state.loginMethod != LoginMethod.API_KEY
                ) { Text("API 密钥") }
            }
            OutlinedTextField(
                value = state.username,
                onValueChange = viewModel::updateUsername,
                label = { Text("用户名") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = state.secret,
                onValueChange = viewModel::updateSecret,
                label = {
                    Text(if (state.loginMethod == LoginMethod.PASSWORD) "密码" else "API 密钥（ocp_…）")
                },
                singleLine = true,
                visualTransformation = if (state.loginMethod == LoginMethod.PASSWORD) {
                    PasswordVisualTransformation()
                } else {
                    VisualTransformation.None
                },
                modifier = Modifier.fillMaxWidth()
            )
            Text(
                "所有连接（包括本机地址）都需要账号登录；密码 / API 密钥只在内存中使用，不写入磁盘。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Button(onClick = { if (state.connected) viewModel.disconnect() else viewModel.connect() }) {
                    Text(if (state.connected) "断开" else "连接")
                }
                Spacer(Modifier.width(8.dp))
                TextButton(onClick = viewModel::refreshProjects, enabled = state.connected) { Text("刷新") }
                Spacer(Modifier.weight(1f))
                if (state.pending > 0) {
                    Text("离线队列 ${state.pending} 项", style = MaterialTheme.typography.labelSmall)
                }
            }
            val detail = state.connection.detail
            if (detail.isNotBlank()) {
                Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            state.connection.identity?.let { identity ->
                Text(
                    "当前身份：${identity.username}（${identity.displayName}） · ${identity.role} · ${identity.permissions.size} 项权限",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary
                )
            }
            state.connection.server?.let { server ->
                Text(
                    "server ${server.version} · api ${server.apiVersion} · schema ${server.schemaHash}" +
                        if (server.degraded != null) " · 只读（${server.degraded}）" else "",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            if (state.connected && viewModel.admin.canAnyAdmin) {
                Button(onClick = viewModel::openAdmin, modifier = Modifier.fillMaxWidth()) {
                    Text("打开服务器管理")
                }
            }
        }
    }
}

/* -------------------------------- 工程详情 -------------------------------- */

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProjectScreen(state: WorkspaceUiState, viewModel: WorkspaceViewModel) {
    val project = state.project ?: return
    val tabs = remember(state.mods) { buildTabs(state) }
    val selectedIndex = tabs.indexOfFirst { it.id == state.selectedTab }.coerceAtLeast(0)
    Column(Modifier.fillMaxSize()) {
        ScrollableTabRow(selectedTabIndex = selectedIndex, edgePadding = 8.dp) {
            tabs.forEachIndexed { index, tab ->
                Tab(
                    selected = index == selectedIndex,
                    onClick = { viewModel.selectTab(tab.id) },
                    text = { Text(tab.title) }
                )
            }
        }
        Box(Modifier.weight(1f)) {
            val tab = tabs.getOrNull(selectedIndex) ?: tabs.first()
            when {
                tab.modTab != null && tab.mod != null -> ModListView(project, tab.mod, tab.modTab)
                tab.kind != null -> EntityList(state, project, tab.kind, viewModel)
                else -> OverviewTab(state, project)
            }
        }
    }
}

private fun buildTabs(state: WorkspaceUiState): List<ProjectTab> {
    val tabs = mutableListOf(ProjectTab(WorkspaceUiState.TAB_OVERVIEW, "总览"))
    for (collection in listOf("characters", "worldEntries", "relations", "events", "maps", "documents")) {
        val kind = Entities.kindForCollection(collection) ?: continue
        tabs += ProjectTab(collection, Entities.kindLabel(kind), kind)
    }
    for (mod in state.mods.filter { it.enabled }) {
        for (tab in mod.tabs.filter { it.placement == "project" }) {
            tabs += ProjectTab("mod:${mod.id}:${tab.id}", tab.titleKey, mod = mod, modTab = tab)
        }
    }
    return tabs
}

@Composable
private fun OverviewTab(state: WorkspaceUiState, project: Map<String, Any?>) {
    val entities = CborMaps.getMap(project, "entities") ?: emptyMap()
    val description = CborMaps.getString(project, "description").orEmpty()
    val revision = CborMaps.getLong(project, "revision") ?: 0
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("rev $revision", style = MaterialTheme.typography.labelMedium)
                    if (description.isNotBlank()) {
                        Text(description, style = MaterialTheme.typography.bodyMedium)
                    }
                    Text(
                        if (state.connected) "在线：写操作立即提交" else "离线：写操作先进入队列",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (state.pending > 0) {
                        Text("待同步 ${state.pending} 项", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("实体统计", style = MaterialTheme.typography.titleSmall)
                    for (collection in listOf("characters", "worldEntries", "relations", "events", "maps", "documents")) {
                        val kind = Entities.kindForCollection(collection) ?: continue
                        val count = (entities[collection] as? List<*>)?.size ?: 0
                        Row {
                            Text(Entities.kindLabel(kind), style = MaterialTheme.typography.bodyMedium)
                            Spacer(Modifier.weight(1f))
                            Text(count.toString(), style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
        }
        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("服务端", style = MaterialTheme.typography.titleSmall)
                    val server = state.connection.server
                    if (server == null) {
                        Text("尚未握手", style = MaterialTheme.typography.bodySmall)
                    } else {
                        Text("版本 ${server.version} · api ${server.apiVersion}", style = MaterialTheme.typography.bodySmall)
                        Text("路径 ${server.wsPath} · schema ${server.schemaHash}", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
}

@Composable
private fun EntityList(
    state: WorkspaceUiState,
    project: Map<String, Any?>,
    kind: String,
    viewModel: WorkspaceViewModel
) {
    val collection = WorkspaceRepository.collectionOf(kind)
    val allEntities = (CborMaps.getMap(project, "entities")?.get(collection) as? List<*>)
        ?.mapNotNull { CborMaps.asMap(it) } ?: emptyList()
    var query by remember { mutableStateOf("") }
    val entities = remember(allEntities, query) { Entities.search(kind, allEntities, query) }
    var dialogOpen by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<Map<String, Any?>?>(null) }

    Column(Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                "${Entities.kindLabel(kind)} · ${entities.size}/${allEntities.size}",
                style = MaterialTheme.typography.titleSmall
            )
            Spacer(Modifier.weight(1f))
            if (kind in Entities.createKinds) {
                TextButton(onClick = {
                    editing = null
                    dialogOpen = true
                }) { Text(Entities.createLabel(kind)) }
            }
        }
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            label = { Text("搜索${Entities.kindLabel(kind)}") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)
        )
        Spacer(Modifier.height(8.dp))
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (entities.isEmpty()) {
                item {
                    Text(
                        "暂无数据。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            items(entities) { entity ->
                val canEdit = kind in Entities.createKinds
                Card(
                    modifier = Modifier.fillMaxWidth().clickable(enabled = canEdit) {
                        editing = entity
                        dialogOpen = true
                    }
                ) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(Entities.title(kind, entity), style = MaterialTheme.typography.titleSmall)
                        val subtitle = Entities.subtitle(kind, entity)
                        if (subtitle.isNotBlank()) {
                            Text(
                                subtitle,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }

    if (dialogOpen) {
        EntityDialog(
            kind = kind,
            initial = editing,
            onDismiss = { dialogOpen = false },
            onSave = { name, summary ->
                viewModel.saveEntity(kind, editing, name, summary)
                dialogOpen = false
            }
        )
    }
}

@Composable
private fun EntityDialog(
    kind: String,
    initial: Map<String, Any?>?,
    onDismiss: () -> Unit,
    onSave: (String, String) -> Unit
) {
    var name by remember(initial) {
        mutableStateOf(initial?.let { Entities.title(kind, it) }.orEmpty())
    }
    var summary by remember(initial) {
        mutableStateOf(initial?.let { Entities.subtitle(kind, it) }.orEmpty())
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (initial == null) Entities.createLabel(kind) else "编辑${Entities.kindLabel(kind)}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text(if (kind == "character") "名称" else "标题") },
                    singleLine = true
                )
                OutlinedTextField(
                    value = summary,
                    onValueChange = { summary = it },
                    label = { Text("简介") },
                    minLines = 2
                )
            }
        },
        confirmButton = { TextButton(onClick = { onSave(name, summary) }) { Text("保存") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}

@Composable
private fun ModListView(
    project: Map<String, Any?>,
    mod: InstalledMod,
    tab: DeclarativeTab
) {
    val kind = tab.entityKind
    val collection = kind?.let { WorkspaceRepository.collectionOf(it) }
    val entities = (CborMaps.getMap(project, "entities")?.get(collection) as? List<*>)
        ?.mapNotNull { CborMaps.asMap(it) } ?: emptyList()
    val fields = if (tab.fields.isEmpty()) listOf("name", "summary") else tab.fields

    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("${tab.titleKey} · ${mod.name}", style = MaterialTheme.typography.titleSmall)
        Text(
            "声明式视图 ${tab.viewType}",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (tab.viewType != "list" || kind == null) {
            Text(
                "Android 暂只渲染 entity/list 视图。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            return@Column
        }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (entities.isEmpty()) {
                item { Text("暂无数据。", style = MaterialTheme.typography.bodySmall) }
            }
            items(entities) { entity ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(Entities.title(kind, entity), style = MaterialTheme.typography.titleSmall)
                        for (field in fields) {
                            val value = Entities.display(entity, field)
                            if (value.isNotBlank() && field != "name" && field != "title") {
                                Text(value, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
    }
}

/* --------------------------------- 设置 --------------------------------- */

@Composable
private fun SettingsScreen(state: WorkspaceUiState, viewModel: WorkspaceViewModel) {
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri?.let(viewModel::installMod)
    }
    val pendingOps = remember(state.pending, state.project) { viewModel.pendingOps() }
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ConnectionPanel(state, viewModel) }
        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("连接证书信任", style = MaterialTheme.typography.titleSmall)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("开发者模式", style = MaterialTheme.typography.bodyMedium)
                            Text(
                                "关闭后已信任证书不生效，也不会弹出证书确认",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Switch(
                            checked = state.developerMode,
                            onCheckedChange = viewModel::setDeveloperMode
                        )
                    }
                    Text(
                        "证书信任只对本应用生效；过期、尚未生效或主机名不匹配的证书只能「仅本次」放行。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (state.trustedCertificates.isEmpty()) {
                        Text(
                            "尚未信任任何服务器证书",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    for (cert in state.trustedCertificates) {
                        HorizontalDivider()
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(cert.subject, style = MaterialTheme.typography.bodySmall)
                                Text(
                                    "${cert.host} · 有效期至 ${cert.notAfterText}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Text(
                                    cert.sha256,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            TextButton(onClick = { viewModel.removeTrustedCertificate(cert.sha256) }) {
                                Text("移除")
                            }
                        }
                    }
                }
            }
        }
        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("模组", style = MaterialTheme.typography.titleSmall)
                        Spacer(Modifier.weight(1f))
                        Button(onClick = { launcher.launch(arrayOf("*/*")) }) { Text("安装 .ocmod") }
                    }
                    if (state.mods.isEmpty()) {
                        Text(
                            "尚未安装模组。示例包在 mods/examples/dist/。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    for (mod in state.mods) {
                        HorizontalDivider()
                        ModRow(mod, viewModel)
                    }
                }
            }
        }
        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("诊断与日志", style = MaterialTheme.typography.titleSmall)
                    Text(
                        "当前级别：${state.logLevel.key} · 本机 2000 条内存缓冲，不落盘",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("调试模式", style = MaterialTheme.typography.bodyMedium)
                            Text(
                                "开启后本机最低级别切换为 debug；服务端级别由服务端 config.yml 的 log-level 决定",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Switch(
                            checked = state.logLevel == AppLog.Level.DEBUG,
                            onCheckedChange = { enabled ->
                                viewModel.setLogLevel(if (enabled) AppLog.Level.DEBUG else AppLog.Level.INFO)
                            }
                        )
                    }
                    Button(onClick = viewModel::openLogs) { Text("打开日志") }
                    if (state.connected && state.connection.identity?.hasPermission("server.logs.read") != true) {
                        Text(
                            "当前账号缺少 server.logs.read 权限，日志页仅显示本机日志。",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("离线队列", style = MaterialTheme.typography.titleSmall)
                    Text("${state.pending} 项待同步", style = MaterialTheme.typography.bodySmall)
                    Text(
                        "本地缓存 ${viewModel.cachedBytes() / 1024} KB",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    for (op in pendingOps.take(10)) {
                        Text(
                            "${op.kind} · ${op.entityId} · ${op.createdAt}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun ModRow(mod: InstalledMod, viewModel: WorkspaceViewModel) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("${mod.name} v${mod.version}", style = MaterialTheme.typography.bodyMedium)
                Text(
                    "${mod.publisher} · ${mod.trust} · ${mod.capabilities.joinToString(",")}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Switch(checked = mod.enabled, onCheckedChange = { viewModel.setModEnabled(mod, it) })
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (mod.enabled) {
                for (command in mod.commands) {
                    TextButton(onClick = { viewModel.runCommand(mod, command) }) { Text(command.titleKey) }
                }
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = { viewModel.uninstallMod(mod) }) { Text("卸载") }
        }
        if (mod.enabled) {
            val tabs = mod.tabs.joinToString("、") { it.titleKey }
            if (tabs.isNotBlank()) {
                Text("标签页：$tabs", style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}
