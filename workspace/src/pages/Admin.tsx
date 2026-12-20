import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { MaintenanceRepairResult, MaintenanceReportResult } from '@oceditor/core'
import { useAppStore } from '../app/store'
import { errorMessage, type BackupList } from '../data/repository'
import {
  ADMIN_PERMISSION_GROUPS,
  hasAnyAdminPermission,
  hasPermission,
  type AdminRole,
  type AdminStatus,
  type AdminUser,
  type DeviceInfo,
  type InviteInfo,
  type PermissionDef,
  type SessionInfo
} from '../data/admin'
import { formatBytes } from '../lib/format'
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  Icon,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  cn
} from '../components/ui'

type TabId = 'ops' | 'users' | 'roles' | 'permissions' | 'sessions' | 'invites'

function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`
  return `${minutes} 分钟`
}

function groupLabel(group: string): string {
  return ADMIN_PERMISSION_GROUPS[group] ?? group
}

function reportText(result: MaintenanceReportResult | MaintenanceRepairResult): string {
  return JSON.stringify(result, null, 2)
}

export function AdminPage() {
  const repo = useAppStore((state) => state.repo)
  const serverInfo = useAppStore((state) => state.serverInfo)
  const toast = useAppStore((state) => state.toast)
  const projects = useAppStore((state) => state.projects)
  const refreshProjects = useAppStore((state) => state.refreshProjects)
  const admin = repo.admin
  const identity = serverInfo?.identity ?? null

  const tabs = useMemo(() => {
    const result: Array<{ id: TabId; label: string }> = []
    if (
      hasPermission(identity, 'server.status.read') ||
      hasPermission(identity, 'server.backups.read') ||
      hasPermission(identity, 'server.maintenance.run')
    ) {
      result.push({ id: 'ops', label: '运维/概览' })
    }
    if (hasPermission(identity, 'server.users.read')) result.push({ id: 'users', label: '用户' })
    if (hasPermission(identity, 'server.roles.read')) result.push({ id: 'roles', label: '角色' })
    if (hasPermission(identity, 'server.permissions.read')) {
      result.push({ id: 'permissions', label: '权限' })
    }
    if (
      hasPermission(identity, 'server.sessions.read') ||
      hasPermission(identity, 'server.devices.read')
    ) {
      result.push({ id: 'sessions', label: '会话与设备' })
    }
    if (hasPermission(identity, 'server.invites.read')) result.push({ id: 'invites', label: '邀请码' })
    return result
  }, [identity])

  const [tab, setTab] = useState<TabId | null>(tabs[0]?.id ?? null)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const [status, setStatus] = useState<AdminStatus | null>(null)
  const [backups, setBackups] = useState<BackupList | null>(null)
  const [maintenanceResult, setMaintenanceResult] = useState<string | null>(null)
  const [maintenanceProject, setMaintenanceProject] = useState('')

  const [users, setUsers] = useState<AdminUser[]>([])
  const [roles, setRoles] = useState<AdminRole[]>([])
  const [permissions, setPermissions] = useState<PermissionDef[]>([])
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [devices, setDevices] = useState<DeviceInfo[]>([])
  const [invites, setInvites] = useState<InviteInfo[]>([])
  const [loadedTab, setLoadedTab] = useState<TabId | null>(null)

  // 用户弹窗
  const [userModal, setUserModal] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    id: string
    name: string
    displayName: string
    role: string
    disabled: boolean
    password: string
  }>({ open: false, mode: 'create', id: '', name: '', displayName: '', role: 'member', disabled: false, password: '' })
  // 重置密码弹窗
  const [passwordModal, setPasswordModal] = useState<{ open: boolean; user: AdminUser | null; password: string }>({
    open: false,
    user: null,
    password: ''
  })
  // 角色弹窗
  const [roleModal, setRoleModal] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    key: string
    name: string
    description: string
    permissions: string[]
  }>({ open: false, mode: 'create', key: '', name: '', description: '', permissions: [] })
  // 权限弹窗
  const [permModal, setPermModal] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    code: string
    name: string
    description: string
    group: string
  }>({ open: false, mode: 'create', code: '', name: '', description: '', group: 'server' })
  // 邀请码弹窗
  const [inviteModal, setInviteModal] = useState<{ open: boolean; role: string; ttlHours: string }>({
    open: false,
    role: 'member',
    ttlHours: '168'
  })
  const [inviteToken, setInviteToken] = useState<{ token: string; role: string; expiresAt: string | null } | null>(null)

  useEffect(() => {
    if (!tabs.some((item) => item.id === tab)) {
      setTab(tabs[0]?.id ?? null)
    }
  }, [tabs, tab])

  const loadRolesQuietly = useCallback(async () => {
    if (!admin) return
    try {
      setRoles(await admin.listRoles())
    } catch {
      // 缺少 server.roles.read 时静默忽略，仅影响角色名称展示
    }
  }, [admin])

  const loadPermissionsQuietly = useCallback(async () => {
    if (!admin) return
    try {
      setPermissions(await admin.listPermissions())
    } catch {
      // 缺少 server.permissions.read 时静默忽略
    }
  }, [admin])

  const loadTab = useCallback(
    async (target: TabId) => {
      if (!admin) return
      setRefreshing(true)
      try {
        if (target === 'ops') {
          const nextStatus = hasPermission(identity, 'server.status.read') ? await admin.status() : null
          setStatus(nextStatus)
          const nextBackups = hasPermission(identity, 'server.backups.read')
            ? await repo.listBackups()
            : null
          setBackups(nextBackups)
          if (hasPermission(identity, 'server.maintenance.run') && projects.length === 0) {
            void refreshProjects()
          }
        } else if (target === 'users') {
          setUsers(await admin.listUsers())
          await loadRolesQuietly()
        } else if (target === 'roles') {
          setRoles(await admin.listRoles())
          await loadPermissionsQuietly()
        } else if (target === 'permissions') {
          setPermissions(await admin.listPermissions())
        } else if (target === 'sessions') {
          if (hasPermission(identity, 'server.sessions.read')) setSessions(await admin.listSessions())
          if (hasPermission(identity, 'server.devices.read')) setDevices(await admin.listDevices())
        } else if (target === 'invites') {
          setInvites(await admin.listInvites())
          await loadRolesQuietly()
        }
        setLoadedTab(target)
      } catch (error) {
        toast(errorMessage(error), 'error')
      } finally {
        setRefreshing(false)
      }
    },
    [
      admin,
      identity,
      projects.length,
      refreshProjects,
      repo,
      toast,
      loadPermissionsQuietly,
      loadRolesQuietly
    ]
  )

  useEffect(() => {
    if (tab) void loadTab(tab)
    // 仅在切换 Tab 时加载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  async function withAction(key: string, action: () => Promise<void>, successMessage?: string) {
    setBusy(key)
    try {
      await action()
      if (successMessage) toast(successMessage, 'success')
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setBusy(null)
    }
  }

  if (!admin || !identity || !hasAnyAdminPermission(identity)) {
    return (
      <div className="min-h-screen bg-bg text-ink">
        <div className="mx-auto w-full max-w-3xl px-4 py-8 lg:py-10">
          <Link
            to="/"
            className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-ink"
          >
            <Icon name="arrowLeft" size={16} />
            返回欢迎页
          </Link>
          <PageHeader title="服务器管理" description="管理用户、角色、权限标识、会话与服务器运维。" />
          <EmptyState
            title="无权访问服务器管理"
            description="当前账号没有任何服务器管理权限；请使用管理员账号登录，或联系管理员为你的角色授予权限标识。"
          />
        </div>
      </div>
    )
  }

  const roleOptions = roles.length > 0 ? roles : [{ key: 'member', name: '成员' } as AdminRole]
  const roleLabel = (key: string) => {
    const found = roles.find((role) => role.key === key)
    return found ? `${found.name}（${key}）` : key
  }

  // ------------------------------------------------------------- 用户操作

  function openCreateUser() {
    setUserModal({
      open: true,
      mode: 'create',
      id: '',
      name: '',
      displayName: '',
      role: roleOptions[0]?.key ?? 'member',
      disabled: false,
      password: ''
    })
  }

  function openEditUser(user: AdminUser) {
    setUserModal({
      open: true,
      mode: 'edit',
      id: user.id,
      name: user.name,
      displayName: user.displayName,
      role: user.role,
      disabled: user.disabled,
      password: ''
    })
  }

  async function submitUserModal() {
    const modal = userModal
    if (modal.mode === 'create') {
      if (!modal.name.trim()) {
        toast('请填写用户名', 'error')
        return
      }
      if (modal.password && modal.password.length < 8) {
        toast('密码至少 8 位', 'error')
        return
      }
      await withAction('user-save', async () => {
        await admin!.createUser({
          name: modal.name.trim(),
          ...(modal.displayName.trim() ? { displayName: modal.displayName.trim() } : {}),
          ...(modal.password ? { password: modal.password } : {}),
          role: modal.role
        })
        setUserModal((current) => ({ ...current, open: false }))
        await loadTab('users')
      }, '用户已创建')
    } else {
      await withAction('user-save', async () => {
        await admin!.updateUser({
          id: modal.id,
          displayName: modal.displayName.trim(),
          role: modal.role,
          disabled: modal.disabled
        })
        setUserModal((current) => ({ ...current, open: false }))
        await loadTab('users')
      }, '用户已更新')
    }
  }

  async function submitPasswordModal() {
    const target = passwordModal.user
    if (!target) return
    if (passwordModal.password.length < 8) {
      toast('新密码至少 8 位', 'error')
      return
    }
    await withAction('user-password', async () => {
      await admin!.setPassword(target.id, passwordModal.password)
      setPasswordModal({ open: false, user: null, password: '' })
      await loadTab('users')
      await loadTab('sessions').catch(() => undefined)
    }, '密码已重置，该用户全部会话已下线')
  }

  // ------------------------------------------------------------- 角色操作

  function openCreateRole() {
    setRoleModal({ open: true, mode: 'create', key: '', name: '', description: '', permissions: [] })
  }

  function openEditRole(role: AdminRole) {
    setRoleModal({
      open: true,
      mode: 'edit',
      key: role.key,
      name: role.name,
      description: role.description,
      permissions: [...role.permissions]
    })
  }

  async function submitRoleModal() {
    const modal = roleModal
    if (modal.mode === 'create' && !modal.key.trim()) {
      toast('请填写角色权限字符', 'error')
      return
    }
    await withAction('role-save', async () => {
      if (modal.mode === 'create') {
        await admin!.createRole({
          key: modal.key.trim(),
          name: modal.name.trim() || modal.key.trim(),
          ...(modal.description.trim() ? { description: modal.description.trim() } : {}),
          permissions: modal.permissions
        })
      } else {
        await admin!.updateRole({
          key: modal.key,
          name: modal.name.trim(),
          description: modal.description,
          permissions: modal.permissions
        })
      }
      setRoleModal((current) => ({ ...current, open: false }))
      await loadTab('roles')
    }, modal.mode === 'create' ? '角色已创建' : '角色已更新')
  }

  // ------------------------------------------------------------- 权限操作

  function openCreatePermission() {
    setPermModal({ open: true, mode: 'create', code: '', name: '', description: '', group: 'server' })
  }

  function openEditPermission(item: PermissionDef) {
    setPermModal({
      open: true,
      mode: 'edit',
      code: item.code,
      name: item.name,
      description: item.description,
      group: item.group
    })
  }

  async function submitPermModal() {
    const modal = permModal
    if (modal.mode === 'create' && !modal.code.trim()) {
      toast('请填写权限标识', 'error')
      return
    }
    await withAction('perm-save', async () => {
      if (modal.mode === 'create') {
        await admin!.createPermission({
          code: modal.code.trim(),
          name: modal.name.trim() || modal.code.trim(),
          ...(modal.description.trim() ? { description: modal.description.trim() } : {}),
          ...(modal.group.trim() ? { group: modal.group.trim() } : {})
        })
      } else {
        await admin!.updatePermission({
          code: modal.code,
          name: modal.name.trim(),
          description: modal.description,
          group: modal.group.trim()
        })
      }
      setPermModal((current) => ({ ...current, open: false }))
      await loadTab('permissions')
    }, modal.mode === 'create' ? '权限标识已创建' : '权限标识已更新')
  }

  // ------------------------------------------------------------- 邀请码操作

  async function submitInviteModal() {
    const hours = Number.parseInt(inviteModal.ttlHours, 10)
    if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
      toast('有效期需在 1~720 小时之间', 'error')
      return
    }
    await withAction('invite-create', async () => {
      const created = await admin!.createInvite({ role: inviteModal.role, ttlHours: hours })
      setInviteModal((current) => ({ ...current, open: false }))
      setInviteToken({
        token: created.token,
        role: created.invite.role,
        expiresAt: created.invite.expiresAt
      })
      await loadTab('invites')
    })
  }

  // ------------------------------------------------------------- 渲染

  const permissionGroups = useMemo(() => {
    const groups = new Map<string, PermissionDef[]>()
    for (const item of permissions) {
      const list = groups.get(item.group) ?? []
      list.push(item)
      groups.set(item.group, list)
    }
    return Array.from(groups.entries())
  }, [permissions])

  return (
    <div className="min-h-screen bg-bg text-ink">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 lg:py-10">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-ink"
          >
            <Icon name="arrowLeft" size={16} />
            返回欢迎页
          </Link>
          <div className="flex items-center gap-2 text-xs text-muted">
            <Badge tone="accent">{identity.role}</Badge>
            <span>
              {identity.username}（{identity.displayName}）
            </span>
            <Button size="sm" onClick={() => tab && void loadTab(tab)} disabled={refreshing}>
              {refreshing ? '刷新中…' : '刷新'}
            </Button>
          </div>
        </div>

        <PageHeader title="服务器管理" description="管理用户、角色（权限字符）、权限标识、会话与设备、邀请码与运维操作。" />

        <div className="mb-4 flex flex-wrap gap-1.5">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-sm transition',
                tab === item.id
                  ? 'border-accent bg-accent-soft font-medium text-accent'
                  : 'border-line text-muted hover:bg-raised hover:text-ink'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {refreshing && loadedTab !== tab ? (
          <Spinner label="载入中…" />
        ) : (
          <div className="space-y-4">
            {tab === 'ops' ? (
              <>
                {hasPermission(identity, 'server.status.read') ? (
                  <section className="card-pad space-y-3">
                    <h2 className="section-title">服务器状态</h2>
                    {status ? (
                      <dl className="grid gap-2 rounded-xl border border-line px-3 py-3 text-xs sm:grid-cols-2">
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted">版本</dt>
                          <dd className="font-mono text-ink">v{status.version}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted">apiVersion</dt>
                          <dd className="text-ink">{status.apiVersion}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted">运行时长</dt>
                          <dd className="text-ink">{formatUptime(status.uptime)}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted">schemaVersion</dt>
                          <dd className="text-ink">{status.schemaVersion}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted">数据库大小</dt>
                          <dd className="text-ink">{formatBytes(status.databaseSize)}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted">用户数</dt>
                          <dd className="text-ink">{status.userCount}</dd>
                        </div>
                        <div className="col-span-2 flex justify-between gap-2">
                          <dt className="text-muted">数据目录</dt>
                          <dd className="min-w-0 truncate font-mono text-ink" title={status.dataDir}>
                            {status.dataDir}
                          </dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="text-sm text-muted">暂无状态数据。</p>
                    )}
                  </section>
                ) : null}

                {hasPermission(identity, 'server.backups.read') ? (
                  <section className="card-pad space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="section-title">备份与还原</h2>
                        <p className="mt-1 text-xs text-muted">还原前会自动创建 pre-restore 备份。</p>
                      </div>
                      {hasPermission(identity, 'server.backups.write') ? (
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={busy !== null}
                          onClick={() =>
                            void withAction(
                              'backup-create',
                              async () => {
                                await repo.createBackup('manual')
                                await loadTab('ops')
                              },
                              '已创建备份'
                            )
                          }
                        >
                          {busy === 'backup-create' ? '备份中…' : '立即备份'}
                        </Button>
                      ) : null}
                    </div>
                    {!backups || backups.backups.length === 0 ? (
                      <p className="text-sm text-muted">暂无备份。</p>
                    ) : (
                      <ul className="divide-y divide-line rounded-xl border border-line">
                        {backups.backups.map((entry) => (
                          <li
                            key={entry.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-ink">{formatDateTime(entry.createdAt)}</span>
                                <Badge tone={entry.label === 'auto' ? 'neutral' : 'accent'}>{entry.label}</Badge>
                              </div>
                              <p className="mt-0.5 text-xs text-muted">
                                数据库 {formatBytes(entry.databaseSize)} · 资产 {entry.assetCount} 个
                              </p>
                            </div>
                            <div className="flex gap-2">
                              {hasPermission(identity, 'server.backups.restore') ? (
                                <Button
                                  size="sm"
                                  disabled={busy !== null}
                                  onClick={() => {
                                    if (!window.confirm('还原会用该备份覆盖当前数据库与资产，并自动创建 pre-restore 备份。确定继续？')) return
                                    if (!window.confirm('请再次确认：立刻还原备份？所有在线用户可能受到影响。')) return
                                    void withAction(
                                      'backup-restore',
                                      async () => {
                                        await repo.restoreBackup(entry.id)
                                        await loadTab('ops')
                                      },
                                      '已还原备份，请刷新页面重新载入工程'
                                    )
                                  }}
                                >
                                  {busy === 'backup-restore' ? '处理中…' : '还原'}
                                </Button>
                              ) : null}
                              {hasPermission(identity, 'server.backups.write') ? (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  disabled={busy !== null}
                                  onClick={() => {
                                    if (!window.confirm('确定删除该备份？删除后无法恢复。')) return
                                    void withAction(
                                      'backup-delete',
                                      async () => {
                                        await repo.deleteBackup(entry.id)
                                        await loadTab('ops')
                                      },
                                      '备份已删除'
                                    )
                                  }}
                                >
                                  删除
                                </Button>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ) : null}

                {hasPermission(identity, 'server.maintenance.run') ? (
                  <section className="card-pad space-y-3">
                    <div>
                      <h2 className="section-title">数据维护</h2>
                      <p className="mt-1 text-xs text-muted">检查工程语义问题并执行安全修复（会修改工程 revision）。</p>
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <Field label="工程" className="min-w-56">
                        <Select
                          value={maintenanceProject}
                          onChange={(event) => setMaintenanceProject(event.target.value)}
                        >
                          <option value="">全部工程（仅报告）</option>
                          {projects.map((project) => (
                            <option key={project.id} value={project.id}>
                              {project.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Button
                        disabled={busy !== null}
                        onClick={() =>
                          void withAction('maintenance-report', async () => {
                            const result = await admin.maintenanceReport(
                              maintenanceProject || undefined
                            )
                            setMaintenanceResult(reportText(result))
                          })
                        }
                      >
                        {busy === 'maintenance-report' ? '检查中…' : '检查问题'}
                      </Button>
                      <Button
                        variant="primary"
                        disabled={busy !== null || !maintenanceProject}
                        onClick={() => {
                          if (!window.confirm('安全修复会修改该工程的 revision 与内容，确定继续？')) return
                          void withAction(
                            'maintenance-repair',
                            async () => {
                              const result = await admin.maintenanceRepair(maintenanceProject, true)
                              setMaintenanceResult(reportText(result))
                            },
                            '修复完成'
                          )
                        }}
                      >
                        {busy === 'maintenance-repair' ? '修复中…' : '安全修复'}
                      </Button>
                    </div>
                    {maintenanceResult ? (
                      <pre className="max-h-72 overflow-auto rounded-xl border border-line bg-raised p-3 text-xs text-ink">
                        {maintenanceResult}
                      </pre>
                    ) : null}
                  </section>
                ) : null}
              </>
            ) : null}

            {tab === 'users' ? (
              <section className="card-pad space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="section-title">用户</h2>
                  {hasPermission(identity, 'server.users.create') ? (
                    <Button size="sm" variant="primary" onClick={openCreateUser}>
                      <Icon name="plus" size={14} />
                      新建用户
                    </Button>
                  ) : null}
                </div>
                {users.length === 0 ? (
                  <EmptyState title="暂无用户" />
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-line">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-raised text-xs text-muted">
                        <tr>
                          <th className="px-3 py-2">用户名</th>
                          <th className="px-3 py-2">显示名</th>
                          <th className="px-3 py-2">角色</th>
                          <th className="px-3 py-2">状态</th>
                          <th className="px-3 py-2">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {users.map((user) => {
                          const self = user.id === identity.userId
                          return (
                            <tr key={user.id}>
                              <td className="px-3 py-2 font-mono text-xs text-ink">{user.name}</td>
                              <td className="px-3 py-2 text-ink">{user.displayName}</td>
                              <td className="px-3 py-2 text-xs text-muted">{roleLabel(user.role)}</td>
                              <td className="px-3 py-2">
                                <div className="flex flex-wrap gap-1">
                                  {user.disabled ? <Badge tone="danger">已禁用</Badge> : <Badge tone="success">启用</Badge>}
                                  {user.passwordSet ? <Badge>已设密码</Badge> : <Badge tone="warning">未设密码</Badge>}
                                  {self ? <Badge tone="accent">当前账号</Badge> : null}
                                </div>
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex flex-wrap gap-1.5">
                                  {hasPermission(identity, 'server.users.update') ? (
                                    <Button
                                      size="sm"
                                      disabled={self || busy !== null}
                                      title={self ? '不能在管理接口中修改自己的账号' : undefined}
                                      onClick={() => openEditUser(user)}
                                    >
                                      编辑
                                    </Button>
                                  ) : null}
                                  {hasPermission(identity, 'server.users.password') ? (
                                    <Button
                                      size="sm"
                                      disabled={self || busy !== null}
                                      title={self ? '不能在管理接口中重置自己的密码' : undefined}
                                      onClick={() => setPasswordModal({ open: true, user, password: '' })}
                                    >
                                      重置密码
                                    </Button>
                                  ) : null}
                                  {hasPermission(identity, 'server.users.delete') ? (
                                    <Button
                                      size="sm"
                                      variant="danger"
                                      disabled={self || busy !== null}
                                      title={self ? '不能在管理接口中删除自己的账号' : undefined}
                                      onClick={() => {
                                        if (!window.confirm(`确定删除用户 ${user.name}？其令牌与设备会一并失效。`)) return
                                        void withAction(
                                          'user-delete',
                                          async () => {
                                            await admin.deleteUser(user.id)
                                            await loadTab('users')
                                          },
                                          '用户已删除'
                                        )
                                      }}
                                    >
                                      删除
                                    </Button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ) : null}

            {tab === 'roles' ? (
              <section className="card-pad space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="section-title">角色（权限字符）</h2>
                  {hasPermission(identity, 'server.roles.create') ? (
                    <Button size="sm" variant="primary" onClick={openCreateRole}>
                      <Icon name="plus" size={14} />
                      新建角色
                    </Button>
                  ) : null}
                </div>
                {roles.length === 0 ? (
                  <EmptyState title="暂无角色" />
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-line">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-raised text-xs text-muted">
                        <tr>
                          <th className="px-3 py-2">名称</th>
                          <th className="px-3 py-2">权限字符</th>
                          <th className="px-3 py-2">描述</th>
                          <th className="px-3 py-2">权限数</th>
                          <th className="px-3 py-2">用户数</th>
                          <th className="px-3 py-2">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {roles.map((role) => (
                          <tr key={role.key}>
                            <td className="px-3 py-2 text-ink">
                              {role.name} {role.builtin ? <Badge>内置</Badge> : null}
                            </td>
                            <td className="px-3 py-2 font-mono text-xs text-ink">{role.key}</td>
                            <td className="px-3 py-2 text-xs text-muted">{role.description || '—'}</td>
                            <td className="px-3 py-2 text-ink">{role.permissions.length}</td>
                            <td className="px-3 py-2 text-ink">{role.userCount}</td>
                            <td className="px-3 py-2">
                              <div className="flex flex-wrap gap-1.5">
                                {hasPermission(identity, 'server.roles.update') ? (
                                  <Button
                                    size="sm"
                                    disabled={role.key === 'server_admin' || busy !== null}
                                    title={
                                      role.key === 'server_admin'
                                        ? '服务器管理员角色固定拥有全部内置权限，不可修改'
                                        : undefined
                                    }
                                    onClick={() => openEditRole(role)}
                                  >
                                    编辑
                                  </Button>
                                ) : null}
                                {hasPermission(identity, 'server.roles.delete') ? (
                                  <Button
                                    size="sm"
                                    variant="danger"
                                    disabled={role.builtin || busy !== null}
                                    title={role.builtin ? '内置角色不可删除' : undefined}
                                    onClick={() => {
                                      if (!window.confirm(`确定删除角色 ${role.key}？`)) return
                                      void withAction(
                                        'role-delete',
                                        async () => {
                                          await admin.deleteRole(role.key)
                                          await loadTab('roles')
                                        },
                                        '角色已删除'
                                      )
                                    }}
                                  >
                                    删除
                                  </Button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ) : null}

            {tab === 'permissions' ? (
              <section className="card-pad space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="section-title">权限标识</h2>
                  {hasPermission(identity, 'server.permissions.create') ? (
                    <Button size="sm" variant="primary" onClick={openCreatePermission}>
                      <Icon name="plus" size={14} />
                      新增权限
                    </Button>
                  ) : null}
                </div>
                {permissionGroups.length === 0 ? (
                  <EmptyState title="暂无权限标识" />
                ) : (
                  <div className="space-y-3">
                    {permissionGroups.map(([group, items]) => (
                      <div key={group} className="rounded-xl border border-line">
                        <div className="border-b border-line bg-raised px-3 py-2 text-xs font-medium text-muted">
                          {groupLabel(group)}（{group}）
                        </div>
                        <ul className="divide-y divide-line">
                          {items.map((item) => (
                            <li
                              key={item.code}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-xs text-ink">{item.code}</span>
                                  <span className="text-ink">{item.name}</span>
                                  {item.builtin ? <Badge>内置</Badge> : null}
                                </div>
                                {item.description ? (
                                  <p className="mt-0.5 text-xs text-muted">{item.description}</p>
                                ) : null}
                              </div>
                              <div className="flex gap-1.5">
                                {hasPermission(identity, 'server.permissions.update') ? (
                                  <Button size="sm" disabled={busy !== null} onClick={() => openEditPermission(item)}>
                                    编辑
                                  </Button>
                                ) : null}
                                {hasPermission(identity, 'server.permissions.delete') ? (
                                  <Button
                                    size="sm"
                                    variant="danger"
                                    disabled={item.builtin || busy !== null}
                                    title={item.builtin ? '内置权限标识不可删除' : undefined}
                                    onClick={() => {
                                      if (!window.confirm(`确定删除权限标识 ${item.code}？它会同时从所有角色中移除。`)) return
                                      void withAction(
                                        'perm-delete',
                                        async () => {
                                          await admin.deletePermission(item.code)
                                          await loadTab('permissions')
                                        },
                                        '权限标识已删除'
                                      )
                                    }}
                                  >
                                    删除
                                  </Button>
                                ) : null}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : null}

            {tab === 'sessions' ? (
              <>
                {hasPermission(identity, 'server.sessions.read') ? (
                  <section className="card-pad space-y-3">
                    <h2 className="section-title">会话与 API 令牌</h2>
                    {sessions.length === 0 ? (
                      <p className="text-sm text-muted">暂无会话。</p>
                    ) : (
                      <ul className="divide-y divide-line rounded-xl border border-line">
                        {sessions.map((item) => (
                          <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-ink">{item.userName}</span>
                                <Badge tone={item.kind === 'pat' ? 'accent' : 'neutral'}>
                                  {item.kind === 'pat' ? 'API 密钥' : '会话'}
                                </Badge>
                                {item.active ? <Badge tone="success">有效</Badge> : <Badge tone="danger">已失效</Badge>}
                                {item.label ? <span className="text-xs text-muted">{item.label}</span> : null}
                              </div>
                              <p className="mt-0.5 break-all text-xs text-muted">
                                {item.id}
                                {item.deviceId ? ` · 设备 ${item.deviceId}` : ''} · 创建 {formatDateTime(item.createdAt)}
                                {item.expiresAt ? ` · 过期 ${formatDateTime(item.expiresAt)}` : ''}
                              </p>
                            </div>
                            {hasPermission(identity, 'server.sessions.revoke') ? (
                              <Button
                                size="sm"
                                variant="danger"
                                disabled={!item.active || busy !== null}
                                onClick={() => {
                                  if (!window.confirm('确定吊销该会话/令牌？该用户对应连接会立即下线。')) return
                                  void withAction(
                                    'session-revoke',
                                    async () => {
                                      await admin.revokeSession(item.id)
                                      await loadTab('sessions')
                                    },
                                    '已吊销会话'
                                  )
                                }}
                              >
                                吊销
                              </Button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ) : null}

                {hasPermission(identity, 'server.devices.read') ? (
                  <section className="card-pad space-y-3">
                    <h2 className="section-title">设备</h2>
                    {devices.length === 0 ? (
                      <p className="text-sm text-muted">暂无设备。</p>
                    ) : (
                      <ul className="divide-y divide-line rounded-xl border border-line">
                        {devices.map((item) => (
                          <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-ink">{item.name || item.id}</span>
                                <span className="text-xs text-muted">{item.userName}</span>
                                {item.revokedAt ? <Badge tone="danger">已吊销</Badge> : <Badge tone="success">有效</Badge>}
                              </div>
                              <p className="mt-0.5 break-all text-xs text-muted">
                                {item.platform || '未知平台'} · {item.clientName || '客户端'}
                                {item.clientVersion ? ` ${item.clientVersion}` : ''} · 最近使用{' '}
                                {formatDateTime(item.lastUsedAt)}
                              </p>
                            </div>
                            {hasPermission(identity, 'server.devices.revoke') ? (
                              <Button
                                size="sm"
                                variant="danger"
                                disabled={Boolean(item.revokedAt) || busy !== null}
                                onClick={() => {
                                  if (!window.confirm('确定吊销该设备？其关联令牌一并失效并立即下线。')) return
                                  void withAction(
                                    'device-revoke',
                                    async () => {
                                      await admin.revokeDevice(item.id)
                                      await loadTab('sessions')
                                    },
                                    '已吊销设备'
                                  )
                                }}
                              >
                                吊销
                              </Button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ) : null}
              </>
            ) : null}

            {tab === 'invites' ? (
              <section className="card-pad space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="section-title">邀请码</h2>
                  {hasPermission(identity, 'server.invites.create') ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        setInviteModal({
                          open: true,
                          role: roleOptions[0]?.key ?? 'member',
                          ttlHours: '168'
                        })
                      }
                    >
                      <Icon name="plus" size={14} />
                      生成邀请码
                    </Button>
                  ) : null}
                </div>
                {invites.length === 0 ? (
                  <p className="text-sm text-muted">暂无邀请码。</p>
                ) : (
                  <ul className="divide-y divide-line rounded-xl border border-line">
                    {invites.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-ink">{roleLabel(item.role)}</span>
                            {item.active ? <Badge tone="success">有效</Badge> : <Badge tone="danger">已失效</Badge>}
                          </div>
                          <p className="mt-0.5 break-all text-xs text-muted">
                            {item.id} · 创建 {formatDateTime(item.createdAt)}
                            {item.expiresAt ? ` · 过期 ${formatDateTime(item.expiresAt)}` : ''}
                          </p>
                        </div>
                        {hasPermission(identity, 'server.invites.revoke') ? (
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={!item.active || busy !== null}
                            onClick={() => {
                              if (!window.confirm('确定撤销该邀请码？')) return
                              void withAction(
                                'invite-revoke',
                                async () => {
                                  await admin.revokeInvite(item.id)
                                  await loadTab('invites')
                                },
                                '邀请码已撤销'
                              )
                            }}
                          >
                            撤销
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : null}
          </div>
        )}
      </div>

      {/* ---------------------------------------------------- 用户弹窗 */}
      <Modal
        open={userModal.open}
        onOpenChange={(open) => setUserModal((current) => ({ ...current, open }))}
        title={userModal.mode === 'create' ? '新建用户' : '编辑用户'}
        footer={
          <>
            <Button onClick={() => setUserModal((current) => ({ ...current, open: false }))}>取消</Button>
            <Button variant="primary" disabled={busy !== null} onClick={() => void submitUserModal()}>
              {busy === 'user-save' ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="用户名">
            <Input
              value={userModal.name}
              readOnly={userModal.mode === 'edit'}
              onChange={(event) => setUserModal((current) => ({ ...current, name: event.target.value }))}
              placeholder="小写字母与数字，至少 2 个字符"
            />
          </Field>
          <Field label="显示名">
            <Input
              value={userModal.displayName}
              onChange={(event) => setUserModal((current) => ({ ...current, displayName: event.target.value }))}
            />
          </Field>
          <Field label="角色">
            <Select
              value={userModal.role}
              onChange={(event) => setUserModal((current) => ({ ...current, role: event.target.value }))}
            >
              {roleOptions.map((role) => (
                <option key={role.key} value={role.key}>
                  {role.name}（{role.key}）
                </option>
              ))}
            </Select>
          </Field>
          {userModal.mode === 'create' ? (
            <Field label="初始密码（可选，至少 8 位）">
              <Input
                type="password"
                value={userModal.password}
                onChange={(event) => setUserModal((current) => ({ ...current, password: event.target.value }))}
                placeholder="留空表示不设密码，仅可用 API 密钥或邀请码入场"
              />
            </Field>
          ) : (
            <Checkbox
              checked={userModal.disabled}
              onChange={(checked) => setUserModal((current) => ({ ...current, disabled: checked }))}
              label="禁用该账号"
            />
          )}
        </div>
      </Modal>

      {/* ---------------------------------------------------- 重置密码弹窗 */}
      <Modal
        open={passwordModal.open}
        onOpenChange={(open) => setPasswordModal((current) => ({ ...current, open }))}
        title={`重置密码：${passwordModal.user?.name ?? ''}`}
        description="重置后会吊销该用户全部令牌，并让在线连接立即下线。"
        footer={
          <>
            <Button onClick={() => setPasswordModal({ open: false, user: null, password: '' })}>取消</Button>
            <Button variant="primary" disabled={busy !== null} onClick={() => void submitPasswordModal()}>
              {busy === 'user-password' ? '保存中…' : '重置密码'}
            </Button>
          </>
        }
      >
        <Field label="新密码（至少 8 位）">
          <Input
            type="password"
            value={passwordModal.password}
            onChange={(event) => setPasswordModal((current) => ({ ...current, password: event.target.value }))}
          />
        </Field>
      </Modal>

      {/* ---------------------------------------------------- 角色弹窗 */}
      <Modal
        open={roleModal.open}
        onOpenChange={(open) => setRoleModal((current) => ({ ...current, open }))}
        title={roleModal.mode === 'create' ? '新建角色' : `编辑角色：${roleModal.key}`}
        description="角色 key 即权限字符，创建后不可修改；权限勾选来自服务端权限目录。"
        wide
        footer={
          <>
            <Button onClick={() => setRoleModal((current) => ({ ...current, open: false }))}>取消</Button>
            <Button variant="primary" disabled={busy !== null} onClick={() => void submitRoleModal()}>
              {busy === 'role-save' ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="权限字符（key）">
              <Input
                value={roleModal.key}
                readOnly={roleModal.mode === 'edit'}
                onChange={(event) => setRoleModal((current) => ({ ...current, key: event.target.value }))}
                placeholder="例如 custom_role"
              />
            </Field>
            <Field label="名称">
              <Input
                value={roleModal.name}
                onChange={(event) => setRoleModal((current) => ({ ...current, name: event.target.value }))}
              />
            </Field>
          </div>
          <Field label="描述">
            <Input
              value={roleModal.description}
              onChange={(event) => setRoleModal((current) => ({ ...current, description: event.target.value }))}
            />
          </Field>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="label">权限（已选 {roleModal.permissions.length} 项）</span>
              {permissionGroups.length > 0 ? (
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    onClick={() => setRoleModal((current) => ({ ...current, permissions: permissions.map((item) => item.code) }))}
                  >
                    全选
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setRoleModal((current) => ({ ...current, permissions: [] }))}
                  >
                    清空
                  </Button>
                </div>
              ) : null}
            </div>
            {permissionGroups.length === 0 ? (
              <p className="text-xs text-muted">无法读取权限目录（需要 server.permissions.read）。</p>
            ) : (
              <div className="max-h-72 space-y-3 overflow-auto rounded-xl border border-line p-3">
                {permissionGroups.map(([group, items]) => {
                  const codes = items.map((item) => item.code)
                  const allSelected = codes.every((code) => roleModal.permissions.includes(code))
                  return (
                    <div key={group} className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={allSelected}
                          label={`${groupLabel(group)}（${group}）`}
                          onChange={(checked) =>
                            setRoleModal((current) => ({
                              ...current,
                              permissions: checked
                                ? Array.from(new Set([...current.permissions, ...codes]))
                                : current.permissions.filter((code) => !codes.includes(code))
                            }))
                          }
                        />
                      </div>
                      <div className="grid gap-1 pl-6 sm:grid-cols-2">
                        {items.map((item) => (
                          <Checkbox
                            key={item.code}
                            checked={roleModal.permissions.includes(item.code)}
                            label={`${item.name}（${item.code}）`}
                            onChange={(checked) =>
                              setRoleModal((current) => ({
                                ...current,
                                permissions: checked
                                  ? Array.from(new Set([...current.permissions, item.code]))
                                  : current.permissions.filter((code) => code !== item.code)
                              }))
                            }
                          />
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* ---------------------------------------------------- 权限弹窗 */}
      <Modal
        open={permModal.open}
        onOpenChange={(open) => setPermModal((current) => ({ ...current, open }))}
        title={permModal.mode === 'create' ? '新增权限标识' : `编辑权限标识：${permModal.code}`}
        description="权限标识创建后不可修改；删除自定义权限会同时从所有角色中移除。"
        footer={
          <>
            <Button onClick={() => setPermModal((current) => ({ ...current, open: false }))}>取消</Button>
            <Button variant="primary" disabled={busy !== null} onClick={() => void submitPermModal()}>
              {busy === 'perm-save' ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="权限标识（code）">
            <Input
              value={permModal.code}
              readOnly={permModal.mode === 'edit'}
              onChange={(event) => setPermModal((current) => ({ ...current, code: event.target.value }))}
              placeholder="例如 custom.feature.read"
            />
          </Field>
          <Field label="名称">
            <Input
              value={permModal.name}
              onChange={(event) => setPermModal((current) => ({ ...current, name: event.target.value }))}
            />
          </Field>
          <Field label="分组" hint="users / roles / permissions / sessions / invites / operations / server">
            <Input
              value={permModal.group}
              onChange={(event) => setPermModal((current) => ({ ...current, group: event.target.value }))}
            />
          </Field>
          <Field label="描述">
            <Input
              value={permModal.description}
              onChange={(event) => setPermModal((current) => ({ ...current, description: event.target.value }))}
            />
          </Field>
        </div>
      </Modal>

      {/* ---------------------------------------------------- 邀请码创建弹窗 */}
      <Modal
        open={inviteModal.open}
        onOpenChange={(open) => setInviteModal((current) => ({ ...current, open }))}
        title="生成邀请码"
        description="邀请码明文只在创建成功后显示一次，请立即保存。"
        footer={
          <>
            <Button onClick={() => setInviteModal((current) => ({ ...current, open: false }))}>取消</Button>
            <Button variant="primary" disabled={busy !== null} onClick={() => void submitInviteModal()}>
              {busy === 'invite-create' ? '生成中…' : '生成'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="角色">
            <Select
              value={inviteModal.role}
              onChange={(event) => setInviteModal((current) => ({ ...current, role: event.target.value }))}
            >
              {roleOptions.map((role) => (
                <option key={role.key} value={role.key}>
                  {role.name}（{role.key}）
                </option>
              ))}
            </Select>
          </Field>
          <Field label="有效期（小时，1~720）">
            <Input
              type="number"
              min={1}
              max={720}
              value={inviteModal.ttlHours}
              onChange={(event) => setInviteModal((current) => ({ ...current, ttlHours: event.target.value }))}
            />
          </Field>
        </div>
      </Modal>

      {/* ---------------------------------------------------- 一次性邀请码明文 */}
      <Modal
        open={inviteToken !== null}
        onOpenChange={(open) => {
          if (!open) setInviteToken(null)
        }}
        title="邀请码已生成（仅显示一次）"
        description={
          inviteToken
            ? `角色：${inviteToken.role}${inviteToken.expiresAt ? ` · 过期：${formatDateTime(inviteToken.expiresAt)}` : ''}`
            : undefined
        }
        footer={
          <>
            <Button
              onClick={() => {
                if (inviteToken && navigator.clipboard) {
                  void navigator.clipboard.writeText(inviteToken.token).then(
                    () => toast('已复制邀请码', 'success'),
                    () => undefined
                  )
                }
              }}
            >
              复制
            </Button>
            <Button variant="primary" onClick={() => setInviteToken(null)}>
              我已保存，关闭
            </Button>
          </>
        }
      >
        <Input readOnly value={inviteToken?.token ?? ''} className="font-mono text-xs" />
      </Modal>
    </div>
  )
}
