import { memo, useEffect, useMemo, useRef } from 'react'
import type * as React from 'react'
import { normalizeTerrain, terrainSignature, type Terrain } from '@oceditor/core'
import { getTerrainCanvas } from '../lib/terrainCache'

/**
 * 把程序化地形渲染到 canvas。仅当地形参数或像素尺寸变化时重新生成，
 * 父组件因缩放、平移、拖动标记重渲染不会触发。
 */
export const TerrainCanvas = memo(function TerrainCanvas({
  terrain,
  width,
  height,
  longEdge = 512,
  className,
  style
}: {
  terrain: Terrain
  width: number
  height: number
  longEdge?: number
  className?: string
  style?: React.CSSProperties
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const params = useMemo(() => normalizeTerrain(terrain), [terrain])
  const signature = terrainSignature(params)

  useEffect(() => {
    // 滑杆连续输入时只保留最后一次，避免每次 React 渲染都同步生成像素。
    const timer = window.setTimeout(() => {
      const canvas = ref.current
      if (!canvas) return
      const source = getTerrainCanvas(params, width, height, longEdge)
      canvas.width = source.width
      canvas.height = source.height
      canvas.getContext('2d')?.drawImage(source, 0, 0)
    }, 60)
    return () => window.clearTimeout(timer)
  }, [signature, width, height, longEdge])

  return <canvas ref={ref} className={className} style={style} aria-hidden="true" />
})
