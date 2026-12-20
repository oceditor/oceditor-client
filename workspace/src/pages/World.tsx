import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  backlinksFor,
  createWorldEntry,
  findRenameImpacts,
  liveList,
  rewriteLinks,
  type EntityRef,
  type EntityStatus,
  type FieldDef,
  type FieldValue,
  type RichDoc,
  type WorldEntry
} from '@oceditor/core'
import { useAppStore } from '../app/store'
import { BatchBar } from '../components/BatchBar'
import { FieldControl, TextListInput } from '../components/FieldControl'
import { RichTextEditor } from '../components/RichTextEditor'
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Textarea,
  cn
} from '../components/ui'
import { formatRelative } from '../lib/format'
import { useSelection } from '../lib/useSelection'

const STATUS_LABEL: Record<EntityStatus, string> = {
  concept: '概念',
  draft: '草稿',
  active: '已完成',
  archived: '已归档'
}

const STATUS_TONE: Record<EntityStatus, 'neutral' | 'warning' | 'success' | 'accent'> = {
  concept: 'neutral',
  draft: 'warning',
  active: 'success',
  archived: 'neutral'
}

export function WorldPage() {
  const { pid } = useParams<{ pid: string }>()
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const applyBatch = useAppStore((state) => state.applyBatch)
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const [query, setQuery] = useState('')
  const selection = useSelection(
    project ? liveList(project.entities.worldEntries).map((entry) => entry.id) : []
  )

  if (!project) {
    return <EmptyState title="尚未打开工程" description="请从欢迎页选择一个工程。" />
  }

  const liveEntries = liveList(project.entities.worldEntries)
  const categories = [...project.settings.categories].sort((a, b) => a.order - b.order)
  const categoryIds = new Set(categories.map((category) => category.id))
  const counts = new Map<string, number>()
  for (const entry of liveEntries) {
    const key = categoryIds.has(entry.categoryId) ? entry.categoryId : 'uncategorized'
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  let entries = liveEntries
  if (activeCategory === 'uncategorized') {
    entries = entries.filter((entry) => !categoryIds.has(entry.categoryId))
  } else if (activeCategory !== 'all') {
    entries = entries.filter((entry) => entry.categoryId === activeCategory)
  }
  if (query.trim()) {
    const lower = query.trim().toLowerCase()
    entries = entries.filter(
      (entry) =>
        entry.title.toLowerCase().includes(lower) ||
        entry.aliases.some((alias) => alias.toLowerCase().includes(lower)) ||
        entry.summary.toLowerCase().includes(lower)
    )
  }
  entries = [...entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  const createEntry = (categoryId?: string) => {
    const target = categoryId ?? categories[0]?.id
    if (!target) return
    const entry = createWorldEntry({ categoryId: target })
    updateEntity('worldEntry', entry)
    navigate(`/p/${project.id}/world/${entry.id}`)
  }

  const batchArchive = () => {
    applyBatch('worldEntry', Array.from(selection.selected), { type: 'setStatus', status: 'archived' })
    selection.clear()
  }

  const batchTag = () => {
    const raw = window.prompt('为所选条目添加标签（用顿号或逗号分隔）')
    if (!raw) return
    const tags = raw.split(/[、,，]/).map((item) => item.trim()).filter(Boolean)
    if (tags.length === 0) return
    applyBatch('worldEntry', Array.from(selection.selected), { type: 'addTags', tags })
    selection.clear()
  }

  const batchDelete = () => {
    if (!window.confirm(`确认将所选 ${selection.count} 个条目移入回收站？`)) return
    applyBatch('worldEntry', Array.from(selection.selected), { type: 'softDelete' })
    selection.clear()
  }

  return (
    <div>
      <PageHeader
        title="世界观百科"
        description={`${liveEntries.length} 个条目 · ${categories.length} 个分类`}
        actions={
          <Button variant="primary" onClick={() => createEntry()} disabled={categories.length === 0}>
            <Icon name="plus" />
            新建条目
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="card card-pad h-fit space-y-1">
          <button
            type="button"
            onClick={() => setActiveCategory('all')}
            className={cn('nav-item w-full justify-between', activeCategory === 'all' && 'nav-item-active')}
          >
            <span>全部条目</span>
            <span className="text-[11px] text-muted">{liveEntries.length}</span>
          </button>
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              onClick={() => setActiveCategory(category.id)}
              className={cn('nav-item w-full justify-between', activeCategory === category.id && 'nav-item-active')}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: `var(--color-${category.color}, rgb(var(--accent)))` }}
                />
                <span className="truncate">{category.name}</span>
              </span>
              <span className="text-[11px] text-muted">{counts.get(category.id) ?? 0}</span>
            </button>
          ))}
          {counts.get('uncategorized') ? (
            <button
              type="button"
              onClick={() => setActiveCategory('uncategorized')}
              className={cn('nav-item w-full justify-between', activeCategory === 'uncategorized' && 'nav-item-active')}
            >
              <span>未分类</span>
              <span className="text-[11px] text-muted">{counts.get('uncategorized')}</span>
            </button>
          ) : null}
          {categories.length === 0 ? (
            <p className="px-1 pt-2 text-[11px] leading-relaxed text-muted">
              还没有分类，请到工程设置中创建分类后再新建条目。
            </p>
          ) : null}
        </aside>

        <section className="space-y-3">
          <div className="relative">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted">
              <Icon name="search" size={14} />
            </span>
            <Input
              value={query}
              placeholder="搜索标题、别名或摘要"
              className="pl-8"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          <BatchBar count={selection.count} onClear={selection.clear}>
            <Button size="sm" onClick={batchArchive}>
              归档
            </Button>
            <Button size="sm" onClick={batchTag}>
              加标签
            </Button>
            <Button size="sm" variant="danger" onClick={batchDelete}>
              删除
            </Button>
          </BatchBar>

          {entries.length === 0 ? (
            <EmptyState
              title="这个分类还没有条目"
              description="建立第一个条目，后续可以在正文里用 [[标题]] 引用它。"
              action={
                <Button variant="primary" onClick={() => createEntry(activeCategory === 'all' ? undefined : activeCategory)}>
                  新建条目
                </Button>
              }
            />
          ) : (
            <div className="space-y-2">
              {entries.map((entry) => {
                const category = categories.find((item) => item.id === entry.categoryId)
                return (
                  <div
                    key={entry.id}
                    className="card flex w-full items-start gap-3 px-4 py-3 transition hover:border-accent/40"
                  >
                    <input
                      type="checkbox"
                      checked={selection.isSelected(entry.id)}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) =>
                        selection.toggle(entry.id, {
                          shiftKey: (event.nativeEvent as MouseEvent).shiftKey
                        })
                      }
                      className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--accent))]"
                      aria-label={`选择 ${entry.title}`}
                    />
                    <button
                      type="button"
                      onClick={() => navigate(`/p/${project.id}/world/${entry.id}`)}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left"
                    >
                      <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-accent/60" />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">{entry.title}</span>
                          <Badge tone={STATUS_TONE[entry.status]}>{STATUS_LABEL[entry.status]}</Badge>
                          {category ? <span className="chip">{category.name}</span> : null}
                        </span>
                        <span className="mt-1 block line-clamp-2 text-xs leading-relaxed text-muted">
                          {entry.summary || entry.bodyText.slice(0, 100) || '暂无摘要'}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-muted">{formatRelative(entry.updatedAt)}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

function rewriteRichDoc(doc: RichDoc, oldTitle: string, newTitle: string): RichDoc {
  const visit = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node
    const record = node as { type?: string; text?: string; content?: unknown[] }
    const next: Record<string, unknown> = { ...record }
    if (typeof record.text === 'string') next.text = rewriteLinks(record.text, oldTitle, newTitle)
    if (Array.isArray(record.content)) next.content = record.content.map(visit)
    return next
  }
  return visit(doc) as RichDoc
}

export function WorldEditorPage() {
  const { pid, id } = useParams<{ pid: string; id: string }>()
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const projectLoading = useAppStore((state) => state.projectLoading)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const deleteEntity = useAppStore((state) => state.deleteEntity)
  const toast = useAppStore((state) => state.toast)
  const [titleDraft, setTitleDraft] = useState<string | null>(null)
  const [impactsOpen, setImpactsOpen] = useState(false)
  const [refsOpen, setRefsOpen] = useState(false)
  const [refDraft, setRefDraft] = useState<EntityRef[]>([])

  if (projectLoading && !project) return <Spinner label="正在打开工程…" />
  if (!project) return <EmptyState title="尚未打开工程" />
  const entry = project.entities.worldEntries.find((item) => item.id === id)
  if (!entry) {
    return (
      <EmptyState
        title="条目不存在"
        description="它可能已被删除，或链接已失效。"
        action={<Button onClick={() => navigate(`/p/${project.id}/world`)}>返回百科</Button>}
      />
    )
  }

  const patch = (partial: Partial<WorldEntry>) => updateEntity('worldEntry', { ...entry, ...partial })

  const fieldDefs = project.settings.fieldDefs
    .filter((def) => def.scope === 'worldEntry')
    .sort((a, b) => a.order - b.order)

  const setField = (def: FieldDef, value: FieldValue) => {
    patch({ fields: { ...entry.fields, [def.id]: { value, updatedAt: new Date().toISOString() } } })
  }

  const backlinks = backlinksFor(project, { kind: 'worldEntry', id: entry.id })
  const children = liveList(project.entities.worldEntries).filter((item) => item.parentId === entry.id)

  const refOptions = [
    ...liveList(project.entities.characters).map((character) => ({
      ref: { kind: 'character' as const, id: character.id },
      label: character.name
    })),
    ...liveList(project.entities.worldEntries)
      .filter((item) => item.id !== entry.id)
      .map((item) => ({ ref: { kind: 'worldEntry' as const, id: item.id }, label: item.title }))
  ]

  const commitTitle = (rewrite: boolean) => {
    const nextTitle = (titleDraft ?? entry.title).trim() || entry.title
    if (nextTitle === entry.title) {
      setTitleDraft(null)
      setImpactsOpen(false)
      return
    }
    if (!rewrite) {
      patch({ title: nextTitle })
      setTitleDraft(null)
      setImpactsOpen(false)
      return
    }
    const impacts = findRenameImpacts(project, entry.title)
    for (const impact of impacts) {
      if (impact.kind === 'character') {
        const character = project.entities.characters.find((item) => item.id === impact.id)
        if (!character) continue
        if (impact.field === 'summary') {
          updateEntity('character', { ...character, summary: rewriteLinks(character.summary, entry.title, nextTitle) })
        } else if (impact.field === 'bioText') {
          const bio = rewriteRichDoc(character.bio, entry.title, nextTitle)
          updateEntity('character', {
            ...character,
            bio,
            bioText: rewriteLinks(character.bioText, entry.title, nextTitle)
          })
        }
      } else if (impact.kind === 'worldEntry') {
        const target = project.entities.worldEntries.find((item) => item.id === impact.id)
        if (!target) continue
        if (impact.field === 'summary') {
          updateEntity('worldEntry', { ...target, summary: rewriteLinks(target.summary, entry.title, nextTitle) })
        } else if (impact.field === 'bodyText') {
          const body = rewriteRichDoc(target.body, entry.title, nextTitle)
          updateEntity('worldEntry', {
            ...target,
            body,
            bodyText: rewriteLinks(target.bodyText, entry.title, nextTitle)
          })
        }
      } else if (impact.kind === 'document') {
        const doc = project.entities.documents.find((item) => item.id === impact.id)
        if (!doc) continue
        if (impact.field === 'summary') {
          updateEntity('document', { ...doc, summary: rewriteLinks(doc.summary, entry.title, nextTitle) })
        } else if (impact.field === 'contentText') {
          const content = rewriteRichDoc(doc.content, entry.title, nextTitle)
          updateEntity('document', {
            ...doc,
            content,
            contentText: rewriteLinks(doc.contentText, entry.title, nextTitle)
          })
        }
      }
    }
    patch({ title: nextTitle })
    setTitleDraft(null)
    setImpactsOpen(false)
    toast('标题与引用已更新', 'success')
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <IconButton label="返回百科" onClick={() => navigate(`/p/${project.id}/world`)}>
          <Icon name="arrowLeft" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{entry.title}</h1>
          <p className="text-[11px] text-muted">
            revision {entry.revision} · 更新于 {formatRelative(entry.updatedAt)}
          </p>
        </div>
        <Badge tone={STATUS_TONE[entry.status]}>{STATUS_LABEL[entry.status]}</Badge>
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            if (window.confirm(`确定将条目「${entry.title}」移入回收站？`)) {
              deleteEntity('worldEntry', entry.id)
              navigate(`/p/${project.id}/world`)
            }
          }}
        >
          <Icon name="trash" />
          删除
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="space-y-4">
          <section className="card card-pad space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="标题">
                <Input
                  value={titleDraft ?? entry.title}
                  onChange={(event) => setTitleDraft(event.target.value)}
                  onBlur={() => {
                    if ((titleDraft ?? entry.title).trim() !== entry.title) {
                      const impacts = findRenameImpacts(project, entry.title)
                      if (impacts.length > 0) setImpactsOpen(true)
                      else commitTitle(false)
                    }
                  }}
                />
              </Field>
              <Field label="分类">
                <Select
                  value={entry.categoryId}
                  onChange={(event) => patch({ categoryId: event.target.value })}
                >
                  {project.settings.categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="状态">
                <Select
                  value={entry.status}
                  onChange={(event) => patch({ status: event.target.value as EntityStatus })}
                >
                  {Object.entries(STATUS_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="别名" hint="用顿号或逗号分隔">
                <TextListInput value={entry.aliases} onChange={(aliases) => patch({ aliases })} />
              </Field>
              <Field label="标签" hint="用顿号或逗号分隔">
                <TextListInput value={entry.tags} onChange={(tags) => patch({ tags })} />
              </Field>
              <Field label="父条目">
                <Select value={entry.parentId ?? ''} onChange={(event) => patch({ parentId: event.target.value || undefined })}>
                  <option value="">无</option>
                  {liveList(project.entities.worldEntries)
                    .filter((item) => item.id !== entry.id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
            <Field label="摘要">
              <Textarea
                rows={3}
                value={entry.summary}
                onChange={(event) => patch({ summary: event.target.value })}
              />
            </Field>
          </section>

          {fieldDefs.length > 0 ? (
            <section className="card card-pad space-y-3">
              <h2 className="section-title">自定义字段</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {fieldDefs.map((def) => (
                  <Field key={def.id} label={def.label}>
                    <FieldControl
                      def={def}
                      value={entry.fields[def.id]?.value ?? null}
                      onChange={(value) => setField(def, value)}
                    />
                  </Field>
                ))}
              </div>
            </section>
          ) : null}

          <section className="space-y-2">
            <h2 className="section-title">条目正文</h2>
            <RichTextEditor
              value={entry.body}
              minHeight={320}
              placeholder="设定细节、历史、地理、组织…用 [[其它条目]] 与 @角色 建立双链"
              onChange={(body, bodyText) => patch({ body, bodyText })}
            />
          </section>
        </div>

        <aside className="space-y-4">
          <section className="card card-pad space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="section-title">关联实体</h2>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setRefDraft(entry.linkedEntityRefs)
                  setRefsOpen(true)
                }}
              >
                编辑
              </Button>
            </div>
            {entry.linkedEntityRefs.length === 0 ? (
              <p className="text-xs text-muted">还没有显式关联。</p>
            ) : (
              <ul className="space-y-1">
                {entry.linkedEntityRefs.map((ref) => {
                  const name =
                    ref.kind === 'character'
                      ? project.entities.characters.find((item) => item.id === ref.id)?.name
                      : ref.kind === 'worldEntry'
                        ? project.entities.worldEntries.find((item) => item.id === ref.id)?.title
                        : ref.id
                  return (
                    <li key={`${ref.kind}-${ref.id}`}>
                      <button
                        type="button"
                        className="text-left text-xs hover:text-accent"
                        onClick={() =>
                          navigate(
                            ref.kind === 'character'
                              ? `/p/${project.id}/characters/${ref.id}`
                              : `/p/${project.id}/world/${ref.id}`
                          )
                        }
                      >
                        {name ?? ref.id}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="card card-pad space-y-2">
            <h2 className="section-title">子条目</h2>
            {children.length === 0 ? (
              <p className="text-xs text-muted">没有子条目。</p>
            ) : (
              <ul className="space-y-1">
                {children.map((child) => (
                  <li key={child.id}>
                    <button
                      type="button"
                      className="text-left text-xs hover:text-accent"
                      onClick={() => navigate(`/p/${project.id}/world/${child.id}`)}
                    >
                      {child.title}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card card-pad space-y-2">
            <h2 className="section-title">反链</h2>
            {backlinks.length === 0 ? (
              <p className="text-xs text-muted">还没有内容引用这个条目。</p>
            ) : (
              <ul className="space-y-1">
                {backlinks.map((link) => (
                  <li key={`${link.kind}-${link.id}-${link.field}`}>
                    <button
                      type="button"
                      className="text-left text-xs hover:text-accent"
                      onClick={() =>
                        navigate(
                          link.kind === 'document'
                            ? `/p/${project.id}/write/${link.id}`
                            : link.kind === 'character'
                              ? `/p/${project.id}/characters/${link.id}`
                              : `/p/${project.id}/world/${link.id}`
                        )
                      }
                    >
                      {link.title}
                      <span className="text-muted"> · {link.count} 次</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      <Modal
        open={impactsOpen}
        onOpenChange={(open) => {
          setImpactsOpen(open)
          if (!open) setTitleDraft(null)
        }}
        title="重命名会影响引用"
        description={`有 ${findRenameImpacts(project, entry.title).length} 处内容使用了「${entry.title}」。`}
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setImpactsOpen(false)
                setTitleDraft(null)
              }}
            >
              取消
            </Button>
            <Button onClick={() => commitTitle(false)}>仅改标题</Button>
            <Button variant="primary" onClick={() => commitTitle(true)}>
              同时改写引用
            </Button>
          </>
        }
      >
        <ul className="max-h-56 space-y-1 overflow-auto text-xs">
          {findRenameImpacts(project, entry.title).map((impact) => (
            <li key={`${impact.kind}-${impact.id}-${impact.field}`} className="rounded bg-raised px-2 py-1">
              {impact.title} · {impact.field} · {impact.count} 处
            </li>
          ))}
        </ul>
      </Modal>

      <Modal
        open={refsOpen}
        onOpenChange={setRefsOpen}
        title="关联实体"
        description="显式建立关联，便于在检视器中快速跳转。"
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setRefsOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                patch({ linkedEntityRefs: refDraft })
                setRefsOpen(false)
              }}
            >
              保存
            </Button>
          </>
        }
      >
        <div className="max-h-72 space-y-1 overflow-auto">
          {refOptions.map((option) => {
            const checked = refDraft.some(
              (ref) => ref.kind === option.ref.kind && ref.id === option.ref.id
            )
            return (
              <label
                key={`${option.ref.kind}-${option.ref.id}`}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-raised"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) =>
                    setRefDraft(
                      event.target.checked
                        ? [...refDraft, option.ref]
                        : refDraft.filter((ref) => !(ref.kind === option.ref.kind && ref.id === option.ref.id))
                    )
                  }
                />
                <span className="text-[11px] text-muted">
                  {option.ref.kind === 'character' ? '角色' : '条目'}
                </span>
                {option.label}
              </label>
            )
          })}
        </div>
      </Modal>
    </div>
  )
}
