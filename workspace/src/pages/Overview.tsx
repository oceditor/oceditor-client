import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  activitySeries,
  buildGraph,
  createCharacter,
  createDocument,
  createWorldEntry,
  liveList,
  projectStats,
  type ActivityPoint,
  type EntityKind
} from '@oceditor/core'
import { useAppStore } from '../app/store'
import { ActivityChart, BarChart, DonutChart } from '../components/charts'
import { formatRelative } from '../lib/format'
import { Badge, Button, EmptyState, Icon, PageHeader, Spinner } from '../components/ui'

const KIND_LABEL: Record<EntityKind, string> = {
  character: '角色',
  worldEntry: '条目',
  relation: '关系',
  event: '事件',
  map: '地图',
  document: '正文'
}

const KIND_PATH: Record<EntityKind, string> = {
  character: 'characters',
  worldEntry: 'world',
  relation: 'graph',
  event: 'timeline',
  map: 'maps',
  document: 'write'
}

const RELATION_COLORS: Record<string, string> = {
  rose: '#e11d48',
  sky: '#0284c7',
  red: '#dc2626',
  teal: '#0d9488',
  amber: '#d97706',
  pink: '#db2777',
  violet: '#7c3aed',
  slate: '#64748b',
  orange: '#ea580c',
  emerald: '#059669',
  stone: '#78716c'
}

export function OverviewPage() {
  const { pid } = useParams<{ pid: string }>()
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const projectLoading = useAppStore((state) => state.projectLoading)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const listCommits = useAppStore((state) => state.listCommits)
  const [activity, setActivity] = useState<ActivityPoint[]>([])
  const revision = project?.revision ?? null

  useEffect(() => {
    let alive = true
    void listCommits({ limit: 200 })
      .then((items) => {
        if (alive) setActivity(activitySeries(items))
      })
      .catch(() => {
        if (alive) setActivity([])
      })
    return () => {
      alive = false
    }
  }, [listCommits, revision])

  if (projectLoading && !project) return <Spinner label="正在打开工程…" />
  if (!project) {
    return <EmptyState title="尚未打开工程" description="请从欢迎页选择一个工程。" />
  }

  const stats = projectStats(project)
  const graph = buildGraph(project)
  const isolated = graph.nodes.filter((node) => node.degree === 0).slice(0, 8)
  const categoryIds = new Set(project.settings.categories.map((category) => category.id))
  const uncategorized = liveList(project.entities.worldEntries)
    .filter((entry) => !categoryIds.has(entry.categoryId))
    .slice(0, 8)

  const create = (kind: EntityKind) => {
    if (kind === 'character') {
      const character = createCharacter()
      updateEntity('character', character)
      navigate(`/p/${project.id}/characters/${character.id}`)
      return
    }
    if (kind === 'worldEntry') {
      const category = project.settings.categories[0]
      if (!category) return
      const entry = createWorldEntry({ categoryId: category.id })
      updateEntity('worldEntry', entry)
      navigate(`/p/${project.id}/world/${entry.id}`)
      return
    }
    const doc = createDocument({ order: project.entities.documents.length })
    updateEntity('document', doc)
    navigate(`/p/${project.id}/write/${doc.id}`)
  }

  const counters = [
    { label: '角色', value: stats.characters, path: 'characters' },
    { label: '世界观条目', value: stats.worldEntries, path: 'world' },
    { label: '关系', value: stats.relations, path: 'graph' },
    { label: '时间线事件', value: stats.events, path: 'timeline' },
    { label: '正文文档', value: stats.documents, path: 'write' },
    { label: '素材', value: stats.assets, path: 'assets' }
  ]

  const kindData = stats.kindTotals.map((item) => ({ label: item.label, value: item.count }))
  const relationData = stats.relationTypeCounts.slice(0, 8).map((item) => ({
    label: item.name,
    value: item.count,
    color: RELATION_COLORS[item.color] ?? '#8a5a3b'
  }))
  const importanceData = [5, 4, 3, 2, 1].map((level) => ({
    label: `${'★'.repeat(level)}`,
    value: stats.eventImportance[String(level)] ?? 0
  }))

  return (
    <div className="space-y-6">
      <PageHeader
        title={project.name}
        description={project.description || '还没有写简介，可在工程设置中补充。'}
        actions={
          <>
            <Button variant="primary" onClick={() => create('character')}>
              <Icon name="plus" />
              新角色
            </Button>
            <Button onClick={() => create('worldEntry')}>
              <Icon name="plus" />
              新条目
            </Button>
            <Button onClick={() => create('document')}>
              <Icon name="plus" />
              新章节
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {counters.map((counter) => (
          <button
            key={counter.label}
            type="button"
            onClick={() => navigate(`/p/${project.id}/${counter.path}`)}
            className="card px-4 py-3 text-left transition hover:border-accent/40"
          >
            <span className="block text-2xl font-semibold tabular-nums">{counter.value}</span>
            <span className="block text-xs text-muted">{counter.label}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card card-pad space-y-3">
          <h2 className="section-title">内容分布</h2>
          <DonutChart data={kindData} />
        </section>
        <section className="card card-pad space-y-3">
          <h2 className="section-title">关系类型</h2>
          {relationData.length === 0 ? (
            <p className="text-xs text-muted">还没有关系。</p>
          ) : (
            <BarChart data={relationData} />
          )}
        </section>
        <section className="card card-pad space-y-3">
          <h2 className="section-title">事件重要性</h2>
          {importanceData.every((item) => item.value === 0) ? (
            <p className="text-xs text-muted">还没有时间线事件。</p>
          ) : (
            <BarChart data={importanceData} />
          )}
        </section>
      </div>

      <section className="card card-pad space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="section-title">近 30 天提交活跃度</h2>
          <Badge tone="accent">{activity.reduce((sum, point) => sum + point.count, 0)} 次提交</Badge>
        </div>
        <ActivityChart data={activity} />
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="card card-pad space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="section-title">最近编辑</h2>
            <Button size="sm" variant="ghost" onClick={() => navigate(`/p/${project.id}/characters`)}>
              全部角色
            </Button>
          </div>
          {stats.recent.length === 0 ? (
            <p className="text-xs text-muted">还没有内容。先从第一个角色开始。</p>
          ) : (
            <ul className="divide-y divide-line/70">
              {stats.recent.map((item) => (
                <li key={`${item.kind}:${item.id}`}>
                  <button
                    type="button"
                    onClick={() => navigate(`/p/${project.id}/${KIND_PATH[item.kind]}/${item.id}`)}
                    className="flex w-full items-center gap-3 py-2 text-left transition hover:text-accent"
                  >
                    <span className="w-10 shrink-0 text-[11px] text-muted">{KIND_LABEL[item.kind]}</span>
                    <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
                    <span className="shrink-0 text-[11px] text-muted">{formatRelative(item.updatedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-4">
          <section className="card card-pad space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="section-title">写作进度</h2>
              <Badge tone="accent">{stats.totalWords.toLocaleString('zh-CN')} 字</Badge>
            </div>
            <div className="space-y-1">
              <div className="h-2 overflow-hidden rounded-full bg-raised">
                <div
                  className="h-full rounded-full bg-accent transition-all"
                  style={{
                    width: `${stats.documents === 0 ? 0 : Math.round((((stats.documentStatus.final ?? 0) / stats.documents) * 100))}%`
                  }}
                />
              </div>
              <p className="text-[11px] text-muted">
                {stats.documents} 篇正文，{stats.documentStatus.final ?? 0} 篇已完成。
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {stats.tags.slice(0, 10).map((tag) => (
                <span key={tag.tag} className="chip">
                  {tag.tag} · {tag.count}
                </span>
              ))}
              {stats.tags.length === 0 ? <span className="text-[11px] text-muted">还没有标签</span> : null}
            </div>
          </section>

          <section className="card card-pad space-y-2">
            <h2 className="section-title">孤岛角色</h2>
            {isolated.length === 0 ? (
              <p className="text-[11px] text-muted">所有角色都至少有一条关系。</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {isolated.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => navigate(`/p/${project.id}/characters/${node.id}`)}
                    className="chip hover:border-accent/50 hover:text-accent"
                  >
                    {node.name}
                  </button>
                ))}
              </div>
            )}
          </section>

          {uncategorized.length > 0 ? (
            <section className="card card-pad space-y-2">
              <h2 className="section-title">分类缺失的条目</h2>
              <div className="flex flex-wrap gap-1.5">
                {uncategorized.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => navigate(`/p/${project.id}/world/${entry.id}`)}
                    className="chip hover:border-accent/50 hover:text-accent"
                  >
                    {entry.title}
                  </button>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <p className="text-[11px] text-muted">
        revision {project.revision} · 更新于 {formatRelative(project.updatedAt)} ·{' '}
        {project.assetIndex.length} 个素材
      </p>
    </div>
  )
}
