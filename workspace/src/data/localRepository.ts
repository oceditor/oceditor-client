import {
  fromOce,
  migrateProject,
  safeFileName,
  validateProject,
  type AssetMeta,
  type Project,
  type Settings
} from '@oceditor/core'
import { IndexedDbStore } from '@oceditor/core/browser'
import { buildExport } from '../lib/exportProject'
import {
  RepositoryError,
  errorMessage,
  type CommitListItem,
  type ExportFormat,
  type ExportResult,
  type ImportResult,
  type Repository,
  type ServerInfo
} from './repository'

export function createLocalRepository(): Repository {
  const store = new IndexedDbStore()

  const repository: Repository = {
    mode: 'local',
    label: '本机 IndexedDB',

    listProjects: () => store.listProjects(),
    createProject: (input) => store.createProject(input),

    async renameProject(id, name, description) {
      await store.renameProject(id, name, description)
    },

    async deleteProject(id) {
      await store.deleteProject(id)
    },

    listTrashedProjects: () => store.listTrashedProjects(),

    async restoreProject(id) {
      await store.restoreProject(id)
    },

    async purgeProject(id) {
      await store.purgeProject(id)
    },

    loadProject: (id) => store.loadProject(id),
    commit: (projectId, batch) => store.commit(projectId, batch),

    async updateSettings(projectId: string, settings: Partial<Settings>, baseRevision?: number) {
      return store.updateSettings(projectId, settings, baseRevision)
    },

    async listCommits(projectId, options): Promise<CommitListItem[]> {
      const records = await store.listCommits(projectId, options)
      return records.map(({ changes: _changes, ...rest }) => rest)
    },

    readCommit: (projectId, commitId) => store.readCommit(projectId, commitId),

    listBranches: (projectId) => store.listBranches(projectId),
    createBranch: (projectId, input) => store.createBranch(projectId, input),
    updateBranch: (projectId, branchId, patch) => store.updateBranch(projectId, branchId, patch),
    deleteBranch: (projectId, branchId) => store.deleteBranch(projectId, branchId),
    switchBranch: (projectId, branchId) => store.switchBranch(projectId, branchId),
    readSearchCache: (projectId) => store.readSearchCache(projectId),
    writeSearchCache: (record) => store.writeSearchCache(record),

    async listBackups() {
      return { enabled: false, intervalHours: 0, retain: 0, backups: [] }
    },

    async createBackup() {
      throw new RepositoryError('本地数据源不支持服务器备份，请使用导出或自动快照', 'not_supported')
    },

    async deleteBackup() {
      throw new RepositoryError('本地数据源不支持服务器备份', 'not_supported')
    },

    async restoreBackup() {
      throw new RepositoryError('本地数据源不支持服务器备份', 'not_supported')
    },

    listSnapshots: (projectId) => store.listSnapshots(projectId),
    createSnapshot: (projectId, label) => store.createSnapshot(projectId, label, 'manual'),
    readSnapshot: (projectId, snapshotId) => store.readSnapshot(projectId, snapshotId),
    restoreSnapshot: (projectId, snapshotId) => store.restoreSnapshot(projectId, snapshotId),

    async putAsset(projectId, file) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      return store.putAsset(projectId, { name: file.name, mime: file.type || 'application/octet-stream', bytes })
    },

    assetUrl: (projectId, assetId) => store.getAssetUrl(projectId, assetId),

    async deleteAsset(projectId, assetId) {
      await store.deleteAsset(projectId, assetId)
    },

    getUsage: () => store.getUsage(),

    async exportProject(projectId: string, format: ExportFormat): Promise<ExportResult> {
      const project = await store.loadProject(projectId)
      return buildExport(project, repository, format)
    },

    async importProject(file: File, overwrite: boolean): Promise<ImportResult> {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const looksJson = file.name.toLowerCase().endsWith('.json')
      let project: Project
      let assets: Array<{ meta: AssetMeta; bytes: Uint8Array }> = []

      if (looksJson) {
        let raw: unknown
        try {
          raw = JSON.parse(new TextDecoder().decode(bytes))
        } catch {
          throw new RepositoryError('不是有效的 JSON 文件', 'invalid_import')
        }
        const result = validateProject(migrateProject(raw))
        if (!result.ok || !result.project) {
          throw new RepositoryError(
            `工程数据校验失败${result.issues[0] ? `：${result.issues[0].path} ${result.issues[0].message}` : ''}`,
            'invalid_import'
          )
        }
        project = result.project
      } else {
        let imported: ReturnType<typeof fromOce>
        try {
          imported = fromOce(bytes)
        } catch (error) {
          throw new RepositoryError(errorMessage(error), 'invalid_import')
        }
        project = imported.project
        const hashes = new Map(project.assetIndex.map((meta) => [meta.sha256, meta]))
        assets = imported.assets
          .map((asset) => {
            const name = asset.path.split('/').pop() ?? ''
            const meta = project.assetIndex.find((item) => {
              const wanted = safeFileName(item.name, 'asset')
              return name === wanted || name.startsWith(`${wanted}.`)
            })
            return meta && hashes.has(meta.sha256) ? { meta, bytes: asset.bytes } : undefined
          })
          .filter((item): item is { meta: AssetMeta; bytes: Uint8Array } => item !== undefined)
      }

      const existing = (await store.listProjects()).find((meta) => meta.id === project.id)
      if (existing && !overwrite) {
        throw new RepositoryError(`工程「${existing.name}」已存在，请选择覆盖导入`, 'project_exists')
      }
      const meta = await store.importProject(project, assets, overwrite)
      return { meta, overwritten: Boolean(existing) }
    },

    async testConnection(): Promise<ServerInfo> {
      return {
        url: 'local://indexeddb',
        status: 'local',
        version: '0.1.0',
        dataDir: '浏览器 IndexedDB',
        uptime: 0
      }
    },

    dispose() {
      void store.close?.()
    }
  }

  return repository
}
