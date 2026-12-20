import { describe, expect, it } from 'vitest'
import {
  hasAnyAdminPermission,
  hasPermission,
  parseAdminRole,
  parseAdminStatus,
  parseAdminUser,
  parseInviteInfo,
  parseSessionInfo
} from './admin'
import type { AuthIdentity } from './repository'

const admin: AuthIdentity = {
  userId: 'usr_1',
  username: 'root',
  displayName: 'Root',
  role: 'server_admin',
  permissions: ['server.users.read', 'server.status.read']
}

describe('管理员权限判断', () => {
  it('只有真实权限标识才放行，没有任何虚拟特权角色', () => {
    expect(hasPermission(admin, 'server.users.read')).toBe(true)
    expect(hasPermission(admin, 'server.users.delete')).toBe(false)
    expect(hasPermission(null, 'server.users.read')).toBe(false)
    expect(hasAnyAdminPermission(admin)).toBe(true)
    expect(hasAnyAdminPermission({ ...admin, role: 'member', permissions: [] })).toBe(false)
    expect(hasAnyAdminPermission({ ...admin, role: 'local_owner', permissions: [] })).toBe(false)
    expect(hasAnyAdminPermission(null)).toBe(false)
  })
})

describe('admin 响应映射', () => {
  it('解析用户对象', () => {
    expect(
      parseAdminUser({
        id: 'usr_1',
        name: 'alice',
        displayName: 'Alice',
        role: 'member',
        disabled: true,
        passwordSet: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z'
      })
    ).toMatchObject({ id: 'usr_1', name: 'alice', role: 'member', disabled: true, passwordSet: false })
  })

  it('解析角色与空权限数组', () => {
    const role = parseAdminRole({
      key: 'member',
      name: '成员',
      description: '',
      permissions: [],
      builtin: true,
      userCount: 3,
      createdAt: 't1',
      updatedAt: 't2'
    })
    expect(role.permissions).toEqual([])
    expect(role.userCount).toBe(3)
    expect(role.builtin).toBe(true)
  })

  it('解析会话与邀请码的 active 状态', () => {
    const session = parseSessionInfo({
      id: 'tok_1',
      userId: 'usr_1',
      userName: 'alice',
      kind: 'session',
      label: 'web',
      deviceId: 'dev_1',
      createdAt: 't1',
      lastUsedAt: null,
      expiresAt: '2099-01-01T00:00:00.000Z',
      revokedAt: null,
      active: true
    })
    expect(session.active).toBe(true)
    expect(session.lastUsedAt).toBeNull()

    const invite = parseInviteInfo({ id: 'inv_1', role: 'member', active: false })
    expect(invite.active).toBe(false)
    expect(invite.revokedAt).toBeNull()
  })

  it('解析服务器状态', () => {
    expect(
      parseAdminStatus({
        version: '0.3.0',
        apiVersion: 2,
        uptime: 12,
        dataDir: '/data',
        schemaVersion: 5,
        databaseSize: 4096,
        userCount: 1
      })
    ).toMatchObject({ version: '0.3.0', schemaVersion: 5, userCount: 1 })
  })
})
