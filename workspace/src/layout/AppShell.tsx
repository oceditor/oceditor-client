import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom'
import { cycleTheme, THEME_LABELS, useAppStore } from '../app/store'
import { getWorkspaceHost } from '../host'
import { CommandPalette } from '../components/CommandPalette'
import { DataCheckGate } from '../components/DataCheckDialog'
import { ConflictDialog } from '../components/ConflictDialog'
import { Badge, Icon, IconButton, cn } from '../components/ui'
import { useNavItems } from '../ui/registry'
import { hasAnyAdminPermission } from '../data/admin'

function SaveIndicator() {
  const saveState = useAppStore((state) => state.saveState)
  const saveError = useAppStore((state) => state.saveError)
  const flush = useAppStore((state) => state.flush)
  const lastSavedAt = useAppStore((state) => state.lastSavedAt)

  const label =
    saveState === 'saving'
      ? '保存中…'
      : saveState === 'dirty'
        ? '有未保存修改'
        : saveState === 'error'
          ? '保存失败'
          : lastSavedAt
            ? `已存本机 ${new Date(lastSavedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
            : '已存本机'

  const tone =
    saveState === 'error' ? 'danger' : saveState === 'dirty' || saveState === 'saving' ? 'warning' : 'success'

  return (
    <button
      type="button"
      onClick={() => {
        if (saveState === 'dirty' || saveState === 'error') void flush()
      }}
      title={saveError ?? '点击立即保存到本机（Ctrl/⌘ + S）'}
      className="hidden items-center gap-1 sm:flex"
    >
      <Badge tone={tone}>
        <span
          className={cn(
            'mr-1 inline-block h-1.5 w-1.5 rounded-full',
            saveState === 'error'
              ? 'bg-danger'
              : saveState === 'saved' || saveState === 'idle'
                ? 'bg-success'
                : 'bg-warning'
          )}
        />
        {label}
      </Badge>
    </button>
  )
}

function PushIndicator() {
  const connection = useAppStore((state) => state.connection)
  const syncState = useAppStore((state) => state.syncState)
  const pendingCount = useAppStore((state) => state.pendingCount)
  const lastPushedAt = useAppStore((state) => state.lastPushedAt)
  const autoPush = useAppStore((state) => state.syncSettings.autoPush)
  const push = useAppStore((state) => state.push)

  if (connection.mode === 'local') return null

  const label =
    syncState === 'pushing'
      ? '推送中…'
      : syncState === 'conflict'
        ? '推送冲突'
        : syncState === 'offline'
          ? `离线 · 待推送 ${pendingCount}`
          : syncState === 'error'
            ? '推送失败'
            : syncState === 'pending'
              ? `待推送 ${pendingCount}`
              : lastPushedAt
                ? `已推送 ${new Date(lastPushedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
                : '已推送'

  const tone =
    syncState === 'conflict' || syncState === 'error' || syncState === 'offline'
      ? 'danger'
      : syncState === 'pending' || syncState === 'pushing'
        ? 'warning'
        : 'success'

  const dot =
    syncState === 'conflict' || syncState === 'error' || syncState === 'offline'
      ? 'bg-danger'
      : syncState === 'pending' || syncState === 'pushing'
        ? 'bg-warning'
        : 'bg-success'

  return (
    <button
      type="button"
      onClick={() => {
        if (syncState === 'pending' || syncState === 'offline' || syncState === 'error') {
          void push('manual-push')
        }
      }}
      title={
        syncState === 'conflict'
          ? '存在同步冲突，请先处理'
          : autoPush
            ? '已开启自动推送，点击可立即推送（Ctrl/⌘ + Shift + S）'
            : '点击推送到服务器（Ctrl/⌘ + Shift + S）'
      }
      className="hidden items-center gap-1 sm:flex"
    >
      <Badge tone={tone}>
        <span className={cn('mr-1 inline-block h-1.5 w-1.5 rounded-full', dot)} />
        {label}
      </Badge>
    </button>
  )
}

function ConnectionIndicator() {
  const connection = useAppStore((state) => state.connection)
  const status = useAppStore((state) => state.connectionStatus)
  const issue = useAppStore((state) => state.connectionIssue)
  const reconnectNow = useAppStore((state) => state.reconnectNow)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (status?.state !== 'reconnecting') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [status?.state, status?.attempt])

  if (connection.mode === 'local') return null
  if (!status || status.state === 'connected') return null

  if (status.state === 'reconnecting') {
    const seconds = status.nextRetryAt
      ? Math.max(0, Math.ceil((status.nextRetryAt - now) / 1000))
      : 0
    return (
      <button
        type="button"
        onClick={() => void reconnectNow().catch(() => undefined)}
        title="点击立即重试，不必等退避"
        className="flex items-center gap-1"
      >
        <Badge tone="warning">
          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-warning" />
          重连 {status.attempt}/{status.maxAttempts} · {seconds}s
        </Badge>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={() => void reconnectNow().catch(() => undefined)}
      title={issue ? `${issue.title}：${issue.detail} ${issue.hint}` : '连接已断开，点击重试'}
      className="flex items-center gap-1"
    >
      <Badge tone="danger">
        <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-danger" />
        连接已断开
      </Badge>
    </button>
  )
}

export function AppShell() {
  const { pid } = useParams<{ pid: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const project = useAppStore((state) => state.project)
  const projectLoading = useAppStore((state) => state.projectLoading)
  const openProject = useAppStore((state) => state.openProject)
  const connection = useAppStore((state) => state.connection)
  const serverInfo = useAppStore((state) => state.serverInfo)
  const toasts = useAppStore((state) => state.toasts)
  const dismissToast = useAppStore((state) => state.dismissToast)
  const theme = useAppStore((state) => state.theme)
  const setTheme = useAppStore((state) => state.setTheme)
  const flush = useAppStore((state) => state.flush)
  const navItems = useNavItems()
  const sidebarOpen = useAppStore((state) => state.sidebarOpen)
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen)

  const [paletteOpen, setPaletteOpen] = useState(false)

  useEffect(() => {
    if (pid && project?.id !== pid && !projectLoading) {
      void openProject(pid).catch(() => navigate('/'))
    }
  }, [pid, project?.id, projectLoading, openProject, navigate])

  useEffect(() => {
    setSidebarOpen(false)
  }, [location.pathname, setSidebarOpen])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey
      if (meta && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((open) => !open)
      }
      if (meta && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (event.shiftKey) void useAppStore.getState().push('manual-push')
        else void flush()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [flush])

  const currentProjectId = project?.id ?? pid

  return (
    <div className="flex min-h-screen bg-bg text-ink">
      {sidebarOpen ? (
        <button
          type="button"
          aria-label="关闭导航"
          className="fixed inset-0 z-20 bg-overlay/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 flex w-60 flex-col border-r border-line bg-surface transition-transform lg:static lg:translate-x-0',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-14 items-center gap-2 border-b border-line px-4">
          <Link to="/" className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-accent text-sm font-semibold text-on-accent">
              O
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold leading-tight">OCEditor</span>
              <span className="block truncate text-[11px] leading-tight text-muted">
                {project?.name ?? '原创角色工作台'}
              </span>
            </span>
          </Link>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-auto p-2">
          {currentProjectId ? (
            navItems.map((item) => (
              <NavLink
                key={item.path}
                to={`/p/${currentProjectId}/${item.path}`}
                className={({ isActive }) => cn('nav-item', isActive && 'nav-item-active')}
              >
                <Icon name={item.icon} />
                {item.label}
              </NavLink>
            ))
          ) : (
            <p className="px-3 py-6 text-xs leading-relaxed text-muted">打开一个工程后，这里会显示工作区导航。</p>
          )}
        </nav>

        <div className="space-y-2 border-t border-line p-3">
          <div className="flex items-center justify-between">
            <span className="truncate text-[11px] text-muted" title={connection.mode === 'remote' ? connection.url : 'IndexedDB'}>
              {connection.mode === 'remote'
                ? `${getWorkspaceHost().connectionLabel} · ${connection.url}`
                : '本地 · IndexedDB'}
            </span>
            <IconButton
              label={`主题：${THEME_LABELS[theme]}（点击切换）`}
              onClick={() => setTheme(cycleTheme(theme))}
            >
              <Icon name={theme === 'light' ? 'sun' : theme === 'dark' ? 'moon' : 'settings'} />
            </IconButton>
          </div>
          {hasAnyAdminPermission(serverInfo?.identity) ? (
            <Link to="/admin" className="nav-item">
              <Icon name="globe" />
              服务器管理
            </Link>
          ) : null}
          <Link to="/settings" className="nav-item">
            <Icon name="settings" />
            全局设置
          </Link>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur lg:px-6">
          <IconButton label="打开导航" onClick={() => setSidebarOpen(true)}>
            <span className="lg:hidden">
              <Icon name="menu" />
            </span>
          </IconButton>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-bg px-2.5 text-xs text-muted transition hover:border-accent/40 sm:max-w-sm"
          >
            <Icon name="search" size={14} />
            <span className="truncate">搜索角色、条目、章节…</span>
            <span className="ml-auto hidden rounded border border-line px-1 text-[10px] sm:inline">Ctrl K</span>
          </button>
          <div className="ml-auto flex items-center gap-2">
            <SaveIndicator />
            <ConnectionIndicator />
            <PushIndicator />
            {project ? (
              <IconButton label="导出工程" onClick={() => void useAppStore.getState().exportProject('oce')}>
                <Icon name="download" />
              </IconButton>
            ) : null}
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-5 lg:px-8 lg:py-7">
          <Outlet />
        </main>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <DataCheckGate />
      <ConflictDialog />

      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((toast) => (
          <button
            key={toast.id}
            type="button"
            onClick={() => dismissToast(toast.id)}
            className={cn(
              'pointer-events-auto rounded-lg border px-3 py-2 text-left text-xs shadow-lg transition',
              toast.tone === 'error'
                ? 'border-danger/30 bg-danger-soft text-danger'
                : toast.tone === 'success'
                  ? 'border-success/30 bg-success-soft text-success'
                  : 'border-line bg-surface text-ink'
            )}
          >
            {toast.text}
          </button>
        ))}
      </div>
    </div>
  )
}
