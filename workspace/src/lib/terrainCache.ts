import {
  normalizeTerrain,
  renderTerrainRGBA,
  terrainPixelSize,
  terrainSignature,
  type Terrain
} from '@oceditor/core'

const MAX_CACHE = 10
const cache = new Map<string, HTMLCanvasElement>()

/**
 * 按地形参数与像素尺寸缓存离屏 canvas。
 * 参数未变时重复调用不会重新生成像素，避免缩放/平移导致的重算。
 */
export function getTerrainCanvas(
  terrain: Terrain,
  width: number,
  height: number,
  longEdge: number
): HTMLCanvasElement {
  const params = normalizeTerrain(terrain)
  const size = terrainPixelSize(width, height, longEdge)
  const key = `${terrainSignature(params)}@${size.width}x${size.height}`

  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }

  const rgba = renderTerrainRGBA(params, size.width, size.height)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  if (context) {
    const imageData = new ImageData(size.width, size.height)
    imageData.data.set(rgba)
    context.putImageData(imageData, 0, 0)
  }

  cache.set(key, canvas)
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
  return canvas
}
