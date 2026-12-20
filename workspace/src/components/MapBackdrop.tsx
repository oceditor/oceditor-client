import { useMemo } from 'react'
import { normalizeTerrain, type MapDoc } from '@oceditor/core'
import { useAssetUrl } from '../lib/hooks'
import { TerrainCanvas } from './TerrainCanvas'
import { Icon, cn } from './ui'

export type MapBackdropMode = 'terrain' | 'image' | 'none'

/** 地形与图片互斥；存在地形时优先渲染地形。 */
export function mapBackdropMode(map: MapDoc): MapBackdropMode {
  if (map.terrain) return 'terrain'
  if (map.imageAssetId) return 'image'
  return 'none'
}

/**
 * 地图底图统一渲染入口：程序化地形 / 图片 / 空状态。
 * 只负责铺满容器，标记层与其他交互由调用方叠加。
 */
export function MapBackdrop({
  map,
  fit = 'fill',
  thumb = false
}: {
  map: MapDoc
  fit?: 'fill' | 'cover'
  thumb?: boolean
}) {
  const imageUrl = useAssetUrl(map.imageAssetId)
  const terrain = useMemo(() => (map.terrain ? normalizeTerrain(map.terrain) : undefined), [map.terrain])
  const mode = mapBackdropMode(map)
  const longEdge = thumb
    ? 256
    : typeof window !== 'undefined' && window.devicePixelRatio > 1.25
      ? 768
      : 512
  const fitClass = fit === 'cover' ? 'object-cover' : 'object-fill'

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {imageUrl && mode === 'image' ? (
        <img
          src={imageUrl}
          alt={map.name}
          draggable={false}
          className={cn('absolute inset-0 h-full w-full select-none', fitClass)}
        />
      ) : null}

      {terrain && mode === 'terrain' ? (
        <TerrainCanvas
          terrain={terrain}
          width={map.width}
          height={map.height}
          longEdge={longEdge}
          className={cn('absolute inset-0 h-full w-full', fitClass)}
        />
      ) : null}

      {mode === 'none' ? (
        thumb ? (
          <div className="flex h-full w-full items-center justify-center text-muted">
            <Icon name="map" size={30} />
          </div>
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center text-xs text-muted">
            还没有底图。打开「底图与地形」生成程序化地形，或上传图片。
          </div>
        )
      ) : null}
    </div>
  )
}
