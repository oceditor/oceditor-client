import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createTimelineEvent,
  formatEventDate,
  getTimeline,
  liveList,
  type EntityKind,
  type EntityRef,
  type EventDate,
  type Project,
  type TimelineEvent
} from '@oceditor/core'
import { useAppStore } from '../app/store'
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
  Textarea,
  Toolbar,
  cn
} from '../components/ui'
import { useSelection } from '../lib/useSelection'

const ERA_COLORS: Record<string, string> = {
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

function eraColor(color: string): string {
  return ERA_COLORS[color] ?? '#94a3b8'
}

const IMPORTANCE_LABELS: Record<number, string> = {
  1: '低',
  2: '中',
  3: '高'
}

export function TimelinePage() {
  const project = useAppStore((state) => state.project)

  if (!project) {
    return <EmptyState title="请先打开工程" description="打开工程后即可查看时间线。" />
  }

  return <TimelineView project={project} />
}

function TimelineView({ project }: { project: Project }) {
  const updateEntity = useAppStore((state) => state.updateEntity)
  const applyBatch = useAppStore((state) => state.applyBatch)
  const toast = useAppStore((state) => state.toast)

  const data = useMemo(() => getTimeline(project), [project])
  const [eraFilter, setEraFilter] = useState('all')
  const [roleFilter, setRoleFilter] = useState('all')
  const [scale, setScale] = useState(1)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [fillId, setFillId] = useState<string | null>(null)
  const [batchOpen, setBatchOpen] = useState(false)
  const liveEvents = liveList(project.entities.events)
  const selection = useSelection(liveEvents.map((event) => event.id))
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const matches = (event: TimelineEvent): boolean => {
    if (eraFilter !== 'all') {
      const eraId = event.date.eraId ?? 'none'
      if (eraId !== eraFilter) return false
    }
    if (roleFilter !== 'all') {
      return event.entityRefs.some((ref) => ref.kind === 'character' && ref.id === roleFilter)
    }
    return true
  }

  const groups = useMemo(
    () =>
      data.groups
        .map((group) => ({ ...group, events: group.events.filter((event) => matches(event)) }))
        .filter((group) => group.events.length > 0),
    [data, eraFilter, roleFilter]
  )

  const undated = useMemo(
    () => data.undated.filter((event) => matches(event)),
    [data, eraFilter, roleFilter]
  )

  const bandWidths = groups.map((group) => Math.max(300, group.events.length * 170))
  const totalWidth = Math.max(
    640,
    bandWidths.reduce((sum, width) => sum + width, 0)
  )

  const editingEvent = editingId ? project.entities.events.find((event) => event.id === editingId) : undefined
  const fillingEvent = fillId ? project.entities.events.find((event) => event.id === fillId) : undefined

  const createEvent = () => {
    const eraId = eraFilter !== 'all' && eraFilter !== 'none' ? eraFilter : project.settings.eras[0]?.id
    const event = createTimelineEvent(eraId ? { eraId } : undefined)
    updateEntity('event', event)
    setEditingId(event.id)
  }

  const hasAnyEvent = data.dated.length > 0 || data.undated.length > 0

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey) return
      event.preventDefault()
      setScale((current) => Math.min(2.5, Math.max(0.6, Number((current * (event.deltaY > 0 ? 0.92 : 1.08)).toFixed(2)))))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [hasAnyEvent])

  return (
    <div>
      <PageHeader
        title="时间线"
        description={`${data.dated.length} 个已定日期事件 · ${data.undated.length} 个待定事件`}
        actions={
          <Button variant="primary" onClick={createEvent}>
            <Icon name="plus" />
            新建事件
          </Button>
        }
      />

      <Toolbar>
        <label className="flex items-center gap-2 text-xs text-muted">
          纪年
          <Select
            value={eraFilter}
            onChange={(event) => setEraFilter(event.target.value)}
            className="w-36 !py-1.5 text-xs"
          >
            <option value="all">全部纪年</option>
            {project.settings.eras.map((era) => (
              <option key={era.id} value={era.id}>
                {era.name}
              </option>
            ))}
            <option value="none">未指定纪元</option>
          </Select>
        </label>

        <label className="flex items-center gap-2 text-xs text-muted">
          角色
          <Select
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value)}
            className="w-36 !py-1.5 text-xs"
          >
            <option value="all">全部角色</option>
            {liveList(project.entities.characters).map((character) => (
              <option key={character.id} value={character.id}>
                {character.name}
              </option>
            ))}
          </Select>
        </label>

        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" onClick={() => setScale((current) => Math.max(0.6, Number((current - 0.1).toFixed(2))))}>
            −
          </Button>
          <span className="w-12 text-center text-xs text-muted">{Math.round(scale * 100)}%</span>
          <Button size="sm" onClick={() => setScale((current) => Math.min(2.5, Number((current + 0.1).toFixed(2))))}>
            +
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setScale(1)}>
            重置缩放
          </Button>
          <Button size="sm" onClick={() => setBatchOpen(true)}>
            批量管理
          </Button>
        </div>
      </Toolbar>

      {!hasAnyEvent ? (
        <EmptyState
          title="还没有事件"
          description="记录下故事中的关键时刻，它们会按纪年排列在这里。"
          action={
            <Button variant="primary" onClick={createEvent}>
              新建事件
            </Button>
          }
        />
      ) : (
        <>
          <div
            ref={scrollRef}
            className="overflow-x-auto overflow-y-hidden rounded-2xl border border-line bg-surface"
          >
            <div style={{ width: totalWidth * scale, height: 320 * scale }}>
              <div
                className="relative flex h-[320px]"
                style={{ width: totalWidth, transform: `scale(${scale})`, transformOrigin: 'top left' }}
              >
                {groups.length === 0 ? (
                  <div className="flex h-full w-full items-center justify-center">
                    <p className="text-xs text-muted">当前筛选下没有事件</p>
                  </div>
                ) : null}
                {groups.map((group, groupIndex) => {
                  const width = bandWidths[groupIndex] ?? 300
                  const color = eraColor(group.color)
                  return (
                    <div
                      key={`${group.eraId ?? 'none'}-${groupIndex}`}
                      className="relative h-full flex-none border-r border-line last:border-r-0"
                      style={{ width, backgroundColor: `${color}0d` }}
                    >
                      <div className="h-1.5" style={{ backgroundColor: color }} />
                      <div className="flex items-baseline justify-between gap-2 px-4 pt-3">
                        <span className="truncate text-xs font-semibold text-ink">{group.eraName}</span>
                        <span className="shrink-0 text-[11px] text-muted">{group.events.length} 个事件</span>
                      </div>
                      <div className="absolute inset-x-0 top-[132px] h-px bg-line" />
                      {group.events.map((event, index) => {
                        const x = width * ((index + 0.5) / group.events.length)
                        const size = 12 + event.importance * 6
                        const above = index % 2 === 0
                        return (
                          <div key={event.id} className="absolute z-10" style={{ left: x, top: 132 }}>
                            <button
                              type="button"
                              title={`${event.title} · ${formatEventDate(project, event)}`}
                              onClick={() => setEditingId(event.id)}
                              className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface shadow transition hover:ring-2 hover:ring-accent/40"
                              style={{ width: size, height: size, backgroundColor: color }}
                            />
                            <button
                              type="button"
                              onClick={() => setEditingId(event.id)}
                              className={cn(
                                'absolute left-0 w-[150px] -translate-x-1/2 text-center',
                                above ? 'bottom-2' : 'top-2'
                              )}
                            >
                              <span className="block truncate text-[11px] font-medium text-ink">{event.title}</span>
                              <span className="block truncate text-[10px] text-muted">
                                {formatEventDate(project, event)}
                              </span>
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {undated.length > 0 ? (
            <div className="card-pad mt-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="section-title">待定日期</h2>
                <span className="text-xs text-muted">{undated.length} 个事件</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {undated.map((event) => (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => setFillId(event.id)}
                    className="chip transition hover:border-accent/50 hover:text-ink"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                    {event.title}
                    <span className="text-[10px] text-accent">补日期</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}

      {editingEvent ? (
        <EventEditorModal project={project} event={editingEvent} onClose={() => setEditingId(null)} />
      ) : null}

      {fillingEvent ? (
        <FillDateModal
          key={fillingEvent.id}
          event={fillingEvent}
          onClose={() => setFillId(null)}
          onSaved={(message) => {
            setFillId(null)
            toast(message, 'success')
          }}
        />
      ) : null}

      <Modal
        open={batchOpen}
        onOpenChange={setBatchOpen}
        title="批量管理事件"
        description="选择多个事件后统一添加标签或移入回收站。"
        wide
      >
        <div className="max-h-80 space-y-1 overflow-auto">
          {liveEvents.map((event) => (
            <label
              key={event.id}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-raised"
            >
              <input
                type="checkbox"
                checked={selection.isSelected(event.id)}
                onChange={(changeEvent) =>
                  selection.toggle(event.id, {
                    shiftKey: (changeEvent.nativeEvent as MouseEvent).shiftKey
                  })
                }
                className="h-4 w-4 accent-[rgb(var(--accent))]"
              />
              <span className="min-w-0 flex-1 truncate">{event.title}</span>
              <span className="shrink-0 text-xs text-muted">{formatEventDate(project, event)}</span>
            </label>
          ))}
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <Button
            disabled={selection.count === 0}
            onClick={() => {
              const raw = window.prompt('为所选事件添加标签（用顿号或逗号分隔）')
              if (!raw) return
              const tags = raw.split(/[、,，]/).map((item) => item.trim()).filter(Boolean)
              if (tags.length === 0) return
              applyBatch('event', Array.from(selection.selected), { type: 'addTags', tags })
              selection.clear()
              toast('标签已添加', 'success')
            }}
          >
            加标签
          </Button>
          <Button
            variant="danger"
            disabled={selection.count === 0}
            onClick={() => {
              if (!window.confirm(`确认将所选 ${selection.count} 个事件移入回收站？`)) return
              applyBatch('event', Array.from(selection.selected), { type: 'softDelete' })
              selection.clear()
              setBatchOpen(false)
              toast('事件已移入回收站', 'info')
            }}
          >
            移入回收站
          </Button>
        </div>
      </Modal>
    </div>
  )
}

function EventEditorModal({
  project,
  event,
  onClose
}: {
  project: Project
  event: TimelineEvent
  onClose: () => void
}) {
  const updateEntity = useAppStore((state) => state.updateEntity)
  const deleteEntity = useAppStore((state) => state.deleteEntity)
  const toast = useAppStore((state) => state.toast)
  const [draft, setDraft] = useState<TimelineEvent>(event)

  const refChecked = (kind: EntityKind, id: string) =>
    draft.entityRefs.some((ref) => ref.kind === kind && ref.id === id)

  const toggleRef = (kind: EntityKind, id: string, checked: boolean) => {
    setDraft((current) => ({
      ...current,
      entityRefs: checked
        ? [...current.entityRefs, { kind, id }]
        : current.entityRefs.filter((ref) => !(ref.kind === kind && ref.id === id))
    }))
  }

  const save = () => {
    const title = draft.title.trim()
    if (!title) {
      toast('请填写事件标题', 'error')
      return
    }
    const display = draft.date.display?.trim()
    const date: EventDate = display ? { ...draft.date, display } : draft.date
    updateEntity('event', { ...draft, title, date, updatedAt: new Date().toISOString() })
    toast('事件已更新', 'success')
    onClose()
  }

  const remove = () => {
    if (!window.confirm(`确认删除「${event.title}」？`)) return
    deleteEntity('event', event.id)
    toast('事件已删除', 'info')
    onClose()
  }

  const setDate = (patch: Partial<EventDate>) => {
    setDraft((current) => ({ ...current, date: { ...current.date, ...patch } }))
  }

  const entityGroups: Array<{ label: string; items: Array<{ ref: EntityRef; title: string }> }> = [
    {
      label: '角色',
      items: liveList(project.entities.characters).map((character) => ({
        ref: { kind: 'character' as const, id: character.id },
        title: character.name
      }))
    },
    {
      label: '条目',
      items: liveList(project.entities.worldEntries).map((entry) => ({
        ref: { kind: 'worldEntry' as const, id: entry.id },
        title: entry.title
      }))
    },
    {
      label: '正文',
      items: liveList(project.entities.documents).map((doc) => ({
        ref: { kind: 'document' as const, id: doc.id },
        title: doc.title
      }))
    }
  ]

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title="编辑事件"
      description={formatEventDate(project, draft)}
      wide
      footer={
        <>
          <Button variant="danger" onClick={remove}>
            <Icon name="trash" />
            删除事件
          </Button>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={save}>
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="标题">
          <Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        </Field>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="纪元">
            <Select
              value={draft.date.eraId ?? ''}
              onChange={(event) => setDate({ eraId: event.target.value || undefined })}
            >
              <option value="">未指定</option>
              {project.settings.eras.map((era) => (
                <option key={era.id} value={era.id}>
                  {era.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="年">
            <Input
              type="number"
              value={draft.date.year}
              onChange={(event) => setDate({ year: Number.parseInt(event.target.value, 10) || 0 })}
            />
          </Field>
          <Field label="月">
            <Input
              type="number"
              min={1}
              max={12}
              value={draft.date.month ?? ''}
              onChange={(event) => {
                const raw = event.target.value
                setDate({ month: raw ? Math.min(12, Math.max(1, Number(raw))) : undefined })
              }}
            />
          </Field>
          <Field label="日">
            <Input
              type="number"
              min={1}
              max={31}
              value={draft.date.day ?? ''}
              onChange={(event) => {
                const raw = event.target.value
                setDate({ day: raw ? Math.min(31, Math.max(1, Number(raw))) : undefined })
              }}
            />
          </Field>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Field label="精度">
            <Select
              value={draft.date.precision}
              onChange={(event) => {
                const precision = event.target.value as EventDate['precision']
                setDate({
                  precision,
                  ...(precision === 'year' ? { month: undefined, day: undefined } : {}),
                  ...(precision === 'month' ? { day: undefined } : {})
                })
              }}
            >
              <option value="year">年</option>
              <option value="month">月</option>
              <option value="day">日</option>
            </Select>
          </Field>
          <Field label="重要度">
            <Select
              value={draft.importance}
              onChange={(event) => setDraft({ ...draft, importance: Number(event.target.value) })}
            >
              {[1, 2, 3].map((value) => (
                <option key={value} value={value}>
                  {value} · {IMPORTANCE_LABELS[value] ?? ''}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="显示文案" hint="留空则按纪元与日期生成。">
            <Input
              value={draft.date.display ?? ''}
              onChange={(event) => setDate({ display: event.target.value || undefined })}
            />
          </Field>
        </div>

        <div>
          <span className="label">关联实体</span>
          <div className="max-h-44 space-y-2 overflow-auto rounded-xl border border-line p-2">
            {entityGroups.map((group) => (
              <div key={group.label} className="space-y-1">
                <p className="text-[11px] font-medium text-muted">{group.label}</p>
                {group.items.length === 0 ? (
                  <p className="text-[11px] text-muted">暂无</p>
                ) : (
                  group.items.map((item) => (
                    <Checkbox
                      key={`${group.label}-${item.ref.id}`}
                      checked={refChecked(item.ref.kind, item.ref.id)}
                      onChange={(checked) => toggleRef(item.ref.kind, item.ref.id, checked)}
                      label={item.title}
                    />
                  ))
                )}
              </div>
            ))}
          </div>
        </div>

        <Field label="描述">
          <Textarea
            rows={4}
            value={draft.descriptionText}
            placeholder="用纯文本记录事件经过…"
            onChange={(event) => setDraft({ ...draft, descriptionText: event.target.value })}
          />
        </Field>

        <div className="flex items-center gap-2">
          <Badge tone="accent">{formatEventDate(project, draft)}</Badge>
          {draft.tags.map((tag) => (
            <span key={tag} className="chip">
              {tag}
            </span>
          ))}
        </div>
      </div>
    </Modal>
  )
}

function FillDateModal({
  event,
  onClose,
  onSaved
}: {
  event: TimelineEvent
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const updateEntity = useAppStore((state) => state.updateEntity)
  const toast = useAppStore((state) => state.toast)
  const [year, setYear] = useState(event.date.year ? String(event.date.year) : '')
  const [month, setMonth] = useState(event.date.month ? String(event.date.month) : '')
  const [day, setDay] = useState(event.date.day ? String(event.date.day) : '')
  const [display, setDisplay] = useState(event.date.display ?? '')

  const save = () => {
    const yearValue = Number.parseInt(year, 10)
    if (!Number.isFinite(yearValue) || yearValue === 0) {
      toast('请填写非 0 的年份', 'error')
      return
    }
    const monthValue = Number.parseInt(month, 10)
    const dayValue = Number.parseInt(day, 10)
    const hasMonth = Number.isFinite(monthValue)
    const hasDay = Number.isFinite(dayValue)
    const date: EventDate = {
      ...event.date,
      year: yearValue,
      precision: hasDay ? 'day' : hasMonth ? 'month' : 'year'
    }
    if (hasMonth) date.month = Math.min(12, Math.max(1, monthValue))
    if (hasDay) date.day = Math.min(31, Math.max(1, dayValue))
    if (display.trim()) date.display = display.trim()
    else delete date.display
    updateEntity('event', { ...event, date, updatedAt: new Date().toISOString() })
    onSaved('日期已补充')
  }

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title="补充日期"
      description={event.title}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={save}>
            保存日期
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-3 gap-3">
        <Field label="年" hint="不能为 0">
          <Input
            type="number"
            autoFocus
            value={year}
            onChange={(event) => setYear(event.target.value)}
            placeholder="例如 1024"
          />
        </Field>
        <Field label="月">
          <Input
            type="number"
            min={1}
            max={12}
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            placeholder="可选"
          />
        </Field>
        <Field label="日">
          <Input
            type="number"
            min={1}
            max={31}
            value={day}
            onChange={(event) => setDay(event.target.value)}
            placeholder="可选"
          />
        </Field>
      </div>
      <Field label="显示文案" hint="可选，例如「大战前夕」。">
        <Input value={display} onChange={(event) => setDisplay(event.target.value)} placeholder="覆盖默认日期显示" />
      </Field>
    </Modal>
  )
}
