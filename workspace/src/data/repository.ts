import type {
  AssetMeta,
  BranchInput,
  BranchPatch,
  CommitBatch,
  CommitListOptions,
  CommitRecord,
  CommitResult,
  HistoryBranch,
  Project,
  ProjectMeta,
  SearchCacheRecord,
  Settings,
  SnapshotMeta
} from '@oceditor/core'
import type { AdminApi } from './admin'

export type DataSourceMode = 'local' | 'remote'
export type ExportFormat = 'oce' | 'json' | 'md' | 'html'

/** 登录后的身份与权限标识（由 auth.login / auth.whoami 返回）。 */
export interface AuthIdentity {
  userId: string
  username: string
  displayName: string
  role: string
  permissions: string[]
}

/** 历史列表项：不含变化明细，明细按需拉取。 */
export type CommitListItem = Omit<CommitRecord, 'changes'>

export interface ServerInfo {
  url: string
  status: string
  version: string
  dataDir: string
  uptime: number
  apiVersion?: number
  formats?: string[]
  maxAssetBytes?: number
  /** 实际使用的线上协议；auto 协商后由客户端回填。 */
  protocol?: 'v1' | 'v2'
  wsPath?: string
  /** schemaHash 不匹配时服务端返回 readonly；客户端据此提示只读。 */
  degraded?: string
  /** 登录后的身份与权限；连接流程完成后回填。 */
  identity?: AuthIdentity
}

export type ConnectionState = 'connected' | 'disconnected' | 'reconnecting'

/** 一次连接状态变化的明细：让 UI 能显示“第几次、几秒后、为什么”。 */
export interface ConnectionStatusDetail {
  state: ConnectionState
  /** 已进行的重连次数（首次连接为 0）。 */
  attempt: number
  maxAttempts: number
  /** 下一次重试的等待毫秒数。 */
  delayMs: number
  /** 下一次重试的时间戳（毫秒），无重试时为 null。 */
  nextRetryAt: number | null
  /** 本次变化是否由重连引起。 */
  retrying: boolean
  /** 是否已放弃重连（需要人工处理）。 */
  gaveUp: boolean
  /** 最近一次失败的原始描述，成功连接后清空。 */
  closeCode?: number
  errorCode?: string
}

export interface ExportResult {
  blob: Blob
  filename: string
}

export interface ImportResult {
  meta: ProjectMeta
  overwritten: boolean
}

export interface BackupEntry {
  id: string
  createdAt: string
  label: string
  databaseSize: number
  assetCount: number
}

export interface BackupList {
  enabled: boolean
  intervalHours: number
  retain: number
  backups: BackupEntry[]
}

/** 数据源抽象：本地 IndexedDB 与远程 server 必须语义一致。 */ export interface Repository {
  readonly mode: DataSourceMode
  readonly label: string
  /** 远程数据源提供服务器管理 API；本地模式不提供。 */
  readonly admin?: AdminApi
  listProjects(): Promise<ProjectMeta[]>
  createProject(input: { name: string; description?: string }): Promise<ProjectMeta>
  renameProject(id: string, name: string, description?: string): Promise<void>
  deleteProject(id: string): Promise<void>
  listTrashedProjects(): Promise<ProjectMeta[]>
  restoreProject(id: string): Promise<void>
  purgeProject(id: string): Promise<void>
  loadProject(id: string): Promise<Project>
  commit(projectId: string, batch: CommitBatch): Promise<CommitResult>
  updateSettings(
    projectId: string,
    settings: Partial<Settings>,
    baseRevision?: number
  ): Promise<CommitResult>
  listCommits(projectId: string, options?: CommitListOptions): Promise<CommitListItem[]>
  readCommit(projectId: string, commitId: string): Promise<CommitRecord>
  listBranches(projectId: string): Promise<HistoryBranch[]>
  createBranch(projectId: string, input: BranchInput): Promise<HistoryBranch>
  updateBranch(projectId: string, branchId: string, patch: BranchPatch): Promise<HistoryBranch>
  deleteBranch(projectId: string, branchId: string): Promise<void>
  switchBranch(projectId: string, branchId: string): Promise<CommitResult>
  readSearchCache(projectId: string): Promise<SearchCacheRecord | undefined>
  writeSearchCache(record: SearchCacheRecord): Promise<void>
  listBackups(): Promise<BackupList>
  createBackup(label?: string): Promise<BackupEntry>
  deleteBackup(id: string): Promise<void>
  restoreBackup(id: string): Promise<void>
  listSnapshots(projectId: string): Promise<SnapshotMeta[]>
  createSnapshot(projectId: string, label?: string): Promise<SnapshotMeta>
  readSnapshot(projectId: string, snapshotId: string): Promise<Project>
  restoreSnapshot(projectId: string, snapshotId: string): Promise<CommitResult>
  putAsset(projectId: string, file: File): Promise<AssetMeta>
  assetUrl(projectId: string, assetId: string): Promise<string>
  deleteAsset(projectId: string, assetId: string): Promise<void>
  getUsage(): Promise<{ bytes: number; quota?: number }>
  exportProject(projectId: string, format: ExportFormat): Promise<ExportResult>
  importProject(file: File, overwrite: boolean): Promise<ImportResult>
  testConnection(): Promise<ServerInfo>
  /** 远程数据源可订阅连接状态；本地模式不实现。 */
  onConnectionStateChange?(
    listener: (state: ConnectionState, detail: ConnectionStatusDetail) => void
  ): () => void
  /** 远程数据源可立即重试连接（用于“重连”按钮）。 */
  reconnect?(): Promise<ServerInfo>
  dispose(): void
}

export class RepositoryError extends Error {
  readonly code: string
  readonly status?: number
  readonly details?: unknown
  constructor(message: string, code = 'error', status?: number, details?: unknown) {
    super(message)
    this.name = 'RepositoryError'
    this.code = code
    if (status !== undefined) this.status = status
    if (details !== undefined) this.details = details
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof RepositoryError) return error.message
  if (error instanceof Error) return error.message
  return String(error)
}

export function exportExtension(format: ExportFormat): string {
  return format === 'md' ? 'zip' : format
}

export function exportFilename(project: Project, format: ExportFormat): string {
  const base = project.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'oceditor'
  return `${base}.${exportExtension(format)}`
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

export function dataUrl(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`
}

export async function blobBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok)
    throw new RepositoryError(
      `读取资产失败（HTTP ${response.status}）`,
      'asset_read_failed',
      response.status
    )
  return new Uint8Array(await response.arrayBuffer())
}
