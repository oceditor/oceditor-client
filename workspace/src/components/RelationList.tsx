import { useMemo, useState } from 'react'
import { relationRows, type Project, type RelationRow } from '@oceditor/core'
import { Badge, Button, EmptyState, Icon, Input, Select, cn } from './ui'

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

function relationColor(color: string): string {
  return RELATION_COLORS[color] ?? '#94a3b8'
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

function downloadCsv(rows: RelationRow[]): void {
  const header = ['起点', '关系类型', '终点', '方向', '强度', '标签', '备注', '更新时间']
  const lines = [header.map(csvCell).join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.fromName,
        row.typeName,
        row.toName,
        row.directed ? '有向' : '无向',
        String(row.strength),
        row.label ?? '',
        row.notes ?? '',
        row.updatedAt
      ]
        .map((value) => csvCell(value))
        .join(',')
    )
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'relations.csv'
  anchor.click()
  URL.revokeObjectURL(url)
}

export function RelationList({
  project,
  onPreview,
  onDelete
}: {
  project: Project
  onPreview: (row: RelationRow) => void
  onDelete: (relationId: string) => void
}) {
  const rows = useMemo(() => relationRows(project), [project])
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return rows.filter((row) => {
      if (typeFilter !== 'all' && row.typeId !== typeFilter) return false
      if (!needle) return true
      return (
        row.fromName.toLowerCase().includes(needle) ||
        row.toName.toLowerCase().includes(needle) ||
        (row.label ?? '').toLowerCase().includes(needle) ||
        (row.notes ?? '').toLowerCase().includes(needle)
      )
    })
  }, [rows, query, typeFilter])

  const selected = selectedId ? rows.find((row) => row.id === selectedId) : undefined

  if (rows.length === 0) {
    return (
      <EmptyState
        title="还没有关系"
        description="在图谱视图或本页新建关系后，这里会显示完整的关系总列表。"
      />
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={query}
          placeholder="搜索角色、标签或备注…"
          onChange={(event) => setQuery(event.target.value)}
          className="h-8 w-56 !py-1 text-xs"
        />
        <Select
          value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value)}
          className="w-36 !py-1.5 text-xs"
        >
          <option value="all">全部类型</option>
          {project.settings.relationTypes.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </Select>
        <span className="text-xs text-muted">共 {filtered.length} 条</span>
        <Button
          size="sm"
          className="ml-auto"
          onClick={() => downloadCsv(filtered)}
          disabled={filtered.length === 0}
        >
          <Icon name="download" />
          导出 CSV
        </Button>
      </div>

      {selected ? (
        <div className="card-pad space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">{selected.typeName}</Badge>
            <span className="text-sm font-medium text-ink">
              {selected.fromName}
              <span className="mx-1 text-muted">{selected.directed ? '→' : '—'}</span>
              {selected.toName}
            </span>
            <span className="text-xs text-muted">强度 {selected.strength} / 5</span>
            <div className="ml-auto flex items-center gap-2">
              <Button size="sm" onClick={() => onPreview(selected)}>
                <Icon name="share" />
                在图中预览
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  if (!window.confirm('确认删除这条关系？')) return
                  onDelete(selected.id)
                  setSelectedId(null)
                }}
              >
                删除
              </Button>
            </div>
          </div>
          {selected.label ? <p className="text-xs text-muted">标签：{selected.label}</p> : null}
          {selected.notes ? <p className="text-xs leading-relaxed text-muted">{selected.notes}</p> : null}
          {selected.tags.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {selected.tags.map((tag) => (
                <span key={tag} className="chip">
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="card overflow-hidden">
        <div className="max-h-[calc(100vh-320px)] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 font-medium">起点</th>
                <th className="px-3 py-2 font-medium">关系</th>
                <th className="px-3 py-2 font-medium">终点</th>
                <th className="px-3 py-2 font-medium">强度</th>
                <th className="px-3 py-2 font-medium">更新</th>
                <th className="px-3 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const warning = row.fromDeleted || row.toDeleted
                return (
                  <tr
                    key={row.id}
                    onClick={() => setSelectedId(row.id === selectedId ? null : row.id)}
                    className={cn(
                      'cursor-pointer border-b border-line/60 transition hover:bg-raised',
                      row.id === selectedId && 'bg-accent-soft/50'
                    )}
                  >
                    <td className="max-w-40 truncate px-3 py-2 text-ink">{row.fromName}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: relationColor(row.color) }}
                        />
                        <span className="text-xs text-muted">
                          {row.label ?? row.typeName}
                          {row.directed ? ' →' : ''}
                        </span>
                      </span>
                    </td>
                    <td className="max-w-40 truncate px-3 py-2 text-ink">
                      {row.toName}
                      {warning ? <Badge tone="warning">已删除</Badge> : null}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted">{row.strength}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">
                      {new Date(row.updatedAt).toLocaleDateString('zh-CN')}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onPreview(row)}
                      >
                        预览
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {filtered.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-muted">没有符合条件的关系。</p>
          ) : null}
        </div>
      </div>
    </div>
  )
}
