import type { MaintenanceRepairResult, MaintenanceReportResult } from '@oceditor/core'
import type { AuthIdentity } from './repository'

export interface AdminUser {
  id: string
  name: string
  displayName: string
  role: string
  disabled: boolean
  passwordSet: boolean
  createdAt: string
  updatedAt: string
}

export interface AdminRole {
  key: string
  name: string
  description: string
  permissions: string[]
  builtin: boolean
  userCount: number
  createdAt: string
  updatedAt: string
}

export interface PermissionDef {
  code: string
  name: string
  description: string
  group: string
  builtin: boolean
  createdAt: string
  updatedAt: string
}

export interface SessionInfo {
  id: string
  userId: string
  userName: string
  kind: string
  label: string
  deviceId: string
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string | null
  revokedAt: string | null
  active: boolean
}

export interface DeviceInfo {
  id: string
  userId: string
  userName: string
  name: string
  platform: string
  clientName: string
  clientVersion: string
  createdAt: string
  lastUsedAt: string
  revokedAt: string | null
}

export interface InviteInfo {
  id: string
  role: string
  createdAt: string
  expiresAt: string | null
  revokedAt: string | null
  active: boolean
}

export interface AdminStatus {
  version: string
  apiVersion: number
  uptime: number
  dataDir: string
  schemaVersion: number
  databaseSize: number
  userCount: number
}

export interface AdminApi {
  status(): Promise<AdminStatus>
  listUsers(): Promise<AdminUser[]>
  createUser(input: {
    name: string
    displayName?: string
    password?: string
    role: string
  }): Promise<AdminUser>
  updateUser(input: {
    id: string
    displayName?: string
    role?: string
    disabled?: boolean
  }): Promise<AdminUser>
  deleteUser(id: string): Promise<void>
  setPassword(id: string, newPassword: string): Promise<void>
  listRoles(): Promise<AdminRole[]>
  createRole(input: {
    key: string
    name: string
    description?: string
    permissions: string[]
  }): Promise<AdminRole>
  updateRole(input: {
    key: string
    name?: string
    description?: string
    permissions?: string[]
  }): Promise<AdminRole>
  deleteRole(key: string): Promise<void>
  listPermissions(): Promise<PermissionDef[]>
  createPermission(input: {
    code: string
    name: string
    description?: string
    group?: string
  }): Promise<PermissionDef>
  updatePermission(input: {
    code: string
    name?: string
    description?: string
    group?: string
  }): Promise<PermissionDef>
  deletePermission(code: string): Promise<void>
  listSessions(): Promise<SessionInfo[]>
  revokeSession(id: string): Promise<void>
  listDevices(): Promise<DeviceInfo[]>
  revokeDevice(id: string): Promise<void>
  listInvites(): Promise<InviteInfo[]>
  createInvite(input: { role: string; ttlHours?: number }): Promise<{ invite: InviteInfo; token: string }>
  revokeInvite(id: string): Promise<void>
  maintenanceReport(projectId?: string): Promise<MaintenanceReportResult>
  maintenanceRepair(projectId: string, safeOnly: boolean): Promise<MaintenanceRepairResult>
}

/** 权限分组的中文标题兜底；权限项本身以服务端 catalog 为准。 */
export const ADMIN_PERMISSION_GROUPS: Record<string, string> = {
  users: '用户',
  roles: '角色',
  permissions: '权限标识',
  sessions: '会话与设备',
  invites: '邀请码',
  operations: '运维',
  server: '其他'
}

export function hasPermission(identity: AuthIdentity | null | undefined, code: string): boolean {
  return Boolean(identity?.permissions.includes(code))
}

/** 拥有任一 server.* 权限即视为可进入管理后台（不存在 local_owner 等虚拟角色）。 */
export function hasAnyAdminPermission(identity: AuthIdentity | null | undefined): boolean {
  return Boolean(identity?.permissions.some((item) => item.startsWith('server.')))
}

// ------------------------------------------------------------- 响应映射

type Raw = Record<string, unknown>

function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {}
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asOptionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function asBool(value: unknown): boolean {
  return value === true
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export function parseAdminUser(value: unknown): AdminUser {
  const raw = asRecord(value)
  return {
    id: asString(raw.id),
    name: asString(raw.name),
    displayName: asString(raw.displayName),
    role: asString(raw.role, 'member'),
    disabled: asBool(raw.disabled),
    passwordSet: asBool(raw.passwordSet),
    createdAt: asString(raw.createdAt),
    updatedAt: asString(raw.updatedAt)
  }
}

export function parseAdminRole(value: unknown): AdminRole {
  const raw = asRecord(value)
  return {
    key: asString(raw.key),
    name: asString(raw.name),
    description: asString(raw.description),
    permissions: asStringArray(raw.permissions),
    builtin: asBool(raw.builtin),
    userCount: asNumber(raw.userCount),
    createdAt: asString(raw.createdAt),
    updatedAt: asString(raw.updatedAt)
  }
}

export function parsePermissionDef(value: unknown): PermissionDef {
  const raw = asRecord(value)
  return {
    code: asString(raw.code),
    name: asString(raw.name),
    description: asString(raw.description),
    group: asString(raw.group, 'server'),
    builtin: asBool(raw.builtin),
    createdAt: asString(raw.createdAt),
    updatedAt: asString(raw.updatedAt)
  }
}

export function parseSessionInfo(value: unknown): SessionInfo {
  const raw = asRecord(value)
  return {
    id: asString(raw.id),
    userId: asString(raw.userId),
    userName: asString(raw.userName),
    kind: asString(raw.kind),
    label: asString(raw.label),
    deviceId: asString(raw.deviceId),
    createdAt: asString(raw.createdAt),
    lastUsedAt: asOptionalString(raw.lastUsedAt),
    expiresAt: asOptionalString(raw.expiresAt),
    revokedAt: asOptionalString(raw.revokedAt),
    active: asBool(raw.active)
  }
}

export function parseDeviceInfo(value: unknown): DeviceInfo {
  const raw = asRecord(value)
  return {
    id: asString(raw.id),
    userId: asString(raw.userId),
    userName: asString(raw.userName),
    name: asString(raw.name),
    platform: asString(raw.platform),
    clientName: asString(raw.clientName),
    clientVersion: asString(raw.clientVersion),
    createdAt: asString(raw.createdAt),
    lastUsedAt: asString(raw.lastUsedAt),
    revokedAt: asOptionalString(raw.revokedAt)
  }
}

export function parseInviteInfo(value: unknown): InviteInfo {
  const raw = asRecord(value)
  return {
    id: asString(raw.id),
    role: asString(raw.role),
    createdAt: asString(raw.createdAt),
    expiresAt: asOptionalString(raw.expiresAt),
    revokedAt: asOptionalString(raw.revokedAt),
    active: asBool(raw.active)
  }
}

export function parseAdminStatus(value: unknown): AdminStatus {
  const raw = asRecord(value)
  return {
    version: asString(raw.version),
    apiVersion: asNumber(raw.apiVersion),
    uptime: asNumber(raw.uptime),
    dataDir: asString(raw.dataDir),
    schemaVersion: asNumber(raw.schemaVersion),
    databaseSize: asNumber(raw.databaseSize),
    userCount: asNumber(raw.userCount)
  }
}
