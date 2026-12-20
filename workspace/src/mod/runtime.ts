import { create } from 'zustand'
import {
  MOD_ABI_LIMITS,
  MOD_EVENT_KINDS,
  MemoryModStorage,
  ModTrustError,
  WasmModHost,
  applyCommitHookPatch,
  assessModTrust,
  buildCommitHookBody,
  createInstalledModRecord,
  mergeInstalledModRecord,
  openModPackage,
  parseCommitHookPatch,
  type CommitBatch,
  type CommitHookOutcome,
  type InstalledModRecord,
  type ModPackage,
  type ModStorage,
  type ModTrustLevel,
  type ModTrustPolicy
} from '@oceditor/core'
import { BrowserModStorage } from '@oceditor/core/browser'
import { registerModCommands, registerModTabs, registeredModIds, unregisterMod } from '../ui/registry'
import type { ModWorkerRequest, ModWorkerResponse } from './workerProtocol'

const TRUST_STORAGE_KEY = 'oceditor.mod.trust'
const EVENT_TIMEOUT_MS = MOD_ABI_LIMITS.wallClockMs
const LOAD_TIMEOUT_MS = 5000
const AUDIT_LIMIT = 200

const COLOR_TOKENS = new Set([
  'bg',
  'surface',
  'raised',
  'line',
  'ink',
  'muted',
  'accent',
  'accent-soft',
  'danger'
])

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export type ModAuditKind = 'install' | 'enable' | 'disable' | 'uninstall' | 'hook' | 'command' | 'timeout' | 'error'

export interface ModAuditEntry {
  at: string
  modId: string
  kind: ModAuditKind
  detail: string
  tone: 'info' | 'warn' | 'error'
}

export interface ModPreview {
  pkg: ModPackage
  trust: ModTrustLevel | null
  error: string | null
  errorCode: string | null
}

export interface ModLogEntry {
  level: number
  message: string
}

export interface ModRunResult {
  ret: number
  result: Uint8Array
  logs: ModLogEntry[]
  emits: { topic: string; payload: string }[]
}

interface ModInstance {
  run(kind: number, body: Uint8Array): Promise<ModRunResult>
  dispose(): void
}

class ModTimeoutError extends Error {
  readonly code = 'mod_timeout'

  constructor(message: string) {
    super(message)
    this.name = 'ModTimeoutError'
  }
}

interface TrustConfig {
  developerMode: boolean
  publishers: Record<string, string>
}

type Notifier = (text: string, tone: 'info' | 'success' | 'error') => void

interface ModsState {
  initialized: boolean
  loading: boolean
  records: InstalledModRecord[]
  audit: ModAuditEntry[]
  developerMode: boolean
  publishers: Record<string, string>
  setDeveloperMode(enabled: boolean): Promise<void>
  setPublisherKey(publisher: string, publicKey: string | null): Promise<void>
  refresh(): Promise<void>
  setEnabled(id: string, enabled: boolean): Promise<void>
  uninstall(id: string): Promise<void>
  clearAudit(): void
}

let storage: ModStorage | null = null
let recordsCache: InstalledModRecord[] = []
const instances = new Map<string, ModInstance>()
let initPromise: Promise<void> | null = null
let notifier: Notifier | null = null
const appliedThemeKeys = new Set<string>()

function getStorage(): ModStorage {
  if (!storage) {
    storage = typeof globalThis.indexedDB !== 'undefined' ? new BrowserModStorage() : new MemoryModStorage()
  }
  return storage
}

function loadTrustConfig(): TrustConfig {
  try {
    const raw = globalThis.localStorage?.getItem(TRUST_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TrustConfig>
      if (typeof parsed.developerMode === 'boolean' || parsed.publishers) {
        return {
          developerMode: parsed.developerMode === true,
          publishers: parsed.publishers ?? {}
        }
      }
    }
  } catch {
    // 损坏的本地配置按默认拒绝处理
  }
  return { developerMode: false, publishers: {} }
}

function saveTrustConfig(config: TrustConfig): void {
  try {
    globalThis.localStorage?.setItem(TRUST_STORAGE_KEY, JSON.stringify(config))
  } catch {
    // localStorage 不可用时仅保留内存态
  }
}

const initialTrust = loadTrustConfig()

export const getModTrustPolicy = (): ModTrustPolicy => ({
  developerMode: useModsStore.getState().developerMode,
  publishers: useModsStore.getState().publishers
})

function auditEntry(modId: string, kind: ModAuditKind, detail: string, tone: ModAuditEntry['tone'] = 'info'): void {
  const entry: ModAuditEntry = { at: new Date().toISOString(), modId, kind, detail, tone }
  useModsStore.setState((state) => ({ audit: [entry, ...state.audit].slice(0, AUDIT_LIMIT) }))
}

export function configureModNotifier(fn: Notifier | null): void {
  notifier = fn
}

function hexToRgb(value: string): string | null {
  const hex = value.trim().replace(/^#/, '')
  if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(hex)) return null
  const full = hex.length === 3 ? hex.split('').map((char) => char + char).join('') : hex
  const r = Number.parseInt(full.slice(0, 2), 16)
  const g = Number.parseInt(full.slice(2, 4), 16)
  const b = Number.parseInt(full.slice(4, 6), 16)
  return `${r} ${g} ${b}`
}

function rgbChannels(value: string): string | null {
  const match = /^rgb\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*\)$/i.exec(value.trim())
  if (!match) return null
  const [r, g, b] = [match[1], match[2], match[3]].map((part) => Number.parseInt(part ?? '', 10))
  if (r === undefined || g === undefined || b === undefined) return null
  if ([r, g, b].some((channel) => channel > 255)) return null
  return `${r} ${g} ${b}`
}

function toCssValue(token: string, value: string): string | null {
  if (!COLOR_TOKENS.has(token)) return value
  return hexToRgb(value) ?? rgbChannels(value)
}

/** 主题覆盖只写语义 token 对应的 CSS 变量；停用模组后逐项移除，回落到 tokens.css。 */
function syncTheme(records: InstalledModRecord[]): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const merged: Record<string, string> = {}
  for (const record of records) {
    if (!record.enabled) continue
    Object.assign(merged, record.theme)
  }
  for (const key of appliedThemeKeys) root.style.removeProperty(`--${key}`)
  appliedThemeKeys.clear()
  for (const [key, value] of Object.entries(merged)) {
    const css = toCssValue(key, value)
    if (!css) continue
    root.style.setProperty(`--${key}`, css)
    appliedThemeKeys.add(key)
  }
}

function disposeInstance(modId: string): void {
  const instance = instances.get(modId)
  if (!instance) return
  instances.delete(modId)
  try {
    instance.dispose()
  } catch {
    // 实例销毁失败不影响后续流程
  }
}

function applyRecordEffects(record: InstalledModRecord): void {
  if (record.enabled) {
    registerModTabs(record.id, record.tabs)
    registerModCommands(record.id, record.commands)
  } else {
    unregisterMod(record.id)
    disposeInstance(record.id)
  }
}

async function reloadRecords(): Promise<InstalledModRecord[]> {
  const records = await getStorage().list()
  recordsCache = records
  for (const record of records) applyRecordEffects(record)
  const enabledIds = new Set(records.filter((record) => record.enabled).map((record) => record.id))
  for (const modId of registeredModIds()) {
    if (!enabledIds.has(modId)) unregisterMod(modId)
  }
  for (const modId of [...instances.keys()]) {
    if (!enabledIds.has(modId)) disposeInstance(modId)
  }
  syncTheme(records)
  useModsStore.setState({ records })
  return records
}

function createInlineInstance(record: InstalledModRecord, wasm: Uint8Array): Promise<ModInstance> {
  return WasmModHost.load(wasm, {
    granted: record.capabilities,
    wallClockMs: EVENT_TIMEOUT_MS
  }).then((host) => {
    let emitCursor = 0
    let logCursor = 0
    return {
      async run(kind, body) {
        const outcome = host.event(kind, body)
        const logs = host.logs.slice(logCursor).map((entry) => ({
          level: entry.level,
          message: decoder.decode(entry.message)
        }))
        const emits = host.emits.slice(emitCursor).map((entry) => ({
          topic: decoder.decode(entry.topic),
          payload: decoder.decode(entry.payload)
        }))
        logCursor = host.logs.length
        emitCursor = host.emits.length
        return { ret: outcome.ret, result: outcome.result, logs, emits }
      },
      dispose() {
        host.stop()
      }
    }
  })
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

type ModWorkerPayload =
  | { type: 'load'; wasm: ArrayBuffer; granted: string[] }
  | { type: 'event'; kind: number; body: ArrayBuffer }
  | { type: 'stop' }

function createWorkerInstance(record: InstalledModRecord, wasm: Uint8Array): ModInstance | null {
  if (typeof Worker === 'undefined') return null
  let worker: Worker
  try {
    worker = new Worker(new URL('./modWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    return null
  }

  let seq = 0
  const pending = new Map<
    number,
    {
      resolve: (value: ModWorkerResponse) => void
      reject: (error: Error) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()

  const failAll = (error: Error) => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    pending.clear()
  }

  worker.addEventListener('message', (event: MessageEvent<ModWorkerResponse>) => {
    const message = event.data
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.ok) entry.resolve(message)
    else entry.reject(new Error(message.error))
  })
  worker.addEventListener('error', (event) => {
    failAll(new Error(event.message || '模组 Worker 崩溃'))
  })

  const request = (message: ModWorkerRequest, timeoutMs: number): Promise<ModWorkerResponse> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(message.id)
        worker.terminate()
        const timeout = new ModTimeoutError(`模组执行超过 ${timeoutMs}ms，已终止实例`)
        failAll(timeout)
        reject(timeout)
      }, timeoutMs)
      pending.set(message.id, { resolve, reject, timer })
      worker.postMessage(message)
    })

  const next = (message: ModWorkerPayload): ModWorkerRequest =>
    ({ ...message, id: ++seq }) as ModWorkerRequest

  const ready = request(
    next({ type: 'load', wasm: toArrayBuffer(wasm), granted: record.capabilities }),
    LOAD_TIMEOUT_MS
  ).then((response) => {
    if (!response.ok) throw new Error(response.error)
  })

  return {
    async run(kind, body) {
      await ready
      const response = await request(next({ type: 'event', kind, body: toArrayBuffer(body) }), EVENT_TIMEOUT_MS)
      if (!response.ok) throw new Error(response.error)
      if (response.type !== 'event') throw new Error('模组 Worker 返回了非预期消息')
      return { ret: response.ret, result: new Uint8Array(response.result), logs: response.logs, emits: response.emits }
    },
    dispose() {
      if (worker) {
        try {
          worker.postMessage(next({ type: 'stop' }))
        } catch {
          // 已终止的 Worker 无法再收消息
        }
        worker.terminate()
      }
      failAll(new Error('模组实例已销毁'))
    }
  }
}

async function getInstance(record: InstalledModRecord): Promise<ModInstance> {
  const existing = instances.get(record.id)
  if (existing) return existing
  const bytes = await getStorage().readBytes(record.id)
  if (!bytes) throw new Error('缺少模组包字节，请重新安装')
  const pkg = await openModPackage(bytes)
  if (pkg.sha256 !== record.sha256) throw new Error('模组包字节与安装记录不一致')
  const instance =
    createWorkerInstance(record, pkg.wasm) ?? (await createInlineInstance(record, pkg.wasm))
  instances.set(record.id, instance)
  return instance
}

function isTimeout(error: unknown): boolean {
  return error instanceof ModTimeoutError || (error instanceof Error && /墙钟上限|超过 \d+ms/.test(error.message))
}

async function disableWithReason(id: string, reason: string): Promise<void> {
  const record = recordsCache.find((item) => item.id === id)
  if (!record) return
  const next: InstalledModRecord = { ...record, enabled: false, disabledReason: reason }
  await getStorage().put(next)
  await reloadRecords()
}

async function handleModFailure(record: InstalledModRecord, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error)
  const timeout = isTimeout(error)
  disposeInstance(record.id)
  auditEntry(record.id, timeout ? 'timeout' : 'error', message, 'error')
  await disableWithReason(record.id, timeout ? `单次事件超过 ${EVENT_TIMEOUT_MS}ms，已自动禁用` : `执行失败：${message}`)
  notifier?.(`模组「${record.name}」${timeout ? '超时' : '执行失败'}，已自动禁用`, 'error')
}

export const useModsStore = create<ModsState>((set, get) => ({
  initialized: false,
  loading: false,
  records: [],
  audit: [],
  developerMode: initialTrust.developerMode,
  publishers: initialTrust.publishers,

  async setDeveloperMode(enabled) {
    saveTrustConfig({ developerMode: enabled, publishers: get().publishers })
    set({ developerMode: enabled })
  },

  async setPublisherKey(publisher, publicKey) {
    const publishers = { ...get().publishers }
    if (publicKey) {
      const trimmed = publicKey.trim()
      if (!trimmed) delete publishers[publisher]
      else publishers[publisher] = trimmed
    } else {
      delete publishers[publisher]
    }
    saveTrustConfig({ developerMode: get().developerMode, publishers })
    set({ publishers })
  },

  async refresh() {
    await reloadRecords()
  },

  async setEnabled(id, enabled) {
    const record = recordsCache.find((item) => item.id === id)
    if (!record) return
    const next: InstalledModRecord = { ...record, enabled }
    if (enabled) delete next.disabledReason
    await getStorage().put(next)
    await reloadRecords()
    auditEntry(id, enabled ? 'enable' : 'disable', enabled ? '已启用' : '已禁用')
  },

  async uninstall(id) {
    disposeInstance(id)
    await getStorage().remove(id)
    await reloadRecords()
    auditEntry(id, 'uninstall', '已卸载')
  },

  clearAudit() {
    set({ audit: [] })
  }
}))

export async function initializeMods(): Promise<void> {
  if (initPromise) return initPromise
  initPromise = (async () => {
    useModsStore.setState({ loading: true })
    try {
      await reloadRecords()
    } catch (error) {
      useModsStore.setState({
        audit: [
          {
            at: new Date().toISOString(),
            modId: '-',
            kind: 'error',
            detail: `读取已安装模组失败：${error instanceof Error ? error.message : String(error)}`,
            tone: 'error'
          }
        ]
      })
    } finally {
      useModsStore.setState({ loading: false, initialized: true })
    }
  })()
  return initPromise
}

export async function previewModPackage(bytes: Uint8Array): Promise<ModPreview> {
  const pkg = await openModPackage(bytes)
  try {
    const trust = await assessModTrust(pkg, getModTrustPolicy())
    return { pkg, trust, error: null, errorCode: null }
  } catch (error) {
    return {
      pkg,
      trust: null,
      error: error instanceof Error ? error.message : String(error),
      errorCode: error instanceof ModTrustError ? error.code : 'unknown'
    }
  }
}

export async function installModPackage(bytes: Uint8Array): Promise<InstalledModRecord> {
  const pkg = await openModPackage(bytes)
  const trust = await assessModTrust(pkg, getModTrustPolicy())
  const previous = await getStorage().get(pkg.manifest.id)
  const record = mergeInstalledModRecord(previous, createInstalledModRecord(pkg, trust))
  await getStorage().writeBytes(record.id, bytes)
  await getStorage().put(record)
  await reloadRecords()
  auditEntry(record.id, 'install', `${record.name} v${record.version}（${trust === 'verified' ? '签名可信' : '开发者模式'}）`)
  return record
}

export async function runModCommand(modId: string, name: string): Promise<string> {
  const record = recordsCache.find((item) => item.id === modId)
  if (!record || !record.enabled) throw new Error('模组未安装或已被禁用')
  if (!record.capabilities.includes('ui')) throw new Error('模组未声明 ui 能力')
  try {
    const instance = await getInstance(record)
    const outcome = await instance.run(MOD_EVENT_KINDS.command, encoder.encode(name))
    auditEntry(modId, 'command', `command=${name} ret=${outcome.ret}`)
    if (outcome.ret < 0) throw new Error(`模组命令被拒绝（${outcome.ret}）`)
    return decoder.decode(outcome.result)
  } catch (error) {
    if (!isTimeout(error)) {
      auditEntry(modId, 'error', error instanceof Error ? error.message : String(error), 'error')
    } else {
      await handleModFailure(record, error)
    }
    throw error
  }
}

/** 依次运行启用中且声明 hooks 的模组；任一钩子返回 abort 即中止提交。 */
export async function applyCommitHooks(batch: CommitBatch, projectId: string): Promise<CommitHookOutcome> {
  const hookMods = recordsCache.filter(
    (record) => record.enabled && record.capabilities.includes('hooks')
  )
  if (hookMods.length === 0) return { batch, aborted: false }

  let current = batch
  for (const record of hookMods) {
    try {
      const instance = await getInstance(record)
      const outcome = await instance.run(MOD_EVENT_KINDS.commitBefore, buildCommitHookBody(current, projectId))
      auditEntry(record.id, 'hook', `commit.before ret=${outcome.ret} emits=${outcome.emits.length}`)
      if (outcome.ret < 0) continue
      const patch = parseCommitHookPatch(outcome.result)
      if (!patch) continue
      const merged = applyCommitHookPatch(current, patch)
      if (merged.aborted) {
        auditEntry(record.id, 'hook', `已中止提交：${merged.reason ?? ''}`, 'warn')
        return merged
      }
      current = merged.batch
    } catch (error) {
      await handleModFailure(record, error)
    }
  }
  return { batch: current, aborted: false }
}

/** 供测试或宿主重启时重置内存态（不清理持久化数据）。 */
export function resetModRuntimeForTests(): void {
  for (const modId of [...instances.keys()]) disposeInstance(modId)
  recordsCache = []
  initPromise = null
  storage = null
  for (const modId of registeredModIds()) unregisterMod(modId)
  syncTheme([])
  useModsStore.setState({ initialized: false, loading: false, records: [], audit: [] })
}
