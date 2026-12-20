import { beforeEach, describe, expect, it } from 'vitest'
import { decodeChunkFrame, encodeChunkFrame } from '@oceditor/core'
import { RepositoryError } from './repository'
import { createRpcClient, toWsUrl } from './wsClient'

interface UploadState {
  op: string
  payload: Record<string, unknown>
  chunks: Uint8Array[]
}

class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: FakeWebSocket[] = []

  readyState = FakeWebSocket.CONNECTING
  binaryType: BinaryType = 'blob'
  bufferedAmount = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  readonly uploads = new Map<string, UploadState>()

  constructor(
    readonly url: string,
    readonly protocols?: string[]
  ) {
    FakeWebSocket.instances.push(this)
    queueMicrotask(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return
      this.readyState = FakeWebSocket.OPEN
      this.onopen?.({})
    })
  }

  send(data: string | Uint8Array): void {
    if (this.readyState !== FakeWebSocket.OPEN) throw new Error('socket not open')
    if (typeof data === 'string') {
      this.handleText(JSON.parse(data) as Record<string, unknown>)
      return
    }
    this.handleBinary(data)
  }

  close(code = 1000): void {
    if (this.readyState === FakeWebSocket.CLOSED) return
    this.readyState = FakeWebSocket.CLOSED
    queueMicrotask(() => this.onclose?.({ code }))
  }

  serverClose(code = 1006): void {
    if (this.readyState === FakeWebSocket.CLOSED) return
    this.readyState = FakeWebSocket.CLOSED
    queueMicrotask(() => this.onclose?.({ code }))
  }

  private reply(frame: unknown): void {
    const text = JSON.stringify(frame)
    queueMicrotask(() => this.onmessage?.({ data: text }))
  }

  private replyBinary(bytes: Uint8Array): void {
    const copy = bytes.slice()
    queueMicrotask(() => this.onmessage?.({ data: copy.buffer }))
  }

  private handleText(frame: Record<string, unknown>): void {
    const type = frame.type
    const id = typeof frame.id === 'string' ? frame.id : ''

    if (type === 'hello') {
      this.reply({
        v: 1,
        type: 'hello-ack',
        server: {
          status: 'ok',
          version: '0.2.0',
          apiVersion: 1,
          dataDir: '/data',
          uptime: 3,
          formats: ['oce', 'json', 'md', 'html'],
          maxAssetBytes: 26214400,
          wsPath: '/ws/v1'
        }
      })
      return
    }

    if (type === 'ping') {
      this.reply({ v: 1, type: 'pong', t: frame.t })
      return
    }

    if (type === 'req') {
      const op = String(frame.op)
      if (op === 'projects.list') {
        this.reply({ v: 1, type: 'res', id, ok: true, payload: [{ id: 'p1' }, { id: 'p2' }] })
        return
      }
      if (op === 'history.list') {
        this.reply({
          v: 1,
          type: 'res',
          id,
          ok: true,
          payload: { op, marker: frame.payload }
        })
        return
      }
      if (op === 'export.download') {
        const bytes = new TextEncoder().encode('hello export')
        this.reply({
          v: 1,
          type: 'stream-begin',
          id,
          meta: { mime: 'text/plain', filename: 'demo.txt', size: bytes.byteLength }
        })
        this.replyBinary(encodeChunkFrame({ id, seq: 0 }, bytes))
        this.reply({ v: 1, type: 'stream-end', id, ok: true })
        return
      }
      this.reply({
        v: 1,
        type: 'res',
        id,
        ok: false,
        error: {
          code: 'revision_conflict',
          message: '版本冲突：数据已被其他窗口修改',
          details: { currentRevision: 7 }
        }
      })
      return
    }

    if (type === 'upload-begin') {
      this.uploads.set(id, {
        op: String(frame.op),
        payload: frame.payload as Record<string, unknown>,
        chunks: []
      })
      this.reply({ v: 1, type: 'upload-ready', id })
      return
    }

    if (type === 'upload-end') {
      const upload = this.uploads.get(id)
      const total = upload ? upload.chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0) : 0
      this.reply({
        v: 1,
        type: 'res',
        id,
        ok: true,
        payload: { size: total, declared: frame.size, sha256: frame.sha256, op: upload?.op }
      })
    }
  }

  private handleBinary(bytes: Uint8Array): void {
    const decoded = decodeChunkFrame(bytes)
    if (!decoded) return
    this.uploads.get(decoded.header.id)?.chunks.push(decoded.payload)
  }
}

function client() {
  return createRpcClient({
    baseUrl: 'https://example.com:4318',
    auth: { method: 'password', username: '', secret: '' },
    protocol: 'v1',
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket
  })
}

beforeEach(() => {
  FakeWebSocket.instances = []
})

describe('toWsUrl', () => {
  it('按页面协议派生 ws 地址', () => {
    expect(toWsUrl('http://127.0.0.1:4318')).toBe('ws://127.0.0.1:4318/ws/v1')
    expect(toWsUrl('https://example.com')).toBe('wss://example.com/ws/v1')
    expect(toWsUrl('ws://localhost:9000')).toBe('ws://localhost:9000/ws/v1')
    expect(toWsUrl('wss://localhost:9000')).toBe('wss://localhost:9000/ws/v1')
  })
})

describe('rpc client', () => {
  it('握手后返回服务器信息并按 id 并发配对', async () => {
    const rpc = client()
    const hello = await rpc.connect()
    expect(hello).toMatchObject({
      url: 'https://example.com:4318',
      version: '0.2.0',
      apiVersion: 1
    })

    const [a, b] = await Promise.all([
      rpc.call<Array<{ id: string }>>('projects.list', {}),
      rpc.call<{ marker: unknown }>('history.list', { id: 'p1' })
    ])
    expect(a.map((item) => item.id)).toEqual(['p1', 'p2'])
    expect(b.marker).toEqual({ id: 'p1' })

    const sentHello = FakeWebSocket.instances[0]
    expect(sentHello?.protocols).toEqual(['oceditor-v1'])
    rpc.close()
  })

  it('服务端错误映射为 RepositoryError 并保留细节', async () => {
    const rpc = client()
    await rpc.connect()
    try {
      await rpc.call('commit.create', { id: 'p1', batch: {} })
      throw new Error('应当失败')
    } catch (error) {
      expect(error).toBeInstanceOf(RepositoryError)
      const failure = error as RepositoryError
      expect(failure.code).toBe('revision_conflict')
      expect(failure.details).toEqual({ currentRevision: 7 })
    }
    rpc.close()
  })

  it('下载把分片拼装成 Blob 并使用服务端文件名', async () => {
    const rpc = client()
    await rpc.connect()
    const file = await rpc.download('export.download', { projectId: 'p1', format: 'json' })
    expect(file.filename).toBe('demo.txt')
    expect(file.mime).toBe('text/plain')
    expect(await file.blob.text()).toBe('hello export')
    rpc.close()
  })

  it('上传按分片发送并返回结果', async () => {
    const rpc = client()
    await rpc.connect()
    const bytes = new Uint8Array(600 * 1024)
    bytes.fill(7)
    const result = await rpc.upload<{ size: number; declared: number; sha256: string }>(
      'assets.upload',
      { projectId: 'p1', name: 'big.png', mime: 'image/png' },
      bytes
    )
    expect(result.size).toBe(bytes.byteLength)
    expect(result.declared).toBe(bytes.byteLength)
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/)
    rpc.close()
  })

  it('连接断开时未完成请求全部失败', async () => {
    const rpc = client()
    await rpc.connect()
    const pending = rpc.download('assets.download', { projectId: 'p1', assetId: 'a1' })
    const socket = FakeWebSocket.instances[0]
    socket?.serverClose(1006)
    await expect(pending).rejects.toMatchObject({ code: 'network_error' })
    rpc.close()
  })
})
