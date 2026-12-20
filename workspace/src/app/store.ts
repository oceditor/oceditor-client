import { create } from 'zustand'
import {
  applyBatch as applyBatchCore,
  buildSearchDocs,
  buildSearchIndex,
  deserializeSearchIndex,
  removeSearchDocs,
  SEARCH_CACHE_PERSIST_THRESHOLD,
  serializeSearchIndex,
  upsertSearchDocs,
  cascadeRestore,
  cascadeSoftDelete,
  countEntities,
  diffEntity,
  diffProjectMeta,
  diffSettings,
  listTrashed,
  purgeCandidates,
  repairProject,
  retentionDaysOf,
  RevisionConflictError,
  type AssetMeta,
  type BatchOp,
  type BranchInput,
  type CommitBatch,
  type CommitInput,
  type Entity,
  type EntityChangeRecord,
  type EntityKind,
  type HistoryBranch,
  type Project,
  type ProjectMeta,
  type ProjectMetaPatch,
  type RepairResult,
  type SearchIndex,
  type SearchDoc,
  type Settings,
  type SnapshotMeta
} from '@oceditor/core'
import {
  DraftStore,
  draftKey,
  hasDraftPending,
  normalizeSourceUrl,
  type DraftRecord
} from '@oceditor/core/browser'
import { createLocalRepository } from '../data/localRepository'
import { createRemoteRepository } from '../data/remoteRepository'
import { formatEndpoint, parseEndpoint } from '../data/endpoint'
import {
  classifyConnectionIssue,
  formatConnectionIssue,
  hasRecentCspViolation,
  startCspWatch,
  type ConnectionIssue,
  type ServerProbe
} from '../data/connectionIssue'
import { createTokenVault, type VaultPersistence } from '../data/tokenVault'
import {
  EMPTY_AUTH,
  authSlot,
  canConnect,
  isAuthReady,
  migrateLegacyAuth,
  normalizeAuth,
  type ConnectionAuth
} from '../data/connectionAuth'
import { inspectChannel, type ChannelSecurity } from '../data/transportSecurity'
import { getWorkspaceHost } from '../host'
import { applyCommitHooks, configureModNotifier, initializeMods } from '../mod/runtime'
import {
  RepositoryError,
  errorMessage,
  type CommitListItem,
  type ConnectionStatusDetail,
  type ExportFormat,
  type Repository,
  type ServerInfo
} from '../data/repository'

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'
export type SyncState = 'synced' | 'pending' | 'pushing' | 'conflict' | 'offline' | 'error'
export type ThemeMode = 'light' | 'dark' | 'system'
export interface ConnectionState {
  mode: 'local' | 'remote'
  url: string
  /** 登录凭据；local 模式下为空凭据。 */
  auth: ConnectionAuth
}

export interface SyncSettings {
  /** 远程数据源下是否定时自动推送；默认关闭。 */
  autoPush: boolean
  autoPushIntervalMs: number
}

export interface ConflictInfo {
  localRevision: number
  remoteRevision: number
}

export interface Toast {
  id: number
  text: string
  tone: 'info' | 'success' | 'error'
}

interface AppState {
  ready: boolean
  connection: ConnectionState
  repo: Repository
  serverInfo: ServerInfo | null
  projects: ProjectMeta[]
  trashedProjects: ProjectMeta[]
  projectsLoading: boolean
  project: Project | null
  projectLoading: boolean
  branches: HistoryBranch[]
  currentBranchId: string | null
  saveState: SaveState
  saveError: string | null
  lastSavedAt: string | null
  syncState: SyncState
  pendingCount: number
  lastPushedAt: string | null
  conflict: ConflictInfo | null
  syncSettings: SyncSettings
  searchIndex: SearchIndex | null
  theme: ThemeMode
  sidebarOpen: boolean
  toasts: Toast[]
  /** 最近一次连接失败的归因结果（含原始错误码与建议）。 */
  connectionIssue: ConnectionIssue | null
  /** 最近一次连接状态变化明细（重连次数、下次重试时间）。 */
  connectionStatus: ConnectionStatusDetail | null
  /** 口令落盘方式：加密落盘 / 仅内存。 */
  tokenPersistence: VaultPersistence | null
  /** 旧配置迁移提示（共享 Token → 账号登录）。 */
  authNotice: string | null

  bootstrap(): Promise<void>
  connect(url: string, auth: ConnectionAuth): Promise<void>
  /** 立即重试连接（跳过退避等待）。 */
  reconnectNow(): Promise<void>
  disconnect(): void
  refreshProjects(): Promise<void>
  createProject(name: string, description?: string): Promise<ProjectMeta>
  renameProject(id: string, name: string, description?: string): Promise<void>
  deleteProject(id: string): Promise<void>
  restoreProject(id: string): Promise<void>
  purgeProject(id: string): Promise<void>
  refreshTrashedProjects(): Promise<void>
  openProject(id: string): Promise<void>
  closeProject(): void

  updateEntity(kind: EntityKind, entity: Entity): void
  deleteEntity(kind: EntityKind, id: string): void
  restoreEntity(kind: EntityKind, id: string): void
  purgeEntity(kind: EntityKind, id: string): void
  emptyTrash(): void
  applyBatch(kind: EntityKind, ids: string[], op: BatchOp): number
  applyRepair(safeOnly?: boolean): RepairResult | null

  listBranches(): Promise<HistoryBranch[]>
  createBranch(input: BranchInput): Promise<HistoryBranch>
  renameBranch(branchId: string, name: string): Promise<void>
  deleteBranch(branchId: string): Promise<void>
  switchBranch(branchId: string): Promise<void>
  setCurrentBranch(branchId: string): void
  updateProjectMeta(patch: Partial<Pick<Project, 'name' | 'description' | 'coverAssetId'>>): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  flush(): Promise<void>
  push(source?: 'manual-push' | 'auto-push'): Promise<void>
  reloadProject(): Promise<void>
  discardDraft(): Promise<void>
  resolveConflict(strategy: 'remote' | 'local'): Promise<void>
  dismissConflict(): void
  setSyncSettings(patch: Partial<SyncSettings>): void

  listCommits(options?: { limit?: number; before?: string; branchId?: string }): Promise<CommitListItem[]>
  readCommit(commitId: string): Promise<import('@oceditor/core').CommitRecord>

  uploadAsset(file: File): Promise<AssetMeta>
  assetUrl(assetId: string): Promise<string>
  deleteAsset(assetId: string): Promise<void>

  listSnapshots(): Promise<SnapshotMeta[]>
  createSnapshot(label?: string): Promise<SnapshotMeta>
  readSnapshot(snapshotId: string): Promise<Project>
  restoreSnapshot(snapshotId: string): Promise<void>

  exportProject(format: ExportFormat): Promise<void>
  importProject(file: File, overwrite: boolean): Promise<ProjectMeta>

  toast(text: string, tone?: Toast['tone']): void
  dismissToast(id: number): void
  setTheme(theme: ThemeMode): void
  setSidebarOpen(open: boolean): void
}

const CONNECTION_KEY = 'oceditor.connection'
const THEME_KEY = 'oceditor.theme'
const SYNC_KEY = 'oceditor.sync'
const SAVE_DEBOUNCE_MS = 800
const DRAFT_DEBOUNCE_MS = 400
const AUTO_SNAPSHOT_EVERY = 20
const MIN_AUTO_PUSH_INTERVAL = 2000
const MAX_AUTO_PUSH_INTERVAL = 60000

const collectionOf: Record<EntityKind, keyof Project['entities']> = {
  character: 'characters',
  worldEntry: 'worldEntries',
  relation: 'relations',
  event: 'events',
  map: 'maps',
  document: 'documents'
}

function syncProjectChanges(previous: Project, next: Project): void {
  for (const [kind, collection] of Object.entries(collectionOf) as Array<
    [EntityKind, keyof Project['entities']]
  >) {
    const before = new Map((previous.entities[collection] as Entity[]).map((item) => [item.id, item]))
    const after = new Map((next.entities[collection] as Entity[]).map((item) => [item.id, item]))
    for (const [id, entity] of after) {
      const prev = before.get(id)
      if (prev && JSON.stringify(prev) === JSON.stringify(entity)) continue
      const key = `${kind}:${id}`
      pendingPuts.set(key, { kind, entity })
      pendingDeletes.delete(key)
      const entry = entityDiff.get(key)
      if (entry) entry.after = entity
      else entityDiff.set(key, { kind, before: prev, after: entity })
    }
    for (const [id, entity] of before) {
      if (after.has(id)) continue
      const key = `${kind}:${id}`
      pendingDeletes.set(key, { kind, id })
      pendingPuts.delete(key)
      const entry = entityDiff.get(key)
      if (entry) entry.after = undefined
      else entityDiff.set(key, { kind, before: entity, after: undefined })
    }
  }
}

const BRANCH_KEY_PREFIX = 'oceditor.branch.'

function loadBranchId(projectId: string): string | null {
  try {
    return localStorage.getItem(`${BRANCH_KEY_PREFIX}${projectId}`)
  } catch {
    return null
  }
}

function saveBranchId(projectId: string, branchId: string): void {
  try {
    localStorage.setItem(`${BRANCH_KEY_PREFIX}${projectId}`, branchId)
  } catch {
    // localStorage 不可用时仅保留内存态
  }
}

const tokenVault = createTokenVault()

/** 最近一次启动是否从旧版共享 Token 配置迁移而来，供 UI 提示。 */
let migratedFromLegacyToken = false
let legacyNotice: string | null = null

interface StoredConnection {
  mode: 'local' | 'remote'
  url: string
  method?: string
  username?: string
  /** 旧版字段，仅用于迁移。 */
  token?: string
}

function loadConnection(): ConnectionState {
  try {
    const raw = localStorage.getItem(CONNECTION_KEY)
    if (!raw) return { mode: 'local', url: '', auth: EMPTY_AUTH }
    const parsed = JSON.parse(raw) as Partial<StoredConnection>
    if (parsed.mode === 'remote' && typeof parsed.url === 'string' && parsed.url) {
      if (typeof parsed.token === 'string' && parsed.token) {
        // 旧版共享 Token 配置：该方式已移除，丢弃令牌并提示迁移
        const migrated = migrateLegacyAuth()
        migratedFromLegacyToken = true
        legacyNotice = migrated.notice
        return { mode: 'remote', url: parsed.url, auth: migrated.auth }
      }
      const method =
        parsed.method === 'apikey' ||
        parsed.method === 'invite' ||
        parsed.method === 'bootstrap' ||
        parsed.method === 'password'
          ? parsed.method
          : 'password'
      return {
        mode: 'remote',
        url: parsed.url,
        auth: { method, username: parsed.username ?? '', secret: '' }
      }
    }
  } catch {
    // 忽略损坏的本地配置
  }
  return { mode: 'local', url: '', auth: EMPTY_AUTH }
}

function saveConnection(connection: ConnectionState): void {
  try {
    // 只落盘模式、地址与用户名；密钥交给 tokenVault 加密保管
    localStorage.setItem(
      CONNECTION_KEY,
      JSON.stringify({
        mode: connection.mode,
        url: connection.url,
        method: connection.auth.method,
        username: connection.auth.username
      })
    )
  } catch {
    // localStorage 不可用时保持内存态
  }
  if (connection.mode === 'remote' && connection.url) {
    const slot = authSlot(connection.url, connection.auth)
    if (connection.auth.secret) void tokenVault.save(slot, connection.auth.secret)
    else void tokenVault.clear(slot)
  }
}

/** 读取连接信息并补上密钥：旧明文 token 立刻转成密文，再从保管库取回。 */
async function hydrateConnection(): Promise<ConnectionState> {
  const stored = loadConnection()
  if (stored.mode !== 'remote' || !stored.url) return stored
  const slot = authSlot(stored.url, stored.auth)
  if (stored.auth.secret) {
    await tokenVault.save(slot, stored.auth.secret)
    saveConnection(stored)
  }
  const secret = stored.auth.secret || (await tokenVault.load(slot)) || ''
  return { ...stored, auth: { ...stored.auth, secret } }
}

export function loadTheme(): ThemeMode {
  const raw = localStorage.getItem(THEME_KEY)
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system'
}

function clampInterval(value: number): number {
  if (!Number.isFinite(value)) return 5000
  return Math.min(MAX_AUTO_PUSH_INTERVAL, Math.max(MIN_AUTO_PUSH_INTERVAL, Math.round(value)))
}

export function loadSyncSettings(): SyncSettings {
  try {
    const raw = localStorage.getItem(SYNC_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SyncSettings>
      return {
        autoPush: parsed.autoPush === true,
        autoPushIntervalMs: clampInterval(Number(parsed.autoPushIntervalMs ?? 5000))
      }
    }
  } catch {
    // 忽略损坏的同步配置
  }
  return { autoPush: false, autoPushIntervalMs: 5000 }
}

function saveSyncSettings(settings: SyncSettings): void {
  try {
    localStorage.setItem(SYNC_KEY, JSON.stringify(settings))
  } catch {
    // localStorage 不可用时保持内存态
  }
}

export const THEME_LABELS: Record<ThemeMode, string> = {
  light: '浅色',
  dark: '深色',
  system: '跟随系统'
}

/** 三态循环：浅色 → 深色 → 跟随系统。 */
export function cycleTheme(theme: ThemeMode): ThemeMode {
  return theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light'
}

let disposeSystemTheme: (() => void) | null = null

export function applyTheme(theme: ThemeMode): void {
  const root = document.documentElement
  disposeSystemTheme?.()
  disposeSystemTheme = null
  const query = window.matchMedia('(prefers-color-scheme: dark)')
  const render = () => {
    const dark = theme === 'dark' || (theme === 'system' && query.matches)
    root.dataset.theme = dark ? 'dark' : 'light'
  }
  render()
  if (theme !== 'system') return
  const onChange = () => render()
  query.addEventListener('change', onChange)
  disposeSystemTheme = () => query.removeEventListener('change', onChange)
}

function repoFor(connection: ConnectionState): Repository {
  return connection.mode === 'remote'
    ? createRemoteRepository({ baseUrl: connection.url, auth: connection.auth })
    : createLocalRepository()
}

let disposeConnectionWatch: (() => void) | null = null

/** 远程仓库断线/重连时同步顶栏状态；本地仓库不实现该能力。 */
function bindConnectionWatch(
  repo: Repository,
  onStatus: (state: 'connected' | 'disconnected' | 'reconnecting', detail: ConnectionStatusDetail) => void
): void {
  disposeConnectionWatch?.()
  disposeConnectionWatch = repo.onConnectionStateChange?.(onStatus) ?? null
}

async function loadSearchIndex(repo: Repository, project: Project): Promise<SearchIndex> {
  try {
    const cached = await repo.readSearchCache(project.id)
    if (cached && cached.revision === project.revision) {
      return deserializeSearchIndex(cached.payload)
    }
  } catch {
    // 缓存损坏时回退到完整构建
  }
  return buildSearchIndex(project)
}

function updateSearchIndex(
  index: SearchIndex,
  project: Project,
  changes: EntityChangeRecord[],
  deletedIds: string[]
): SearchIndex {
  const removed = new Set(deletedIds)
  const docs = buildSearchDocs(project)
  const docById = new Map(docs.map((doc) => [doc.id, doc]))
  const upserts: SearchDoc[] = []
  for (const change of changes) {
    const key = `${change.kind}:${change.id}`
    const doc = docById.get(key)
    if (doc) upserts.push(doc)
    else removed.add(key)
  }
  removeSearchDocs(index, Array.from(removed))
  upsertSearchDocs(index, upserts)
  return index
}

async function persistSearchIndex(repo: Repository, project: Project, index: SearchIndex): Promise<void> {
  try {
    if (index.documentCount < SEARCH_CACHE_PERSIST_THRESHOLD) return
    await repo.writeSearchCache({
      projectId: project.id,
      revision: project.revision,
      docCount: index.documentCount,
      payload: serializeSearchIndex(index),
      updatedAt: nowIso()
    })
  } catch {
    // 缓存写入失败不影响主流程
  }
}

function sortProjects(projects: ProjectMeta[]): ProjectMeta[] {
  return [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function nowIso(): string {
  return new Date().toISOString()
}

type EntityDiffEntry = { kind: EntityKind; before?: Entity; after?: Entity }
type ProjectMetaFields = Pick<Project, 'name' | 'description' | 'coverAssetId'>
const draftStore = new DraftStore()
let pendingPuts = new Map<string, CommitBatch['puts'][number]>()
let pendingDeletes = new Map<string, CommitBatch['deletes'][number]>()
let pendingSettings: Partial<Settings> | null = null
let pendingProject: ProjectMetaPatch | null = null
const entityDiff = new Map<string, EntityDiffEntry>()
let settingsBefore: Settings | null = null
let projectMetaBefore: ProjectMetaFields | null = null
let accumulatedChanges: EntityChangeRecord[] = []
let draftBaseRevision: number | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let autoPushTimer: ReturnType<typeof setTimeout> | null = null
let pushingPromise: Promise<void> | null = null
let commitsSinceSnapshot = 0
let toastSeq = 0

function clearTimer(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
}

function clearAutoPushTimer(): void {
  if (autoPushTimer) {
    clearTimeout(autoPushTimer)
    autoPushTimer = null
  }
}

function pendingCount(): number {
  return (
    pendingPuts.size +
    pendingDeletes.size +
    (pendingSettings ? 1 : 0) +
    (pendingProject ? 1 : 0)
  )
}

function hasPending(): boolean {
  return pendingCount() > 0
}

/** 把任意连接错误归因成可展示的结论（保留原始错误码）。 */
function classifyFailure(error: unknown, url: string, auth: ConnectionAuth): ConnectionIssue {
  let channel: ChannelSecurity | undefined
  try {
    channel = inspectChannel(url)
  } catch {
    channel = undefined
  }
  const details =
    error instanceof RepositoryError && error.details && typeof error.details === 'object'
      ? (error.details as { probe?: ServerProbe })
      : null
  return classifyConnectionIssue({
    error,
    url,
    credentialsProvided: isAuthReady(auth),
    ...(channel ? { channel } : {}),
    ...(details?.probe ? { probe: details.probe } : {}),
    cspViolation: hasRecentCspViolation()
  })
}

function clearDiffAccumulators(): void {
  entityDiff.clear()
  settingsBefore = null
  projectMetaBefore = null
  accumulatedChanges = []
}

function resetPending(): void {
  pendingPuts = new Map()
  pendingDeletes = new Map()
  pendingSettings = null
  pendingProject = null
  draftBaseRevision = null
  clearDiffAccumulators()
  clearTimer()
  clearAutoPushTimer()
}

function mergeChanges(base: EntityChangeRecord[], incoming: EntityChangeRecord[]): EntityChangeRecord[] {
  const map = new Map<string, EntityChangeRecord>()
  for (const change of base) map.set(`${change.kind}:${change.id}`, change)
  for (const change of incoming) map.set(`${change.kind}:${change.id}`, change)
  return Array.from(map.values())
}

function collectChanges(project: Project): EntityChangeRecord[] {
  const changes: EntityChangeRecord[] = []
  for (const entry of entityDiff.values()) {
    const record = diffEntity(entry.kind, entry.before, entry.after, project.settings)
    if (record) changes.push(record)
  }
  if (settingsBefore) {
    const record = diffSettings(settingsBefore, project.settings)
    if (record) changes.push(record)
  }
  if (projectMetaBefore) {
    const record = diffProjectMeta({ ...project, ...projectMetaBefore } as Project, project)
    if (record) changes.push(record)
  }
  return mergeChanges(accumulatedChanges, changes)
}

function applyDraft(base: Project, draft: DraftRecord): Project {
  const next = structuredClone(base) as Project
  for (const del of draft.pending.deletes) {
    const collection = collectionOf[del.kind]
    const list = next.entities[collection] as Array<{ id: string }>
    const index = list.findIndex((item) => item.id === del.id)
    if (index >= 0) list.splice(index, 1)
  }
  for (const put of draft.pending.puts) {
    const collection = collectionOf[put.kind]
    const list = next.entities[collection] as Array<{ id: string }>
    const index = list.findIndex((item) => item.id === put.entity.id)
    if (index >= 0) list[index] = put.entity as never
    else list.push(put.entity as never)
  }
  if (draft.pending.settings) next.settings = { ...next.settings, ...draft.pending.settings }
  if (draft.pending.project) {
    const patch = draft.pending.project
    if (typeof patch.name === 'string' && patch.name.trim()) next.name = patch.name.trim()
    if (typeof patch.description === 'string') next.description = patch.description
    if (patch.coverAssetId === null) delete next.coverAssetId
    else if (typeof patch.coverAssetId === 'string') next.coverAssetId = patch.coverAssetId
  }
  return next
}

function buildDraftRecord(project: Project, connection: ConnectionState): DraftRecord {
  return {
    key: draftKey('remote', connection.url, project.id),
    projectId: project.id,
    scope: 'remote',
    sourceUrl: normalizeSourceUrl(connection.url),
    baseRevision: draftBaseRevision ?? project.revision,
    updatedAt: nowIso(),
    pending: {
      puts: Array.from(pendingPuts.values()),
      deletes: Array.from(pendingDeletes.values()),
      ...(pendingSettings ? { settings: pendingSettings } : {}),
      ...(pendingProject ? { project: pendingProject } : {})
    },
    changes: collectChanges(project),
    baseSnapshot: { project, savedAt: nowIso() }
  }
}

interface PendingSnapshot {
  puts: Map<string, CommitBatch['puts'][number]>
  deletes: Map<string, CommitBatch['deletes'][number]>
  settings: Partial<Settings> | null
  project: ProjectMetaPatch | null
}

function capturePending(): PendingSnapshot {
  return {
    puts: new Map(pendingPuts),
    deletes: new Map(pendingDeletes),
    settings: pendingSettings,
    project: pendingProject
  }
}

function restorePending(snapshot: PendingSnapshot): void {
  pendingPuts = snapshot.puts
  pendingDeletes = snapshot.deletes
  pendingSettings = snapshot.settings
  pendingProject = snapshot.project
}

export const useAppStore = create<AppState>((set, get) => {
  const scheduleSave = () => {
    clearTimer()
    const delay = get().connection.mode === 'local' ? SAVE_DEBOUNCE_MS : DRAFT_DEBOUNCE_MS
    saveTimer = setTimeout(() => {
      saveTimer = null
      void get().flush()
    }, delay)
  }

  const scheduleAutoPush = () => {
    clearAutoPushTimer()
    const { connection, syncSettings } = get()
    if (connection.mode !== 'remote' || !syncSettings.autoPush) return
    autoPushTimer = setTimeout(() => {
      autoPushTimer = null
      void get().push('auto-push').catch(() => undefined)
    }, syncSettings.autoPushIntervalMs)
  }

  const markDirty = () => {
    const remote = get().connection.mode === 'remote'
    if (draftBaseRevision === null && get().project) {
      draftBaseRevision = get().project!.revision
    }
    set({
      saveState: 'dirty',
      saveError: null,
      pendingCount: pendingCount(),
      ...(remote ? { syncState: get().conflict ? 'conflict' : ('pending' as SyncState) } : {})
    })
    scheduleSave()
    scheduleAutoPush()
  }

  const performCommit = async (
    source: CommitInput['source'],
    options: { forceRevision?: number } = {}
  ): Promise<'ok' | 'conflict' | 'offline' | 'error'> => {
    const project = get().project
    if (!project) return 'error'
    const { connection, repo } = get()
    const snapshot = capturePending()
    const changes = collectChanges(project)
    const baseBatch: CommitBatch = {
      baseRevision: options.forceRevision ?? draftBaseRevision ?? project.revision,
      puts: Array.from(pendingPuts.values()),
      deletes: Array.from(pendingDeletes.values()),
      ...(pendingSettings ? { settings: pendingSettings } : {}),
      ...(pendingProject ? { project: pendingProject } : {}),
      ...(get().currentBranchId ? { branchId: get().currentBranchId! } : {}),
      commit: {
        source,
        changes,
        ...(get().currentBranchId ? { branchId: get().currentBranchId! } : {})
      }
    }

    let batch = baseBatch
    try {
      const hooked = await applyCommitHooks(baseBatch, project.id)
      if (hooked.aborted) {
        // 钩子中止时保留待提交内容，避免用户修改被静默丢弃。
        set({
          saveState: hasPending() ? 'dirty' : 'saved',
          saveError: null,
          pendingCount: pendingCount()
        })
        get().toast(`提交被模组中止：${hooked.reason ?? '未说明原因'}`, 'error')
        return 'error'
      }
      batch = hooked.batch
      const known = new Set(changes.map((change) => `${change.kind}:${change.id}`))
      for (const put of batch.puts) {
        const key = `${put.kind}:${put.entity.id}`
        if (known.has(key)) continue
        const entity = put.entity as unknown as { name?: string; title?: string }
        changes.push({
          kind: put.kind,
          id: put.entity.id,
          label: entity.name ?? entity.title ?? put.entity.id,
          action: 'added'
        })
        known.add(key)
      }
    } catch {
      // 钩子基础设施异常不阻断用户提交，批次保持原样。
    }
    pendingPuts = new Map()
    pendingDeletes = new Map()
    pendingSettings = null
    pendingProject = null
    set({ saveState: 'saving', saveError: null, pendingCount: 0 })

    try {
      const result = await repo.commit(project.id, batch)
      const current = get().project
      const next =
        current && current.id === project.id
          ? { ...current, revision: result.revision, updatedAt: result.committedAt }
          : current
      draftBaseRevision = result.revision
      clearDiffAccumulators()
      if (connection.mode === 'remote') {
        await draftStore.delete(draftKey('remote', connection.url, project.id)).catch(() => undefined)
      }
      const currentIndex = get().searchIndex
      const nextIndex = next
        ? currentIndex
          ? updateSearchIndex(
              currentIndex,
              next,
              changes,
              batch.deletes.map((item) => `${item.kind}:${item.id}`)
            )
          : buildSearchIndex(next)
        : currentIndex
      set({
        project: next,
        saveState: hasPending() ? 'dirty' : 'saved',
        saveError: null,
        lastSavedAt: result.committedAt,
        lastPushedAt: result.committedAt,
        syncState: 'synced',
        conflict: null,
        pendingCount: pendingCount(),
        ...(nextIndex ? { searchIndex: nextIndex } : {})
      })
      if (next && nextIndex) void persistSearchIndex(repo, next, nextIndex)
      commitsSinceSnapshot += 1
      if (commitsSinceSnapshot >= AUTO_SNAPSHOT_EVERY) {
        commitsSinceSnapshot = 0
        void get().createSnapshot('自动快照').catch(() => undefined)
      }
      if (hasPending()) scheduleSave()
      return 'ok'
    } catch (error) {
      restorePending(snapshot)
      const conflict = error instanceof RevisionConflictError
      if (conflict && connection.mode === 'remote') {
        set({
          saveState: 'saved',
          saveError: null,
          syncState: 'conflict',
          conflict: { localRevision: draftBaseRevision ?? project.revision, remoteRevision: error.actual },
          pendingCount: pendingCount()
        })
        return 'conflict'
      }
      const offline = error instanceof RepositoryError && error.code === 'network_error'
      set({
        saveState: connection.mode === 'local' ? 'error' : 'saved',
        saveError: connection.mode === 'local' ? `保存失败：${errorMessage(error)}` : null,
        syncState: offline ? 'offline' : 'error',
        pendingCount: pendingCount()
      })
      if (connection.mode === 'local') get().toast(`保存失败：${errorMessage(error)}`, 'error')
      return offline ? 'offline' : 'error'
    }
  }

  /** 连接状态订阅：重连过程与结果都要能看见，不允许静默重试。 */
  const handleConnectionStatus = (
    state: 'connected' | 'disconnected' | 'reconnecting',
    detail: ConnectionStatusDetail
  ): void => {
    const current = get()
    set({ connectionStatus: detail })
    if (state === 'connected') {
      set({
        syncState: current.conflict ? 'conflict' : current.pendingCount > 0 ? 'pending' : 'synced',
        connectionIssue: null
      })
      return
    }
    if (state === 'reconnecting') {
      set({ syncState: 'offline' })
      if (detail.attempt === 1) {
        get().toast(
          `连接已断开，${Math.max(1, Math.round(detail.delayMs / 1000))} 秒后自动重连（1/${detail.maxAttempts}）`,
          'info'
        )
      }
      return
    }
    set({ syncState: 'offline' })
    if (!detail.gaveUp) return
    const issue = classifyFailure(
      new RepositoryError('重连已停止', detail.errorCode ?? 'network_error', undefined, {
        ...(detail.closeCode !== undefined ? { closeCode: detail.closeCode } : {})
      }),
      current.connection.url,
      current.connection.auth
    )
    set({ connectionIssue: issue })
    get().toast(`重连已停止：${formatConnectionIssue(issue)}`, 'error')
  }

  const bootstrap = async () => {
    const theme = loadTheme()
    applyTheme(theme)
    startCspWatch()
    await initializeMods()
    const host = getWorkspaceHost()
    if (host.mode === 'desktop') {
      const provided = host.getInitialConnection ? await host.getInitialConnection() : null
      if (!provided?.url) {
        set({ theme, syncSettings: loadSyncSettings(), syncState: 'offline', ready: true })
        return
      }
      const connection: ConnectionState = {
        mode: 'remote',
        url: provided.url,
        // 桌面宿主连接内置服务同样需要账号登录：首次连接前没有凭据，由用户在欢迎页/设置页填写
        auth: EMPTY_AUTH
      }
      const repo = createRemoteRepository({ baseUrl: connection.url, auth: connection.auth })
      let serverInfo: ServerInfo | null = null
      let issue: ConnectionIssue | null = null
      try {
        serverInfo = await repo.testConnection()
      } catch (error) {
        // 启动门已确认服务就绪；这里失败按离线处理，由连接状态订阅恢复。
        issue = classifyFailure(error, connection.url, connection.auth)
      }
      bindConnectionWatch(repo, handleConnectionStatus)
      set({
        connection,
        repo,
        serverInfo,
        theme,
        syncSettings: loadSyncSettings(),
        syncState: serverInfo ? 'synced' : 'offline',
        connectionIssue: issue,
        ready: true
      })
      await get().refreshProjects()
      return
    }
    let connection = await hydrateConnection()
    const params = new URLSearchParams(location.search)
    const serverParam = params.get('server')
    if (serverParam) {
      // 旧的 ?token= 入口已废弃：共享令牌不再可用
      connection = { mode: 'remote', url: serverParam, auth: EMPTY_AUTH }
    }
    let parseError: RepositoryError | null = null
    if (connection.mode === 'remote') {
      const rawUrl = connection.url
      try {
        connection = { ...connection, url: formatEndpoint(parseEndpoint(rawUrl)) }
        // ?server= 只对本次入口生效；手填或上次连接则回写规范串。
        if (!serverParam) saveConnection(connection)
      } catch (error) {
        if (!(error instanceof RepositoryError)) throw error
        parseError = error
        connection = { mode: 'local', url: rawUrl, auth: connection.auth }
      }
    }
    let repo = parseError ? createLocalRepository() : repoFor(connection)
    let connectionIssue: ConnectionIssue | null = null
    if (connection.mode === 'remote') {
      try {
        const info = await repo.testConnection()
        set({ serverInfo: info })
      } catch (error) {
        repo.dispose()
        const failedUrl = connection.url
        connectionIssue = classifyFailure(error, failedUrl, connection.auth)
        connection = serverParam
          ? { mode: 'local', url: '', auth: EMPTY_AUTH }
          : { mode: 'local', url: connection.url, auth: connection.auth }
        saveConnection(connection)
        repo = createLocalRepository()
        get().toast(formatConnectionIssue(connectionIssue), 'error')
      }
    }
    if (parseError) {
      connectionIssue = classifyFailure(parseError, connection.url, connection.auth)
      get().toast(formatConnectionIssue(connectionIssue), 'error')
    }
    if (repo.mode === 'remote') {
      bindConnectionWatch(repo, handleConnectionStatus)
    }
    set({
      connection,
      repo,
      theme,
      syncSettings: loadSyncSettings(),
      connectionIssue,
      ready: true
    })
    await get().refreshProjects()
  }

  return {
    ready: false,
    connection: loadConnection(),
    repo: createLocalRepository(),
    serverInfo: null,
    projects: [],
    trashedProjects: [],
    projectsLoading: false,
    project: null,
    projectLoading: false,
    branches: [],
    currentBranchId: null,
    saveState: 'idle',
    saveError: null,
    lastSavedAt: null,
    syncState: 'synced',
    pendingCount: 0,
    lastPushedAt: null,
    conflict: null,
    syncSettings: loadSyncSettings(),
    searchIndex: null,
    theme: loadTheme(),
    sidebarOpen: false,
    toasts: [],
    connectionIssue: null,
    connectionStatus: null,
    tokenPersistence: null,
    authNotice: legacyNotice,

    bootstrap,

    async connect(url: string, auth: ConnectionAuth) {
      const normalized = normalizeAuth(auth)
      // 先解析：地址不合法时立刻失败，并把原始输入带进错误提示。
      let canonicalUrl: string
      try {
        canonicalUrl = formatEndpoint(parseEndpoint(url))
      } catch (error) {
        set({ connectionIssue: classifyFailure(error, url, normalized) })
        throw error
      }
      const previous = get().repo
      if (!canConnect(canonicalUrl, normalized)) {
        throw new RepositoryError('请填写用户名与密钥（或使用邀请码/引导码）', 'credentials_required')
      }
      const repo = createRemoteRepository({ baseUrl: canonicalUrl, auth: normalized })
      let info: ServerInfo
      try {
        info = await repo.testConnection()
      } catch (error) {
        repo.dispose()
        set({ connectionIssue: classifyFailure(error, canonicalUrl, normalized) })
        throw error
      }
      if (previous.mode === 'local') previous.dispose()
      const connection: ConnectionState = { mode: 'remote', url: canonicalUrl, auth: normalized }
      saveConnection(connection)
      bindConnectionWatch(repo, handleConnectionStatus)
      resetPending()
      set({
        connection,
        repo,
        serverInfo: info,
        project: null,
        projectLoading: false,
        saveState: 'idle',
        saveError: null,
        syncState: 'synced',
        pendingCount: 0,
        conflict: null,
        lastPushedAt: null,
        searchIndex: null,
        connectionIssue: null,
        tokenPersistence: tokenVault.persistence(),
        authNotice: null
      })
      await get().refreshProjects()
      get().toast(`已连接 ${info.url}（v${info.version}）`, 'success')
    },

    async reconnectNow() {
      const { repo, connection } = get()
      if (repo.mode !== 'remote' || !repo.reconnect) return
      try {
        const info = await repo.reconnect()
        set({ serverInfo: info, connectionIssue: null })
        get().toast(`已重新连接 ${info.url}`, 'success')
      } catch (error) {
        set({ connectionIssue: classifyFailure(error, connection.url, connection.auth) })
        throw error
      }
    },

    disconnect() {
      const { project, connection } = get()
      if (project && hasPending()) {
        if (connection.mode === 'remote') {
          void draftStore.put(buildDraftRecord(project, connection)).catch(() => undefined)
        } else {
          void get().flush()
        }
      }
      disposeConnectionWatch?.()
      disposeConnectionWatch = null
      const repo = get().repo
      if (repo.mode === 'remote') repo.dispose()
      const nextConnection: ConnectionState = { mode: 'local', url: '', auth: EMPTY_AUTH }
      saveConnection(nextConnection)
      resetPending()
      set({
        connection: nextConnection,
        repo: createLocalRepository(),
        serverInfo: null,
        project: null,
        projectLoading: false,
        saveState: 'idle',
        saveError: null,
        syncState: 'synced',
        pendingCount: 0,
        conflict: null,
        lastPushedAt: null,
        searchIndex: null,
        connectionIssue: null,
        connectionStatus: null
      })
      void get().refreshProjects()
      get().toast('已断开服务器，回到本地模式', 'info')
    },

    async refreshProjects() {
      set({ projectsLoading: true })
      try {
        const projects = sortProjects(await get().repo.listProjects())
        set({ projects, projectsLoading: false })
      } catch (error) {
        set({ projectsLoading: false })
        get().toast(`读取工程列表失败：${errorMessage(error)}`, 'error')
      }
    },

    async createProject(name, description) {
      const meta = await get().repo.createProject({ name, description })
      await get().refreshProjects()
      get().toast(`已创建「${meta.name}」`, 'success')
      return meta
    },

    async renameProject(id, name, description) {
      await get().repo.renameProject(id, name, description)
      const project = get().project
      if (project?.id === id) {
        set({ project: { ...project, name, ...(typeof description === 'string' ? { description } : {}) } })
      }
      await get().refreshProjects()
    },

    async deleteProject(id) {
      await get().repo.deleteProject(id)
      await draftStore.deleteProject(id).catch(() => undefined)
      if (get().project?.id === id) get().closeProject()
      await get().refreshProjects()
      void get().refreshTrashedProjects()
      get().toast('工程已移入回收站', 'info')
    },

    async restoreProject(id) {
      await get().repo.restoreProject(id)
      await get().refreshProjects()
      await get().refreshTrashedProjects()
      get().toast('工程已从回收站恢复', 'success')
    },

    async purgeProject(id) {
      await get().repo.purgeProject(id)
      await get().refreshProjects()
      await get().refreshTrashedProjects()
      get().toast('工程已彻底删除', 'info')
    },

    async refreshTrashedProjects() {
      try {
        set({ trashedProjects: sortProjects(await get().repo.listTrashedProjects()) })
      } catch (error) {
        get().toast(`读取工程回收站失败：${errorMessage(error)}`, 'error')
      }
    },

    async openProject(id) {
      resetPending()
      set({
        projectLoading: true,
        saveError: null,
        saveState: 'idle',
        syncState: 'synced',
        pendingCount: 0,
        conflict: null,
        lastPushedAt: null
      })
      try {
        const [loaded, branchRows] = await Promise.all([
          get().repo.loadProject(id),
          get().repo.listBranches(id).catch(() => [] as HistoryBranch[])
        ])
        const storedBranchId = loadBranchId(id)
        const currentBranchId =
          branchRows.find((branch) => branch.id === storedBranchId)?.id ?? branchRows[0]?.id ?? null
        if (currentBranchId) saveBranchId(id, currentBranchId)
        const { connection } = get()
        let project = loaded
        let syncState: SyncState = 'synced'
        let conflict: ConflictInfo | null = null
        if (connection.mode === 'remote') {
          const draft = await draftStore.get(draftKey('remote', connection.url, id)).catch(() => undefined)
          if (draft && hasDraftPending(draft)) {
            project = applyDraft(loaded, draft)
            pendingPuts = new Map(
              draft.pending.puts.map((put) => [`${put.kind}:${put.entity.id}`, put] as const)
            )
            pendingDeletes = new Map(
              draft.pending.deletes.map((del) => [`${del.kind}:${del.id}`, del] as const)
            )
            pendingSettings = draft.pending.settings ?? null
            pendingProject = draft.pending.project ?? null
            draftBaseRevision = draft.baseRevision
            accumulatedChanges = draft.changes ?? []
            if (draft.baseRevision === loaded.revision) {
              syncState = 'pending'
            } else {
              syncState = 'conflict'
              conflict = { localRevision: draft.baseRevision, remoteRevision: loaded.revision }
            }
          }
          commitsSinceSnapshot = 0
        }
        const initialIndex = await loadSearchIndex(get().repo, project)
        set({
          project,
          projectLoading: false,
          branches: branchRows,
          currentBranchId,
          searchIndex: initialIndex,
          lastSavedAt: project.updatedAt,
          lastPushedAt: loaded.updatedAt,
          saveState: 'saved',
          pendingCount: pendingCount(),
          syncState,
          conflict
        })
        if (project.settings.autoPurgeTrash) {
          const expired = purgeCandidates(project, retentionDaysOf(project))
          for (const item of expired) get().purgeEntity(item.kind, item.id)
          if (expired.length > 0) {
            get().toast(`已自动清理 ${expired.length} 项过期回收站内容`, 'info')
          }
        }
      } catch (error) {
        set({ projectLoading: false })
        get().toast(`打开工程失败：${errorMessage(error)}`, 'error')
        throw error
      }
    },

    closeProject() {
      const { project, connection } = get()
      if (project && hasPending()) {
        if (connection.mode === 'remote') {
          void draftStore.put(buildDraftRecord(project, connection)).catch(() => undefined)
        } else {
          void get().flush()
        }
      }
      resetPending()
      set({
        project: null,
        branches: [],
        currentBranchId: null,
        searchIndex: null,
        saveState: 'idle',
        saveError: null,
        syncState: 'synced',
        pendingCount: 0,
        conflict: null,
        projectLoading: false
      })
    },

    updateEntity(kind, entity) {
      const project = get().project
      if (!project) return
      const collection = collectionOf[kind]
      const existing = (project.entities[collection] as Array<{ id: string }>).find(
        (item) => item.id === entity.id
      ) as Entity | undefined
      const next = structuredClone(project) as Project
      const list = next.entities[collection] as Array<{ id: string }>
      const index = list.findIndex((item) => item.id === entity.id)
      if (index >= 0) list[index] = entity as never
      else list.push(entity as never)
      const key = `${kind}:${entity.id}`
      const entry = entityDiff.get(key)
      if (entry) entry.after = entity
      else entityDiff.set(key, { kind, before: existing, after: entity })
      pendingPuts.set(key, { kind, entity })
      pendingDeletes.delete(key)
      set({ project: next })
      markDirty()
    },

    deleteEntity(kind, id) {
      const project = get().project
      if (!project) return
      const next = cascadeSoftDelete(project, kind, id)
      if (next === project) return
      syncProjectChanges(project, next)
      set({ project: next })
      markDirty()
    },

    restoreEntity(kind, id) {
      const project = get().project
      if (!project) return
      const next = cascadeRestore(project, kind, id)
      if (next === project) return
      syncProjectChanges(project, next)
      set({ project: next })
      markDirty()
    },

    purgeEntity(kind, id) {
      const project = get().project
      if (!project) return
      const collection = collectionOf[kind]
      const next = structuredClone(project) as Project
      const list = next.entities[collection] as Array<{ id: string }>
      const index = list.findIndex((item) => item.id === id)
      if (index < 0) return
      list.splice(index, 1)
      syncProjectChanges(project, next)
      set({ project: next })
      markDirty()
    },

    emptyTrash() {
      const project = get().project
      if (!project) return
      const trashed = listTrashed(project)
      if (trashed.length === 0) return
      const next = structuredClone(project) as Project
      for (const item of trashed) {
        const collection = collectionOf[item.kind]
        const list = next.entities[collection] as Array<{ id: string }>
        const index = list.findIndex((entity) => entity.id === item.id)
        if (index >= 0) list.splice(index, 1)
      }
      syncProjectChanges(project, next)
      set({ project: next })
      markDirty()
    },

    applyBatch(kind, ids, op) {
      const project = get().project
      if (!project || ids.length === 0) return 0
      const result = applyBatchCore(project, kind, ids, op)
      if (result.changed === 0) return 0
      syncProjectChanges(project, result.project)
      set({ project: result.project })
      markDirty()
      return result.changed
    },

    applyRepair(safeOnly = true) {
      const project = get().project
      if (!project) return null
      const result = repairProject(project, safeOnly)
      if (result.fixed > 0) {
        syncProjectChanges(project, result.project)
        set({ project: result.project })
        markDirty()
      }
      return result
    },

    async listBranches() {
      const project = get().project
      if (!project) return []
      const branches = await get().repo.listBranches(project.id)
      const current = branches.find((branch) => branch.id === get().currentBranchId)
      const currentBranchId = current?.id ?? branches[0]?.id ?? null
      if (currentBranchId) saveBranchId(project.id, currentBranchId)
      set({ branches, currentBranchId })
      return branches
    },

    async createBranch(input) {
      const project = get().project
      if (!project) throw new RepositoryError('未打开工程', 'no_project')
      await get().flush()
      const branch = await get().repo.createBranch(project.id, input)
      saveBranchId(project.id, branch.id)
      await get().listBranches()
      set({ currentBranchId: branch.id })
      get().toast(`已创建分支「${branch.name}」`, 'success')
      return branch
    },

    async renameBranch(branchId, name) {
      const project = get().project
      if (!project) return
      await get().repo.updateBranch(project.id, branchId, { name })
      await get().listBranches()
      get().toast('分支已重命名', 'success')
    },

    async deleteBranch(branchId) {
      const project = get().project
      if (!project) return
      await get().repo.deleteBranch(project.id, branchId)
      const branches = await get().repo.listBranches(project.id)
      let currentBranchId = get().currentBranchId
      if (currentBranchId === branchId) {
        currentBranchId = branches[0]?.id ?? null
        if (currentBranchId) saveBranchId(project.id, currentBranchId)
      }
      set({ branches, currentBranchId })
      get().toast('分支已删除', 'info')
    },

    async switchBranch(branchId) {
      const project = get().project
      if (!project) return
      if (branchId === get().currentBranchId) return
      await get().flush()
      set({ saveState: 'saving', saveError: null })
      try {
        const result = await get().repo.switchBranch(project.id, branchId)
        saveBranchId(project.id, branchId)
        const [next, branches] = await Promise.all([
          get().repo.loadProject(project.id),
          get().repo.listBranches(project.id)
        ])
        resetPending()
        set({
          project: { ...next, revision: result.revision },
          branches,
          currentBranchId: branchId,
          searchIndex: buildSearchIndex(next),
          saveState: 'saved',
          saveError: null,
          syncState: 'synced',
          pendingCount: 0,
          conflict: null,
          lastSavedAt: result.committedAt,
          lastPushedAt: result.committedAt
        })
        get().toast('已切换分支', 'success')
      } catch (error) {
        set({ saveState: 'error', saveError: `切换分支失败：${errorMessage(error)}` })
        get().toast(`切换分支失败：${errorMessage(error)}`, 'error')
      }
    },

    setCurrentBranch(branchId) {
      const project = get().project
      if (project) saveBranchId(project.id, branchId)
      set({ currentBranchId: branchId })
    },

    async updateProjectMeta(patch) {
      const project = get().project
      if (!project) return
      if (!projectMetaBefore) {
        projectMetaBefore = {
          name: project.name,
          description: project.description,
          ...(project.coverAssetId ? { coverAssetId: project.coverAssetId } : {})
        }
      }
      pendingProject = {
        ...(pendingProject ?? {}),
        ...patch
      }
      const next = { ...project, ...patch }
      set({
        project: next,
        projects: get().projects.map((meta) =>
          meta.id === project.id
            ? {
                ...meta,
                name: next.name,
                description: next.description,
                ...(next.coverAssetId ? { coverAssetId: next.coverAssetId } : {})
              }
            : meta
        )
      })
      markDirty()
    },

    async updateSettings(patch) {
      const project = get().project
      if (!project) return
      if (!settingsBefore) settingsBefore = project.settings
      pendingSettings = { ...(pendingSettings ?? {}), ...patch }
      const next = { ...project, settings: { ...project.settings, ...patch } }
      set({ project: next })
      markDirty()
    },

    async flush() {
      clearTimer()
      const { project, connection } = get()
      if (!project) return
      if (!hasPending()) return
      if (connection.mode === 'local') {
        await performCommit('local')
        return
      }
      set({ saveState: 'saving', saveError: null })
      try {
        await draftStore.put(buildDraftRecord(project, connection))
        set({
          saveState: 'saved',
          saveError: null,
          lastSavedAt: nowIso(),
          pendingCount: pendingCount(),
          syncState: get().conflict ? 'conflict' : 'pending'
        })
      } catch (error) {
        set({ saveState: 'error', saveError: `本机草稿保存失败：${errorMessage(error)}` })
        get().toast(`本机草稿保存失败：${errorMessage(error)}`, 'error')
      }
    },

    async push(source = 'manual-push') {
      if (pushingPromise) return pushingPromise
      const { connection, project } = get()
      if (!project) return
      if (connection.mode === 'local') {
        await get().flush()
        return
      }
      pushingPromise = (async () => {
        clearAutoPushTimer()
        const current = get().project
        if (!current) return
        if (get().conflict) {
          set({ syncState: 'conflict' })
          return
        }
        if (!hasPending()) {
          set({ syncState: 'synced', pendingCount: 0 })
          return
        }
        try {
          await draftStore.put(buildDraftRecord(current, connection))
          set({ saveState: 'saved', lastSavedAt: nowIso() })
        } catch {
          // 草稿写失败不影响后续推送，推送成功后会再次清理
        }
        set({ syncState: 'pushing' })
        const outcome = await performCommit(source)
        if (outcome === 'conflict') {
          get().toast('服务器内容已被其他窗口修改，请解决冲突后重试', 'error')
        } else if (outcome === 'offline') {
          get().toast('服务器不可达，修改已保存在本机草稿', 'error')
        } else if (outcome === 'error') {
          get().toast('推送失败，修改已保存在本机草稿', 'error')
        }
      })()
      try {
        await pushingPromise
      } finally {
        pushingPromise = null
      }
    },

    async reloadProject() {
      const project = get().project
      if (!project) return
      const { connection } = get()
      resetPending()
      if (connection.mode === 'remote') {
        await draftStore.delete(draftKey('remote', connection.url, project.id)).catch(() => undefined)
      }
      const next = await get().repo.loadProject(project.id)
      set({
        project: next,
        saveState: 'saved',
        saveError: null,
        syncState: 'synced',
        pendingCount: 0,
        conflict: null,
        searchIndex: buildSearchIndex(next),
        lastSavedAt: next.updatedAt,
        lastPushedAt: next.updatedAt
      })
      get().toast('已从数据源重新载入工程', 'info')
    },

    async discardDraft() {
      if (!get().project) return
      await get().reloadProject()
    },

    async resolveConflict(strategy) {
      const project = get().project
      const conflict = get().conflict
      if (!project || !conflict) return
      if (strategy === 'remote') {
        const { downloadBlob } = await import('../lib/download')
        const backup = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' })
        downloadBlob(backup, `${project.name || 'oceditor'}.draft-backup.json`)
        await get().reloadProject()
        get().toast('已以服务器为准，本地草稿已导出备份', 'info')
        return
      }
      set({ syncState: 'pushing' })
      const outcome = await performCommit('manual-push', { forceRevision: conflict.remoteRevision })
      if (outcome === 'ok') {
        set({ conflict: null, syncState: 'synced' })
        get().toast('已用本地内容覆盖服务器', 'success')
      } else if (outcome === 'conflict') {
        get().toast('服务器再次发生变化，请重新选择', 'error')
      }
    },

    dismissConflict() {
      set({ conflict: null, syncState: hasPending() ? 'pending' : 'synced' })
    },

    setSyncSettings(patch) {
      const next = { ...get().syncSettings, ...patch }
      next.autoPushIntervalMs = clampInterval(next.autoPushIntervalMs)
      saveSyncSettings(next)
      set({ syncSettings: next })
      if (next.autoPush) scheduleAutoPush()
      else clearAutoPushTimer()
    },

    listCommits(options) {
      const project = get().project
      if (!project) return Promise.resolve([])
      return get().repo.listCommits(project.id, options)
    },

    readCommit(commitId) {
      const project = get().project
      if (!project) return Promise.reject(new RepositoryError('未打开工程', 'no_project'))
      return get().repo.readCommit(project.id, commitId)
    },

    async uploadAsset(file) {
      const project = get().project
      if (!project) throw new RepositoryError('未打开工程', 'no_project')
      const meta = await get().repo.putAsset(project.id, file)
      const current = get().project
      if (current) {
        const exists = current.assetIndex.some((item) => item.id === meta.id)
        const assetIndex = exists ? current.assetIndex : [...current.assetIndex, meta]
        set({ project: { ...current, assetIndex } })
      }
      get().toast(`已上传「${meta.name}」`, 'success')
      return meta
    },

    assetUrl(assetId) {
      const project = get().project
      if (!project) return Promise.reject(new RepositoryError('未打开工程', 'no_project'))
      return get().repo.assetUrl(project.id, assetId)
    },

    async deleteAsset(assetId) {
      const project = get().project
      if (!project) return
      await get().repo.deleteAsset(project.id, assetId)
      const current = get().project
      if (current) {
        set({ project: { ...current, assetIndex: current.assetIndex.filter((item) => item.id !== assetId) } })
      }
      get().toast('资产已删除', 'info')
    },

    listSnapshots() {
      const project = get().project
      if (!project) return Promise.resolve([])
      return get().repo.listSnapshots(project.id)
    },

    createSnapshot(label) {
      const project = get().project
      if (!project) return Promise.reject(new RepositoryError('未打开工程', 'no_project'))
      return get().repo.createSnapshot(project.id, label)
    },

    readSnapshot(snapshotId) {
      const project = get().project
      if (!project) return Promise.reject(new RepositoryError('未打开工程', 'no_project'))
      return get().repo.readSnapshot(project.id, snapshotId)
    },

    async restoreSnapshot(snapshotId) {
      const project = get().project
      if (!project) return
      resetPending()
      await get().repo.restoreSnapshot(project.id, snapshotId)
      await get().openProject(project.id)
      get().toast('已回滚到所选快照（回滚前已自动备份）', 'success')
    },

    async exportProject(format) {
      const project = get().project
      if (!project) return
      const { connection, repo } = get()
      await get().flush()
      if (connection.mode === 'remote' && hasPending()) {
        await get().push('manual-push')
      }
      const { downloadBlob } = await import('../lib/download')
      if (connection.mode === 'remote' && hasPending()) {
        const { buildExport } = await import('../lib/exportProject')
        const result = await buildExport(project, repo, format)
        downloadBlob(result.blob, result.filename)
        get().toast('推送失败，已导出包含本机修改的副本', 'error')
        return
      }
      const result = await repo.exportProject(project.id, format)
      downloadBlob(result.blob, result.filename)
      get().toast(`已导出 ${result.filename}`, 'success')
    },

    async importProject(file, overwrite) {
      const result = await get().repo.importProject(file, overwrite)
      await get().refreshProjects()
      get().toast(`已导入「${result.meta.name}」`, 'success')
      return result.meta
    },

    toast(text, tone = 'info') {
      const id = ++toastSeq
      set({ toasts: [...get().toasts, { id, text, tone }] })
      setTimeout(() => get().dismissToast(id), tone === 'error' ? 8000 : 4000)
    },

    dismissToast(id) {
      set({ toasts: get().toasts.filter((toast) => toast.id !== id) })
    },

    setTheme(theme) {
      localStorage.setItem(THEME_KEY, theme)
      applyTheme(theme)
      getWorkspaceHost().onThemeChange?.(theme)
      set({ theme })
    },

    setSidebarOpen(open) {
      set({ sidebarOpen: open })
    }
  }
})

/** 供工程总览与外壳复用的派生数据。 */
export function projectEntityCount(project: Project | null): number {
  return project ? countEntities(project) : 0
}

configureModNotifier((text, tone) => useAppStore.getState().toast(text, tone))
