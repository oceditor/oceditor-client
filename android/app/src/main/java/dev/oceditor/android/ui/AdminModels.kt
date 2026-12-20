package dev.oceditor.android.ui

import dev.oceditor.android.net.OcIdentity
import dev.oceditor.android.protocol.CborMaps

/** 管理权限判定（纯逻辑，便于单测）：只认登录返回的 permissions，不存在任何虚拟角色或回环特权。 */
class AdminPermissions(private val identity: OcIdentity?) {
    fun has(code: String): Boolean = identity?.hasPermission(code) ?: false

    val canAnyAdmin: Boolean
        get() = identity?.permissions?.any { it.startsWith("server.") } ?: false

    val canViewUsers: Boolean get() = has("server.users.read")
    val canCreateUser: Boolean get() = has("server.users.create")
    val canUpdateUser: Boolean get() = has("server.users.update")
    val canDeleteUser: Boolean get() = has("server.users.delete")
    val canResetPassword: Boolean get() = has("server.users.password")
    val canViewRoles: Boolean get() = has("server.roles.read")
    val canCreateRole: Boolean get() = has("server.roles.create")
    val canUpdateRole: Boolean get() = has("server.roles.update")
    val canDeleteRole: Boolean get() = has("server.roles.delete")
    val canViewPermissions: Boolean get() = has("server.permissions.read")
    val canCreatePermission: Boolean get() = has("server.permissions.create")
    val canUpdatePermission: Boolean get() = has("server.permissions.update")
    val canDeletePermission: Boolean get() = has("server.permissions.delete")
    val canViewSessions: Boolean get() = has("server.sessions.read")
    val canRevokeSessions: Boolean get() = has("server.sessions.revoke")
    val canViewDevices: Boolean get() = has("server.devices.read")
    val canRevokeDevices: Boolean get() = has("server.devices.revoke")
    val canViewInvites: Boolean get() = has("server.invites.read")
    val canCreateInvite: Boolean get() = has("server.invites.create")
    val canRevokeInvite: Boolean get() = has("server.invites.revoke")
    val canViewStatus: Boolean get() = has("server.status.read")
    val canReadBackups: Boolean get() = has("server.backups.read")
    val canWriteBackups: Boolean get() = has("server.backups.write")
    val canRestoreBackups: Boolean get() = has("server.backups.restore")
    val canMaintenance: Boolean get() = has("server.maintenance.run")
}

/** 服务器管理页数据模型（字段来自 admin.* / backups.* 响应）。 */

private fun str(map: Map<String, Any?>, key: String): String = CborMaps.getString(map, key) ?: ""

private fun strOrNull(map: Map<String, Any?>, key: String): String? =
    CborMaps.getString(map, key)?.takeIf { it.isNotEmpty() }

data class AdminUser(
    val id: String,
    val name: String,
    val displayName: String,
    val role: String,
    val disabled: Boolean,
    val passwordSet: Boolean,
    val createdAt: String,
    val updatedAt: String
) {
    val flags: String
        get() = listOfNotNull(
            if (disabled) "已禁用" else "启用",
            if (passwordSet) "已设密码" else "未设密码"
        ).joinToString(" · ")

    companion object {
        fun fromMap(map: Map<String, Any?>) = AdminUser(
            id = str(map, "id"),
            name = str(map, "name"),
            displayName = str(map, "displayName"),
            role = str(map, "role"),
            disabled = CborMaps.getBool(map, "disabled") ?: false,
            passwordSet = CborMaps.getBool(map, "passwordSet") ?: false,
            createdAt = str(map, "createdAt"),
            updatedAt = str(map, "updatedAt")
        )
    }
}

data class AdminRole(
    val key: String,
    val name: String,
    val description: String,
    val permissions: List<String>,
    val builtin: Boolean,
    val userCount: Long,
    val createdAt: String,
    val updatedAt: String
) {
    companion object {
        fun fromMap(map: Map<String, Any?>) = AdminRole(
            key = str(map, "key"),
            name = str(map, "name"),
            description = str(map, "description"),
            permissions = CborMaps.getStrings(map, "permissions"),
            builtin = CborMaps.getBool(map, "builtin") ?: false,
            userCount = CborMaps.getLong(map, "userCount") ?: 0L,
            createdAt = str(map, "createdAt"),
            updatedAt = str(map, "updatedAt")
        )
    }
}

data class PermissionDef(
    val code: String,
    val name: String,
    val description: String,
    val group: String,
    val builtin: Boolean,
    val createdAt: String,
    val updatedAt: String
) {
    companion object {
        fun fromMap(map: Map<String, Any?>) = PermissionDef(
            code = str(map, "code"),
            name = str(map, "name"),
            description = str(map, "description"),
            group = str(map, "group"),
            builtin = CborMaps.getBool(map, "builtin") ?: false,
            createdAt = str(map, "createdAt"),
            updatedAt = str(map, "updatedAt")
        )
    }
}

data class AdminSession(
    val id: String,
    val userId: String,
    val userName: String,
    val kind: String,
    val label: String,
    val deviceId: String,
    val createdAt: String,
    val lastUsedAt: String?,
    val expiresAt: String?,
    val revokedAt: String?,
    val active: Boolean
) {
    val kindText: String get() = if (kind == "pat") "API 密钥" else "会话"
    val statusText: String get() = if (active) "有效" else "已失效"

    companion object {
        fun fromMap(map: Map<String, Any?>) = AdminSession(
            id = str(map, "id"),
            userId = str(map, "userId"),
            userName = str(map, "userName"),
            kind = str(map, "kind"),
            label = str(map, "label"),
            deviceId = str(map, "deviceId"),
            createdAt = str(map, "createdAt"),
            lastUsedAt = strOrNull(map, "lastUsedAt"),
            expiresAt = strOrNull(map, "expiresAt"),
            revokedAt = strOrNull(map, "revokedAt"),
            active = CborMaps.getBool(map, "active") ?: false
        )
    }
}

data class AdminDevice(
    val id: String,
    val userId: String,
    val userName: String,
    val name: String,
    val platform: String,
    val clientName: String,
    val clientVersion: String,
    val createdAt: String,
    val lastUsedAt: String,
    val revokedAt: String?
) {
    val revoked: Boolean get() = !revokedAt.isNullOrEmpty()
    val statusText: String get() = if (revoked) "已吊销" else "有效"

    companion object {
        fun fromMap(map: Map<String, Any?>) = AdminDevice(
            id = str(map, "id"),
            userId = str(map, "userId"),
            userName = str(map, "userName"),
            name = str(map, "name"),
            platform = str(map, "platform"),
            clientName = str(map, "clientName"),
            clientVersion = str(map, "clientVersion"),
            createdAt = str(map, "createdAt"),
            lastUsedAt = str(map, "lastUsedAt"),
            revokedAt = strOrNull(map, "revokedAt")
        )
    }
}

data class AdminInvite(
    val id: String,
    val role: String,
    val createdAt: String,
    val expiresAt: String?,
    val revokedAt: String?,
    val active: Boolean
) {
    val statusText: String get() = if (active) "有效" else "已失效"

    companion object {
        fun fromMap(map: Map<String, Any?>) = AdminInvite(
            id = str(map, "id"),
            role = str(map, "role"),
            createdAt = str(map, "createdAt"),
            expiresAt = strOrNull(map, "expiresAt"),
            revokedAt = strOrNull(map, "revokedAt"),
            active = CborMaps.getBool(map, "active") ?: false
        )
    }
}

data class AdminStatus(
    val version: String,
    val apiVersion: Long,
    val uptime: Long,
    val dataDir: String,
    val schemaVersion: Long,
    val databaseSize: Long,
    val userCount: Long
) {
    companion object {
        fun fromMap(map: Map<String, Any?>) = AdminStatus(
            version = str(map, "version"),
            apiVersion = CborMaps.getLong(map, "apiVersion") ?: 0L,
            uptime = CborMaps.getLong(map, "uptime") ?: 0L,
            dataDir = str(map, "dataDir"),
            schemaVersion = CborMaps.getLong(map, "schemaVersion") ?: 0L,
            databaseSize = CborMaps.getLong(map, "databaseSize") ?: 0L,
            userCount = CborMaps.getLong(map, "userCount") ?: 0L
        )
    }
}

data class AdminBackup(
    val id: String,
    val label: String,
    val createdAt: String,
    val databaseSize: Long,
    val assetCount: Long
) {
    companion object {
        fun fromMap(map: Map<String, Any?>) = AdminBackup(
            id = str(map, "id"),
            label = str(map, "label"),
            createdAt = str(map, "createdAt"),
            databaseSize = CborMaps.getLong(map, "databaseSize") ?: 0L,
            assetCount = CborMaps.getLong(map, "assetCount") ?: 0L
        )
    }
}
