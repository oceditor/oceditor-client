package dev.oceditor.android.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.oceditor.android.protocol.CborMaps

private data class ConfirmRequest(
    val title: String,
    val message: String,
    val confirmText: String = "确定",
    val onConfirm: () -> Unit
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminScreen(viewModel: WorkspaceViewModel, workspace: WorkspaceUiState) {
    val admin = viewModel.admin
    val state by admin.state.collectAsState()
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(state.message) {
        state.message?.let {
            snackbar.showSnackbar(it)
            admin.clearMessage()
        }
    }
    LaunchedEffect(Unit) { admin.refreshAll() }

    val identity = workspace.connection.identity
    val tabs = buildList {
        if (admin.canViewStatus || admin.canReadBackups || admin.canMaintenance) add("ops" to "概览/运维")
        if (admin.canViewUsers) add("users" to "用户")
        if (admin.canViewRoles) add("roles" to "角色")
        if (admin.canViewPermissions) add("permissions" to "权限")
        if (admin.canViewSessions || admin.canViewDevices) add("sessions" to "会话与设备")
        if (admin.canViewInvites) add("invites" to "邀请码")
    }
    var tab by remember { mutableStateOf("ops") }
    LaunchedEffect(tabs.map { it.first }) {
        if (tabs.none { it.first == tab }) tab = tabs.firstOrNull()?.first ?: "ops"
    }

    var confirm by remember { mutableStateOf<ConfirmRequest?>(null) }
    var userCreate by remember { mutableStateOf(false) }
    var userEdit by remember { mutableStateOf<AdminUser?>(null) }
    var passwordTarget by remember { mutableStateOf<AdminUser?>(null) }
    var roleCreate by remember { mutableStateOf(false) }
    var roleEdit by remember { mutableStateOf<AdminRole?>(null) }
    var permissionCreate by remember { mutableStateOf(false) }
    var permissionEdit by remember { mutableStateOf<PermissionDef?>(null) }
    var inviteCreate by remember { mutableStateOf(false) }
    var maintenanceProject by remember { mutableStateOf<String?>(null) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("服务器管理") },
                navigationIcon = {
                    TextButton(onClick = viewModel::closeAdmin) { Text("← 返回") }
                },
                actions = {
                    TextButton(onClick = { admin.refreshAll() }) { Text("刷新") }
                }
            )
        },
        snackbarHost = { SnackbarHost(snackbar) }
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            if (identity == null || !admin.canAnyAdmin) {
                Text(
                    "当前账号没有服务器管理权限。",
                    modifier = Modifier.padding(16.dp),
                    style = MaterialTheme.typography.bodyMedium
                )
                return@Scaffold
            }
            Column(Modifier.padding(horizontal = 16.dp)) {
                Text(
                    "${identity.username}（${identity.displayName}） · ${identity.role} · ${identity.permissions.size} 项权限",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary
                )
                if (state.loading) {
                    Text("正在同步…", style = MaterialTheme.typography.labelSmall)
                }
                state.error?.let { error ->
                    Text(
                        "错误：$error",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
                }
            }
            if (tabs.isNotEmpty()) {
                val selectedIndex = tabs.indexOfFirst { it.first == tab }.coerceAtLeast(0)
                ScrollableTabRow(selectedTabIndex = selectedIndex, edgePadding = 8.dp) {
                    tabs.forEachIndexed { index, (id, label) ->
                        Tab(
                            selected = index == selectedIndex,
                            onClick = { tab = id },
                            text = { Text(label) }
                        )
                    }
                }
            }
            LazyColumn(
                modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                item { Spacer(Modifier.height(4.dp)) }
                when (tab) {
                    "ops" -> {
                        if (admin.canViewStatus) {
                            item {
                                AdminCard("服务器状态") {
                                    val status = state.status
                                    if (status == null) {
                                        Text("尚未读取服务器状态", style = MaterialTheme.typography.bodySmall)
                                    } else {
                                        Text("版本 v${status.version} · api ${status.apiVersion}", style = MaterialTheme.typography.bodySmall)
                                        Text("运行 ${status.uptime} 秒 · 用户 ${status.userCount}", style = MaterialTheme.typography.bodySmall)
                                        Text("schemaVersion ${status.schemaVersion} · 数据库 ${status.databaseSize} 字节", style = MaterialTheme.typography.bodySmall)
                                        Text("数据目录 ${status.dataDir}", style = MaterialTheme.typography.labelSmall)
                                    }
                                }
                            }
                        }
                        if (admin.canReadBackups) {
                            item {
                                AdminCard("备份与还原") {
                                    Text(
                                        "还原前会自动创建 pre-restore 备份；还原会覆盖当前数据库与资产。",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    if (admin.canWriteBackups) {
                                        Button(onClick = { admin.createBackup() }) { Text("立即备份") }
                                    }
                                    if (state.backups.isEmpty()) {
                                        Text("暂无备份", style = MaterialTheme.typography.bodySmall)
                                    }
                                    for (backup in state.backups) {
                                        HorizontalDivider()
                                        Text(
                                            "${backup.createdAt} · ${backup.label}",
                                            style = MaterialTheme.typography.bodySmall
                                        )
                                        Text(
                                            "数据库 ${backup.databaseSize} 字节 · 资产 ${backup.assetCount} 个 · ${backup.id}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            if (admin.canRestoreBackups) {
                                                TextButton(onClick = {
                                                    confirm = ConfirmRequest(
                                                        title = "还原备份",
                                                        message = "还原会用该备份覆盖当前数据库与资产，并自动创建 pre-restore 备份。确定继续？",
                                                        confirmText = "继续"
                                                    ) {
                                                        confirm = ConfirmRequest(
                                                            title = "再次确认",
                                                            message = "确定立即还原备份 ${backup.id}？",
                                                            confirmText = "还原"
                                                        ) { admin.restoreBackup(backup.id) }
                                                    }
                                                }) { Text("还原") }
                                            }
                                            if (admin.canWriteBackups) {
                                                TextButton(onClick = {
                                                    confirm = ConfirmRequest("删除备份", "确定删除备份 ${backup.id}？") {
                                                        admin.deleteBackup(backup.id)
                                                    }
                                                }) { Text("删除") }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if (admin.canMaintenance) {
                            item {
                                AdminCard("数据维护") {
                                    Text(
                                        "检查工程语义问题并修复（修复会修改工程 revision）。",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    Row(
                                        Modifier.horizontalScroll(rememberScrollState()),
                                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        TextButton(onClick = { maintenanceProject = null }) {
                                            Text(if (maintenanceProject == null) "● 全部工程" else "全部工程")
                                        }
                                        for (project in workspace.projects) {
                                            val id = CborMaps.getString(project, "id") ?: continue
                                            val name = CborMaps.getString(project, "name") ?: id
                                            TextButton(onClick = { maintenanceProject = id }) {
                                                Text(if (maintenanceProject == id) "● $name" else name)
                                            }
                                        }
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Button(onClick = { admin.maintenanceReport(maintenanceProject) }) { Text("检查问题") }
                                        Button(
                                            enabled = !maintenanceProject.isNullOrEmpty(),
                                            onClick = {
                                                val projectId = maintenanceProject ?: return@Button
                                                confirm = ConfirmRequest(
                                                    title = "安全修复",
                                                    message = "安全修复会修改该工程的 revision 与内容，确定继续？"
                                                ) { admin.maintenanceRepair(projectId, safeOnly = true) }
                                            }
                                        ) { Text("安全修复") }
                                    }
                                    state.maintenanceText?.let { text ->
                                        Text(
                                            text,
                                            style = MaterialTheme.typography.labelSmall,
                                            fontFamily = FontFamily.Monospace
                                        )
                                    }
                                }
                            }
                        }
                    }
                    "users" -> {
                        item {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("用户", style = MaterialTheme.typography.titleSmall)
                                Spacer(Modifier.weight(1f))
                                if (admin.canCreateUser) {
                                    Button(onClick = { userCreate = true }) { Text("新建用户") }
                                }
                            }
                        }
                        items(state.users, key = { it.id }) { user ->
                            val self = user.id == identity.userId
                            AdminCard(user.name) {
                                Text(
                                    "${user.displayName} · 角色 ${user.role} · ${user.flags}" +
                                        if (self) " · 当前账号" else "",
                                    style = MaterialTheme.typography.bodySmall
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    if (admin.canUpdateUser && !self) {
                                        TextButton(onClick = { userEdit = user }) { Text("编辑") }
                                    }
                                    if (admin.canResetPassword && !self) {
                                        TextButton(onClick = { passwordTarget = user }) { Text("重置密码") }
                                    }
                                    if (admin.canDeleteUser && !self) {
                                        TextButton(onClick = {
                                            confirm = ConfirmRequest(
                                                "删除用户",
                                                "确定删除用户 ${user.name}？其令牌与设备会一并失效并立即下线。",
                                                "删除"
                                            ) { admin.deleteUser(user.id) }
                                        }) { Text("删除") }
                                    }
                                }
                            }
                        }
                    }
                    "roles" -> {
                        item {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("角色（权限字符）", style = MaterialTheme.typography.titleSmall)
                                Spacer(Modifier.weight(1f))
                                if (admin.canCreateRole) {
                                    Button(onClick = { roleCreate = true }) { Text("新建角色") }
                                }
                            }
                        }
                        items(state.roles, key = { it.key }) { role ->
                            AdminCard("${role.name}（${role.key}）") {
                                Text(
                                    "${role.permissions.size} 项权限 · ${role.userCount} 个用户" +
                                        if (role.builtin) " · 内置" else "",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                if (role.description.isNotBlank()) {
                                    Text(role.description, style = MaterialTheme.typography.bodySmall)
                                }
                                if (role.permissions.isNotEmpty()) {
                                    Text(role.permissions.joinToString("、"), style = MaterialTheme.typography.labelSmall)
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    if (admin.canUpdateRole && role.key != "server_admin") {
                                        TextButton(onClick = { roleEdit = role }) { Text("编辑") }
                                    }
                                    if (admin.canDeleteRole && !role.builtin) {
                                        TextButton(onClick = {
                                            confirm = ConfirmRequest(
                                                "删除角色",
                                                "确定删除角色 ${role.key}？仍被用户或有效邀请码占用时服务端会拒绝。",
                                                "删除"
                                            ) { admin.deleteRole(role.key) }
                                        }) { Text("删除") }
                                    }
                                }
                            }
                        }
                    }
                    "permissions" -> {
                        item {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("权限标识", style = MaterialTheme.typography.titleSmall)
                                Spacer(Modifier.weight(1f))
                                if (admin.canCreatePermission) {
                                    Button(onClick = { permissionCreate = true }) { Text("新增权限") }
                                }
                            }
                        }
                        items(state.permissions, key = { it.code }) { item ->
                            AdminCard("${item.name}（${item.code}）") {
                                Text(
                                    "分组 ${item.group}" + if (item.builtin) " · 内置" else "",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                if (item.description.isNotBlank()) {
                                    Text(item.description, style = MaterialTheme.typography.bodySmall)
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    if (admin.canUpdatePermission) {
                                        TextButton(onClick = { permissionEdit = item }) { Text("编辑") }
                                    }
                                    if (admin.canDeletePermission && !item.builtin) {
                                        TextButton(onClick = {
                                            confirm = ConfirmRequest(
                                                "删除权限标识",
                                                "确定删除权限标识 ${item.code}？它会同时从所有角色中移除。",
                                                "删除"
                                            ) { admin.deletePermission(item.code) }
                                        }) { Text("删除") }
                                    }
                                }
                            }
                        }
                    }
                    "sessions" -> {
                        if (admin.canViewSessions) {
                            item { Text("会话与 API 令牌", style = MaterialTheme.typography.titleSmall) }
                            if (state.sessions.isEmpty()) {
                                item { Text("暂无会话", style = MaterialTheme.typography.bodySmall) }
                            }
                            items(state.sessions, key = { it.id }) { session ->
                                AdminCard("${session.userName} · ${session.kindText} · ${session.statusText}") {
                                    Text(
                                        session.id + (if (session.deviceId.isNotEmpty()) " · 设备 ${session.deviceId}" else ""),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    Text(
                                        "创建 ${session.createdAt}" + (session.expiresAt?.let { " · 过期 $it" } ?: ""),
                                        style = MaterialTheme.typography.labelSmall
                                    )
                                    if (admin.canRevokeSessions && session.active) {
                                        TextButton(onClick = {
                                            confirm = ConfirmRequest(
                                                "吊销会话",
                                                "确定吊销 ${session.id}？对应在线连接会立即下线。",
                                                "吊销"
                                            ) { admin.revokeSession(session.id) }
                                        }) { Text("吊销") }
                                    }
                                }
                            }
                        }
                        if (admin.canViewDevices) {
                            item { Text("设备", style = MaterialTheme.typography.titleSmall) }
                            if (state.devices.isEmpty()) {
                                item { Text("暂无设备", style = MaterialTheme.typography.bodySmall) }
                            }
                            items(state.devices, key = { it.id }) { device ->
                                AdminCard("${device.name.ifEmpty { device.id }} · ${device.userName} · ${device.statusText}") {
                                    Text(
                                        "${device.platform} · ${device.clientName} ${device.clientVersion}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    Text("最近使用 ${device.lastUsedAt}", style = MaterialTheme.typography.labelSmall)
                                    if (admin.canRevokeDevices && !device.revoked) {
                                        TextButton(onClick = {
                                            confirm = ConfirmRequest(
                                                "吊销设备",
                                                "确定吊销设备 ${device.id}？其关联令牌会一并失效并踢下线。",
                                                "吊销"
                                            ) { admin.revokeDevice(device.id) }
                                        }) { Text("吊销") }
                                    }
                                }
                            }
                        }
                    }
                    "invites" -> {
                        item {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("邀请码", style = MaterialTheme.typography.titleSmall)
                                Spacer(Modifier.weight(1f))
                                if (admin.canCreateInvite) {
                                    Button(onClick = { inviteCreate = true }) { Text("生成邀请码") }
                                }
                            }
                        }
                        if (state.invites.isEmpty()) {
                            item { Text("暂无邀请码", style = MaterialTheme.typography.bodySmall) }
                        }
                        items(state.invites, key = { it.id }) { invite ->
                            AdminCard("角色 ${invite.role} · ${invite.statusText}") {
                                Text(
                                    "${invite.id} · 创建 ${invite.createdAt}" +
                                        (invite.expiresAt?.let { " · 过期 $it" } ?: ""),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                if (admin.canRevokeInvite && invite.active) {
                                    TextButton(onClick = {
                                        confirm = ConfirmRequest("撤销邀请码", "确定撤销邀请码 ${invite.id}？", "撤销") {
                                            admin.revokeInvite(invite.id)
                                        }
                                    }) { Text("撤销") }
                                }
                            }
                        }
                    }
                }
                item { Spacer(Modifier.height(24.dp)) }
            }
        }
    }

    // ------------------------------------------------------------- 弹窗

    if (userCreate || userEdit != null) {
        UserFormDialog(
            existing = if (userCreate) null else userEdit,
            roles = state.roles,
            onDismiss = { userCreate = false; userEdit = null },
            onSave = { name, displayName, password, role, disabled ->
                val existing = userEdit
                if (existing == null) {
                    admin.createUser(name, displayName, password, role)
                } else {
                    admin.updateUser(existing.id, displayName, role, disabled)
                }
                userCreate = false
                userEdit = null
            }
        )
    }

    passwordTarget?.let { target ->
        PasswordResetDialog(
            user = target,
            onDismiss = { passwordTarget = null },
            onSave = { newPassword ->
                admin.resetPassword(target.id, newPassword)
                passwordTarget = null
            }
        )
    }

    if (roleCreate || roleEdit != null) {
        RoleFormDialog(
            existing = if (roleCreate) null else roleEdit,
            permissions = state.permissions,
            onDismiss = { roleCreate = false; roleEdit = null },
            onSave = { key, name, description, selected ->
                val existing = roleEdit
                if (existing == null) {
                    admin.createRole(key, name, description, selected)
                } else {
                    admin.updateRole(existing.key, name, description, selected)
                }
                roleCreate = false
                roleEdit = null
            }
        )
    }

    if (permissionCreate || permissionEdit != null) {
        PermissionFormDialog(
            existing = if (permissionCreate) null else permissionEdit,
            onDismiss = { permissionCreate = false; permissionEdit = null },
            onSave = { code, name, description, group ->
                val existing = permissionEdit
                if (existing == null) {
                    admin.createPermission(code, name, description, group)
                } else {
                    admin.updatePermission(existing.code, name, description, group)
                }
                permissionCreate = false
                permissionEdit = null
            }
        )
    }

    if (inviteCreate) {
        InviteFormDialog(
            roles = state.roles,
            onDismiss = { inviteCreate = false },
            onSave = { role, hours ->
                admin.createInvite(role, hours)
                inviteCreate = false
            }
        )
    }

    state.lastInviteToken?.let { token ->
        AlertDialog(
            onDismissRequest = { admin.clearInviteToken() },
            title = { Text("邀请码已生成（仅显示一次）") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("请立即保存，明文不会再次显示：", style = MaterialTheme.typography.bodySmall)
                    Text(token, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                }
            },
            confirmButton = {
                TextButton(onClick = { admin.clearInviteToken() }) { Text("我已保存，关闭") }
            }
        )
    }

    confirm?.let { request ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text(request.title) },
            text = { Text(request.message) },
            confirmButton = {
                TextButton(onClick = {
                    confirm = null
                    request.onConfirm()
                }) { Text(request.confirmText) }
            },
            dismissButton = {
                TextButton(onClick = { confirm = null }) { Text("取消") }
            }
        )
    }
}

@Composable
private fun AdminCard(title: String, content: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            content()
        }
    }
}

@Composable
private fun UserFormDialog(
    existing: AdminUser?,
    roles: List<AdminRole>,
    onDismiss: () -> Unit,
    onSave: (name: String, displayName: String, password: String, role: String, disabled: Boolean) -> Unit
) {
    var name by remember { mutableStateOf(existing?.name ?: "") }
    var displayName by remember { mutableStateOf(existing?.displayName ?: "") }
    var password by remember { mutableStateOf("") }
    var disabled by remember { mutableStateOf(existing?.disabled ?: false) }
    val options = remember(roles, existing) {
        val list = roles.map { it.key to it.name }.toMutableList()
        if (list.isEmpty()) list += "member" to "成员"
        val current = existing?.role
        if (!current.isNullOrEmpty() && list.none { it.first == current }) list += current to current
        list
    }
    var role by remember { mutableStateOf(existing?.role ?: options.first().first) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (existing == null) "新建用户" else "编辑用户：${existing.name}") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("用户名") },
                    singleLine = true,
                    enabled = existing == null,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = displayName,
                    onValueChange = { displayName = it },
                    label = { Text("显示名") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Text("角色", style = MaterialTheme.typography.labelMedium)
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    for ((key, label) in options) {
                        TextButton(onClick = { role = key }) {
                            Text((if (role == key) "● " else "") + "$label（$key）")
                        }
                    }
                }
                if (existing == null) {
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text("初始密码（可选，至少 8 位）") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth()
                    )
                } else {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = disabled, onCheckedChange = { disabled = it })
                        Text("禁用该账号")
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(name, displayName, password, role, disabled) },
                enabled = existing != null || name.isNotBlank()
            ) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}

@Composable
private fun PasswordResetDialog(
    user: AdminUser,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit
) {
    var password by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("重置密码：${user.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "重置后会吊销该用户全部令牌，并让在线连接立即下线。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text("新密码（至少 8 位）") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(password) }, enabled = password.length >= 8) { Text("重置密码") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}

@Composable
private fun RoleFormDialog(
    existing: AdminRole?,
    permissions: List<PermissionDef>,
    onDismiss: () -> Unit,
    onSave: (key: String, name: String, description: String, permissions: List<String>) -> Unit
) {
    var key by remember { mutableStateOf(existing?.key ?: "") }
    var name by remember { mutableStateOf(existing?.name ?: "") }
    var description by remember { mutableStateOf(existing?.description ?: "") }
    val selected = remember(existing) {
        mutableStateListOf<String>().apply { addAll(existing?.permissions ?: emptyList()) }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (existing == null) "新建角色" else "编辑角色：${existing.key}") },
        text = {
            Column(
                Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = key,
                    onValueChange = { key = it },
                    label = { Text("权限字符（key）") },
                    singleLine = true,
                    enabled = existing == null,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("名称") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = description,
                    onValueChange = { description = it },
                    label = { Text("描述") },
                    modifier = Modifier.fillMaxWidth()
                )
                Text("权限（已选 ${selected.size} 项）", style = MaterialTheme.typography.labelMedium)
                if (permissions.isEmpty()) {
                    Text("无法读取权限目录（需要 server.permissions.read）。", style = MaterialTheme.typography.labelSmall)
                }
                for (group in permissions.groupBy { it.group }) {
                    Text(
                        group.key,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary
                    )
                    for (item in group.value) {
                        val checked = item.code in selected
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(
                                checked = checked,
                                onCheckedChange = { enabled ->
                                    if (enabled) selected.add(item.code) else selected.remove(item.code)
                                }
                            )
                            Text(
                                "${item.name}（${item.code}）",
                                style = MaterialTheme.typography.bodySmall
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(key, name, description, selected.toList()) },
                enabled = existing != null || key.isNotBlank()
            ) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}

@Composable
private fun PermissionFormDialog(
    existing: PermissionDef?,
    onDismiss: () -> Unit,
    onSave: (code: String, name: String, description: String, group: String) -> Unit
) {
    var code by remember { mutableStateOf(existing?.code ?: "") }
    var name by remember { mutableStateOf(existing?.name ?: "") }
    var group by remember { mutableStateOf(existing?.group ?: "server") }
    var description by remember { mutableStateOf(existing?.description ?: "") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (existing == null) "新增权限标识" else "编辑权限标识：${existing.code}") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = code,
                    onValueChange = { code = it },
                    label = { Text("权限标识（code）") },
                    singleLine = true,
                    enabled = existing == null,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("名称") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = group,
                    onValueChange = { group = it },
                    label = { Text("分组") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = description,
                    onValueChange = { description = it },
                    label = { Text("描述") },
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(code, name, description, group) },
                enabled = existing != null || code.isNotBlank()
            ) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}

@Composable
private fun InviteFormDialog(
    roles: List<AdminRole>,
    onDismiss: () -> Unit,
    onSave: (role: String, hours: Int) -> Unit
) {
    val options = remember(roles) {
        val list = roles.map { it.key to it.name }.toMutableList()
        if (list.isEmpty()) list += "member" to "成员"
        list
    }
    var role by remember { mutableStateOf(options.first().first) }
    var hoursText by remember { mutableStateOf("168") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("生成邀请码") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("角色", style = MaterialTheme.typography.labelMedium)
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    for ((key, label) in options) {
                        TextButton(onClick = { role = key }) {
                            Text((if (role == key) "● " else "") + "$label（$key）")
                        }
                    }
                }
                OutlinedTextField(
                    value = hoursText,
                    onValueChange = { hoursText = it },
                    label = { Text("有效期（小时，1~720）") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val hours = hoursText.toIntOrNull() ?: 168
                onSave(role, hours)
            }) { Text("生成") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}
