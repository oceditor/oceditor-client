package dev.oceditor.android.ui

import dev.oceditor.android.net.OcClient
import dev.oceditor.android.net.OcException
import dev.oceditor.android.net.OcIdentity
import dev.oceditor.android.net.OcNotConnectedException
import dev.oceditor.android.net.OcRpcException
import dev.oceditor.android.protocol.CborJson
import dev.oceditor.android.protocol.CborMaps
import dev.oceditor.android.protocol.ProtocolConstants
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

data class AdminUiState(
    val loading: Boolean = false,
    val error: String? = null,
    val message: String? = null,
    val users: List<AdminUser> = emptyList(),
    val roles: List<AdminRole> = emptyList(),
    val permissions: List<PermissionDef> = emptyList(),
    val sessions: List<AdminSession> = emptyList(),
    val devices: List<AdminDevice> = emptyList(),
    val invites: List<AdminInvite> = emptyList(),
    val status: AdminStatus? = null,
    val backups: List<AdminBackup> = emptyList(),
    val lastInviteToken: String? = null,
    val maintenanceText: String? = null
)

/**
 * 服务器管理 ViewModel：所有操作走当前已登录 OcClient 的 admin.* / backups.* / maintenance.* op；
 * Can* 仅由登录返回的 permissions 推导，不存在任何虚拟角色或回环特权。
 */
class AdminViewModel(
    private val client: OcClient,
    private val scope: CoroutineScope
) {
    private val _state = MutableStateFlow(AdminUiState())
    val state: StateFlow<AdminUiState> = _state.asStateFlow()

    private val prettyJson = Json { prettyPrint = true }

    fun identity(): OcIdentity? = client.connection.value.identity

    private val permissions: AdminPermissions get() = AdminPermissions(identity())

    fun has(code: String): Boolean = permissions.has(code)

    val canAnyAdmin: Boolean get() = permissions.canAnyAdmin
    val canViewUsers: Boolean get() = permissions.canViewUsers
    val canCreateUser: Boolean get() = permissions.canCreateUser
    val canUpdateUser: Boolean get() = permissions.canUpdateUser
    val canDeleteUser: Boolean get() = permissions.canDeleteUser
    val canResetPassword: Boolean get() = permissions.canResetPassword
    val canViewRoles: Boolean get() = permissions.canViewRoles
    val canCreateRole: Boolean get() = permissions.canCreateRole
    val canUpdateRole: Boolean get() = permissions.canUpdateRole
    val canDeleteRole: Boolean get() = permissions.canDeleteRole
    val canViewPermissions: Boolean get() = permissions.canViewPermissions
    val canCreatePermission: Boolean get() = permissions.canCreatePermission
    val canUpdatePermission: Boolean get() = permissions.canUpdatePermission
    val canDeletePermission: Boolean get() = permissions.canDeletePermission
    val canViewSessions: Boolean get() = permissions.canViewSessions
    val canRevokeSessions: Boolean get() = permissions.canRevokeSessions
    val canViewDevices: Boolean get() = permissions.canViewDevices
    val canRevokeDevices: Boolean get() = permissions.canRevokeDevices
    val canViewInvites: Boolean get() = permissions.canViewInvites
    val canCreateInvite: Boolean get() = permissions.canCreateInvite
    val canRevokeInvite: Boolean get() = permissions.canRevokeInvite
    val canViewStatus: Boolean get() = permissions.canViewStatus
    val canReadBackups: Boolean get() = permissions.canReadBackups
    val canWriteBackups: Boolean get() = permissions.canWriteBackups
    val canRestoreBackups: Boolean get() = permissions.canRestoreBackups
    val canMaintenance: Boolean get() = permissions.canMaintenance

    fun clearMessage() = _state.update { it.copy(message = null) }

    fun clearError() = _state.update { it.copy(error = null) }

    fun clearInviteToken() = _state.update { it.copy(lastInviteToken = null) }

    fun refreshAll() {
        scope.launch {
            _state.update { it.copy(loading = true, error = null) }
            val error = loadAll()
            _state.update { it.copy(loading = false, error = error ?: it.error) }
        }
    }

    private suspend fun loadAll(): String? {
        if (identity() == null) return "尚未登录服务器或缺少身份信息"
        var firstError: String? = null
        suspend fun section(block: suspend () -> Unit) {
            try {
                block()
            } catch (error: Exception) {
                if (firstError == null) firstError = error.message ?: "加载失败"
            }
        }
        if (canViewUsers) section {
            val result = CborMaps.asMap(client.request(ProtocolConstants.OpIds.ADMIN_USERS_LIST)) ?: emptyMap()
            val rows = CborMaps.maps(result, "users").map { AdminUser.fromMap(it) }
            _state.update { it.copy(users = rows) }
        }
        if (canViewRoles) section {
            val result = CborMaps.asMap(client.request(ProtocolConstants.OpIds.ADMIN_ROLES_LIST)) ?: emptyMap()
            val rows = CborMaps.maps(result, "roles").map { AdminRole.fromMap(it) }
            _state.update { it.copy(roles = rows) }
        }
        if (canViewPermissions) section {
            val result = CborMaps.asMap(client.request(ProtocolConstants.OpIds.ADMIN_PERMISSIONS_LIST)) ?: emptyMap()
            val rows = CborMaps.maps(result, "catalog").map { PermissionDef.fromMap(it) }
            _state.update { it.copy(permissions = rows) }
        }
        if (canViewSessions) section {
            val result = CborMaps.asMap(client.request(ProtocolConstants.OpIds.ADMIN_SESSIONS_LIST)) ?: emptyMap()
            val rows = CborMaps.maps(result, "sessions").map { AdminSession.fromMap(it) }
            _state.update { it.copy(sessions = rows) }
        }
        if (canViewDevices) section {
            val result = CborMaps.asMap(client.request(ProtocolConstants.OpIds.ADMIN_DEVICES_LIST)) ?: emptyMap()
            val rows = CborMaps.maps(result, "devices").map { AdminDevice.fromMap(it) }
            _state.update { it.copy(devices = rows) }
        }
        if (canViewInvites) section {
            val result = CborMaps.asMap(client.request(ProtocolConstants.OpIds.ADMIN_INVITES_LIST)) ?: emptyMap()
            val rows = CborMaps.maps(result, "invites").map { AdminInvite.fromMap(it) }
            _state.update { it.copy(invites = rows) }
        }
        if (canViewStatus) section {
            val result = CborMaps.asMap(client.request(ProtocolConstants.OpIds.ADMIN_STATUS)) ?: emptyMap()
            _state.update { it.copy(status = AdminStatus.fromMap(result)) }
        }
        if (canReadBackups) section {
            val result = CborMaps.asMap(client.request(ProtocolConstants.OpIds.BACKUPS_LIST)) ?: emptyMap()
            val rows = CborMaps.maps(result, "backups").map { AdminBackup.fromMap(it) }
            _state.update { it.copy(backups = rows) }
        }
        return firstError
    }

    private fun mutate(successMessage: String?, block: suspend () -> String?) {
        scope.launch {
            _state.update { it.copy(loading = true, error = null) }
            try {
                val custom = block()
                val loadError = loadAll()
                _state.update {
                    it.copy(
                        loading = false,
                        message = custom ?: successMessage,
                        error = loadError
                    )
                }
            } catch (error: OcRpcException) {
                _state.update {
                    it.copy(
                        loading = false,
                        error = error.message ?: "操作失败（${error.statusCode}）"
                    )
                }
            } catch (error: OcException) {
                _state.update { it.copy(loading = false, error = error.message ?: "操作失败") }
            } catch (error: Exception) {
                _state.update { it.copy(loading = false, error = error.message ?: "操作失败") }
            }
        }
    }

    private fun optional(vararg pairs: Pair<String, Any?>): Map<String, Any?> {
        val result = LinkedHashMap<String, Any?>()
        for ((key, value) in pairs) {
            if (value != null) result[key] = value
        }
        return result
    }

    // ------------------------------------------------------------- 用户

    fun createUser(name: String, displayName: String, password: String, role: String) = mutate("用户已创建") {
        client.request(
            ProtocolConstants.OpIds.ADMIN_USERS_CREATE,
            optional(
                "name" to name.trim(),
                "displayName" to displayName.trim().ifEmpty { null },
                "password" to password.ifEmpty { null },
                "role" to role
            )
        )
        null
    }

    fun updateUser(id: String, displayName: String, role: String, disabled: Boolean) = mutate("用户已更新") {
        client.request(
            ProtocolConstants.OpIds.ADMIN_USERS_UPDATE,
            mapOf("id" to id, "displayName" to displayName.trim(), "role" to role, "disabled" to disabled)
        )
        null
    }

    fun deleteUser(id: String) = mutate("用户已删除") {
        client.request(ProtocolConstants.OpIds.ADMIN_USERS_DELETE, mapOf("id" to id))
        null
    }

    fun resetPassword(id: String, newPassword: String) = mutate("密码已重置，该用户全部会话已下线") {
        client.request(
            ProtocolConstants.OpIds.ADMIN_USERS_SET_PASSWORD,
            mapOf("id" to id, "newPassword" to newPassword)
        )
        null
    }

    // ------------------------------------------------------------- 角色

    fun createRole(key: String, name: String, description: String, permissions: List<String>) =
        mutate("角色已创建") {
            client.request(
                ProtocolConstants.OpIds.ADMIN_ROLES_CREATE,
                optional(
                    "key" to key.trim(),
                    "name" to name.trim().ifEmpty { key.trim() },
                    "description" to description.trim().ifEmpty { null },
                    "permissions" to permissions
                )
            )
            null
        }

    fun updateRole(key: String, name: String, description: String, permissions: List<String>) =
        mutate("角色已更新") {
            client.request(
                ProtocolConstants.OpIds.ADMIN_ROLES_UPDATE,
                mapOf(
                    "key" to key,
                    "name" to name.trim(),
                    "description" to description.trim(),
                    "permissions" to permissions
                )
            )
            null
        }

    fun deleteRole(key: String) = mutate("角色已删除") {
        client.request(ProtocolConstants.OpIds.ADMIN_ROLES_DELETE, mapOf("key" to key))
        null
    }

    // ------------------------------------------------------------- 权限标识

    fun createPermission(code: String, name: String, description: String, group: String) =
        mutate("权限标识已创建") {
            client.request(
                ProtocolConstants.OpIds.ADMIN_PERMISSIONS_CREATE,
                optional(
                    "code" to code.trim(),
                    "name" to name.trim().ifEmpty { code.trim() },
                    "description" to description.trim().ifEmpty { null },
                    "group" to group.trim().ifEmpty { null }
                )
            )
            null
        }

    fun updatePermission(code: String, name: String, description: String, group: String) =
        mutate("权限标识已更新") {
            client.request(
                ProtocolConstants.OpIds.ADMIN_PERMISSIONS_UPDATE,
                mapOf(
                    "code" to code,
                    "name" to name.trim(),
                    "description" to description.trim(),
                    "group" to group.trim()
                )
            )
            null
        }

    fun deletePermission(code: String) = mutate("权限标识已删除") {
        client.request(ProtocolConstants.OpIds.ADMIN_PERMISSIONS_DELETE, mapOf("code" to code))
        null
    }

    // ------------------------------------------------------------- 会话 / 设备

    fun revokeSession(id: String) = mutate("会话已吊销") {
        client.request(ProtocolConstants.OpIds.ADMIN_SESSIONS_REVOKE, mapOf("id" to id))
        null
    }

    fun revokeDevice(id: String) = mutate("设备已吊销") {
        client.request(ProtocolConstants.OpIds.ADMIN_DEVICES_REVOKE, mapOf("id" to id))
        null
    }

    // ------------------------------------------------------------- 邀请码

    fun createInvite(role: String, ttlHours: Int) = mutate("邀请码已生成") {
        val result = CborMaps.asMap(
            client.request(
                ProtocolConstants.OpIds.ADMIN_INVITES_CREATE,
                mapOf("role" to role, "ttlHours" to ttlHours.toLong())
            )
        )
        val token = result?.let { CborMaps.getString(it, "token") } ?: ""
        _state.update { it.copy(lastInviteToken = token.ifEmpty { null }) }
        null
    }

    fun revokeInvite(id: String) = mutate("邀请码已撤销") {
        client.request(ProtocolConstants.OpIds.ADMIN_INVITES_REVOKE, mapOf("id" to id))
        null
    }

    // ------------------------------------------------------------- 备份与维护

    fun createBackup(label: String = "manual") = mutate("已创建备份") {
        client.request(ProtocolConstants.OpIds.BACKUPS_CREATE, mapOf("label" to label))
        null
    }

    fun deleteBackup(id: String) = mutate("备份已删除") {
        client.request(ProtocolConstants.OpIds.BACKUPS_DELETE, mapOf("id" to id))
        null
    }

    fun restoreBackup(id: String) = mutate("已还原备份，请重新打开工程") {
        client.request(ProtocolConstants.OpIds.BACKUPS_RESTORE, mapOf("id" to id))
        null
    }

    fun maintenanceReport(projectId: String?) = mutate(null) {
        val payload = if (projectId.isNullOrEmpty()) emptyMap() else mapOf("projectId" to projectId)
        val result = client.request(ProtocolConstants.OpIds.MAINTENANCE_REPORT, payload)
        val text = toPrettyJson(result)
        _state.update { it.copy(maintenanceText = text) }
        null
    }

    fun maintenanceRepair(projectId: String, safeOnly: Boolean) = mutate("修复完成") {
        val result = client.request(
            ProtocolConstants.OpIds.MAINTENANCE_REPAIR,
            mapOf("projectId" to projectId, "safeOnly" to safeOnly)
        )
        val text = toPrettyJson(result)
        _state.update { it.copy(maintenanceText = text) }
        null
    }

    private fun toPrettyJson(value: Any?): String =
        runCatching { prettyJson.encodeToString(JsonElement.serializer(), CborJson.toJson(value)) }
            .getOrElse { value.toString() }
}
