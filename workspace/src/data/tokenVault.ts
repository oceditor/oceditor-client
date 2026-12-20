/**
 * 访问口令的本地保管。
 *
 * 目标：token 不以明文落盘。做法是把口令用 AES-GCM 加密后写进 IndexedDB，
 * 密钥本身是非可导出（extractable=false）的 CryptoKey，同样存在 IndexedDB 里
 * （CryptoKey 可被结构化克隆），页面上拿不到明文密钥。
 *
 * 环境不支持 WebCrypto / IndexedDB（例如非安全上下文的 http 页面）时退化为
 * 仅内存保存：本次会话可用，刷新后需要重新填写——不会为了“方便”写明文。
 */

const DB_NAME = 'oceditor.vault'
const DB_VERSION = 1
const STORE_NAME = 'kv'

export type VaultPersistence = 'encrypted' | 'memory'

export interface VaultStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

export function createMemoryVaultStore(): VaultStore {
  const map = new Map<string, unknown>()
  return {
    async get(key) {
      return map.get(key)
    },
    async set(key, value) {
      map.set(key, value)
    },
    async delete(key) {
      map.delete(key)
    }
  }
}

interface IdbLikeRequest<T> {
  result: T
  onsuccess: (() => void) | null
  onerror: (() => void) | null
}

interface IdbLikeTransaction {
  objectStore(name: string): {
    get(key: string): IdbLikeRequest<unknown>
    put(value: unknown, key: string): IdbLikeRequest<unknown>
    delete(key: string): IdbLikeRequest<unknown>
  }
}

function requestToPromise<T>(request: IdbLikeRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('IndexedDB 请求失败'))
  })
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('无法打开本地保管库'))
  })
}

/** IndexedDB 版存储；打开失败时抛错，由上层退化为内存。 */
export function createIdbVaultStore(factory: IDBFactory = indexedDB): VaultStore {
  let dbPromise: Promise<IDBDatabase> | null = null
  const db = (): Promise<IDBDatabase> => {
    dbPromise ??= openDatabase(factory)
    return dbPromise
  }

  async function withStore<T>(mode: IDBTransactionMode, run: (store: ReturnType<IdbLikeTransaction['objectStore']>) => Promise<T>): Promise<T> {
    const database = await db()
    const transaction = database.transaction(STORE_NAME, mode) as unknown as IdbLikeTransaction
    const store = transaction.objectStore(STORE_NAME)
    return run(store)
  }

  return {
    get: (key) => withStore('readonly', (store) => requestToPromise(store.get(key))),
    set: async (key, value) => {
      await withStore('readwrite', (store) => requestToPromise(store.put(value, key)))
    },
    delete: async (key) => {
      await withStore('readwrite', (store) => requestToPromise(store.delete(key)))
    }
  }
}

interface Envelope {
  v: 1
  alg: 'AES-GCM'
  iv: string
  data: string
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function isEnvelope(value: unknown): value is Envelope {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return record.v === 1 && typeof record.iv === 'string' && typeof record.data === 'string'
}

function isCryptoKey(value: unknown): value is CryptoKey {
  if (!value || typeof value !== 'object') return false
  const ctor = (globalThis as { CryptoKey?: unknown }).CryptoKey
  if (typeof ctor === 'function' && value instanceof (ctor as new () => CryptoKey)) return true
  return Object.prototype.toString.call(value) === '[object CryptoKey]'
}

export interface TokenVaultOptions {
  store?: VaultStore
  subtle?: SubtleCrypto
  namespace?: string
}

export interface TokenVault {
  load(slot: string): Promise<string | null>
  save(slot: string, token: string): Promise<VaultPersistence>
  clear(slot: string): Promise<void>
  /** 最近一次写入是否被加密落盘，供 UI 提示。 */
  persistence(): VaultPersistence | null
}

export function createTokenVault(options: TokenVaultOptions = {}): TokenVault {
  const namespace = options.namespace ?? 'oceditor'
  const subtle = options.subtle ?? globalThis.crypto?.subtle
  const store =
    options.store ??
    (typeof indexedDB === 'undefined' ? createMemoryVaultStore() : createIdbVaultStore())
  const memory = new Map<string, string>()
  const keyEntry = `${namespace}:vault-key`
  let persistence: VaultPersistence | null = null
  let keyPromise: Promise<CryptoKey | null> | null = null

  async function readKey(): Promise<CryptoKey | null> {
    if (!subtle) return null
    keyPromise ??= (async () => {
      try {
        const existing = await store.get(keyEntry)
        if (isCryptoKey(existing)) return existing
        const created = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
          'encrypt',
          'decrypt'
        ])
        await store.set(keyEntry, created)
        return created
      } catch {
        return null
      }
    })()
    return keyPromise
  }

  async function encrypt(token: string): Promise<Envelope | null> {
    const key = await readKey()
    if (!key || !subtle) return null
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = await subtle.encrypt(
        { name: 'AES-GCM', iv: iv as unknown as BufferSource },
        key,
        new TextEncoder().encode(token)
      )
      return {
        v: 1,
        alg: 'AES-GCM',
        iv: bytesToBase64(iv),
        data: bytesToBase64(new Uint8Array(data))
      }
    } catch {
      return null
    }
  }

  async function decrypt(envelope: Envelope): Promise<string | null> {
    const key = await readKey()
    if (!key || !subtle) return null
    try {
      const plain = await subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(envelope.iv) as unknown as BufferSource },
        key,
        base64ToBytes(envelope.data) as unknown as BufferSource
      )
      return new TextDecoder().decode(plain)
    } catch {
      return null
    }
  }

  const slotKey = (slot: string): string => `${namespace}:token:${slot}`

  return {
    async load(slot) {
      if (!slot) return null
      const key = slotKey(slot)
      const cached = memory.get(key)
      if (cached !== undefined) return cached
      let stored: unknown
      try {
        stored = await store.get(key)
      } catch {
        return null
      }
      if (typeof stored === 'string') {
        // 旧版本明文条目：读出来后立刻改成密文，并尽量不再保留明文。
        const encrypted = await encrypt(stored)
        if (encrypted) {
          try {
            await store.set(key, encrypted)
            persistence = 'encrypted'
          } catch {
            persistence = 'memory'
          }
          memory.set(key, stored)
        } else {
          memory.set(key, stored)
          persistence = 'memory'
        }
        return stored
      }
      if (!isEnvelope(stored)) return null
      const token = await decrypt(stored)
      if (token === null) {
        try {
          await store.delete(key)
        } catch {
          // 解不开就丢弃，避免每次启动都失败
        }
        return null
      }
      memory.set(key, token)
      persistence = 'encrypted'
      return token
    },

    async save(slot, token) {
      if (!slot) return 'memory'
      const key = slotKey(slot)
      memory.set(key, token)
      const encrypted = await encrypt(token)
      if (!encrypted) {
        persistence = 'memory'
        return 'memory'
      }
      try {
        await store.set(key, encrypted)
        persistence = 'encrypted'
        return 'encrypted'
      } catch {
        persistence = 'memory'
        return 'memory'
      }
    },

    async clear(slot) {
      if (!slot) return
      const key = slotKey(slot)
      memory.delete(key)
      try {
        await store.delete(key)
      } catch {
        // 删除失败不阻塞流程
      }
    },

    persistence() {
      return persistence
    }
  }
}
