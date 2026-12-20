import { useMemo, useState } from 'react'
import {
  kindLabel,
  listTrashed,
  purgeCandidates,
  retentionDaysOf,
  type EntityKind,
  type TrashItem
} from '@oceditor/core'
import { useAppStore } from '../app/store'
import { Badge, Button, Checkbox, EmptyState, Icon, PageHeader, Toolbar } from '../components/ui'
import { formatRelative } from '../lib/format'

const KIND_ORDER: EntityKind[] = ['character', 'worldEntry', 'relation', 'event', 'map', 'document']

function remainingDays(item: TrashItem, retentionDays: number): number {
  const deleted = Date.parse(item.deletedAt)
  if (!Number.isFinite(deleted)) return retentionDays
  const ageDays = (Date.now() - deleted) / (24 * 60 * 60 * 1000)
  return Math.max(0, Math.ceil(retentionDays - ageDays))
}

export function TrashPage() {
  const project = useAppStore((state) => state.project)
  const restoreEntity = useAppStore((state) => state.restoreEntity)
  const purgeEntity = useAppStore((state) => state.purgeEntity)
  const emptyTrash = useAppStore((state) => state.emptyTrash)
  const toast = useAppStore((state) => state.toast)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const items = useMemo(() => (project ? listTrashed(project) : []), [project])

  if (!project) {
    return <EmptyState title="尚未打开工程" description="请从欢迎页选择一个工程。" />
  }

  const retentionDays = retentionDaysOf(project)
  const expired = purgeCandidates(project, retentionDays)
  const groups = KIND_ORDER.map((kind) => ({
    kind,
    items: items.filter((item) => item.kind === kind)
  })).filter((group) => group.items.length > 0)

  const keyOf = (item: TrashItem) => `${item.kind}:${item.id}`
  const toggle = (item: TrashItem) => {
    const key = keyOf(item)
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const toggleAll = () => {
    setSelected((current) =>
      current.size === items.length ? new Set() : new Set(items.map((item) => keyOf(item)))
    )
  }
  const selectedItems = () => items.filter((item) => selected.has(keyOf(item)))

  const restoreSelected = () => {
    const targets = selectedItems()
    if (targets.length === 0) return
    for (const item of targets) restoreEntity(item.kind, item.id)
    setSelected(new Set())
    toast(`已恢复 ${targets.length} 项`, 'success')
  }

  const purgeSelected = () => {
    const targets = selectedItems()
    if (targets.length === 0) return
    if (!window.confirm(`确认彻底删除所选 ${targets.length} 项？此操作不可撤销。`)) return
    for (const item of targets) purgeEntity(item.kind, item.id)
    setSelected(new Set())
    toast(`已彻底删除 ${targets.length} 项`, 'info')
  }

  const purgeExpired = () => {
    if (expired.length === 0) return
    if (!window.confirm(`确认清理 ${expired.length} 项超过 ${retentionDays} 天的内容？`)) return
    for (const item of expired) purgeEntity(item.kind, item.id)
    toast(`已清理 ${expired.length} 项过期内容`, 'info')
  }

  return (
    <div>
      <PageHeader
        title="回收站"
        description={`软删除的内容会保留 ${retentionDays} 天，可随时恢复或彻底删除。`}
        actions={
          <>
            {expired.length > 0 ? (
              <Button onClick={purgeExpired}>
                <Icon name="trash" />
                清理过期（{expired.length}）
              </Button>
            ) : null}
            <Button
              variant="danger"
              disabled={items.length === 0}
              onClick={() => {
                if (!window.confirm(`确认清空回收站中的 ${items.length} 项？此操作不可撤销。`)) return
                emptyTrash()
                setSelected(new Set())
                toast('回收站已清空', 'info')
              }}
            >
              清空回收站
            </Button>
          </>
        }
      />

      {items.length === 0 ? (
        <EmptyState title="回收站是空的" description="删除的角色、条目、文档等会在这里保留一段时间。" />
      ) : (
        <>
          <Toolbar>
            <Checkbox
              checked={selected.size === items.length && items.length > 0}
              onChange={() => toggleAll()}
              label={`全选（${items.length}）`}
            />
            <Button variant="primary" disabled={selected.size === 0} onClick={restoreSelected}>
              恢复所选（{selected.size}）
            </Button>
            <Button variant="danger" disabled={selected.size === 0} onClick={purgeSelected}>
              彻底删除
            </Button>
          </Toolbar>

          <div className="space-y-5">
            {groups.map((group) => (
              <section key={group.kind} className="card overflow-hidden">
                <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
                  <h2 className="text-sm font-semibold text-ink">{kindLabel(group.kind)}</h2>
                  <Badge tone="neutral">{group.items.length}</Badge>
                </header>
                <ul className="divide-y divide-line">
                  {group.items.map((item) => {
                    const days = remainingDays(item, retentionDays)
                    return (
                      <li key={keyOf(item)} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                        <input
                          type="checkbox"
                          checked={selected.has(keyOf(item))}
                          onChange={() => toggle(item)}
                          className="h-4 w-4 accent-[rgb(var(--accent))]"
                        />
                        <span className="min-w-0 flex-1 truncate text-sm text-ink">{item.label}</span>
                        {item.detail ? <span className="text-xs text-muted">{item.detail}</span> : null}
                        <Badge tone={days <= 3 ? 'danger' : days <= 7 ? 'warning' : 'neutral'}>
                          {days > 0 ? `剩余 ${days} 天` : '已过期'}
                        </Badge>
                        <span className="w-24 text-right text-xs text-muted">{formatRelative(item.deletedAt)}</span>
                        <div className="flex items-center gap-1">
                          <Button size="sm" onClick={() => restoreEntity(item.kind, item.id)}>
                            恢复
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              if (!window.confirm(`确认彻底删除「${item.label}」？`)) return
                              purgeEntity(item.kind, item.id)
                            }}
                          >
                            删除
                          </Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
