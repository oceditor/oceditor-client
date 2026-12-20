package dev.oceditor.android.ui

import dev.oceditor.android.net.OcIdentity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdminModelsTest {
    private val allPermissions = listOf(
        "server.users.read", "server.users.create", "server.users.update", "server.users.delete",
        "server.users.password", "server.roles.read", "server.roles.create", "server.roles.update",
        "server.roles.delete", "server.permissions.read", "server.permissions.create",
        "server.permissions.update", "server.permissions.delete", "server.sessions.read",
        "server.sessions.revoke", "server.devices.read", "server.devices.revoke",
        "server.invites.read", "server.invites.create", "server.invites.revoke",
        "server.status.read", "server.backups.read", "server.backups.write",
        "server.backups.restore", "server.maintenance.run"
    )

    private fun identity(role: String, permissions: List<String>) =
        OcIdentity("usr_1", "alice", "Alice", role, permissions)

    @Test
    fun `no identity or empty permissions cannot access any admin capability`() {
        val none = AdminPermissions(null)
        assertFalse(none.canAnyAdmin)
        assertFalse(none.canViewUsers)
        assertFalse(none.canViewStatus)
        assertFalse(none.canReadBackups)
        assertFalse(none.canMaintenance)

        val member = AdminPermissions(identity("member", emptyList()))
        assertFalse(member.canAnyAdmin)
        assertFalse(member.canViewUsers)
        assertFalse(member.canViewInvites)

        // 即使角色字符串写成 local_owner，没有 server.* 权限也不能进入管理后台
        val fakeOwner = AdminPermissions(identity("local_owner", emptyList()))
        assertFalse(fakeOwner.canAnyAdmin)
        assertFalse(fakeOwner.canViewUsers)
    }

    @Test
    fun `project admin gets status backups and invites only`() {
        val projectAdmin = AdminPermissions(
            identity(
                "project_admin",
                listOf(
                    "server.status.read", "server.backups.read",
                    "server.invites.read", "server.invites.create", "server.invites.revoke"
                )
            )
        )
        assertTrue(projectAdmin.canAnyAdmin)
        assertTrue(projectAdmin.canViewStatus)
        assertTrue(projectAdmin.canReadBackups)
        assertFalse(projectAdmin.canWriteBackups)
        assertFalse(projectAdmin.canRestoreBackups)
        assertTrue(projectAdmin.canViewInvites)
        assertTrue(projectAdmin.canCreateInvite)
        assertTrue(projectAdmin.canRevokeInvite)
        assertFalse(projectAdmin.canViewUsers)
        assertFalse(projectAdmin.canViewRoles)
        assertFalse(projectAdmin.canMaintenance)
        assertFalse(projectAdmin.canRevokeSessions)
    }

    @Test
    fun `server admin with all builtin permissions gets every capability`() {
        val admin = AdminPermissions(identity("server_admin", allPermissions))
        assertTrue(admin.canAnyAdmin)
        assertTrue(admin.canViewUsers && admin.canCreateUser && admin.canUpdateUser && admin.canDeleteUser && admin.canResetPassword)
        assertTrue(admin.canViewRoles && admin.canCreateRole && admin.canUpdateRole && admin.canDeleteRole)
        assertTrue(admin.canViewPermissions && admin.canCreatePermission && admin.canUpdatePermission && admin.canDeletePermission)
        assertTrue(admin.canViewSessions && admin.canRevokeSessions && admin.canViewDevices && admin.canRevokeDevices)
        assertTrue(admin.canViewInvites && admin.canCreateInvite && admin.canRevokeInvite)
        assertTrue(admin.canViewStatus && admin.canReadBackups && admin.canWriteBackups && admin.canRestoreBackups && admin.canMaintenance)
        assertEquals(25, allPermissions.size)
    }

    @Test
    fun `admin models parse server response maps`() {
        val user = AdminUser.fromMap(
            mapOf(
                "id" to "usr_1",
                "name" to "alice",
                "displayName" to "Alice",
                "role" to "member",
                "disabled" to true,
                "passwordSet" to false
            )
        )
        assertEquals("alice", user.name)
        assertEquals("member", user.role)
        assertTrue(user.disabled)
        assertFalse(user.passwordSet)
        assertTrue(user.flags.contains("已禁用"))
        assertTrue(user.flags.contains("未设密码"))

        val role = AdminRole.fromMap(
            mapOf(
                "key" to "member",
                "name" to "成员",
                "permissions" to emptyList<Any?>(),
                "builtin" to true,
                "userCount" to 3L
            )
        )
        assertEquals("member", role.key)
        assertTrue(role.permissions.isEmpty())
        assertTrue(role.builtin)
        assertEquals(3L, role.userCount)

        val session = AdminSession.fromMap(
            mapOf(
                "id" to "tok_1",
                "userId" to "usr_1",
                "userName" to "alice",
                "kind" to "pat",
                "label" to "ci",
                "deviceId" to "dev_1",
                "createdAt" to "2026-01-01T00:00:00.000Z",
                "lastUsedAt" to null,
                "expiresAt" to "2099-01-01T00:00:00.000Z",
                "revokedAt" to null,
                "active" to true
            )
        )
        assertEquals("API 密钥", session.kindText)
        assertEquals("有效", session.statusText)
        assertTrue(session.active)

        val invite = AdminInvite.fromMap(mapOf("id" to "inv_1", "role" to "member", "active" to false))
        assertEquals("已失效", invite.statusText)

        val status = AdminStatus.fromMap(
            mapOf(
                "version" to "0.3.0",
                "apiVersion" to 2L,
                "uptime" to 10L,
                "dataDir" to "/data",
                "schemaVersion" to 5L,
                "databaseSize" to 4096L,
                "userCount" to 1L
            )
        )
        assertEquals("0.3.0", status.version)
        assertEquals(5L, status.schemaVersion)
        assertEquals(1L, status.userCount)
    }
}
