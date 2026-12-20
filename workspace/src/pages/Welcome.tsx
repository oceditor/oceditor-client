import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { cycleTheme, THEME_LABELS, useAppStore } from '../app/store'
import { getWorkspaceHost } from '../host'
import { errorMessage } from '../data/repository'
import { formatConnectionIssue } from '../data/connectionIssue'
import { ConnectionIssuePanel } from '../components/ConnectionIssuePanel'
import { LoginFields } from '../components/LoginFields'
import { connectBlocker, type ConnectionAuth } from '../data/connectionAuth'
import { formatRelative } from '../lib/format'
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  Spinner,
  Textarea
} from '../components/ui'

export function WelcomePage() {
  const navigate = useNavigate()
  const host = getWorkspaceHost()
  const projects = useAppStore((state) => state.projects)
  const projectsLoading = useAppStore((state) => state.projectsLoading)
  const trashedProjects = useAppStore((state) => state.trashedProjects)
  const refreshTrashedProjects = useAppStore((state) => state.refreshTrashedProjects)
  const restoreProject = useAppStore((state) => state.restoreProject)
  const purgeProject = useAppStore((state) => state.purgeProject)
  const connection = useAppStore((state) => state.connection)
  const serverInfo = useAppStore((state) => state.serverInfo)
  const createProject = useAppStore((state) => state.createProject)
  const importProject = useAppStore((state) => state.importProject)
  const connect = useAppStore((state) => state.connect)
  const toast = useAppStore((state) => state.toast)
  const connectionIssue = useAppStore((state) => state.connectionIssue)
  const reconnectNow = useAppStore((state) => state.reconnectNow)
  const theme = useAppStore((state) => state.theme)
  const setTheme = useAppStore((state) => state.setTheme)

  const [createOpen, setCreateOpen] = useState(false)
  const [projectTab, setProjectTab] = useState<'active' | 'trash'>('active')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [creating, setCreating] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [url, setUrl] = useState(connection.url)
  const [auth, setAuth] = useState<ConnectionAuth>(connection.auth)
  const authNotice = useAppStore((state) => state.authNotice)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (projectTab === 'trash') void refreshTrashedProjects()
  }, [projectTab, refreshTrashedProjects])

  // 密钥由加密保管库异步读回，连接信息变化时同步到表单
  useEffect(() => {
    setAuth(connection.auth)
  }, [connection.auth.method, connection.auth.username, connection.auth.secret])

  const updateAuth = (patch: Partial<ConnectionAuth>) => {
    setAuth((current) => ({ ...current, ...patch }))
  }

  const open = (id: string) => navigate(`/p/${id}/overview`)

  const submitCreate = async () => {
    if (!name.trim()) return
    setCreating(true)
    try {
      const meta = await createProject(name.trim(), description.trim())
      setCreateOpen(false)
      setName('')
      setDescription('')
      open(meta.id)
    } catch (error) {
      toast(`创建失败：${errorMessage(error)}`, 'error')
    } finally {
      setCreating(false)
    }
  }

  const handleImport = async (file: File) => {
    try {
      const meta = await importProject(file, false)
      open(meta.id)
    } catch (error) {
      const message = errorMessage(error)
      if (message.includes('已存在')) {
        const overwrite = window.confirm(`${message}\n\n是否覆盖导入？该工程当前数据将被替换。`)
        if (overwrite) {
          try {
            const meta = await importProject(file, true)
            open(meta.id)
          } catch (retryError) {
            toast(`导入失败：${errorMessage(retryError)}`, 'error')
          }
        }
        return
      }
      toast(`导入失败：${message}`, 'error')
    } finally {
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const submitConnect = async () => {
    if (!url.trim()) return
    const blocker = connectBlocker(url, auth)
    if (blocker) {
      toast(blocker, 'error')
      return
    }
    setConnecting(true)
    try {
      await connect(url.trim(), auth)
    } catch (error) {
      const issue = useAppStore.getState().connectionIssue
      toast(issue ? formatConnectionIssue(issue) : `连接失败：${errorMessage(error)}`, 'error')
    } finally {
      setConnecting(false)
    }
  }

  return (
    <div className="min-h-screen bg-bg text-ink">
      <header className="mx-auto flex max-w-6xl items-center gap-3 px-5 py-5">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-base font-semibold text-on-accent">
          O
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-tight">OCEditor</p>
          <p className="text-[11px] leading-tight text-muted">原创角色与世界观工作台</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Badge tone={connection.mode === 'remote' ? 'accent' : 'neutral'}>
            {connection.mode === 'remote' ? `${host.connectionLabel} · ${connection.url}` : '本地 · IndexedDB'}
          </Badge>
          <IconButton
            label={`主题：${THEME_LABELS[theme]}（点击切换）`}
            onClick={() => setTheme(cycleTheme(theme))}
          >
            <Icon name={theme === 'light' ? 'sun' : theme === 'dark' ? 'moon' : 'settings'} />
          </IconButton>
          <Link to="/settings" className="btn btn-sm">
            <Icon name="settings" />
            全局设置
          </Link>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-5 pb-16 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="space-y-4">
          <div className="card card-pad space-y-3 bg-gradient-to-br from-surface to-raised/60">
            <h1 className="text-2xl font-semibold tracking-tight">把角色、世界与正文放在同一张桌子上</h1>
            <p className="max-w-2xl text-sm leading-relaxed text-muted">
              角色卡、百科双链、关系图谱、时间线、地图、正文与素材库，共用一个可导出的工程文件。
              {host.mode === 'desktop'
                ? '数据保存在本机内置服务中；也可以让其他设备或浏览器连接同一服务。'
                : '数据默认保存在本机浏览器；也可以连接你自建的 oceditor-server，让同一份工程在多台设备上打开。'}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                <Icon name="plus" />
                新建工程
              </Button>
              <Button onClick={() => fileInput.current?.click()}>
                <Icon name="upload" />
                导入 .oce / JSON
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".oce,.json,application/zip,application/json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void handleImport(file)
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setProjectTab('active')}
                className={`rounded-md px-2 py-1 text-sm font-semibold transition ${
                  projectTab === 'active' ? 'bg-raised text-ink' : 'text-muted hover:text-ink'
                }`}
              >
                工程
              </button>
              <button
                type="button"
                onClick={() => setProjectTab('trash')}
                className={`rounded-md px-2 py-1 text-sm font-semibold transition ${
                  projectTab === 'trash' ? 'bg-raised text-ink' : 'text-muted hover:text-ink'
                }`}
              >
                工程回收站{trashedProjects.length > 0 ? `（${trashedProjects.length}）` : ''}
              </button>
            </div>
            {projectsLoading ? <span className="text-xs text-muted">载入中…</span> : null}
          </div>

          {projectTab === 'trash' ? (
            trashedProjects.length === 0 ? (
              <EmptyState title="工程回收站是空的" description="删除的工程会在这里保留一段时间，可随时恢复。" />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {trashedProjects.map((project) => (
                  <div key={project.id} className="card card-pad space-y-2">
                    <div className="flex w-full items-start justify-between gap-2">
                      <span className="text-sm font-semibold leading-tight">{project.name}</span>
                      <Badge tone="warning">已删除</Badge>
                    </div>
                    <p className="line-clamp-2 min-h-9 text-xs leading-relaxed text-muted">
                      {project.description || '暂无简介'}
                    </p>
                    <span className="text-[11px] text-muted">
                      删除于 {project.deletedAt ? formatRelative(project.deletedAt) : '未知'}
                    </span>
                    <div className="flex items-center gap-2 pt-1">
                      <Button size="sm" variant="primary" onClick={() => void restoreProject(project.id)}>
                        恢复
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          if (!window.confirm(`确认彻底删除「${project.name}」？此操作不可撤销。`)) return
                          void purgeProject(project.id)
                        }}
                      >
                        彻底删除
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : projectsLoading && projects.length === 0 ? (
            <Spinner />
          ) : projects.length === 0 ? (
            <EmptyState
              title="还没有工程"
              description="新建一个空工程，或导入已有的 .oce 工程包继续创作。"
              action={
                <Button variant="primary" onClick={() => setCreateOpen(true)}>
                  新建工程
                </Button>
              }
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {projects.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => open(project.id)}
                  className="card card-pad group flex flex-col items-start gap-2 text-left transition hover:border-accent/40 hover:shadow-sm"
                >
                  <div className="flex w-full items-start justify-between gap-2">
                    <span className="text-sm font-semibold leading-tight">{project.name}</span>
                    <Badge>{project.entityCount} 个实体</Badge>
                  </div>
                  <p className="line-clamp-2 min-h-9 text-xs leading-relaxed text-muted">
                    {project.description || '暂无简介'}
                  </p>
                  <span className="text-[11px] text-muted">
                    更新于 {formatRelative(project.updatedAt)} · revision {project.revision}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          {host.allowManualConnection ? (
            <div className="card card-pad space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="section-title">连接服务器</h2>
                {serverInfo ? <Badge tone="success">已连接</Badge> : null}
              </div>
              <p className="text-xs leading-relaxed text-muted">
                填写本机或局域网内 oceditor-server 的地址。可只写主机或“主机:端口”，缺协议按
                ws、缺端口按 4318 补全。连接失败不会影响本地工程。
              </p>
              <Field label="服务器地址">
                <Input
                  value={url}
                  placeholder="1.2.3.4:4318"
                  onChange={(event) => setUrl(event.target.value)}
                />
              </Field>
              <LoginFields auth={auth} onChange={updateAuth} disabled={connecting} />
              {authNotice ? (
                <p className="rounded-md bg-raised px-3 py-2 text-[11px] leading-relaxed text-muted">
                  {authNotice}
                </p>
              ) : null}
              <ConnectionIssuePanel
                issue={connectionIssue}
                retrying={connecting}
                onRetry={() => {
                  void reconnectNow().catch(() => undefined)
                }}
              />
              <Button
                variant="primary"
                disabled={connecting || !url.trim() || connectBlocker(url, auth) !== null}
                onClick={() => void submitConnect()}
              >
                {connecting ? '连接中…' : '测试连接并切换'}
              </Button>
              {connection.mode === 'remote' ? (
                <div className="space-y-1 rounded-md bg-raised px-3 py-2 text-[11px] leading-relaxed text-muted">
                  <p>地址：{connection.url}</p>
                  {serverInfo ? (
                    <>
                      <p>版本：{serverInfo.version}</p>
                      <p>数据目录：{serverInfo.dataDir || '未知'}</p>
                    </>
                  ) : null}
                </div>
              ) : null}
              {connection.mode === 'remote' ? (
                <Button
                  variant="ghost"
                  onClick={() => useAppStore.getState().disconnect()}
                >
                  断开并回到本地
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="card card-pad space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="section-title">本机内置服务</h2>
                <Badge tone="success">已连接</Badge>
              </div>
              <p className="text-xs leading-relaxed text-muted">
                桌面客户端会自动启动本机服务，工程数据保存在服务端的 SQLite 与资产目录中。
              </p>
              <div className="space-y-1 rounded-md bg-raised px-3 py-2 text-[11px] leading-relaxed text-muted">
                <p className="break-all">地址：{connection.url}</p>
                {serverInfo ? (
                  <>
                    <p>版本：{serverInfo.version}</p>
                    <p className="break-all">数据目录：{serverInfo.dataDir || '未知'}</p>
                  </>
                ) : null}
              </div>
              {host.openDiagnostics ? (
                <Button variant="ghost" onClick={() => host.openDiagnostics?.()}>
                  打开服务诊断
                </Button>
              ) : null}
            </div>
          )}

          <div className="card card-pad space-y-2">
            <h2 className="section-title">排障提示</h2>
            <ul className="space-y-1 text-[11px] leading-relaxed text-muted">
              <li>· 确认服务已启动，终端会打印监听地址、WebSocket 路径与鉴权模式。</li>
              <li>· 远程访问需要在服务端加 --token 并允许来源。</li>
              <li>· GitHub Pages 版本只能连接允许跨域的 server。</li>
              <li>· 仍失败时查看服务端日志中的 CORS 与 401 记录。</li>
            </ul>
          </div>
        </aside>
      </main>

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="新建工程"
        description="工程是最小的导出单位，包含你的全部角色、条目、正文与素材索引。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button variant="primary" disabled={creating || !name.trim()} onClick={() => void submitCreate()}>
              {creating ? '创建中…' : '创建并打开'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="工程名称">
            <Input
              autoFocus
              value={name}
              placeholder="例如：雾港纪事"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field label="简介（可选）">
            <Textarea
              rows={3}
              value={description}
              placeholder="一句话说明这个世界观的核心设定"
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
        </div>
      </Modal>
    </div>
  )
}
