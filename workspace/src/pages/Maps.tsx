import { useEffect, useMemo, useRef, useState } from 'react'
import type * as React from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  createMap,
  createMarker,
  createTerrain,
  liveList,
  normalizeTerrain,
  randomSeed,
  type AssetMeta,
  type MapDoc,
  type Marker,
  type Project,
  type Terrain
} from '@oceditor/core'
import { useAppStore } from '../app/store'
import { useAssetUrl } from '../lib/hooks'
import { useSelection } from '../lib/useSelection'
import { BatchBar } from '../components/BatchBar'
import { MapBackdrop, mapBackdropMode } from '../components/MapBackdrop'
import { errorMessage } from '../data/repository'
import {
  Button,
  Checkbox,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Select,
  Textarea,
  cn
} from '../components/ui'

const MARKER_COLORS: Record<string, string> = {
  amber: '#d97706',
  rose: '#e11d48',
  sky: '#0284c7',
  emerald: '#059669',
  violet: '#7c3aed',
  slate: '#64748b',
  red: '#dc2626',
  teal: '#0d9488'
}

const MARKER_COLOR_LABELS: Record<string, string> = {
  amber: '琥珀',
  rose: '玫红',
  sky: '天蓝',
  emerald: '翠绿',
  violet: '紫罗兰',
  slate: '石板灰',
  red: '赤红',
  teal: '青碧'
}

const MARKER_ICONS: Array<{ value: string; label: string; glyph: string }> = [
  { value: 'city', label: '城市', glyph: '城' },
  { value: 'town', label: '城镇', glyph: '镇' },
  { value: 'village', label: '村庄', glyph: '村' },
  { value: 'mountain', label: '山脉', glyph: '山' },
  { value: 'forest', label: '森林', glyph: '林' },
  { value: 'water', label: '水域', glyph: '水' },
  { value: 'landmark', label: '地标', glyph: '标' },
  { value: 'battle', label: '战场', glyph: '战' },
  { value: 'other', label: '其他', glyph: '点' }
]

const TERRAIN_PALETTE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'temperate', label: '温带' },
  { value: 'arid', label: '干旱' },
  { value: 'arctic', label: '极地' },
  { value: 'volcanic', label: '火山' }
]

const BACKDROP_LABELS: Record<string, string> = {
  terrain: '程序化地形',
  image: '图片',
  none: '无'
}

function markerColor(color: string): string {
  return MARKER_COLORS[color] ?? '#94a3b8'
}

function markerGlyph(icon: string): string {
  return MARKER_ICONS.find((item) => item.value === icon)?.glyph ?? '点'
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function clampZoom(value: number): number {
  return Math.min(4, Math.max(0.3, value))
}

function MapCard({
  map,
  onOpen,
  onDelete,
  selected,
  onToggle
}: {
  map: MapDoc
  onOpen: () => void
  onDelete: () => void
  selected: boolean
  onToggle: (event: { shiftKey?: boolean }) => void
}) {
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
          aria-label={`选择 ${map.name}`}
        />
      </label>
      <button type="button" onClick={onOpen} className="block w-full text-left">
        <div className="relative aspect-[16/9] w-full overflow-hidden bg-raised">
          <MapBackdrop map={map} fit="cover" thumb />
        </div>
        <div className="space-y-1 p-4">
          <p className="truncate text-sm font-medium text-ink">{map.name}</p>
          <p className="text-xs text-muted">
            {map.markers.length} 个标记 · {map.width} × {map.height}
          </p>
        </div>
      </button>
      <div className="absolute right-2 top-2 rounded-md bg-surface/90 backdrop-blur">
        <IconButton label="删除地图" onClick={onDelete}>
          <Icon name="trash" />
        </IconButton>
      </div>
    </div>
  )
}

export function MapsPage() {
  const project = useAppStore((state) => state.project)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const deleteEntity = useAppStore((state) => state.deleteEntity)
  const applyBatch = useAppStore((state) => state.applyBatch)
  const toast = useAppStore((state) => state.toast)
  const navigate = useNavigate()
  const { pid } = useParams<{ pid: string }>()
  const selection = useSelection(
    project ? liveList(project.entities.maps).map((map) => map.id) : []
  )

  if (!project) {
    return <EmptyState title="请先打开工程" description="打开工程后即可管理地图。" />
  }

  const create = () => {
    const map = createMap()
    updateEntity('map', map)
    navigate(`/p/${pid ?? project.id}/maps/${map.id}`)
  }

  const liveMaps = liveList(project.entities.maps)

  const remove = (map: MapDoc) => {
    if (!window.confirm(`确认将「${map.name}」移入回收站？`)) return
    deleteEntity('map', map.id)
    toast('地图已移入回收站', 'info')
  }

  const batchDelete = () => {
    if (!window.confirm(`确认将所选 ${selection.count} 张地图移入回收站？`)) return
    applyBatch('map', Array.from(selection.selected), { type: 'softDelete' })
    selection.clear()
  }

  return (
    <div>
      <PageHeader
        title="地图"
        description="为世界添加地图，并标记地点与势力。"
        actions={
          <Button variant="primary" onClick={create}>
            <Icon name="plus" />
            新建地图
          </Button>
        }
      />

      {liveMaps.length === 0 ? (
        <EmptyState
          title="还没有地图"
          description="创建一张地图，上传底图后即可添加标记。"
          action={
            <Button variant="primary" onClick={create}>
              新建地图
            </Button>
          }
        />
      ) : (
        <>
          <BatchBar count={selection.count} onClear={selection.clear}>
            <Button size="sm" variant="danger" onClick={batchDelete}>
              删除所选
            </Button>
          </BatchBar>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {liveMaps.map((map) => (
            <MapCard
              key={map.id}
              map={map}
              selected={selection.isSelected(map.id)}
              onToggle={(event) => selection.toggle(map.id, event)}
              onOpen={() => navigate(`/p/${pid ?? project.id}/maps/${map.id}`)}
              onDelete={() => remove(map)}
            />
          ))}
        </div>
        </>
      )}
    </div>
  )
}

export function MapEditorPage() {
  const project = useAppStore((state) => state.project)
  const navigate = useNavigate()
  const { pid, mid } = useParams<{ pid: string; mid: string }>()

  if (!project) {
    return <EmptyState title="请先打开工程" description="打开工程后即可编辑地图。" />
  }

  const map = project.entities.maps.find((item) => item.id === mid)
  if (!map) {
    return (
      <EmptyState
        title="地图不存在"
        description="这张地图可能已被删除。"
        action={
          <Button variant="primary" onClick={() => navigate(`/p/${pid ?? project.id}/maps`)}>
            返回地图列表
          </Button>
        }
      />
    )
  }

  return <MapEditorView project={project} map={map} pid={pid ?? project.id} />
}

function MapEditorView({ project, map, pid }: { project: Project; map: MapDoc; pid: string }) {
  const navigate = useNavigate()
  const updateEntity = useAppStore((state) => state.updateEntity)
  const uploadAsset = useAppStore((state) => state.uploadAsset)
  const toast = useAppStore((state) => state.toast)

  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null)
  const [hideUnlinked, setHideUnlinked] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const panStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      setZoom((current) => clampZoom(current * (event.deltaY > 0 ? 0.9 : 1.1)))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  const ratio = map.width / Math.max(1, map.height)
  const baseWidth = ratio >= 1 ? 900 : Math.round(540 * ratio)
  const baseHeight = ratio >= 1 ? Math.round(900 / ratio) : 540

  const selectedMarker = map.markers.find((marker) => marker.id === selectedMarkerId)
  const markers = hideUnlinked ? map.markers.filter((marker) => Boolean(marker.entityRef)) : map.markers
  const imageAssets = useMemo(
    () => project.assetIndex.filter((asset) => asset.mime.startsWith('image/')),
    [project.assetIndex]
  )

  const patchMap = (patch: Partial<MapDoc>) => {
    updateEntity('map', { ...map, ...patch })
  }

  const patchTerrain = (patch: Partial<Terrain>) => {
    if (!map.terrain) return
    patchMap({ terrain: normalizeTerrain({ ...map.terrain, ...patch }) })
  }

  const patchMarker = (patch: Partial<Marker>) => {
    if (!selectedMarker) return
    updateEntity('map', {
      ...map,
      markers: map.markers.map((marker) => (marker.id === selectedMarker.id ? { ...marker, ...patch } : marker))
    })
  }

  const addMarkerAt = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) return
    const x = (clientX - rect.left) / rect.width
    const y = (clientY - rect.top) / rect.height
    if (x < 0 || x > 1 || y < 0 || y > 1) return
    const marker = createMarker({ x: clamp01(x), y: clamp01(y) })
    updateEntity('map', { ...map, markers: [...map.markers, marker] })
    setSelectedMarkerId(marker.id)
  }

  const onViewportPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    panStart.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y }
    setPanning(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onViewportPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = panStart.current
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.hypot(dx, dy) > 3) {
      setPan({ x: start.panX + dx, y: start.panY + dy })
    }
  }

  const onViewportPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = panStart.current
    panStart.current = null
    setPanning(false)
    if (!start) return
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y)
    if (moved <= 3) addMarkerAt(event.clientX, event.clientY)
  }

  const startMarkerDrag = (event: React.PointerEvent<HTMLButtonElement>, marker: Marker) => {
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setSelectedMarkerId(marker.id)
    setDrag({ id: marker.id, x: marker.x, y: marker.y })
  }

  const moveMarker = (event: React.PointerEvent<HTMLButtonElement>, marker: Marker) => {
    event.stopPropagation()
    if (!drag || drag.id !== marker.id) return
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) return
    setDrag({
      id: marker.id,
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height)
    })
  }

  const endMarkerDrag = (event: React.PointerEvent<HTMLButtonElement>, marker: Marker) => {
    event.stopPropagation()
    if (!drag || drag.id !== marker.id) return
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) {
      setDrag(null)
      return
    }
    const position = {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height)
    }
    updateEntity('map', {
      ...map,
      markers: map.markers.map((item) => (item.id === marker.id ? { ...item, ...position } : item))
    })
    setDrag(null)
  }

  const applyImage = (asset: AssetMeta) => {
    patchMap({
      imageAssetId: asset.id,
      terrain: undefined,
      ...(asset.width ? { width: asset.width } : {}),
      ...(asset.height ? { height: asset.height } : {})
    })
    setPickerOpen(false)
  }

  const onUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const asset = await uploadAsset(file)
      applyImage(asset)
      toast('底图已更新', 'success')
    } catch (error) {
      toast(`上传失败：${errorMessage(error)}`, 'error')
    }
  }

  return (
    <div>
      <PageHeader
        title={map.name}
        description={`${map.width} × ${map.height} · ${map.markers.length} 个标记`}
        actions={
          <>
            <Button onClick={() => setPickerOpen(true)}>
              <Icon name="image" />
              底图与地形
            </Button>
            <Button variant="ghost" onClick={() => navigate(`/p/${pid}/maps`)}>
              <Icon name="arrowLeft" />
              返回列表
            </Button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => setZoom((current) => clampZoom(current / 1.2))}>
              −
            </Button>
            <span className="w-12 text-center text-xs text-muted">{Math.round(zoom * 100)}%</span>
            <Button size="sm" onClick={() => setZoom((current) => clampZoom(current * 1.2))}>
              +
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setZoom(1)
                setPan({ x: 0, y: 0 })
              }}
            >
              重置视图
            </Button>
            <Checkbox checked={hideUnlinked} onChange={setHideUnlinked} label="隐藏未关联标记" />
            <span className="ml-auto hidden text-[11px] text-muted sm:block">
              点击空白添加标记 · 拖拽标记移动 · 拖动空白平移
            </span>
          </div>

          <div
            ref={viewportRef}
            onPointerDown={onViewportPointerDown}
            onPointerMove={onViewportPointerMove}
            onPointerUp={onViewportPointerUp}
            className={cn(
              'relative h-[calc(100vh-300px)] min-h-[420px] touch-none overflow-hidden rounded-2xl border border-line bg-raised',
              panning ? 'cursor-grabbing' : 'cursor-grab'
            )}
          >
            <div className="absolute inset-0 flex items-center justify-center">
              <div
                className="relative"
                style={{
                  width: baseWidth * zoom,
                  height: baseHeight * zoom,
                  transform: `translate(${pan.x}px, ${pan.y}px)`
                }}
              >
                <div
                  ref={stageRef}
                  className="absolute left-0 top-0 origin-top-left overflow-hidden rounded-md border border-line bg-surface shadow-lg"
                  style={{ width: baseWidth, height: baseHeight, transform: `scale(${zoom})` }}
                >
                  <MapBackdrop map={map} fit="fill" />

                  {markers.map((marker) => {
                    const position = drag && drag.id === marker.id ? drag : marker
                    return (
                      <button
                        key={marker.id}
                        type="button"
                        title={marker.label}
                        onPointerDown={(event) => startMarkerDrag(event, marker)}
                        onPointerMove={(event) => moveMarker(event, marker)}
                        onPointerUp={(event) => endMarkerDrag(event, marker)}
                        onClick={(event) => event.stopPropagation()}
                        className="absolute z-10 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
                        style={{ left: `${position.x * 100}%`, top: `${position.y * 100}%` }}
                      >
                        <span
                          className={cn(
                            'flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[10px] font-semibold text-white shadow',
                            marker.id === selectedMarkerId && 'ring-2 ring-accent ring-offset-1'
                          )}
                          style={{ backgroundColor: markerColor(marker.color) }}
                        >
                          {markerGlyph(marker.icon)}
                        </span>
                        <span className="mt-0.5 max-w-[120px] truncate rounded bg-surface/90 px-1 text-[10px] text-ink">
                          {marker.label}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>

        <aside className="card-pad h-fit space-y-3 lg:sticky lg:top-20">
          {selectedMarker ? (
            <>
              <div className="flex items-center justify-between">
                <h2 className="section-title">标记</h2>
                <span className="text-[11px] text-muted">
                  {Math.round(selectedMarker.x * 100)}% , {Math.round(selectedMarker.y * 100)}%
                </span>
              </div>

              <Field label="名称">
                <Input
                  value={selectedMarker.label}
                  onChange={(event) => patchMarker({ label: event.target.value })}
                />
              </Field>

              <div className="grid grid-cols-2 gap-2">
                <Field label="图标">
                  <Select value={selectedMarker.icon} onChange={(event) => patchMarker({ icon: event.target.value })}>
                    {MARKER_ICONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="颜色">
                  <Select value={selectedMarker.color} onChange={(event) => patchMarker({ color: event.target.value })}>
                    {Object.keys(MARKER_COLORS).map((color) => (
                      <option key={color} value={color}>
                        {MARKER_COLOR_LABELS[color] ?? color}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <Field label="关联实体">
                <Select
                  value={
                    selectedMarker.entityRef
                      ? `${selectedMarker.entityRef.kind}:${selectedMarker.entityRef.id}`
                      : ''
                  }
                  onChange={(event) => {
                    const value = event.target.value
                    if (!value) {
                      patchMarker({ entityRef: undefined })
                      return
                    }
                    const [kind, id] = value.split(':')
                    if (!id || (kind !== 'character' && kind !== 'worldEntry')) return
                    patchMarker({ entityRef: { kind, id } })
                  }}
                >
                  <option value="">未关联</option>
                  {liveList(project.entities.characters).map((character) => (
                    <option key={character.id} value={`character:${character.id}`}>
                      角色 · {character.name}
                    </option>
                  ))}
                  {liveList(project.entities.worldEntries).map((entry) => (
                    <option key={entry.id} value={`worldEntry:${entry.id}`}>
                      条目 · {entry.title}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="备注">
                <Textarea
                  rows={4}
                  value={selectedMarker.notes}
                  onChange={(event) => patchMarker({ notes: event.target.value })}
                  placeholder="记录这个地点的细节…"
                />
              </Field>

              <Button
                variant="danger"
                onClick={() => {
                  updateEntity('map', {
                    ...map,
                    markers: map.markers.filter((marker) => marker.id !== selectedMarker.id)
                  })
                  setSelectedMarkerId(null)
                  toast('标记已删除', 'info')
                }}
              >
                <Icon name="trash" />
                删除标记
              </Button>
            </>
          ) : (
            <div className="space-y-2">
              <h2 className="section-title">地图信息</h2>
              <p className="text-xs leading-relaxed text-muted">
                在画布上点击空白处即可添加标记；拖动标记可以调整位置。选中标记后，这里会显示它的属性。
              </p>
              <div className="rounded-xl bg-raised px-3 py-2 text-xs text-muted">
                <p>底图：{BACKDROP_LABELS[mapBackdropMode(map)]}</p>
                <p>标记：{map.markers.length} 个</p>
                <p>尺寸：{map.width} × {map.height}</p>
                {map.terrain ? <p>种子：{map.terrain.seed}</p> : null}
              </div>
            </div>
          )}
        </aside>
      </div>

      <Modal
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        title="底图与地形"
        description="地形只保存种子与算法参数，不需要图片；也可以改用图片底图。"
        wide
        footer={
          <>
            {map.imageAssetId ? (
              <Button
                variant="ghost"
                onClick={() => {
                  patchMap({ imageAssetId: undefined })
                  setPickerOpen(false)
                }}
              >
                移除底图
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => fileRef.current?.click()}>
              <Icon name="upload" />
              上传新图
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          <section className="space-y-3 rounded-xl border border-line p-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-ink">程序化地形</h3>
              <Checkbox
                checked={Boolean(map.terrain)}
                onChange={(checked) => {
                  patchMap(
                    checked
                      ? { terrain: createTerrain(), imageAssetId: undefined }
                      : { terrain: undefined }
                  )
                }}
                label="启用"
              />
            </div>

            {map.terrain ? (
              <>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                  <Field label="种子">
                    <Input
                      type="number"
                      value={map.terrain.seed}
                      onChange={(event) => patchTerrain({ seed: Number(event.target.value) >>> 0 })}
                    />
                  </Field>
                  <Button size="sm" onClick={() => patchTerrain({ seed: randomSeed() })}>
                    换一个
                  </Button>
                </div>

                <Field label="配色">
                  <Select
                    value={map.terrain.palette}
                    onChange={(event) => patchTerrain({ palette: event.target.value })}
                  >
                    {TERRAIN_PALETTE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <RangeField
                  label="尺度"
                  min={1}
                  max={12}
                  step={0.5}
                  value={map.terrain.scale}
                  onChange={(value) => patchTerrain({ scale: value })}
                />
                <RangeField
                  label="细节"
                  min={1}
                  max={8}
                  step={1}
                  value={map.terrain.octaves}
                  onChange={(value) => patchTerrain({ octaves: value })}
                />
                <RangeField
                  label="水位"
                  min={0}
                  max={1}
                  step={0.01}
                  value={map.terrain.waterLevel}
                  onChange={(value) => patchTerrain({ waterLevel: value })}
                />
                <RangeField
                  label="山脊"
                  min={0}
                  max={1}
                  step={0.05}
                  value={map.terrain.ridge}
                  onChange={(value) => patchTerrain({ ridge: value })}
                />
                <RangeField
                  label="光照"
                  min={0}
                  max={1}
                  step={0.05}
                  value={map.terrain.lightStrength}
                  onChange={(value) => patchTerrain({ lightStrength: value })}
                />

                <details className="text-xs">
                  <summary className="cursor-pointer text-muted">高级参数</summary>
                  <div className="mt-2 space-y-2">
                    <RangeField
                      label="持续度"
                      min={0}
                      max={1}
                      step={0.05}
                      value={map.terrain.persistence}
                      onChange={(value) => patchTerrain({ persistence: value })}
                    />
                    <RangeField
                      label="频率倍率"
                      min={1}
                      max={4}
                      step={0.1}
                      value={map.terrain.lacunarity}
                      onChange={(value) => patchTerrain({ lacunarity: value })}
                    />
                    <RangeField
                      label="光照方向"
                      min={0}
                      max={360}
                      step={15}
                      value={map.terrain.lightAngle}
                      onChange={(value) => patchTerrain({ lightAngle: value })}
                    />
                  </div>
                </details>
              </>
            ) : (
              <p className="text-xs text-muted">启用地形后无需上传图片，种子与参数会随工程保存。</p>
            )}
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-medium text-ink">图片底图</h3>
            {imageAssets.length === 0 ? (
              <EmptyState title="素材库还没有图片" description="可以上传一张图片作为底图。" />
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {imageAssets.map((asset) => (
                  <AssetThumb key={asset.id} asset={asset} selected={asset.id === map.imageAssetId} onPick={applyImage} />
                ))}
              </div>
            )}
            <p className="text-xs text-muted">选择图片后会关闭程序化地形，二者只保留一个。</p>
          </section>
        </div>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onUpload} />
      </Modal>
    </div>
  )
}

function AssetThumb({
  asset,
  selected,
  onPick
}: {
  asset: AssetMeta
  selected: boolean
  onPick: (asset: AssetMeta) => void
}) {
  const url = useAssetUrl(asset.id)

  return (
    <button
      type="button"
      onClick={() => onPick(asset)}
      className={cn(
        'overflow-hidden rounded-xl border text-left transition',
        selected ? 'border-accent ring-2 ring-accent/30' : 'border-line hover:border-accent/50'
      )}
    >
      <div className="aspect-[16/9] bg-raised">
        {url ? (
          <img src={url} alt={asset.name} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-muted">
            <Icon name="image" />
          </div>
        )}
      </div>
      <p className="truncate px-2 py-1.5 text-[11px] text-muted">{asset.name}</p>
    </button>
  )
}

function RangeField({
  label,
  value,
  min,
  max,
  step,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}) {
  return (
    <Field label={`${label} · ${value}`}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-[rgb(var(--accent))]"
      />
    </Field>
  )
}
