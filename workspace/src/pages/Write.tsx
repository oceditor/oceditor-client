import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  backlinksFor,
  blocksToMarkdown,
  countWords,
  createDocument,
  liveList,
  resolveText,
  type DocumentDoc,
  type DocumentStatus,
  type EntityKind,
  type EntityRef,
  type Project
} from '@oceditor/core'
import { useAppStore } from '../app/store'
import { BatchBar } from '../components/BatchBar'
import { RichTextEditor } from '../components/RichTextEditor'
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  PageHeader,
  Select,
  Spinner,
  Textarea,
  cn
} from '../components/ui'
import { downloadBlob } from '../lib/download'
import { formatRelative, parseTags, tagsToInput } from '../lib/format'
import { useSelection } from '../lib/useSelection'

const STATUS_LABEL: Record<DocumentStatus, string> = {
  idea: '灵感',
  draft: '草稿',
  revised: '修订中',
  final: '完成'
}

const STATUS_TONE: Record<DocumentStatus, 'neutral' | 'accent' | 'success' | 'warning'> = {
  idea: 'warning',
  draft: 'neutral',
  revised: 'accent',
  final: 'success'
}

const STATUS_ORDER: DocumentStatus[] = ['idea', 'draft', 'revised', 'final']

const REF_KIND_LABEL: Record<EntityKind, string> = {
  character: '角色',
  worldEntry: '条目',
  relation: '关系',
  event: '事件',
  map: '地图',
  document: '章节'
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sortDocs(docs: DocumentDoc[]): DocumentDoc[] {
  return [...docs].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'zh-CN'))
}

function effectiveParentId(doc: DocumentDoc, ids: Set<string>): string | undefined {
  if (!doc.parentId || doc.parentId === doc.id || !ids.has(doc.parentId)) return undefined
  return doc.parentId
}

interface ChapterRow {
  doc: DocumentDoc
  depth: number
}

/** 以 parentId + order 构造两级章节树（部 / 章）。 */
function chapterRows(docs: DocumentDoc[]): ChapterRow[] {
  const ids = new Set(docs.map((doc) => doc.id))
  const byParent = new Map<string, DocumentDoc[]>()
  const roots: DocumentDoc[] = []
  for (const doc of docs) {
    const parentId = effectiveParentId(doc, ids)
    if (!parentId) {
      roots.push(doc)
      continue
    }
    const siblings = byParent.get(parentId)
    if (siblings) siblings.push(doc)
    else byParent.set(parentId, [doc])
  }
  const rows: ChapterRow[] = []
  const seen = new Set<string>()
  const visit = (list: DocumentDoc[], depth: number): void => {
    for (const doc of sortDocs(list)) {
      if (seen.has(doc.id)) continue
      seen.add(doc.id)
      rows.push({ doc, depth })
      if (depth === 0) visit(byParent.get(doc.id) ?? [], depth + 1)
    }
  }
  visit(roots, 0)
  for (const doc of sortDocs(docs)) {
    if (!seen.has(doc.id)) rows.push({ doc, depth: 0 })
  }
  return rows
}

function entityRefTitle(project: Project, ref: EntityRef): string {
  if (ref.kind === 'character') {
    return project.entities.characters.find((item) => item.id === ref.id)?.name ?? ref.id
  }
  if (ref.kind === 'worldEntry') {
    return project.entities.worldEntries.find((item) => item.id === ref.id)?.title ?? ref.id
  }
  if (ref.kind === 'document') {
    return project.entities.documents.find((item) => item.id === ref.id)?.title ?? ref.id
  }
  return ref.id
}

function entityRefPath(projectId: string, ref: EntityRef): string | undefined {
  if (ref.kind === 'character') return `/p/${projectId}/characters/${ref.id}`
  if (ref.kind === 'worldEntry') return `/p/${projectId}/world/${ref.id}`
  if (ref.kind === 'document') return `/p/${projectId}/write/${ref.id}`
  return undefined
}

export function WritePage() {
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const projectLoading = useAppStore((state) => state.projectLoading)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const deleteEntity = useAppStore((state) => state.deleteEntity)
  const applyBatch = useAppStore((state) => state.applyBatch)
  const toast = useAppStore((state) => state.toast)

  const docs = project ? liveList(project.entities.documents) : []
  const selection = useSelection(docs.map((doc) => doc.id))
  const rows = useMemo(() => chapterRows(docs), [docs])
  const recent = useMemo(
    () => [...docs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
    [docs]
  )

  if (projectLoading && !project) return <Spinner label="正在打开工程…" />
  if (!project) {
    return <EmptyState title="尚未打开工程" description="请从欢迎页选择一个工程后再开始写作。" />
  }

  const projectId = project.id

  const siblingsOf = (doc: DocumentDoc): DocumentDoc[] => {
    const ids = new Set(docs.map((item) => item.id))
    const parentId = effectiveParentId(doc, ids)
    return sortDocs(docs.filter((item) => effectiveParentId(item, ids) === parentId))
  }

  const nextOrder = (parentId?: string): number => {
    const ids = new Set(docs.map((item) => item.id))
    const siblings = docs.filter((item) => effectiveParentId(item, ids) === parentId)
    return siblings.reduce((max, item) => Math.max(max, item.order), -1) + 1
  }

  const createChapter = (parentId?: string): void => {
    const doc = createDocument({ order: nextOrder(parentId), parentId })
    try {
      updateEntity('document', doc)
      navigate(`/p/${projectId}/write/${doc.id}`)
    } catch (error) {
      toast(`创建章节失败：${errorText(error)}`, 'error')
    }
  }

  const moveChapter = (doc: DocumentDoc, direction: -1 | 1): void => {
    const siblings = siblingsOf(doc)
    const index = siblings.findIndex((item) => item.id === doc.id)
    const target = siblings[index + direction]
    if (index < 0 || !target) return
    const reordered = siblings.slice()
    reordered[index] = target
    reordered[index + direction] = doc
    try {
      reordered.forEach((item, position) => {
        if (item.order !== position) updateEntity('document', { ...item, order: position })
      })
    } catch (error) {
      toast(`调整顺序失败：${errorText(error)}`, 'error')
    }
  }

  const removeChapter = (doc: DocumentDoc): void => {
    const childCount = docs.filter((item) => item.parentId === doc.id).length
    const message =
      childCount > 0
        ? `确定将「${doc.title}」移入回收站？其中 ${childCount} 个子章节会变为顶层章节。`
        : `确定将「${doc.title}」移入回收站？`
    if (!window.confirm(message)) return
    try {
      deleteEntity('document', doc.id)
      toast('章节已移入回收站', 'info')
    } catch (error) {
      toast(`删除失败：${errorText(error)}`, 'error')
    }
  }

  const batchDelete = () => {
    if (!window.confirm(`确认将所选 ${selection.count} 个章节移入回收站？`)) return
    applyBatch('document', Array.from(selection.selected), { type: 'softDelete' })
    selection.clear()
  }

  const batchTag = () => {
    const raw = window.prompt('为所选章节添加标签（用顿号或逗号分隔）')
    if (!raw) return
    const tags = raw.split(/[、,，]/).map((item) => item.trim()).filter(Boolean)
    if (tags.length === 0) return
    applyBatch('document', Array.from(selection.selected), { type: 'addTags', tags })
    selection.clear()
  }

  return (
    <div>
      <PageHeader
        title="正文写作"
        description={`共 ${docs.length} 个章节`}
        actions={
          <Button variant="primary" onClick={() => createChapter()}>
            <Icon name="plus" size={14} />
            新建章节
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="card-pad h-fit">
          <h2 className="section-title mb-2">章节结构</h2>
          <BatchBar count={selection.count} onClear={selection.clear}>
            <Button size="sm" onClick={batchTag}>
              加标签
            </Button>
            <Button size="sm" variant="danger" onClick={batchDelete}>
              删除
            </Button>
          </BatchBar>
          {rows.length === 0 ? (
            <p className="py-3 text-xs leading-relaxed text-muted">
              还没有章节。点击右上角「新建章节」开始写作，也可以用「+」在部下面添加子章节。
            </p>
          ) : (
            <ul className="space-y-0.5">
              {rows.map(({ doc, depth }) => (
                <li key={doc.id}>
                  <div
                    className={cn(
                      'group flex items-center gap-1 rounded-lg pr-1 hover:bg-raised',
                      depth === 0 ? 'pl-2' : 'pl-7'
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={selection.isSelected(doc.id)}
                      onChange={(event) =>
                        selection.toggle(doc.id, {
                          shiftKey: (event.nativeEvent as MouseEvent).shiftKey
                        })
                      }
                      className="h-3.5 w-3.5 shrink-0 accent-[rgb(var(--accent))]"
                      aria-label={`选择 ${doc.title}`}
                    />
                    <button
                      type="button"
                      onClick={() => navigate(`/p/${projectId}/write/${doc.id}`)}
                      title={doc.title}
                      className="min-w-0 flex-1 truncate py-1.5 text-left text-sm text-ink transition hover:text-accent"
                    >
                      {doc.title}
                    </button>
                    <span className="shrink-0 text-[11px] text-muted">{doc.wordCount}</span>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                      <IconButton label="上移" onClick={() => moveChapter(doc, -1)}>
                        <span className="text-xs leading-none">↑</span>
                      </IconButton>
                      <IconButton label="下移" onClick={() => moveChapter(doc, 1)}>
                        <span className="text-xs leading-none">↓</span>
                      </IconButton>
                      {depth === 0 ? (
                        <IconButton label="添加子章节" onClick={() => createChapter(doc.id)}>
                          <Icon name="plus" size={14} />
                        </IconButton>
                      ) : null}
                      <IconButton label="删除章节" onClick={() => removeChapter(doc)}>
                        <Icon name="trash" size={14} />
                      </IconButton>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="min-w-0 space-y-3">
          <h2 className="section-title">最近编辑</h2>
          {recent.length === 0 ? (
            <EmptyState
              title="从第一章开始"
              description="正文支持标题、列表、引用与 @ / [[ ]] 关联，写作进度会自动保存。"
              action={
                <Button variant="primary" onClick={() => createChapter()}>
                  新建章节
                </Button>
              }
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {recent.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => navigate(`/p/${projectId}/write/${doc.id}`)}
                  className="card-pad text-left transition hover:border-accent/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">{doc.title}</span>
                    <Badge tone={STATUS_TONE[doc.status]}>{STATUS_LABEL[doc.status]}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {doc.wordCount} 字 · {formatRelative(doc.updatedAt)}
                  </p>
                  {doc.summary ? (
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{doc.summary}</p>
                  ) : null}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

export function DocumentEditorPage() {
  const { did } = useParams<{ did?: string }>()
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const projectLoading = useAppStore((state) => state.projectLoading)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const deleteEntity = useAppStore((state) => state.deleteEntity)
  const flush = useAppStore((state) => state.flush)
  const saveState = useAppStore((state) => state.saveState)
  const lastSavedAt = useAppStore((state) => state.lastSavedAt)
  const toast = useAppStore((state) => state.toast)

  const docs = project ? liveList(project.entities.documents) : []
  const doc = docs.find((item) => item.id === did)
  const [tagInput, setTagInput] = useState(() => tagsToInput(doc?.tags ?? []))
  const [focusMode, setFocusMode] = useState(false)

  useEffect(() => {
    setTagInput(tagsToInput(doc?.tags ?? []))
    // 仅在切换章节或章节载入时同步标签输入框，避免输入过程中的分隔符被吞掉。
  }, [did, doc?.id])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return
      event.preventDefault()
      void flush()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [flush])

  const ordered = useMemo(() => chapterRows(docs).map((row) => row.doc), [docs])
  const contentText = doc?.contentText ?? ''
  const docId = doc?.id
  const refs = useMemo(
    () => (project && contentText ? resolveText(project, contentText) : []),
    [project, contentText]
  )
  const backlinks = useMemo(
    () => (project && docId ? backlinksFor(project, { kind: 'document', id: docId }) : []),
    [project, docId]
  )

  if (projectLoading && !project) return <Spinner label="正在打开工程…" />
  if (!project) {
    return <EmptyState title="尚未打开工程" description="请从欢迎页选择一个工程后再开始写作。" />
  }
  if (!doc) {
    return (
      <EmptyState
        title="章节不存在"
        description="它可能已被删除，或者链接已经失效。"
        action={<Button onClick={() => navigate(`/p/${project.id}/write`)}>返回章节列表</Button>}
      />
    )
  }

  const projectId = project.id
  const index = ordered.findIndex((item) => item.id === doc.id)
  const previous = index > 0 ? ordered[index - 1] : undefined
  const next = index >= 0 ? ordered[index + 1] : undefined

  const patch = (changes: Partial<DocumentDoc>): void => {
    updateEntity('document', { ...doc, ...changes })
  }

  const handleContentChange = (content: DocumentDoc['content'], text: string): void => {
    updateEntity('document', {
      ...doc,
      content,
      contentText: text,
      wordCount: countWords(text)
    })
  }

  const handleExport = (): void => {
    try {
      const markdown = blocksToMarkdown(doc.content)
      const filename = `${doc.title.replace(/[\\/:*?"<>|]/g, '_').trim() || '章节'}.md`
      downloadBlob(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), filename)
      toast('已导出本章 Markdown', 'success')
    } catch (error) {
      toast(`导出失败：${errorText(error)}`, 'error')
    }
  }

  const handleDelete = (): void => {
    if (!window.confirm(`确定删除「${doc.title}」？此操作不可撤销。`)) return
    try {
      deleteEntity('document', doc.id)
      toast('章节已删除', 'info')
      navigate(`/p/${projectId}/write`)
    } catch (error) {
      toast(`删除失败：${errorText(error)}`, 'error')
    }
  }

  const saveLabel =
    saveState === 'saving'
      ? '保存中…'
      : saveState === 'dirty'
        ? '有未保存修改'
        : saveState === 'error'
          ? '保存失败'
          : lastSavedAt
            ? `已保存 ${new Date(lastSavedAt).toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit'
              })}`
            : '已保存'
  const saveTone =
    saveState === 'error' ? 'danger' : saveState === 'dirty' || saveState === 'saving' ? 'warning' : 'success'

  return (
    <div className={cn('mx-auto space-y-4', focusMode ? 'max-w-3xl' : 'max-w-none')}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => navigate(`/p/${projectId}/write`)}>
          <Icon name="arrowLeft" size={14} />
          章节列表
        </Button>
        <Badge tone={STATUS_TONE[doc.status]}>{STATUS_LABEL[doc.status]}</Badge>
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant={focusMode ? 'primary' : 'ghost'}
            onClick={() => setFocusMode((value) => !value)}
            title={focusMode ? '恢复默认布局' : '隐藏侧栏并收窄正文'}
          >
            {focusMode ? '退出专注' : '专注模式'}
          </Button>
        </div>
      </div>

      <div className={cn('grid gap-5', focusMode ? '' : 'lg:grid-cols-[minmax(0,1fr)_18rem]')}>
        <div className="min-w-0 space-y-4">
          <Input
            value={doc.title}
            onChange={(event) => patch({ title: event.target.value })}
            onBlur={() => {
              if (!doc.title.trim()) patch({ title: '未命名章节' })
            }}
            placeholder="章节标题"
            className="font-serif text-lg font-semibold"
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="状态">
              <Select
                value={doc.status}
                onChange={(event) => patch({ status: event.target.value as DocumentStatus })}
              >
                {STATUS_ORDER.map((status) => (
                  <option key={status} value={status}>
                    {STATUS_LABEL[status]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="标签" hint="用逗号、顿号或空格分隔">
              <Input
                value={tagInput}
                onChange={(event) => {
                  const value = event.target.value
                  setTagInput(value)
                  patch({ tags: parseTags(value) })
                }}
                placeholder="主线、战斗、回忆"
              />
            </Field>
          </div>

          <Field label="摘要">
            <Textarea
              value={doc.summary}
              onChange={(event) => patch({ summary: event.target.value })}
              placeholder="一段话概括本章内容"
              rows={2}
              className="min-h-16"
            />
          </Field>

          <RichTextEditor
            value={doc.content}
            onChange={handleContentChange}
            placeholder="开始书写本章…"
            minHeight={focusMode ? 460 : 340}
          />

          <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface/95 px-3 py-2 text-xs text-muted backdrop-blur">
            <span>{doc.wordCount} 字</span>
            <span className="inline-flex items-center gap-1.5" title="Ctrl/⌘ + S 立即保存">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  saveTone === 'danger'
                    ? 'bg-danger'
                    : saveTone === 'warning'
                      ? 'bg-warning'
                      : 'bg-success'
                )}
              />
              {saveLabel}
            </span>
            <div className="ml-auto flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                disabled={!previous}
                onClick={() => {
                  if (previous) navigate(`/p/${projectId}/write/${previous.id}`)
                }}
              >
                <Icon name="chevronLeft" size={14} />
                上一章
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!next}
                onClick={() => {
                  if (next) navigate(`/p/${projectId}/write/${next.id}`)
                }}
              >
                下一章
                <Icon name="chevronRight" size={14} />
              </Button>
            </div>
          </div>
        </div>

        {focusMode ? null : (
          <aside className="space-y-3">
            <section className="card-pad">
              <h2 className="section-title mb-2">本章引用</h2>
              {refs.length === 0 ? (
                <p className="text-xs leading-relaxed text-muted">
                  正文里输入 @角色名 或 [[条目标题]] 会自动建立关联。
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {refs.map((ref) => {
                    const title = entityRefTitle(project, ref)
                    const to = entityRefPath(projectId, ref)
                    return (
                      <li key={`${ref.kind}:${ref.id}`}>
                        {to ? (
                          <button
                            type="button"
                            onClick={() => navigate(to)}
                            className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-sm text-ink transition hover:bg-raised hover:text-accent"
                          >
                            <Icon
                              name={
                                ref.kind === 'character'
                                  ? 'users'
                                  : ref.kind === 'worldEntry'
                                    ? 'globe'
                                    : 'book'
                              }
                              size={14}
                            />
                            <span className="min-w-0 flex-1 truncate">{title}</span>
                            <span className="shrink-0 text-[11px] text-muted">
                              {REF_KIND_LABEL[ref.kind]}
                            </span>
                          </button>
                        ) : (
                          <span className="flex items-center gap-2 px-1.5 py-1 text-sm text-ink">
                            <span className="min-w-0 flex-1 truncate">{title}</span>
                            <span className="shrink-0 text-[11px] text-muted">
                              {REF_KIND_LABEL[ref.kind]}
                            </span>
                          </span>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section className="card-pad">
              <h2 className="section-title mb-2">反链</h2>
              {backlinks.length === 0 ? (
                <p className="text-xs leading-relaxed text-muted">还没有其它内容引用本章。</p>
              ) : (
                <ul className="space-y-1">
                  {backlinks.map((source) => (
                    <li
                      key={`${source.kind}:${source.id}:${source.field}`}
                      className="rounded-lg px-1.5 py-1"
                    >
                      <span className="block truncate text-sm text-ink">{source.title}</span>
                      <span className="text-[11px] text-muted">
                        {REF_KIND_LABEL[source.kind]} · {source.count} 处引用
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card-pad space-y-2">
              <h2 className="section-title">本章操作</h2>
              <Button className="w-full" onClick={handleExport}>
                <Icon name="download" size={14} />
                导出本章 Markdown
              </Button>
              <Button variant="danger" className="w-full" onClick={handleDelete}>
                <Icon name="trash" size={14} />
                删除本章
              </Button>
            </section>
          </aside>
        )}
      </div>
    </div>
  )
}
