import {
  CHUNK_SIZE,
  WS_PATH,
  WS_SUBPROTOCOL,
  decodeChunkFrame,
  encodeChunkFrame,
  type BinaryOpName,
  type OpName,
  type RpcError,
  type ServerFrame,
  type ServerHello,
  type StreamMeta,
  type UploadOpName
} from '@oceditor/core'
import { RepositoryError, type ConnectionState, type ConnectionStatusDetail, type ServerInfo } from './repository'
import { parseEndpoint, toSocketUrl } from './endpoint'
import { createV2RpcClient } from './v2Client'
import { CLOSE_CODE_MESSAGES, codeFromCloseCode } from './connectionIssue'
import { inspectChannel } from './transportSecurity'
import { normalizeAuth, isAuthReady, type ConnectionAuth } from './connectionAuth'
import { backoffDelay, decideRetry, DEFAULT_BACKOFF } from './reconnect'

const HANDSHAKE_TIMEOUT = 10_000
const REQUEST_TIMEOUT = 30_000
const BINARY_TIMEOUT = 10 * 60_000
const HEARTBEAT_INTERVAL = 20_000
const BACKPRESSURE_BYTES = 4 * 1024 * 1024
const MAX_RECONNECT_ATTEMPTS = DEFAULT_BACKOFF.maxAttempts

export type WireProtocol = 'auto' | 'v1' | 'v2'

export interface RpcClientOptions {
  baseUrl: string
  /** 登录凭据：用户名+密码 / 用户名+API 密钥 / 旧共享令牌。 */
  auth: ConnectionAuth
  /** 默认 auto：先尝试 v2，失败后回退 v1（v1 保留到 M6）。 */
  protocol?: WireProtocol
  /** 测试可注入替代实现。 */
  WebSocketImpl?: typeof WebSocket
}

export interface DownloadedFile {
  blob: Blob
  filename: string
  mime: string
}

export interface RpcClient {
  readonly info: ServerInfo | null
  connect(): Promise<ServerInfo>
  call<T = unknown>(op: OpName, payload?: unknown): Promise<T>
  upload<T = unknown>(
    op: UploadOpName,
    payload: Record<string, unknown>,
    bytes: Uint8Array
  ): Promise<T>
  download(op: BinaryOpName, payload?: unknown): Promise<DownloadedFile>
  onStateChange(
    listener: (state: ConnectionState, detail: ConnectionStatusDetail) => void
  ): () => void
  /** 立即重连一次（跳过退避等待）。 */
  reconnect?(): Promise<ServerInfo>
  close(): void
}

interface PendingEntry {
  resolve(value: unknown): void
  reject(error: unknown): void
  timer: number
  onUploadReady?: () => void
  stream?: { meta: StreamMeta | null; chunks: Uint8Array[] }
}

/** 把裸主机、host:port、http(s)/ws(s) 地址规范化为 WebSocket 入口。 */
export function toWsUrl(input: string): string {
  return toSocketUrl(parseEndpoint(input), WS_PATH)
}

function toRepositoryError(error: RpcError): RepositoryError {
  const fallback: Record<string, string> = {
    revision_conflict: '版本冲突：数据已被其他窗口修改',
    asset_in_use: '资产仍被引用，无法删除',
    project_exists: '工程已存在',
    not_found: '目标不存在',
    unauthorized: '连接密钥无效',
    network_error: '连接已断开，请重试'
  }
  return new RepositoryError(
    error.message || fallback[error.code] || error.code,
    error.code,
    undefined,
    error.details
  )
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function concatChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

export function createV1RpcClient(options: RpcClientOptions): RpcClient {
  const wsUrl = toWsUrl(options.baseUrl)
  // v1 是旧协议且没有账号体系：服务端已移除回环免鉴权，v1 无法再完成登录，请升级服务端使用 v2
  const auth = normalizeAuth(options.auth)
  const Impl = options.WebSocketImpl ?? WebSocket
  const channel = inspectChannel(options.baseUrl)

  let socket: WebSocket | null = null
  let info: ServerInfo | null = null
  let connectPromise: Promise<ServerInfo> | null = null
  let closedByUser = false
  let everConnected = false
  let reconnectAttempts = 0
  let reconnectTimer: number | null = null
  let heartbeatTimer: number | null = null
  let counter = 0
  let lastCloseCode: number | undefined
  let lastErrorCode: string | undefined
  let suppressReconnect = false
  const pending = new Map<string, PendingEntry>()
  const listeners = new Set<
    (state: ConnectionState, detail: ConnectionStatusDetail) => void
  >()
  let state: ConnectionState = 'disconnected'

  function detail(patch: Partial<ConnectionStatusDetail> = {}): ConnectionStatusDetail {
    return {
      state,
      attempt: reconnectAttempts,
      maxAttempts: MAX_RECONNECT_ATTEMPTS,
      delayMs: 0,
      nextRetryAt: null,
      retrying: state === 'reconnecting',
      gaveUp: false,
      ...(lastCloseCode !== undefined ? { closeCode: lastCloseCode } : {}),
      ...(lastErrorCode ? { errorCode: lastErrorCode } : {}),
      ...patch
    }
  }

  function setState(next: ConnectionState, patch: Partial<ConnectionStatusDetail> = {}): void {
    const changed = state !== next
    state = next
    if (!changed && Object.keys(patch).length === 0) return
    const snapshot = detail(patch)
    for (const listener of listeners) {
      try {
        listener(state, snapshot)
      } catch {
        // 忽略订阅者异常
      }
    }
  }

  function send(frame: unknown): void {
    if (!socket || socket.readyState !== 1) {
      throw new RepositoryError('连接已断开，请重试', 'network_error')
    }
    socket.send(JSON.stringify(frame))
  }

  function sendBinary(bytes: Uint8Array): void {
    if (!socket || socket.readyState !== 1) {
      throw new RepositoryError('连接已断开，请重试', 'network_error')
    }
    socket.send(bytes)
  }

  function rejectAll(reason: unknown): void {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(reason)
    }
    pending.clear()
  }

  function stopTimers(): void {
    if (heartbeatTimer !== null) clearInterval(heartbeatTimer)
    heartbeatTimer = null
    if (reconnectTimer !== null) clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  function startHeartbeat(): void {
    if (heartbeatTimer !== null) clearInterval(heartbeatTimer)
    heartbeatTimer = setInterval(() => {
      if (!socket || socket.readyState !== 1) return
      try {
        send({ v: 1, type: 'ping', t: Date.now() })
      } catch {
        // 连接关闭由 onclose 处理
      }
    }, HEARTBEAT_INTERVAL) as unknown as number
  }

  function scheduleReconnect(): void {
    if (closedByUser || suppressReconnect) return
    const decision = decideRetry(lastCloseCode, lastErrorCode)
    if (!decision.retry) {
      setState('disconnected', { gaveUp: true, retrying: false, nextRetryAt: null })
      return
    }
    const attempt = reconnectAttempts + 1
    if (attempt > MAX_RECONNECT_ATTEMPTS) {
      setState('disconnected', { gaveUp: true, retrying: false, nextRetryAt: null })
      return
    }
    reconnectAttempts = attempt
    const delay = backoffDelay(attempt)
    setState('reconnecting', {
      attempt,
      delayMs: delay,
      nextRetryAt: Date.now() + delay,
      retrying: true
    })
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      connect().catch(() => {
        if (!closedByUser) scheduleReconnect()
      })
    }, delay) as unknown as number
  }

  function handleClose(): void {
    if (socket) socket = null
    info = null
    if (heartbeatTimer !== null) clearInterval(heartbeatTimer)
    heartbeatTimer = null
    rejectAll(
      new RepositoryError(
        '连接已断开，请重试',
        codeFromCloseCode(lastCloseCode),
        undefined,
        lastCloseCode !== undefined ? { closeCode: lastCloseCode } : undefined
      )
    )
    const wasConnected = everConnected
    setState('disconnected', { retrying: false, nextRetryAt: null })
    if (wasConnected && !closedByUser) scheduleReconnect()
  }

  function handleFrame(frame: ServerFrame): void {
    if (frame.type === 'pong' || frame.type === 'hello-ack') return
    const entry = pending.get(frame.id)
    if (!entry) return

    if (frame.type === 'upload-ready') {
      entry.onUploadReady?.()
      return
    }

    if (frame.type === 'stream-begin') {
      entry.stream = { meta: frame.meta, chunks: [] }
      return
    }

    if (frame.type === 'stream-end') {
      pending.delete(frame.id)
      clearTimeout(entry.timer)
      const stream = entry.stream
      const total = stream ? stream.chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0) : 0
      const bytes = stream ? concatChunks(stream.chunks, total) : new Uint8Array()
      const meta = stream?.meta
      entry.resolve({
        blob: new Blob([bytes as unknown as BlobPart], {
          type: meta?.mime ?? 'application/octet-stream'
        }),
        filename: meta?.filename ?? 'download',
        mime: meta?.mime ?? 'application/octet-stream'
      } satisfies DownloadedFile)
      return
    }

    pending.delete(frame.id)
    clearTimeout(entry.timer)
    if (frame.ok) entry.resolve(frame.payload)
    else entry.reject(toRepositoryError(frame.error))
  }

  function handleBinary(data: ArrayBuffer | Uint8Array): void {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    const decoded = decodeChunkFrame(bytes)
    if (!decoded) return
    pending.get(decoded.header.id)?.stream?.chunks.push(decoded.payload)
  }

  function openSocket(): Promise<ServerInfo> {
    return new Promise<ServerInfo>((resolve, reject) => {
      let settled = false
      let ws: WebSocket
      try {
        ws = new Impl(wsUrl, [WS_SUBPROTOCOL])
      } catch (error) {
        reject(
          new RepositoryError(
            `无法创建连接 ${wsUrl}：${error instanceof Error ? error.message : String(error)}`,
            'network_error'
          )
        )
        return
      }
      socket = ws
      ws.binaryType = 'arraybuffer'

      const finish = (fn: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fn()
      }

      const timer = setTimeout(() => {
        try {
          ws.close()
        } catch {
          // 忽略
        }
        finish(() =>
          reject(new RepositoryError('连接服务器超时，请检查地址与网络', 'network_error'))
        )
      }, HANDSHAKE_TIMEOUT) as unknown as number

      ws.onmessage = (event) => {
        if (typeof event.data === 'string') {
          let frame: ServerFrame | null = null
          try {
            frame = JSON.parse(event.data) as ServerFrame
          } catch {
            return
          }
          if (frame.type === 'hello-ack') {
            const hello = frame.server as ServerHello
            info = { url: options.baseUrl, protocol: 'v1', ...hello }
            everConnected = true
            reconnectAttempts = 0
            lastCloseCode = undefined
            lastErrorCode = undefined
            startHeartbeat()
            setState('connected', { retrying: false, nextRetryAt: null, gaveUp: false })
            finish(() => resolve(info as ServerInfo))
            return
          }
          handleFrame(frame)
          return
        }
        handleBinary(event.data as ArrayBuffer)
      }

      ws.onclose = (event) => {
        lastCloseCode = event.code === 1008 ? undefined : event.code
        lastErrorCode = codeFromCloseCode(lastCloseCode)
        const needsAccountProtocol = lastCloseCode === 4401 && isAuthReady(auth)
        finish(() => {
          if (needsAccountProtocol) {
            reject(
              new RepositoryError(
                '旧版 v1 协议不支持账号登录，请升级服务端或改用共享 Token',
                'auth_unsupported',
                undefined,
                { closeCode: 4401 }
              )
            )
            return
          }
          reject(
            new RepositoryError(
              CLOSE_CODE_MESSAGES[lastCloseCode ?? -1] ??
                `无法连接服务器 ${options.baseUrl}（请确认服务已启动、端口可访问、使用同一协议）`,
              lastErrorCode ?? 'network_error',
              undefined,
              lastCloseCode !== undefined ? { closeCode: lastCloseCode } : undefined
            )
          )
        })
        if (typeof console !== 'undefined' && !closedByUser) {
          console.warn('[oceditor] v1 连接关闭', {
            url: wsUrl,
            closeCode: lastCloseCode,
            code: lastErrorCode
          })
        }
        handleClose()
      }

      ws.onerror = () => {
        // 浏览器随后会触发 onclose，由其统一处理
      }

      ws.onopen = () => {
        try {
          ws.send(
            JSON.stringify({
              v: 1,
              type: 'hello',
              // v1 没有账号体系与挑战应答，不带任何凭据；服务端已移除回环免鉴权，v1 将无法完成登录
              client: { name: 'oceditor-webui', version: '0.2.0' }
            })
          )
        } catch (error) {
          finish(() =>
            reject(
              new RepositoryError(
                error instanceof Error ? error.message : '发送握手失败',
                'network_error'
              )
            )
          )
        }
      }
    })
  }

  function connect(): Promise<ServerInfo> {
    if (socket && socket.readyState === 1 && info) return Promise.resolve(info)
    if (connectPromise) return connectPromise
    closedByUser = false
    connectPromise = openSocket().finally(() => {
      connectPromise = null
    })
    return connectPromise
  }

  /** 立即重连一次（跳过退避等待）。 */
  function reconnectNow(): Promise<ServerInfo> {
    closedByUser = false
    reconnectAttempts = 0
    stopTimers()
    suppressReconnect = true
    const current = socket
    socket = null
    info = null
    if (current) {
      try {
        current.close()
      } catch {
        // 忽略
      }
    }
    connectPromise = null
    const promise = connect()
    promise
      .catch(() => undefined)
      .finally(() => {
        suppressReconnect = false
      })
    return promise
  }

  async function ensureConnected(): Promise<void> {
    if (closedByUser) throw new RepositoryError('连接已关闭', 'network_error')
    if (socket && socket.readyState === 1 && info) return
    await connect()
  }

  function requestEntry<T>(id: string, timeoutMs: number, stream = false): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new RepositoryError('请求超时', 'timeout'))
      }, timeoutMs) as unknown as number
      pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
        ...(stream ? { stream: { meta: null, chunks: [] } } : {})
      })
    })
  }

  async function call<T>(op: OpName, payload?: unknown): Promise<T> {
    await ensureConnected()
    const id = `req_${++counter}`
    const promise = requestEntry<T>(id, REQUEST_TIMEOUT)
    try {
      send({ v: 1, type: 'req', id, op, payload })
    } catch (error) {
      pending.delete(id)
      throw error
    }
    return promise
  }

  async function upload<T>(
    op: UploadOpName,
    payload: Record<string, unknown>,
    bytes: Uint8Array
  ): Promise<T> {
    await ensureConnected()
    const id = `up_${++counter}`
    const sha256 = await sha256Hex(bytes)
    let startSending: () => void = () => undefined
    const ready = new Promise<void>((resolve, reject) => {
      startSending = resolve
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new RepositoryError('上传等待服务端确认超时', 'timeout'))
      }, REQUEST_TIMEOUT) as unknown as number
      pending.set(id, {
        resolve: () => undefined,
        reject,
        timer,
        onUploadReady: () => {
          clearTimeout(timer)
          resolve()
        }
      })
    })

    try {
      send({
        v: 1,
        type: 'upload-begin',
        id,
        op,
        payload: { ...payload, size: bytes.byteLength }
      })
    } catch (error) {
      pending.delete(id)
      throw error
    }

    await ready

    const result = requestEntry<T>(id, BINARY_TIMEOUT)
    for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_SIZE) {
      while (socket && socket.bufferedAmount > BACKPRESSURE_BYTES) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      const end = Math.min(offset + CHUNK_SIZE, bytes.byteLength)
      sendBinary(
        encodeChunkFrame({ id, seq: (offset / CHUNK_SIZE) | 0 }, bytes.subarray(offset, end))
      )
    }
    send({ v: 1, type: 'upload-end', id, size: bytes.byteLength, sha256 })
    return result
  }

  async function download(op: BinaryOpName, payload?: unknown): Promise<DownloadedFile> {
    await ensureConnected()
    const id = `dl_${++counter}`
    const promise = requestEntry<DownloadedFile>(id, BINARY_TIMEOUT, true)
    try {
      send({ v: 1, type: 'req', id, op, payload })
    } catch (error) {
      pending.delete(id)
      throw error
    }
    return promise
  }

  return {
    get info() {
      return info
    },
    connect,
    reconnect: reconnectNow,
    call,
    upload,
    download,
    onStateChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close() {
      closedByUser = true
      suppressReconnect = true
      stopTimers()
      rejectAll(new RepositoryError('连接已关闭', 'network_error'))
      const current = socket
      socket = null
      info = null
      setState('disconnected', { retrying: false, nextRetryAt: null })
      if (current) {
        try {
          current.close()
        } catch {
          // 忽略
        }
      }
    }
  }
}

/**
 * 按 protocol 选择实现；auto 先试 v2，失败后回退 v1。
 * 协商只发生在首次连接，之后重连沿用已选定的实现。
 */
export function createRpcClient(options: RpcClientOptions): RpcClient {
  switch (options.protocol ?? 'auto') {
    case 'v1':
      return createV1RpcClient(options)
    case 'v2':
      return createV2RpcClient(options)
    default:
      return createNegotiatingClient(options)
  }
}

function createNegotiatingClient(options: RpcClientOptions): RpcClient {
  let active: RpcClient | null = null
  let attempting: RpcClient | null = null
  let connectPromise: Promise<ServerInfo> | null = null
  let closing = false
  let unsubscribe: (() => void) | null = null
  const listeners = new Set<
    (state: ConnectionState, detail: ConnectionStatusDetail) => void
  >()

  function bind(client: RpcClient): void {
    unsubscribe?.()
    unsubscribe = client.onStateChange((state, detail) => {
      for (const listener of listeners) {
        try {
          listener(state, detail)
        } catch {
          // 忽略订阅者异常
        }
      }
    })
  }

  /**
   * 只有「服务端可能只提供另一种协议」时才回退 v1：
   * 端口通但 v2 握手被拒、或协议版本不交。未授权、TLS、CSP 等换协议也没用，直接上报。
   */
  function shouldFallbackToV1(error: unknown): boolean {
    if (!(error instanceof RepositoryError)) return false
    if (error.code === 'protocol_version' || error.code === 'subprotocol_missing') return true
    if (error.code !== 'network_error') return false
    const details = error.details as { probe?: string } | undefined
    return details?.probe === 'reachable'
  }

  async function connect(): Promise<ServerInfo> {
    if (active) return active.connect()
    if (connectPromise) return connectPromise
    closing = false

    connectPromise = negotiate().finally(() => {
      connectPromise = null
    })
    return connectPromise
  }

  async function negotiate(): Promise<ServerInfo> {
    const v2 = createV2RpcClient(options)
    attempting = v2
    try {
      const info = await v2.connect()
      if (closing) {
        v2.close()
        throw new RepositoryError('连接已关闭', 'network_error')
      }
      active = v2
      attempting = null
      bind(v2)
      return info
    } catch (error) {
      v2.close()
      if (closing) throw error
      if (!shouldFallbackToV1(error)) throw error
    }

    const v1 = createV1RpcClient(options)
    attempting = v1
    const info = await v1.connect()
    if (closing) {
      v1.close()
      throw new RepositoryError('连接已关闭', 'network_error')
    }
    active = v1
    attempting = null
    bind(v1)
    return info
  }

  async function ensure(): Promise<RpcClient> {
    if (active) return active
    await connect()
    if (!active) throw new RepositoryError('连接未建立', 'network_error')
    return active
  }

  return {
    get info() {
      return active?.info ?? null
    },
    connect,
    async reconnect() {
      const target = active ?? attempting
      if (target?.reconnect) return target.reconnect()
      return connect()
    },
    async call(op, payload) {
      const client = await ensure()
      return client.call(op, payload)
    },
    async upload(op, payload, bytes) {
      const client = await ensure()
      return client.upload(op, payload, bytes)
    },
    async download(op, payload) {
      const client = await ensure()
      return client.download(op, payload)
    },
    onStateChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close() {
      closing = true
      unsubscribe?.()
      unsubscribe = null
      active?.close()
      attempting?.close()
      active = null
      attempting = null
      connectPromise = null
    }
  }
}
