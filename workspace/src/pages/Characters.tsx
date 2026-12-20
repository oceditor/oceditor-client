import { useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  backlinksFor,
  createCharacter,
  liveList,
  searchEntities,
  type Character,
  type EntityStatus,
  type FieldDef,
  type FieldValue
} from '@oceditor/core'
import { FieldControl, TextListInput } from '../components/FieldControl'
import { BatchBar } from '../components/BatchBar'
import { useAppStore } from '../app/store'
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
  Toolbar
} from '../components/ui'
import { formatRelative } from '../lib/format'
import { useAssetUrl } from '../lib/hooks'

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

function Avatar({ assetId, name, size = 40 }: { assetId?: string; name: string; size?: number }) {
  const url = useAssetUrl(assetId)
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-raised text-sm font-medium text-muted"
      style={{ width: size, height: size }}
    >
      {url ? (
        <img src={url} alt={name} className="h-full w-full object-cover" />
      ) : (
        name.slice(0, 1).toUpperCase()
      )}
    </span>
  )
}

export function CharactersPage() {
  const { pid } = useParams<{ pid: string }>()
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const searchIndex = useAppStore((state) => state.searchIndex)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const deleteEntity = useAppStore((state) => state.deleteEntity)
  const applyBatch = useAppStore((state) => state.applyBatch)
  const [view, setView] = useState<'cards' | 'table'>('cards')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<'all' | EntityStatus>('all')
  const [tag, setTag] = useState('all')
  const [sort, setSort] = useState<'updated' | 'name'>('updated')
  const [selected, setSelected] = useState<Set<string>>(new Set())

  if (!project) {
    return <EmptyState title="尚未打开工程" description="请从欢迎页选择一个工程。" />
  }

  const liveCharacters = liveList(project.entities.characters)
  const allTags = Array.from(new Set(liveCharacters.flatMap((character) => character.tags))).sort()

  let characters = liveCharacters.filter((character) => {
    if (status !== 'all' && character.status !== status) return false
    if (tag !== 'all' && !character.tags.includes(tag)) return false
    return true
  })

  if (query.trim() && searchIndex) {
    const hitIds = new Set(
      searchEntities(searchIndex, query, { kinds: ['character'], limit: 100 }).map((hit) => hit.refId)
    )
    characters = characters.filter((character) => hitIds.has(character.id))
  } else if (query.trim()) {
    const lower = query.trim().toLowerCase()
    characters = characters.filter(
      (character) =>
        character.name.toLowerCase().includes(lower) ||
        character.aliases.some((alias) => alias.toLowerCase().includes(lower))
    )
  }

  characters = [...characters].sort((a, b) =>
    sort === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : b.updatedAt.localeCompare(a.updatedAt)
  )

  const create = () => {
    const character = createCharacter()
    updateEntity('character', character)
    navigate(`/p/${project.id}/characters/${character.id}`)
  }

  const archiveSelected = () => {
    applyBatch('character', Array.from(selected), { type: 'setStatus', status: 'archived' })
    setSelected(new Set())
  }

  const addTagSelected = () => {
    const raw = window.prompt('为所选角色添加标签（用顿号或逗号分隔）')
    if (!raw) return
    const tags = raw.split(/[、,，]/).map((item) => item.trim()).filter(Boolean)
    if (tags.length === 0) return
    applyBatch('character', Array.from(selected), { type: 'addTags', tags })
    setSelected(new Set())
  }

  const deleteSelected = () => {
    if (!window.confirm(`确认将所选 ${selected.size} 个角色移入回收站？`)) return
    applyBatch('character', Array.from(selected), { type: 'softDelete' })
    setSelected(new Set())
  }

  return (
    <div>
      <PageHeader
        title="角色"
        description={`${liveCharacters.length} 个角色 · 卡片或表格视图`}
        actions={
          <Button variant="primary" onClick={create}>
            <Icon name="plus" />
            新建角色
          </Button>
        }
      />
      <BatchBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="sm" onClick={archiveSelected}>
          归档
        </Button>
        <Button size="sm" onClick={addTagSelected}>
          加标签
        </Button>
        <Button size="sm" variant="danger" onClick={deleteSelected}>
          删除
        </Button>
      </BatchBar>
      <Toolbar>
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted">
            <Icon name="search" size={14} />
          </span>
          <Input
            value={query}
            placeholder="搜索名字或别名"
            className="pl-8"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Select value={status} onChange={(event) => setStatus(event.target.value as 'all' | EntityStatus)}>
          <option value="all">全部状态</option>
          {Object.entries(STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Select value={tag} onChange={(event) => setTag(event.target.value)}>
          <option value="all">全部标签</option>
          {allTags.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </Select>
        <Select value={sort} onChange={(event) => setSort(event.target.value as 'updated' | 'name')}>
          <option value="updated">按更新时间</option>
          <option value="name">按名字</option>
        </Select>
        {selected.size > 0 ? (
          <span className="text-xs text-muted">已选 {selected.size} 项</span>
        ) : null}
        <div className="ml-auto flex items-center gap-1 rounded-md border border-line p-0.5">
          <IconButton label="卡片视图" onClick={() => setView('cards')}>
            <span className={view === 'cards' ? 'text-accent' : ''}>
              <Icon name="grid" />
            </span>
          </IconButton>
          <IconButton label="表格视图" onClick={() => setView('table')}>
            <span className={view === 'table' ? 'text-accent' : ''}>
              <Icon name="list" />
            </span>
          </IconButton>
        </div>
      </Toolbar>

      {characters.length === 0 ? (
        <EmptyState
          title="没有匹配的角色"
          description="调整筛选条件，或新建一个角色开始。"
          action={
            <Button variant="primary" onClick={create}>
              新建角色
            </Button>
          }
        />
      ) : view === 'cards' ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {characters.map((character) => (
            <button
              key={character.id}
              type="button"
              onClick={() => navigate(`/p/${project.id}/characters/${character.id}`)}
              className="card card-pad flex flex-col gap-2 text-left transition hover:border-accent/40"
            >
              <div className="flex items-center gap-3">
                <Avatar assetId={character.avatarAssetId} name={character.name} size={42} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{character.name}</p>
                  <p className="truncate text-xs text-muted">{character.tagline || '还没有一句话简介'}</p>
                </div>
                <Badge tone={STATUS_TONE[character.status]}>{STATUS_LABEL[character.status]}</Badge>
              </div>
              <p className="line-clamp-2 min-h-8 text-xs leading-relaxed text-muted">
                {character.summary || '暂无摘要'}
              </p>
              <div className="flex flex-wrap items-center gap-1">
                {character.tags.slice(0, 4).map((item) => (
                  <span key={item} className="chip">
                    {item}
                  </span>
                ))}
                <span className="ml-auto text-[11px] text-muted">{formatRelative(character.updatedAt)}</span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-raised text-left text-xs text-muted">
              <tr>
                <th className="w-8 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="全选"
                    checked={selected.size > 0 && selected.size === characters.length}
                    onChange={(event) =>
                      setSelected(event.target.checked ? new Set(characters.map((item) => item.id)) : new Set())
                    }
                  />
                </th>
                <th className="px-3 py-2">名字</th>
                <th className="px-3 py-2">状态</th>
                <th className="px-3 py-2">标签</th>
                <th className="px-3 py-2">更新</th>
                <th className="w-10 px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {characters.map((character) => (
                <tr key={character.id} className="hover:bg-raised/50">
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`选择 ${character.name}`}
                      checked={selected.has(character.id)}
                      onChange={(event) => {
                        const next = new Set(selected)
                        if (event.target.checked) next.add(character.id)
                        else next.delete(character.id)
                        setSelected(next)
                      }}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      className="text-left font-medium hover:text-accent"
                      onClick={() => navigate(`/p/${project.id}/characters/${character.id}`)}
                    >
                      {character.name}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone={STATUS_TONE[character.status]}>{STATUS_LABEL[character.status]}</Badge>
                  </td>
                  <td className="px-3 py-2 text-xs text-muted">{character.tags.join('、') || '—'}</td>
                  <td className="px-3 py-2 text-xs text-muted">{formatRelative(character.updatedAt)}</td>
                  <td className="px-3 py-2">
                    <IconButton
                      label="删除"
                      onClick={() => {
                        if (window.confirm(`确定将角色「${character.name}」移入回收站？`)) {
                          deleteEntity('character', character.id)
                        }
                      }}
                    >
                      <Icon name="trash" size={14} />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export function CharacterEditorPage() {
  const { pid, id } = useParams<{ pid: string; id: string }>()
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const projectLoading = useAppStore((state) => state.projectLoading)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const deleteEntity = useAppStore((state) => state.deleteEntity)
  const uploadAsset = useAppStore((state) => state.uploadAsset)
  const toast = useAppStore((state) => state.toast)
  const fileInput = useRef<HTMLInputElement>(null)
  const [assetPickerOpen, setAssetPickerOpen] = useState(false)

  if (projectLoading && !project) return <Spinner label="正在打开工程…" />
  if (!project) return <EmptyState title="尚未打开工程" />
  const character = project.entities.characters.find((item) => item.id === id)
  if (!character) {
    return (
      <EmptyState
        title="角色不存在"
        description="它可能已被删除，或链接已失效。"
        action={
          <Button onClick={() => navigate(`/p/${project.id}/characters`)}>返回角色列表</Button>
        }
      />
    )
  }

  const patch = (partial: Partial<Character>) => updateEntity('character', { ...character, ...partial })

  const fieldDefs = project.settings.fieldDefs
    .filter((def) => def.scope === 'character')
    .sort((a, b) => a.order - b.order)

  const setField = (def: FieldDef, value: FieldValue) => {
    patch({
      fields: {
        ...character.fields,
        [def.id]: { value, updatedAt: new Date().toISOString() }
      }
    })
  }

  const relations = project.entities.relations.filter(
    (relation) => relation.from.id === character.id || relation.to.id === character.id
  )
  const backlinks = backlinksFor(project, { kind: 'character', id: character.id })

  const selectAvatar = (assetId: string) => {
    patch({ avatarAssetId: assetId })
    setAssetPickerOpen(false)
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <IconButton label="返回角色列表" onClick={() => navigate(`/p/${project.id}/characters`)}>
          <Icon name="arrowLeft" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{character.name}</h1>
          <p className="text-[11px] text-muted">
            revision {character.revision} · 更新于 {formatRelative(character.updatedAt)}
          </p>
        </div>
        <Badge tone={STATUS_TONE[character.status]}>{STATUS_LABEL[character.status]}</Badge>
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            if (window.confirm(`确定删除角色「${character.name}」？`)) {
              deleteEntity('character', character.id)
              navigate(`/p/${project.id}/characters`)
            }
          }}
        >
          <Icon name="trash" />
          删除
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[150px_minmax(0,1fr)_260px]">
        <nav className="hidden space-y-0.5 lg:block">
          {[
            ['basics', '基础'],
            ['profile', '档案'],
            ['fields', '自定义字段'],
            ['bio', '正文'],
            ['gallery', '图集'],
            ['relations', '关系'],
            ['backlinks', '出现于']
          ].map(([anchor, label]) => (
            <button
              key={anchor}
              type="button"
              onClick={() => document.getElementById(`section-${anchor}`)?.scrollIntoView({ behavior: 'smooth' })}
              className="nav-item w-full"
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="space-y-4">
          <section id="section-basics" className="card card-pad space-y-3">
            <h2 className="section-title">基础</h2>
            <div className="flex items-center gap-3">
              <Avatar assetId={character.avatarAssetId} name={character.name} size={64} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setAssetPickerOpen(true)}>
                  选择头像
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    if (character.avatarAssetId) patch({ avatarAssetId: undefined })
                  }}
                  disabled={!character.avatarAssetId}
                >
                  移除头像
                </Button>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="名字">
                <Input value={character.name} onChange={(event) => patch({ name: event.target.value })} />
              </Field>
              <Field label="状态">
                <Select
                  value={character.status}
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
                <TextListInput value={character.aliases} onChange={(aliases) => patch({ aliases })} />
              </Field>
              <Field label="标签" hint="用顿号或逗号分隔">
                <TextListInput value={character.tags} onChange={(tags) => patch({ tags })} />
              </Field>
            </div>
            <Field label="一句话简介">
              <Input
                value={character.tagline}
                placeholder="例如：在雾里修钟的人"
                onChange={(event) => patch({ tagline: event.target.value })}
              />
            </Field>
            <Field label="摘要">
              <Textarea
                rows={3}
                value={character.summary}
                onChange={(event) => patch({ summary: event.target.value })}
              />
            </Field>
          </section>

          {fieldDefs.length > 0 ? (
            <section id="section-fields" className="card card-pad space-y-3">
              <h2 className="section-title">自定义字段</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {fieldDefs.map((def) => (
                  <Field key={def.id} label={def.label}>
                    <FieldControl
                      def={def}
                      value={character.fields[def.id]?.value ?? null}
                      onChange={(value) => setField(def, value)}
                    />
                  </Field>
                ))}
              </div>
            </section>
          ) : null}

          <section id="section-bio" className="space-y-2">
            <h2 className="section-title">档案正文</h2>
            <RichTextEditor
              value={character.bio}
              minHeight={280}
              placeholder="外貌、性格、背景、能力…支持 [[条目]] 与 @角色 建立双链"
              onChange={(bio, bioText) => patch({ bio, bioText })}
            />
          </section>

          <section id="section-gallery" className="card card-pad space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="section-title">图集</h2>
              <Button size="sm" onClick={() => fileInput.current?.click()}>
                <Icon name="upload" />
                上传图片
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (event) => {
                  const file = event.target.files?.[0]
                  if (!file) return
                  try {
                    const meta = await uploadAsset(file)
                    patch({ gallery: [...character.gallery, meta.id] })
                  } catch (error) {
                    toast(`上传失败：${(error as Error).message}`, 'error')
                  } finally {
                    event.target.value = ''
                  }
                }}
              />
            </div>
            {character.gallery.length === 0 ? (
              <p className="text-xs text-muted">还没有图片。可以在素材库上传后选择。</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {character.gallery.map((assetId) => (
                  <GalleryItem
                    key={assetId}
                    assetId={assetId}
                    onRemove={() => patch({ gallery: character.gallery.filter((item) => item !== assetId) })}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-4">
          <section id="section-relations" className="card card-pad space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="section-title">关系</h2>
              <Button size="sm" variant="ghost" onClick={() => navigate(`/p/${project.id}/graph`)}>
                图谱
              </Button>
            </div>
            {relations.length === 0 ? (
              <p className="text-xs text-muted">还没有关系，可在关系图谱中创建。</p>
            ) : (
              <ul className="space-y-1.5">
                {relations.map((relation) => {
                  const otherId =
                    relation.from.id === character.id ? relation.to.id : relation.from.id
                  const other =
                    project.entities.characters.find((item) => item.id === otherId) ??
                    project.entities.worldEntries.find((item) => item.id === otherId)
                  const type = project.settings.relationTypes.find((item) => item.id === relation.typeId)
                  return (
                    <li key={relation.id} className="text-xs">
                      <button
                        type="button"
                        className="text-left hover:text-accent"
                        onClick={() =>
                          other &&
                          navigate(
                            project.entities.characters.some((item) => item.id === other.id)
                              ? `/p/${project.id}/characters/${other.id}`
                              : `/p/${project.id}/world/${other.id}`
                          )
                        }
                      >
                        <span className="font-medium">
                          {other ? ('name' in other ? other.name : other.title) : otherId}
                        </span>
                        <span className="text-muted"> · {relation.label ?? type?.name ?? '关系'}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section id="section-backlinks" className="card card-pad space-y-2">
            <h2 className="section-title">出现于</h2>
            {backlinks.length === 0 ? (
              <p className="text-xs text-muted">还没有其它内容提到这个角色。</p>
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
                            : link.kind === 'worldEntry'
                              ? `/p/${project.id}/world/${link.id}`
                              : `/p/${project.id}/characters/${link.id}`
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
        open={assetPickerOpen}
        onOpenChange={setAssetPickerOpen}
        title="选择头像"
        description="从工程素材库中选择，或先到素材库上传。"
        wide
      >
        {project.assetIndex.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">素材库为空。</p>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {project.assetIndex
              .filter((asset) => asset.mime.startsWith('image/'))
              .map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => selectAvatar(asset.id)}
                  className="overflow-hidden rounded-md border border-line transition hover:border-accent"
                >
                  <AssetImage assetId={asset.id} alt={asset.name} />
                  <span className="block truncate px-1.5 py-1 text-[11px]">{asset.name}</span>
                </button>
              ))}
          </div>
        )}
        <div className="mt-3 flex justify-end">
          <Button
            onClick={() => {
              setAssetPickerOpen(false)
              navigate(`/p/${project.id}/assets`)
            }}
          >
            打开素材库
          </Button>
        </div>
      </Modal>
    </div>
  )
}

function AssetImage({ assetId, alt }: { assetId: string; alt: string }) {
  const url = useAssetUrl(assetId)
  if (!url) return <span className="block aspect-square w-full bg-raised" />
  return <img src={url} alt={alt} className="aspect-square w-full object-cover" />
}

function GalleryItem({ assetId, onRemove }: { assetId: string; onRemove: () => void }) {
  const url = useAssetUrl(assetId)
  return (
    <div className="group relative overflow-hidden rounded-md border border-line">
      {url ? (
        <img src={url} alt="" className="aspect-square w-full object-cover" />
      ) : (
        <span className="block aspect-square w-full bg-raised" />
      )}
      <button
        type="button"
        onClick={onRemove}
        className="absolute right-1 top-1 rounded bg-black/60 p-1 text-white opacity-0 transition group-hover:opacity-100"
        aria-label="移除图片"
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  )
}
