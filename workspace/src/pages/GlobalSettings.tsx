import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAppStore, type ThemeMode } from '../app/store'
import { getWorkspaceHost } from '../host'
import { RepositoryError, errorMessage, type BackupList } from '../data/repository'
import { formatConnectionIssue } from '../data/connectionIssue'
import { ConnectionIssuePanel } from '../components/ConnectionIssuePanel'
import { LoginFields } from '../components/LoginFields'
import { connectBlocker, type ConnectionAuth } from '../data/connectionAuth'
import { hasAnyAdminPermission, hasPermission } from '../data/admin'
import { formatBytes } from '../lib/format'
import {
  Badge,
  Button,
  Checkbox,
  Field,
  Icon,
  Input,
  PageHeader,
  Spinner,
  cn
} from '../components/ui'
import { ModManager } from '../components/ModManager'

const THEME_OPTIONS: ReadonlyArray<{ value: ThemeMode; label: string; icon: string }> = [
  { value: 'light', label: '浅色', icon: 'sun' },
  { value: 'dark', label: '深色', icon: 'moon' },
  { value: 'system', label: '跟随系统', icon: 'settings' }
]

const SHORTCUTS = [
  { keys: 'Ctrl / ⌘ + K', label: '打开命令面板，快速跳转与搜索' },
  { keys: 'Ctrl / ⌘ + S', label: '立即保存到本机' },
  { keys: 'Ctrl / ⌘ + Shift + S', label: '立即推送到服务器（远程数据源）' }
]

const MIN_AUTO_PUSH_SECONDS = 2
const MAX_AUTO_PUSH_SECONDS = 60

function formatTime(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatDateTime(iso: string): string {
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

export function GlobalSettingsPage() {
  const host = getWorkspaceHost()
  const connection = useAppStore((state) => state.connection)
  const serverInfo = useAppStore((state) => state.serverInfo)
  const connect = useAppStore((state) => state.connect)
  const disconnect = useAppStore((state) => state.disconnect)
  const connectionIssue = useAppStore((state) => state.connectionIssue)
  const connectionStatus = useAppStore((state) => state.connectionStatus)
  const reconnectNow = useAppStore((state) => state.reconnectNow)
  const tokenPersistence = useAppStore((state) => state.tokenPersistence)
  const theme = useAppStore((state) => state.theme)
  const setTheme = useAppStore((state) => state.setTheme)
  const repo = useAppStore((state) => state.repo)
  const toast = useAppStore((state) => state.toast)
  const project = useAppStore((state) => state.project)
  const syncState = useAppStore((state) => state.syncState)
  const pendingCount = useAppStore((state) => state.pendingCount)
  const lastPushedAt = useAppStore((state) => state.lastPushedAt)
  const lastSavedAt = useAppStore((state) => state.lastSavedAt)
  const syncSettings = useAppStore((state) => state.syncSettings)
  const setSyncSettings = useAppStore((state) => state.setSyncSettings)
  const push = useAppStore((state) => state.push)
  const discardDraft = useAppStore((state) => state.discardDraft)

  const [intervalSeconds, setIntervalSeconds] = useState(
    String(Math.round(syncSettings.autoPushIntervalMs / 1000))
  )

  const [url, setUrl] = useState(connection.url)
  const [auth, setAuth] = useState<ConnectionAuth>(connection.auth)
  const [connecting, setConnecting] = useState(false)

  const [usage, setUsage] = useState<{ bytes: number; quota?: number } | null>(null)
  const [usageLoading, setUsageLoading] = useState(false)
  const [usageError, setUsageError] = useState<string | null>(null)

  const [backups, setBackups] = useState<BackupList | null>(null)
  const [backupsLoading, setBackupsLoading] = useState(false)
  const [backupsError, setBackupsError] = useState<string | null>(null)
  const [backupBusy, setBackupBusy] = useState<string | null>(null)

  useEffect(() => {
    setUrl(connection.url)
    setAuth(connection.auth)
  }, [connection.url, connection.auth.method, connection.auth.username, connection.auth.secret])

  useEffect(() => {
    setIntervalSeconds(String(Math.round(syncSettings.autoPushIntervalMs / 1000)))
  }, [syncSettings.autoPushIntervalMs])

  function commitInterval() {
    const parsed = Number.parseInt(intervalSeconds, 10)
    const seconds = Number.isFinite(parsed)
      ? Math.min(MAX_AUTO_PUSH_SECONDS, Math.max(MIN_AUTO_PUSH_SECONDS, parsed))
      : Math.round(syncSettings.autoPushIntervalMs / 1000)
    setIntervalSeconds(String(seconds))
    setSyncSettings({ autoPushIntervalMs: seconds * 1000 })
  }

  const refreshUsage = useCallback(async () => {
    setUsageLoading(true)
    setUsageError(null)
    try {
      setUsage(await repo.getUsage())
    } catch (error) {
      setUsageError(errorMessage(error))
    } finally {
      setUsageLoading(false)
    }
  }, [repo])

  useEffect(() => {
    void refreshUsage()
  }, [refreshUsage])

  const refreshBackups = useCallback(async () => {
    if (connection.mode !== 'remote') {
      setBackups(null)
      return
    }
    setBackupsLoading(true)
    setBackupsError(null)
    try {
      setBackups(await repo.listBackups())
    } catch (error) {
      setBackupsError(errorMessage(error))
    } finally {
      setBackupsLoading(false)
    }
  }, [connection.mode, repo])

  useEffect(() => {
    void refreshBackups()
  }, [refreshBackups])

  async function handleCreateBackup() {
    setBackupBusy('create')
    try {
      await repo.createBackup('manual')
      await refreshBackups()
      toast('已创建备份', 'success')
    } catch (error) {
      toast(`备份失败：${errorMessage(error)}`, 'error')
    } finally {
      setBackupBusy(null)
    }
  }

  async function handleDeleteBackup(id: string) {
    if (!window.confirm('确定删除该备份？删除后无法恢复。')) return
    setBackupBusy(id)
    try {
      await repo.deleteBackup(id)
      await refreshBackups()
      toast('备份已删除', 'success')
    } catch (error) {
      toast(`删除失败：${errorMessage(error)}`, 'error')
    } finally {
      setBackupBusy(null)
    }
  }

  async function handleRestoreBackup(id: string) {
    const confirmed = window.confirm(
      '还原会用该备份覆盖当前数据库与资产，并自动创建一个 pre-restore 备份。\n请先关闭所有正在编辑的工程。\n\n确定继续？'
    )
    if (!confirmed) return
    setBackupBusy(id)
    try {
      await repo.restoreBackup(id)
      toast('已还原备份，请刷新页面重新载入工程', 'success')
    } catch (error) {
      if (error instanceof RepositoryError) toast(`还原失败：${error.message}`, 'error')
      else toast(`还原失败：${errorMessage(error)}`, 'error')
    } finally {
      setBackupBusy(null)
    }
  }

  async function handleConnect() {
    const trimmed = url.trim()
    if (!trimmed) {
      toast('请填写服务器地址', 'error')
      return
    }
    const blocker = connectBlocker(trimmed, auth)
    if (blocker) {
      toast(blocker, 'error')
      return
    }
    setConnecting(true)
    try {
      await connect(trimmed, auth)
    } catch (error) {
      const issue = useAppStore.getState().connectionIssue
      toast(issue ? formatConnectionIssue(issue) : `连接失败：${errorMessage(error)}`, 'error')
    } finally {
      setConnecting(false)
    }
  }

  const identity = serverInfo?.identity ?? null
  const quota = usage?.quota && usage.quota > 0 ? usage.quota : null
  const percent = usage && quota ? Math.min(100, Math.round((usage.bytes / quota) * 100)) : null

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

        <PageHeader title="全局设置" description="数据源、外观与本地存储都在这里管理。" />

        <div className="space-y-4">
          <section className="card-pad space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="section-title">数据源</h2>
                <p className="mt-1 text-xs text-muted">
                  当前模式：
                  {connection.mode === 'remote'
                    ? `${host.connectionLabel}${host.mode === 'desktop' ? '（内置）' : ''}`
                    : '本地浏览器存储（IndexedDB）'}
                </p>
              </div>
              <Badge tone={connection.mode === 'remote' ? 'accent' : 'neutral'}>
                {connection.mode === 'remote' ? host.connectionLabel : '本地'}
              </Badge>
            </div>

            <p className="break-all rounded-lg bg-raised px-3 py-2 font-mono text-xs text-muted">
              {connection.mode === 'remote' ? connection.url : 'local://indexeddb'}
            </p>

            {host.allowManualConnection ? (
              <>
                <Field
                  label="服务器地址"
                  hint="例如 1.2.3.4:4318；也接受主机、ws://、wss://，缺协议按 ws、缺端口按 4318 补全"
                >
                  <Input
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder="1.2.3.4:4318"
                  />
                </Field>
                <LoginFields auth={auth} onChange={(patch) => setAuth((current) => ({ ...current, ...patch }))} disabled={connecting} />
                <p className="text-xs leading-relaxed text-muted">
                  密钥加密保存在本机（AES-GCM + 不可导出密钥）；
                  {tokenPersistence === 'memory'
                    ? '当前环境无法加密落盘，密钥只保留在本次会话内存中，刷新后需重新填写。'
                    : '刷新页面后自动恢复。明文 ws:// 只在回环地址上允许登录，远端必须用 wss:// 或服务端显式 --allow-insecure。'}
                  所有连接（包含本机回环）都需要通过真实账号登录；切换数据源后，可能需要重新打开工程以载入对应数据。
                </p>

                <ConnectionIssuePanel
                  issue={connectionIssue}
                  retrying={connecting}
                  onRetry={() => {
                    void reconnectNow().catch(() => undefined)
                  }}
                />

                {connectionStatus?.state === 'reconnecting' ? (
                  <p className="rounded-lg bg-raised px-3 py-2 text-xs leading-relaxed text-muted">
                    正在自动重连：第 {connectionStatus.attempt}/{connectionStatus.maxAttempts} 次，
                    {connectionStatus.nextRetryAt
                      ? `约 ${Math.max(0, Math.ceil((connectionStatus.nextRetryAt - Date.now()) / 1000))} 秒后`
                      : '即将'}
                    重试。编辑内容仍在本地草稿中，不会丢失。
                  </p>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    onClick={() => void handleConnect()}
                    disabled={connecting}
                  >
                    {connecting ? '连接中…' : '测试连接并切换'}
                  </Button>
                  <Button onClick={disconnect} disabled={connection.mode === 'local'}>
                    断开并回到本地
                  </Button>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <p className="rounded-lg bg-raised px-3 py-2 text-xs leading-relaxed text-muted">
                  桌面客户端会自动启动并连接本机服务，连接信息无需手动填写，也不能切换到其他数据源。
                </p>
                {host.openDiagnostics ? (
                  <Button onClick={() => host.openDiagnostics?.()}>打开服务诊断</Button>
                ) : null}
              </div>
            )}

            {serverInfo ? (
              <dl className="grid grid-cols-2 gap-2 rounded-xl border border-line px-3 py-3 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">版本</dt>
                  <dd className="font-mono text-ink">v{serverInfo.version}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">协议</dt>
                  <dd className="text-ink">
                    {serverInfo.protocol === 'v2'
                      ? 'v2 · 二进制'
                      : serverInfo.protocol === 'v1'
                        ? 'v1 · JSON'
                        : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">状态</dt>
                  <dd className="text-ink">{serverInfo.status}</dd>
                </div>
                <div className="col-span-2 flex justify-between gap-2">
                  <dt className="text-muted">数据目录</dt>
                  <dd className="min-w-0 truncate font-mono text-ink" title={serverInfo.dataDir}>
                    {serverInfo.dataDir || '—'}
                  </dd>
                </div>
                <div className="col-span-2 flex justify-between gap-2">
                  <dt className="text-muted">运行时长</dt>
                  <dd className="text-ink">{formatUptime(serverInfo.uptime)}</dd>
                </div>
                {identity ? (
                  <>
                    <div className="col-span-2 flex justify-between gap-2">
                      <dt className="text-muted">当前身份</dt>
                      <dd className="min-w-0 truncate text-ink" title={identity.username}>
                        {identity.username}（{identity.displayName}）
                      </dd>
                    </div>
                    <div className="col-span-2 flex justify-between gap-2">
                      <dt className="text-muted">角色 / 权限</dt>
                      <dd className="text-ink">
                        <span className="font-mono">{identity.role}</span> · {identity.permissions.length} 项权限
                      </dd>
                    </div>
                  </>
                ) : null}
              </dl>
            ) : null}
          </section>

          {connection.mode === 'remote' && hasAnyAdminPermission(identity) ? (
            <section className="card-pad space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="section-title">服务器管理</h2>
                  <p className="mt-1 text-xs text-muted">
                    管理用户、角色（权限字符）、权限标识、会话与设备、邀请码，以及备份与维护等运维操作。
                  </p>
                </div>
                <Link to="/admin">
                  <Button variant="primary">进入服务器管理</Button>
                </Link>
              </div>
            </section>
          ) : null}

          <section className="card-pad space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="section-title">同步与推送</h2>
                <p className="mt-1 text-xs text-muted">
                  编辑内容始终自动保存到本机草稿；只有推送后才会写入数据源。
                </p>
              </div>
              <Badge
                tone={
                  syncState === 'conflict' || syncState === 'error' || syncState === 'offline'
                    ? 'danger'
                    : syncState === 'pending' || syncState === 'pushing'
                      ? 'warning'
                      : 'success'
                }
              >
                {connection.mode === 'local'
                  ? '本地自动写入'
                  : syncState === 'pushing'
                    ? '推送中'
                    : syncState === 'conflict'
                      ? '存在冲突'
                      : syncState === 'offline'
                        ? '离线待推送'
                        : syncState === 'error'
                          ? '推送失败'
                          : syncState === 'pending'
                            ? `待推送 ${pendingCount}`
                            : '已同步'}
              </Badge>
            </div>

            <dl className="grid gap-2 rounded-xl border border-line px-3 py-3 text-xs sm:grid-cols-2">
              <div className="flex justify-between gap-2">
                <dt className="text-muted">最近本机保存</dt>
                <dd className="text-ink">{formatTime(lastSavedAt)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">最近推送</dt>
                <dd className="text-ink">{formatTime(lastPushedAt)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">待推送修改</dt>
                <dd className="text-ink">{pendingCount}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">当前工程</dt>
                <dd className="min-w-0 truncate text-ink" title={project?.name}>
                  {project?.name ?? '未打开'}
                </dd>
              </div>
            </dl>

            <Checkbox
              checked={syncSettings.autoPush}
              onChange={(checked) => setSyncSettings({ autoPush: checked })}
              label="远程数据源下自动推送（默认关闭）"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="自动推送间隔（秒）"
                hint={`范围 ${MIN_AUTO_PUSH_SECONDS}–${MAX_AUTO_PUSH_SECONDS} 秒，仅在开启自动推送时生效`}
              >
                <Input
                  type="number"
                  min={MIN_AUTO_PUSH_SECONDS}
                  max={MAX_AUTO_PUSH_SECONDS}
                  value={intervalSeconds}
                  onChange={(event) => setIntervalSeconds(event.target.value)}
                  onBlur={commitInterval}
                />
              </Field>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              {connection.mode === 'local'
                ? '当前为本地数据源：每次保存都会直接写入 IndexedDB，导出时也会自动写入最新内容。'
                : syncSettings.autoPush
                  ? '当前为远程数据源：已开启自动推送，编辑会在间隔时间后自动推送；断开数据源前仍建议手动推送一次。'
                  : '当前为远程数据源：修改只保存在本机草稿，关闭页面前请点击推送，否则服务器不会收到变更。'}
            </p>

            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={() => void push('manual-push')}
                disabled={!project || connection.mode === 'local'}
              >
                立即推送
              </Button>
              <Button onClick={() => void discardDraft()} disabled={!project || pendingCount === 0}>
                丢弃本地草稿
              </Button>
            </div>
          </section>

          {connection.mode === 'remote' && hasPermission(identity, 'server.backups.read') ? (
            <section className="card-pad space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="section-title">备份与还原</h2>
                  <p className="mt-1 text-xs text-muted">
                    服务器会在数据源机器上按时自动备份 SQLite 与资产；还原前会自动创建一个
                    pre-restore 备份。
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => void refreshBackups()} disabled={backupsLoading}>
                    刷新
                  </Button>
                  {hasPermission(identity, 'server.backups.write') ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void handleCreateBackup()}
                      disabled={backupBusy === 'create'}
                    >
                      {backupBusy === 'create' ? '备份中…' : '立即备份'}
                    </Button>
                  ) : null}
                </div>
              </div>

              {backupsLoading && !backups ? (
                <Spinner label="读取备份列表…" />
              ) : backupsError ? (
                <p className="text-sm text-danger">读取备份失败：{backupsError}</p>
              ) : (
                <>
                  <dl className="grid gap-2 rounded-xl border border-line px-3 py-3 text-xs sm:grid-cols-2">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">自动备份间隔</dt>
                      <dd className="text-ink">
                        {backups && backups.intervalHours > 0
                          ? `${backups.intervalHours} 小时`
                          : '未开启'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">保留数量</dt>
                      <dd className="text-ink">{backups?.retain ?? 0}</dd>
                    </div>
                  </dl>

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
                              <Badge tone={entry.label === 'auto' ? 'neutral' : 'accent'}>
                                {entry.label}
                              </Badge>
                            </div>
                            <p className="mt-0.5 text-xs text-muted">
                              数据库 {formatBytes(entry.databaseSize)} · 资产 {entry.assetCount} 个
                            </p>
                          </div>
                          <div className="flex gap-2">
                            {hasPermission(identity, 'server.backups.restore') ? (
                              <Button
                                size="sm"
                                onClick={() => void handleRestoreBackup(entry.id)}
                                disabled={backupBusy !== null}
                              >
                                {backupBusy === entry.id ? '处理中…' : '还原'}
                              </Button>
                            ) : null}
                            {hasPermission(identity, 'server.backups.write') ? (
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => void handleDeleteBackup(entry.id)}
                                disabled={backupBusy !== null}
                              >
                                删除
                              </Button>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>
          ) : null}

          <ModManager />

          <section className="card-pad space-y-3">
            <h2 className="section-title">外观</h2>
            <p className="text-xs text-muted">主题会立即应用到当前窗口并保存到本机。</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setTheme(option.value)}
                  className={cn(
                    'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm transition',
                    theme === option.value
                      ? 'border-accent bg-accent-soft font-medium text-accent'
                      : 'border-line text-muted hover:bg-raised hover:text-ink'
                  )}
                >
                  <Icon name={option.icon} size={16} />
                  {option.label}
                </button>
              ))}
            </div>
          </section>

          <section className="card-pad space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="section-title">存储</h2>
              <Button size="sm" onClick={() => void refreshUsage()} disabled={usageLoading}>
                刷新
              </Button>
            </div>
            {usageLoading ? (
              <Spinner label="读取存储用量…" />
            ) : usageError ? (
              <p className="text-sm text-danger">读取存储用量失败：{usageError}</p>
            ) : (
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted">已用空间</span>
                  <span className="text-ink">{formatBytes(usage?.bytes ?? 0)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted">配额</span>
                  <span className="text-ink">{quota ? formatBytes(quota) : '未知'}</span>
                </div>
                {percent !== null ? (
                  <div className="h-2 overflow-hidden rounded-full bg-raised">
                    <div
                      className="h-full rounded-full bg-accent transition-all"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                ) : null}
                <p className="text-xs text-muted">
                  当前数据源：{connection.mode === 'remote' ? '远程服务器' : '本机 IndexedDB'}
                </p>
              </div>
            )}
          </section>

          <section className="card-pad space-y-3">
            <h2 className="section-title">快捷键</h2>
            <ul className="space-y-2">
              {SHORTCUTS.map((shortcut) => (
                <li key={shortcut.keys} className="flex flex-wrap items-center gap-2 text-sm">
                  <kbd className="rounded-md border border-line bg-raised px-2 py-0.5 font-mono text-xs text-ink">
                    {shortcut.keys}
                  </kbd>
                  <span className="text-muted">{shortcut.label}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}
