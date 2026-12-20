import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChangeAction, ChangeKind, CommitRecord, EntityChangeRecord } from '@oceditor/core'
import { useAppStore } from '../app/store'
import { errorMessage } from '../data/repository'
import { formatDateTime } from '../lib/format'
import { Badge, Button, EmptyState, Select, Spinner, cn } from '../components/ui'
import type { CommitListItem } from '../data/repository'

const PAGE_SIZE = 50

const KIND_LABELS: Record<ChangeKind, string> = {
  character: '角色',
  worldEntry: '世界观条目',
  relation: '关系',
  event: '事件',
  map: '地图',
  document: '文档',
  settings: '工程设置',
  meta: '工程信息'
}

const SOURCE_LABELS: Record<CommitRecord['source'], string> = {
  local: '本地保存',
  'manual-push': '手动推送',
  'auto-push': '自动推送',
  'snapshot-restore': '快照回滚',
  settings: '设置变更',
  import: '导入',
  repair: '数据修复',
  'branch-switch': '分支切换',
  'project-restore': '工程还原'
}

const SOURCE_TONES: Record<CommitRecord['source'], 'neutral' | 'accent' | 'warning'> = {
  local: 'neutral',
  'manual-push': 'accent',
  'auto-push': 'accent',
  'snapshot-restore': 'warning',
  settings: 'neutral',
  import: 'neutral',
  repair: 'warning',
  'branch-switch': 'accent',
  'project-restore': 'warning'
}

const ACTION_LABELS: Record<ChangeAction, string> = {
  added: '新增',
  removed: '删除',
  modified: '修改'
}

const ACTION_TONES: Record<ChangeAction, 'success' | 'danger' | 'warning'> = {
  added: 'success',
  removed: 'danger',
  modified: 'warning'
}

function actionSummary(item: CommitListItem): string {
  const parts: string[] = []
  if (item.summary.added) parts.push(`+${item.summary.added}`)
  if (item.summary.modified) parts.push(`~${item.summary.modified}`)
  if (item.summary.removed) parts.push(`-${item.summary.removed}`)
  return parts.length ? parts.join(' ') : '无实体变更'
}

function FieldDiff({ change }: { change: EntityChangeRecord }) {
  if (!change.fields || change.fields.length === 0) return null
  return (
    <ul className="mt-1 space-y-1 border-l-2 border-line pl-3">
      {change.fields.map((field) => (
        <li key={field.path} className="space-y-0.5 text-[11px]">
          <p className="font-mono text-muted">{field.path}</p>
          {field.before !== undefined ? (
            <p className="break-all text-danger line-through decoration-danger/40">{field.before || '（空）'}</p>
          ) : null}
          {field.after !== undefined ? (
            <p className="break-all text-success">{field.after || '（空）'}</p>
          ) : null}
        </li>
      ))}
      {change.fields.some((field) => field.truncated) ? (
        <li className="text-[10px] text-muted">部分字段值过长，已截断显示。</li>
      ) : null}
    </ul>
  )
}

export function HistoryPanel() {
  const project = useAppStore((state) => state.project)
  const listCommits = useAppStore((state) => state.listCommits)
  const readCommit = useAppStore((state) => state.readCommit)
  const toast = useAppStore((state) => state.toast)
  const branches = useAppStore((state) => state.branches)
  const currentBranchId = useAppStore((state) => state.currentBranchId)
  const createBranch = useAppStore((state) => state.createBranch)
  const renameBranch = useAppStore((state) => state.renameBranch)
  const deleteBranch = useAppStore((state) => state.deleteBranch)
  const switchBranch = useAppStore((state) => state.switchBranch)

  const projectId = project?.id ?? null
  const [items, setItems] = useState<CommitListItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [branchFilter, setBranchFilter] = useState<string>('all')

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<CommitRecord | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const branchById = useMemo(() => new Map(branches.map((branch) => [branch.id, branch])), [branches])
  const currentBranch = currentBranchId ? branchById.get(currentBranchId) : undefined
  const activeBranchId = branchFilter === 'all' ? undefined : branchFilter

  const load = useCallback(async () => {
    if (!projectId) {
      setItems([])
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const page = await listCommits({
        limit: PAGE_SIZE,
        ...(activeBranchId ? { branchId: activeBranchId } : {})
      })
      setItems(page)
      setHasMore(page.length === PAGE_SIZE)
    } catch (error) {
      setLoadError(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [projectId, listCommits, activeBranchId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      setDetailError(null)
      return
    }
    let alive = true
    setDetailLoading(true)
    setDetailError(null)
    readCommit(selectedId)
      .then((record) => {
        if (alive) setDetail(record)
      })
      .catch((error) => {
        if (alive) {
          setDetail(null)
          setDetailError(errorMessage(error))
        }
      })
      .finally(() => {
        if (alive) setDetailLoading(false)
      })
    return () => {
      alive = false
    }
  }, [selectedId, readCommit])

  async function loadMore() {
    const last = items[items.length - 1]
    if (!last) return
    setLoadingMore(true)
    try {
      const page = await listCommits({
        limit: PAGE_SIZE,
        before: last.createdAt,
        ...(activeBranchId ? { branchId: activeBranchId } : {})
      })
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id))
        return [...current, ...page.filter((item) => !seen.has(item.id))]
      })
      setHasMore(page.length === PAGE_SIZE)
    } catch (error) {
      toast(`加载更多历史失败：${errorMessage(error)}`, 'error')
    } finally {
      setLoadingMore(false)
    }
  }

  const handleCreateBranch = async () => {
    const name = window.prompt('新分支名称')
    if (!name?.trim()) return
    try {
      await createBranch({ name: name.trim() })
      setBranchFilter('all')
    } catch (error) {
      toast(`创建分支失败：${errorMessage(error)}`, 'error')
    }
  }

  const handleRenameBranch = async () => {
    if (!currentBranch) return
    const name = window.prompt('分支新名称', currentBranch.name)
    if (!name?.trim() || name.trim() === currentBranch.name) return
    try {
      await renameBranch(currentBranch.id, name.trim())
    } catch (error) {
      toast(`重命名失败：${errorMessage(error)}`, 'error')
    }
  }

  const handleDeleteBranch = async () => {
    if (!currentBranch) return
    if (!window.confirm(`确认删除分支「${currentBranch.name}」？该分支的提交记录仍会保留。`)) return
    try {
      await deleteBranch(currentBranch.id)
      setBranchFilter('all')
    } catch (error) {
      toast(`删除分支失败：${errorMessage(error)}`, 'error')
    }
  }

  const handleSwitchBranch = async (branchId: string) => {
    if (!window.confirm('切换分支会先保存当前分支，再恢复到目标分支的最新状态，确定继续？')) return
    try {
      await switchBranch(branchId)
      setBranchFilter('all')
    } catch (error) {
      toast(`切换分支失败：${errorMessage(error)}`, 'error')
    }
  }

  return (
    <div className="space-y-3">
      <div className="card-pad flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted">分支</span>
        <Select
          value={branchFilter}
          onChange={(event) => setBranchFilter(event.target.value)}
          className="w-44 !py-1.5 text-xs"
        >
          <option value="all">全部提交</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
              {branch.id === currentBranchId ? ' · 当前' : ''}
            </option>
          ))}
        </Select>
        {currentBranch && branchFilter === currentBranch.id ? (
          <Badge tone="accent">{currentBranch.name}</Badge>
        ) : currentBranch ? (
          <span className="text-xs text-muted">当前分支：{currentBranch.name}</span>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" onClick={() => void handleCreateBranch()}>
            新建分支
          </Button>
          {currentBranch ? (
            <>
              <Button size="sm" onClick={() => void handleRenameBranch()}>
                重命名
              </Button>
              {currentBranch.name !== 'main' ? (
                <Button size="sm" variant="danger" onClick={() => void handleDeleteBranch()}>
                  删除分支
                </Button>
              ) : null}
              {branchFilter !== 'all' && branchFilter !== currentBranchId ? (
                <Button size="sm" onClick={() => void handleSwitchBranch(branchFilter)}>
                  切换到该分支
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
      <div className="space-y-2">
        {loadError ? (
          <div className="card-pad space-y-2 text-sm text-danger">
            <p>读取推送历史失败：{loadError}</p>
            <Button size="sm" onClick={() => void load()}>
              重试
            </Button>
          </div>
        ) : loading ? (
          <Spinner label="读取推送历史…" />
        ) : items.length === 0 ? (
          <EmptyState
            title="还没有推送记录"
            description="每次保存或推送后，这里会记录本次新增、删除与修改的内容。"
          />
        ) : (
          <>
            {items.map((item) => {
              const branch = item.branchId ? branchById.get(item.branchId) : undefined
              return (
                <div key={item.id} className="relative pl-4">
                  <span className="absolute bottom-0 left-[5px] top-0 w-px bg-line" aria-hidden />
                  <span
                    className="absolute left-[2px] top-4 h-2 w-2 rounded-full ring-2 ring-surface"
                    style={{ backgroundColor: branch?.color ?? '#94a3b8' }}
                    aria-hidden
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={cn(
                      'card w-full space-y-1.5 p-3 text-left transition hover:border-accent/50',
                      selectedId === item.id && 'border-accent bg-accent-soft/40'
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={SOURCE_TONES[item.source]}>{SOURCE_LABELS[item.source]}</Badge>
                      {branch ? <Badge tone="neutral">{branch.name}</Badge> : null}
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                        {item.label ?? actionSummary(item)}
                      </span>
                    </div>
                    <p className="text-xs text-muted">
                      revision {item.revision} · {actionSummary(item)}
                    </p>
                    <p className="text-xs text-muted">{formatDateTime(item.createdAt)}</p>
                  </button>
                </div>
              )
            })}
            {hasMore ? (
              <Button size="sm" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? '加载中…' : '加载更多'}
              </Button>
            ) : null}
          </>
        )}
      </div>

      <div className="card-pad min-w-0">
        {!selectedId ? (
          <EmptyState title="选择一条推送记录" description="查看本次提交新增、删除与修改的具体内容。" />
        ) : detailLoading ? (
          <Spinner label="读取提交详情…" />
        ) : detailError ? (
          <div className="space-y-3 text-sm text-danger">
            <p>读取提交详情失败：{detailError}</p>
            <Button size="sm" onClick={() => setSelectedId(selectedId)}>
              重试
            </Button>
          </div>
        ) : detail ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-ink">
                    {detail.label ?? SOURCE_LABELS[detail.source]}
                  </h2>
                  <Badge tone={SOURCE_TONES[detail.source]}>{SOURCE_LABELS[detail.source]}</Badge>
                  {detail.branchId && branchById.get(detail.branchId) ? (
                    <Badge tone="neutral">{branchById.get(detail.branchId)!.name}</Badge>
                  ) : null}
                </div>
                <p className="text-xs text-muted">
                  revision {detail.revision} · 新增 {detail.summary.added} · 修改{' '}
                  {detail.summary.modified} · 删除 {detail.summary.removed} ·{' '}
                  {formatDateTime(detail.createdAt)}
                </p>
                <p className="break-all font-mono text-[10px] text-muted">{detail.id}</p>
              </div>
            </div>

            {detail.changes.length === 0 ? (
              <p className="text-xs text-muted">本次提交没有记录到实体变化。</p>
            ) : (
              <ul className="space-y-2">
                {detail.changes.map((change) => (
                  <li key={`${change.kind}-${change.id}`} className="rounded-lg border border-line px-3 py-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                      <Badge tone={ACTION_TONES[change.action]}>{ACTION_LABELS[change.action]}</Badge>
                      <span className="shrink-0 text-muted">{KIND_LABELS[change.kind] ?? change.kind}</span>
                      <span className="min-w-0 flex-1 truncate text-ink">{change.label}</span>
                      <span className="shrink-0 font-mono text-[10px] text-muted">{change.id}</span>
                    </div>
                    <FieldDiff change={change} />
                  </li>
                ))}
              </ul>
            )}
            {detail.truncated ? (
              <p className="text-xs text-muted">本次变更较多，仅记录了部分内容。</p>
            ) : null}
          </div>
        ) : null}
      </div>
      </div>
    </div>
  )
}
