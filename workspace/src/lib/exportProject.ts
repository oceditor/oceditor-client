import { strToU8, zipSync } from 'fflate'
import {
  markdownAssets,
  safeFileName,
  toHtml,
  toMarkdown,
  toOce,
  type AssetMeta,
  type Project
} from '@oceditor/core'
import {
  blobBytes,
  dataUrl,
  exportFilename,
  type ExportFormat,
  type ExportResult
} from '../data/repository'

export interface AssetUrlSource {
  assetUrl(projectId: string, assetId: string): Promise<string>
}

async function projectAssets(
  source: AssetUrlSource,
  project: Project
): Promise<Array<{ meta: AssetMeta; bytes: Uint8Array }>> {
  const assets: Array<{ meta: AssetMeta; bytes: Uint8Array }> = []
  for (const meta of project.assetIndex) {
    try {
      const url = await source.assetUrl(project.id, meta.id)
      assets.push({ meta, bytes: await blobBytes(url) })
    } catch {
      // 缺失的资产不阻塞导出
    }
  }
  return assets
}

/** 直接由内存中的工程生成导出文件，用于本地导出与远程推送失败时的降级导出。 */
export async function buildExport(
  project: Project,
  source: AssetUrlSource,
  format: ExportFormat
): Promise<ExportResult> {
  const filename = exportFilename(project, format)
  if (format === 'json') {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' })
    return { blob, filename }
  }
  if (format === 'md') {
    const files: Record<string, Uint8Array> = {}
    for (const [path, content] of Object.entries(toMarkdown(project))) {
      files[path] = strToU8(content)
    }
    for (const asset of markdownAssets(project, await projectAssets(source, project))) {
      files[asset.path] = asset.bytes
    }
    const blob = new Blob([zipSync(files, { level: 6 })], { type: 'application/zip' })
    return { blob, filename }
  }
  if (format === 'html') {
    const assetUrls: Record<string, string> = {}
    for (const asset of await projectAssets(source, project)) {
      assetUrls[asset.meta.id] = dataUrl(asset.meta.mime, asset.bytes)
    }
    const blob = new Blob([toHtml(project, { assetUrls })], { type: 'text/html;charset=utf-8' })
    return { blob, filename }
  }
  const assets = await projectAssets(source, project)
  const payload = toOce(
    project,
    assets.map((asset) => ({
      path: `assets/${safeFileName(asset.meta.name, 'asset')}`,
      bytes: asset.bytes
    }))
  )
  const copy = new Uint8Array(payload)
  return { blob: new Blob([copy.buffer], { type: 'application/zip' }), filename }
}
