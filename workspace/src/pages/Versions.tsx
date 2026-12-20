import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toOce, type Entities, type Project, type SnapshotKind, type SnapshotMeta } from '@oceditor/core'
import { useAppStore } from '../app/store'
import { errorMessage } from '../data/repository'
import { downloadBlob } from '../lib/download'
import { formatBytes, formatDateTime } from '../lib/format'
import { Badge, Button, EmptyState, Field, Input, Modal, PageHeader, Spinner, cn } from '../components/ui'
import { HistoryPanel } from './VersionsHistory'

type CollectionKey = keyof Entities

const COLLECTIONS: ReadonlyArray<{ key: CollectionKey; label: string }> = [
  { key: 'characters', label: '角色' },
  { key: 'worldEntries', label: '世界观条目' },
  { key: 'relations', label: '关系' },
  { key: 'events', label: '事件' },
  { key: 'maps', label: '地图' },
  { key: 'documents', label: '文档' }
]

const KIND_LABELS: Record<SnapshotKind, string> = {
  auto: '自动',
  manual: '手动',
  'pre-restore': '回滚前',
  'pre-migrate': '迁移前',
  'branch-base': '分支起点'
}

const KIND_TONES: Record<SnapshotKind, 'neutral' | 'accent' | 'warning'> = {
  auto: 'neutral',
  manual: 'accent',
  'pre-restore': 'warning',
  'pre-migrate': 'warning',
  'branch-base': 'accent'
}

const ACTION_LABELS: Record<EntityChange['action'], string> = {
  added: '新增',
  removed: '删除',
  modified: '修改'
}

const ACTION_TONES: Record<EntityChange['action'], 'success' | 'danger' | 'warning'> = {
  added: 'success',
  removed: 'danger',
  modified: 'warning'
}

interface DiffCount {
  added: number
  removed: number
  modified: number
}

interface EntityChange {
  action: 'added' | 'removed' | 'modified'
  collection: string
  label: string
  id: string
}

interface ProjectDiff {
  counts: Record<CollectionKey, DiffCount>
  changes: EntityChange[]
  total: number
}

function entityLabel(entity: { id: string }): string {
  const record = entity as unknown as Record<string, unknown>
  for (const key of ['name', 'title', 'label'] as const) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return entity.id
}

function computeDiff(current: Project, snapshot: Project): ProjectDiff {
  const counts = Object.fromEntries(
    COLLECTIONS.map((collection) => [collection.key, { added: 0, removed: 0, modified: 0 }])
  ) as Record<CollectionKey, DiffCount>
  const changes: EntityChange[] = []
  let total = 0

  for (const collection of COLLECTIONS) {
    const currentList = current.entities[collection.key] as Array<{ id: string }>
    const snapshotList = snapshot.entities[collection.key] as Array<{ id: string }>
    const currentMap = new Map(currentList.map((entity) => [entity.id, entity]))
    const snapshotMap = new Map(snapshotList.map((entity) => [entity.id, entity]))
    const stat = counts[collection.key]

    for (const entity of currentList) {
      const old = snapshotMap.get(entity.id)
      if (!old) {
        stat.added += 1
        total += 1
        changes.push({
          action: 'added',
          collection: collection.label,
          label: entityLabel(entity),
          id: entity.id
        })
      } else if (JSON.stringify(old) !== JSON.stringify(entity)) {
        stat.modified += 1
        total += 1
        changes.push({
          action: 'modified',
          collection: collection.label,
          label: entityLabel(entity),
          id: entity.id
        })
      }
    }

    for (const entity of snapshotList) {
      if (!currentMap.has(entity.id)) {
        stat.removed += 1
        total += 1
        changes.push({
          action: 'removed',
          collection: collection.label,
          label: entityLabel(entity),
          id: entity.id
        })
      }
    }
  }

  return { counts, changes: changes.slice(0, 10), total }
}

function snapshotFilename(project: Project, snapshot: SnapshotMeta): string {
  const base = project.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'oceditor'
  return `${base}-${snapshot.id}.oce`
}

export function VersionsPage() {
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const listSnapshots = useAppStore((state) => state.listSnapshots)
  const createSnapshot = useAppStore((state) => state.createSnapshot)
  const readSnapshot = useAppStore((state) => state.readSnapshot)
  const restoreSnapshot = useAppStore((state) => state.restoreSnapshot)
  const flush = useAppStore((state) => state.flush)
  const toast = useAppStore((state) => state.toast)

  const projectId = project?.id ?? null
  const [tab, setTab] = useState<'snapshots' | 'history'>('snapshots')
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [selected, setSelected] = useState<SnapshotMeta | null>(null)
  const [snapshotProject, setSnapshotProject] = useState<Project | null>(null)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [readNonce, setReadNonce] = useState(0)

  const [createOpen, setCreateOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [creating, setCreating] = useState(false)

  const [restoreTarget, setRestoreTarget] = useState<SnapshotMeta | null>(null)
  const [restoring, setRestoring] = useState(false)

  const reload = useCallback(async () => {
    if (!projectId) {
      setSnapshots([])
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const items = await listSnapshots()
      setSnapshots([...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
    } catch (error) {
      setLoadError(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [projectId, listSnapshots])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    if (!selected) {
      setSnapshotProject(null)
      setReadError(null)
      return
    }
    let alive = true
    setReading(true)
    setReadError(null)
    readSnapshot(selected.id)
      .then((value) => {
        if (alive) setSnapshotProject(value)
      })
      .catch((error) => {
        if (alive) {
          setSnapshotProject(null)
          setReadError(errorMessage(error))
        }
      })
      .finally(() => {
        if (alive) setReading(false)
      })
    return () => {
      alive = false
    }
  }, [selected, readSnapshot, readNonce])

  const diff = useMemo(
    () => (project && snapshotProject ? computeDiff(project, snapshotProject) : null),
    [project, snapshotProject]
  )

  async function handleCreate() {
    setCreating(true)
    try {
      const meta = await createSnapshot(label.trim() || undefined)
      setCreateOpen(false)
      setLabel('')
      toast(`已创建快照（revision ${meta.revision}）`, 'success')
      await reload()
    } catch (error) {
      toast(`创建快照失败：${errorMessage(error)}`, 'error')
    } finally {
      setCreating(false)
    }
  }

  async function handleRestore() {
    if (!restoreTarget) return
    setRestoring(true)
    try {
      await flush()
      await restoreSnapshot(restoreTarget.id)
      setRestoreTarget(null)
      setSelected(null)
      setSnapshotProject(null)
      await reload()
    } catch (error) {
      toast(`回滚失败：${errorMessage(error)}`, 'error')
    } finally {
      setRestoring(false)
    }
  }

  function handleExportSnapshot(snapshot: SnapshotMeta) {
    if (!project || !snapshotProject) return
    try {
      const payload = toOce(snapshotProject, [])
      downloadBlob(
        new Blob([payload.slice().buffer], { type: 'application/zip' }),
        snapshotFilename(project, snapshot)
      )
      toast('快照已导出为 .oce（不含资产）', 'success')
    } catch (error) {
      toast(`导出快照失败：${errorMessage(error)}`, 'error')
    }
  }

  if (!project) {
    return (
      <div>
        <PageHeader title="版本历史" description="查看与恢复工程快照。" />
        <EmptyState
          title="尚未打开工程"
          description="请从欢迎页打开一个工程后再查看版本历史。"
          action={<Button onClick={() => navigate('/')}>返回欢迎页</Button>}
        />
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="版本历史"
        description={`${project.name} · 当前 revision ${project.revision}`}
        actions={
          tab === 'snapshots' ? (
            <>
              <Button onClick={() => void reload()} disabled={loading}>
                刷新
              </Button>
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                新建快照
              </Button>
            </>
          ) : null
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(
          [
            { value: 'snapshots', label: '快照' },
            { value: 'history', label: '推送历史' }
          ] as const
        ).map((item) => (
          <button
            key={item.value}
            type="button"
            onClick={() => setTab(item.value)}
            className={cn(
              'rounded-md border px-3 py-1.5 text-sm transition',
              tab === item.value
                ? 'border-accent bg-accent-soft font-medium text-accent'
                : 'border-line text-muted hover:bg-raised hover:text-ink'
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'history' ? (
        <HistoryPanel />
      ) : (
        <>
      {loadError ? (
        <div className="card-pad mb-4 flex flex-wrap items-center gap-3 border-danger/40 text-sm text-danger">
          <span className="min-w-0 flex-1">读取快照失败：{loadError}</span>
          <Button size="sm" onClick={() => void reload()}>
            重试
          </Button>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <div className="space-y-2">
          {loading ? (
            <Spinner label="读取快照…" />
          ) : snapshots.length === 0 ? (
            <EmptyState
              title="还没有快照"
              description="手动创建快照后，可随时回滚或导出当前版本。"
              action={
                <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                  新建快照
                </Button>
              }
            />
          ) : (
            snapshots.map((snapshot) => (
              <button
                key={snapshot.id}
                type="button"
                onClick={() => setSelected(snapshot)}
                className={cn(
                  'card w-full space-y-2 p-3 text-left transition hover:border-accent/50',
                  selected?.id === snapshot.id && 'border-accent bg-accent-soft/40'
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={KIND_TONES[snapshot.kind]}>{KIND_LABELS[snapshot.kind]}</Badge>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                    {snapshot.label ?? '未命名快照'}
                  </span>
                </div>
                <p className="text-xs text-muted">
                  revision {snapshot.revision} · {snapshot.entityCount} 个实体 · {formatBytes(snapshot.sizeBytes)}
                </p>
                <p className="text-xs text-muted">{formatDateTime(snapshot.createdAt)}</p>
              </button>
            ))
          )}
        </div>

        <div className="card-pad min-w-0">
          {!selected ? (
            <EmptyState title="选择一个快照" description="查看与当前工程的差异，并回滚或导出该快照。" />
          ) : reading ? (
            <Spinner label="读取快照内容…" />
          ) : readError ? (
            <div className="space-y-3 text-sm text-danger">
              <p>读取快照失败：{readError}</p>
              <Button size="sm" onClick={() => setReadNonce((value) => value + 1)}>
                重试
              </Button>
            </div>
          ) : snapshotProject ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-ink">{selected.label ?? '未命名快照'}</h2>
                    <Badge tone={KIND_TONES[selected.kind]}>{KIND_LABELS[selected.kind]}</Badge>
                  </div>
                  <p className="text-xs text-muted">
                    revision {selected.revision} · {selected.entityCount} 个实体 ·{' '}
                    {formatBytes(selected.sizeBytes)} · {formatDateTime(selected.createdAt)}
                  </p>
                  <p className="break-all font-mono text-[10px] text-muted">{selected.id}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="danger" size="sm" onClick={() => setRestoreTarget(selected)}>
                    回滚
                  </Button>
                  <Button size="sm" onClick={() => handleExportSnapshot(selected)}>
                    导出 .oce
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => toast('当前版本（v1）暂不支持修改快照标签', 'info')}
                  >
                    打标签
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="section-title">与当前工程的差异</h3>
                  <p className="text-[11px] text-muted">新增/修改以当前工程为准，删除指快照中的实体已不存在。</p>
                </div>
                <div className="overflow-hidden rounded-xl border border-line">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-raised text-muted">
                      <tr>
                        <th className="px-3 py-2 font-medium">实体集合</th>
                        <th className="px-3 py-2 text-right font-medium">新增</th>
                        <th className="px-3 py-2 text-right font-medium">删除</th>
                        <th className="px-3 py-2 text-right font-medium">修改</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {COLLECTIONS.map((collection) => {
                        const stat = diff?.counts[collection.key]
                        return (
                          <tr key={collection.key}>
                            <td className="px-3 py-2 text-ink">{collection.label}</td>
                            <td className="px-3 py-2 text-right text-success">
                              {stat?.added ?? 0}
                            </td>
                            <td className="px-3 py-2 text-right text-danger">{stat?.removed ?? 0}</td>
                            <td className="px-3 py-2 text-right text-warning">
                              {stat?.modified ?? 0}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="section-title">实体级变化（前 10 条）</h3>
                {!diff || diff.total === 0 ? (
                  <p className="text-xs text-muted">快照内容与当前工程一致。</p>
                ) : (
                  <>
                    <ul className="space-y-1.5">
                      {diff.changes.map((change) => (
                        <li
                          key={`${change.action}-${change.collection}-${change.id}`}
                          className="flex min-w-0 items-center gap-2 text-xs"
                        >
                          <Badge tone={ACTION_TONES[change.action]}>{ACTION_LABELS[change.action]}</Badge>
                          <span className="shrink-0 text-muted">{change.collection}</span>
                          <span className="min-w-0 flex-1 truncate text-ink">{change.label}</span>
                          <span className="shrink-0 font-mono text-[10px] text-muted">{change.id}</span>
                        </li>
                      ))}
                    </ul>
                    {diff.total > diff.changes.length ? (
                      <p className="text-xs text-muted">
                        另有 {diff.total - diff.changes.length} 条变化未列出。
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
        </>
      )}

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="新建快照"
        description="快照会记录当前工程的全部实体，可用于日后回滚。"
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleCreate()} disabled={creating}>
              {creating ? '创建中…' : '创建'}
            </Button>
          </>
        }
      >
        <Field label="标签（可选）" hint="例如：完成第二章初稿">
          <Input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="快照标签" />
        </Field>
      </Modal>

      <Modal
        open={restoreTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRestoreTarget(null)
        }}
        title="回滚到该快照"
        description={
          restoreTarget
            ? `将工程恢复到「${restoreTarget.label ?? '未命名快照'}」（revision ${restoreTarget.revision}）。回滚前会自动创建 pre-restore 快照，当前工程内容将被覆盖。`
            : undefined
        }
        footer={
          <>
            <Button onClick={() => setRestoreTarget(null)}>取消</Button>
            <Button variant="danger" onClick={() => void handleRestore()} disabled={restoring}>
              {restoring ? '回滚中…' : '确认回滚'}
            </Button>
          </>
        }
      />
    </div>
  )
}
