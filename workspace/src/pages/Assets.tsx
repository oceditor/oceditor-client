import { useMemo, useRef, useState, type DragEvent } from 'react'
import { assetUsageCount, collectAssetReferences, liveList, type AssetMeta } from '@oceditor/core'
import { useAppStore } from '../app/store'
import { useAssetUrl } from '../lib/hooks'
import { formatBytes } from '../lib/format'
import { useSelection } from '../lib/useSelection'
import { BatchBar } from '../components/BatchBar'
import { Badge, Button, Checkbox, EmptyState, Icon, Modal, PageHeader, Select, Spinner, cn } from '../components/ui'

type AssetFilter = 'all' | 'image' | 'document'

const FILTERS: Array<{ value: AssetFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '图片' },
  { value: 'document', label: '文档' }
]

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isImageAsset(asset: AssetMeta): boolean {
  return asset.mime.startsWith('image/')
}

function AssetCard({
  asset,
  usageCount,
  onOpen,
  selected,
  onToggle
}: {
  asset: AssetMeta
  usageCount: number
  onOpen: () => void
  selected: boolean
  onToggle: (event: { shiftKey?: boolean }) => void
}) {
  const url = useAssetUrl(isImageAsset(asset) ? asset.id : undefined)
  return (
    <div className="card group relative overflow-hidden">
      <label className="absolute left-2 top-2 z-10 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-surface/90 backdrop-blur">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => undefined}
          onClick={(event) => {
            event.stopPropagation()
            event.preventDefault()
            onToggle({ shiftKey: (event.nativeEvent as MouseEvent).shiftKey })
          }}
          className="h-4 w-4 accent-[rgb(var(--accent))]"
          aria-label={`选择 ${asset.name}`}
        />
      </label>
      <button
        type="button"
        onClick={onOpen}
        className="block w-full text-left transition hover:border-accent/50"
      >
        <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-raised">
          {isImageAsset(asset) && url ? (
            <img src={url} alt={asset.name} className="h-full w-full object-cover" />
          ) : (
            <Icon name="image" size={28} />
          )}
        </div>
        <div className="space-y-1 p-3">
          <p className="truncate text-sm font-medium text-ink" title={asset.name}>
            {asset.name}
          </p>
          <div className="flex items-center justify-between gap-2 text-xs text-muted">
            <span>{formatBytes(asset.size)}</span>
            <span>{usageCount > 0 ? `被引用 ${usageCount} 次` : '未引用'}</span>
          </div>
        </div>
      </button>
    </div>
  )
}

export function AssetsPage() {
  const project = useAppStore((state) => state.project)
  const projectLoading = useAppStore((state) => state.projectLoading)
  const uploadAsset = useAppStore((state) => state.uploadAsset)
  const deleteAsset = useAppStore((state) => state.deleteAsset)
  const updateProjectMeta = useAppStore((state) => state.updateProjectMeta)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const toast = useAppStore((state) => state.toast)

  const [filter, setFilter] = useState<AssetFilter>('all')
  const [onlyUnused, setOnlyUnused] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [avatarCharacterId, setAvatarCharacterId] = useState('')
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const usage = useMemo(
    () => (project ? assetUsageCount(project) : new Map<string, number>()),
    [project]
  )

  const visible = useMemo(() => {
    if (!project) return []
    return [...project.assetIndex]
      .filter((asset) => {
        if (filter === 'image' && !isImageAsset(asset)) return false
        if (filter === 'document' && isImageAsset(asset)) return false
        if (onlyUnused && (usage.get(asset.id) ?? 0) > 0) return false
        return true
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }, [project, filter, onlyUnused, usage])

  const selected = project?.assetIndex.find((asset) => asset.id === selectedId)
  const previewUrl = useAssetUrl(selected && isImageAsset(selected) ? selected.id : undefined)
  const selection = useSelection(visible.map((asset) => asset.id))

  if (projectLoading && !project) {
    return <Spinner label="正在打开工程…" />
  }
  if (!project) {
    return <EmptyState title="尚未打开工程" description="请从欢迎页选择一个工程后再管理素材。" />
  }

  const selectedRefs = selected ? collectAssetReferences(project, selected.id) : []

  const handleFiles = async (files: FileList | File[]): Promise<void> => {
    const list = Array.from(files)
    if (list.length === 0) return
    setUploading(true)
    for (const file of list) {
      try {
        await uploadAsset(file)
      } catch (error) {
        toast(`上传「${file.name}」失败：${errorText(error)}`, 'error')
      }
    }
    setUploading(false)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length > 0) void handleFiles(event.dataTransfer.files)
  }

  const handleDelete = async (asset: AssetMeta): Promise<void> => {
    const refs = collectAssetReferences(project, asset.id)
    if (refs.length > 0) {
      toast(`「${asset.name}」仍被 ${refs.length} 处引用，无法删除`, 'error')
      return
    }
    if (!window.confirm(`确定删除「${asset.name}」？此操作不可撤销。`)) return
    try {
      await deleteAsset(asset.id)
      setSelectedId(null)
    } catch (error) {
      toast(`删除失败：${errorText(error)}`, 'error')
    }
  }

  const handleSetAvatar = (): void => {
    if (!selected) return
    const character = project.entities.characters.find((item) => item.id === avatarCharacterId)
    if (!character) {
      toast('请先选择要使用该头像的角色', 'error')
      return
    }
    try {
      updateEntity('character', { ...character, avatarAssetId: selected.id })
      toast(`已将「${selected.name}」设为「${character.name}」的头像`, 'success')
    } catch (error) {
      toast(`设置头像失败：${errorText(error)}`, 'error')
    }
  }

  const handleSetCover = async (): Promise<void> => {
    if (!selected) return
    try {
      await updateProjectMeta({ coverAssetId: selected.id })
      toast('已设为工程封面', 'success')
    } catch (error) {
      toast(`设置封面失败：${errorText(error)}`, 'error')
    }
  }

  const handleCleanup = async (): Promise<void> => {
    const cutoff = Date.now() - SEVEN_DAYS_MS
    const targets = project.assetIndex.filter((asset) => {
      if ((usage.get(asset.id) ?? 0) > 0) return false
      const createdAt = Date.parse(asset.createdAt)
      return Number.isFinite(createdAt) && createdAt <= cutoff
    })
    if (targets.length === 0) {
      toast('没有可清理的未引用资产（7 天内新建的资产会保留）', 'info')
      return
    }
    if (!window.confirm(`将删除 ${targets.length} 个超过 7 天且未被引用的资产，确定继续？`)) return
    setCleaning(true)
    let removed = 0
    for (const asset of targets) {
      try {
        await deleteAsset(asset.id)
        removed += 1
      } catch {
        // 单个资产删除失败时跳过，最后统一提示结果。
      }
    }
    setCleaning(false)
    const failed = targets.length - removed
    toast(
      failed > 0 ? `已清理 ${removed} 个资产，${failed} 个失败已跳过` : `已清理 ${removed} 个未引用资产`,
      failed > 0 ? 'error' : 'success'
    )
  }

  const handleBulkDelete = async (): Promise<void> => {
    const targets = visible.filter((asset) => selection.selected.has(asset.id))
    const deletable = targets.filter((asset) => (usage.get(asset.id) ?? 0) === 0)
    const blocked = targets.length - deletable.length
    if (deletable.length === 0) {
      toast('所选资产仍被引用，无法删除', 'error')
      return
    }
    const suffix = blocked > 0 ? `，另有 ${blocked} 个被引用的资产会跳过` : ''
    if (!window.confirm(`将删除 ${deletable.length} 个未引用资产${suffix}，确定继续？`)) return
    let removed = 0
    for (const asset of deletable) {
      try {
        await deleteAsset(asset.id)
        removed += 1
      } catch {
        // 单个失败不影响其余资产
      }
    }
    selection.clear()
    toast(`已删除 ${removed} 个资产${blocked > 0 ? `，跳过 ${blocked} 个` : ''}`, 'info')
  }

  return (
    <div>
      <PageHeader
        title="素材库"
        description={`共 ${project.assetIndex.length} 个资产`}
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.pdf,.txt,.md,.json"
              className="hidden"
              onChange={(event) => {
                const files = event.target.files
                if (files && files.length > 0) void handleFiles(files)
                event.target.value = ''
              }}
            />
            <Button variant="primary" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
              <Icon name="upload" size={14} />
              {uploading ? '上传中…' : '上传资产'}
            </Button>
            <Button variant="ghost" onClick={() => void handleCleanup()} disabled={cleaning}>
              <Icon name="trash" size={14} />
              {cleaning ? '清理中…' : '清理未引用'}
            </Button>
          </>
        }
      />

      <div
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={cn(
          'mb-4 flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-6 py-8 text-center transition',
          dragging ? 'border-accent bg-accent-soft/40' : 'border-line'
        )}
      >
        <Icon name="upload" size={20} />
        <p className="text-sm text-ink">拖拽文件到这里上传</p>
        <p className="text-xs text-muted">支持图片、PDF、TXT、Markdown 与 JSON</p>
        <Button size="sm" className="mt-1" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
          选择文件
        </Button>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.value}
            type="button"
            onClick={() => setFilter(item.value)}
            className={cn(
              'chip transition',
              filter === item.value ? 'border-accent bg-accent-soft text-accent' : 'hover:text-ink'
            )}
          >
            {item.label}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-line" />
        <Checkbox checked={onlyUnused} onChange={setOnlyUnused} label="仅未引用" />
        <span className="ml-auto text-xs text-muted">
          显示 {visible.length} / {project.assetIndex.length}
        </span>
      </div>

      {project.assetIndex.length === 0 ? (
        <EmptyState
          title="素材库还是空的"
          description="上传角色立绘、地图底图或设定文档，方便在正文与条目中引用。"
          action={
            <Button variant="primary" onClick={() => fileInputRef.current?.click()}>
              上传第一个资产
            </Button>
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title="没有符合条件的资产"
          description="换个筛选条件，或取消「仅未引用」再看看。"
          action={<Button onClick={() => { setFilter('all'); setOnlyUnused(false) }}>重置筛选</Button>}
        />
      ) : (
        <>
          <BatchBar count={selection.count} onClear={selection.clear}>
            <Button size="sm" variant="danger" onClick={() => void handleBulkDelete()}>
              删除未引用资产
            </Button>
          </BatchBar>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visible.map((asset) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                usageCount={usage.get(asset.id) ?? 0}
                selected={selection.isSelected(asset.id)}
                onToggle={(event) => selection.toggle(asset.id, event)}
                onOpen={() => setSelectedId(asset.id)}
              />
            ))}
          </div>
        </>
      )}

      <Modal
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null)
        }}
        title={selected?.name ?? '资产详情'}
        description={selected ? `${formatBytes(selected.size)} · ${selected.mime}` : undefined}
        wide
        footer={
          selected ? (
            <>
              <Button variant="ghost" onClick={() => setSelectedId(null)}>
                关闭
              </Button>
              <Button variant="danger" onClick={() => void handleDelete(selected)}>
                <Icon name="trash" size={14} />
                删除资产
              </Button>
            </>
          ) : undefined
        }
      >
        {selected ? (
          <div className="space-y-4">
            <div className="flex max-h-[45vh] items-center justify-center overflow-hidden rounded-lg border border-line bg-raised">
              {isImageAsset(selected) && previewUrl ? (
                <img
                  src={previewUrl}
                  alt={selected.name}
                  className="max-h-[45vh] w-auto object-contain"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 py-12 text-muted">
                  <Icon name="image" size={28} />
                  <span className="text-xs">非图片资产，无预览</span>
                </div>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-muted">类型</dt>
                <dd className="truncate text-ink" title={selected.mime}>
                  {selected.mime}
                </dd>
              </div>
              <div>
                <dt className="text-muted">尺寸</dt>
                <dd className="text-ink">
                  {selected.width && selected.height ? `${selected.width} × ${selected.height}` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">大小</dt>
                <dd className="text-ink">{formatBytes(selected.size)}</dd>
              </div>
              <div>
                <dt className="text-muted">SHA-256</dt>
                <dd className="font-mono text-ink" title={selected.sha256}>
                  {selected.sha256.slice(0, 12)}
                </dd>
              </div>
            </dl>

            <section>
              <h3 className="label">被引用位置</h3>
              {selectedRefs.length === 0 ? (
                <p className="text-xs text-muted">尚未被引用。</p>
              ) : (
                <ul className="space-y-1">
                  {selectedRefs.map((ref, index) => (
                    <li
                      key={`${ref.kind}:${ref.id}:${index}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-raised px-2 py-1 text-xs"
                    >
                      <span className="min-w-0 truncate text-ink">{ref.label}</span>
                      <Badge>引用</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="label">使用于</h3>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={avatarCharacterId}
                  onChange={(event) => setAvatarCharacterId(event.target.value)}
                  className="max-w-48"
                >
                  <option value="">选择角色…</option>
                  {liveList(project.entities.characters).map((character) => (
                    <option key={character.id} value={character.id}>
                      {character.name}
                    </option>
                  ))}
                </Select>
                <Button size="sm" onClick={handleSetAvatar} disabled={!avatarCharacterId}>
                  设为角色头像
                </Button>
                <Button size="sm" onClick={() => void handleSetCover()}>
                  设为工程封面
                </Button>
              </div>
              {liveList(project.entities.characters).length === 0 ? (
                <p className="text-xs text-muted">还没有角色，先创建角色后才能设置头像。</p>
              ) : null}
            </section>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
