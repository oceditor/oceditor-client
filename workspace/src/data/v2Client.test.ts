import { beforeEach, describe, expect, it } from 'vitest'
import { protocolV2 } from '@oceditor/core'
import { RepositoryError } from './repository'
import { createRpcClient } from './wsClient'
import { toV2WsUrl } from './v2Client'

const {
  FrameType,
  WS_SUBPROTOCOL_V2,
  decodeCbor,
  decodeFrame,
  encodeCbor,
  encodeCborStrings,
  encodeFrame
} = protocolV2

type Frame = Parameters<typeof encodeFrame>[0]

interface UploadState {
  chunks: Uint8Array[]
  streamId: number
}

class FakeV2Socket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: FakeV2Socket[] = []

  readyState = FakeV2Socket.CONNECTING
  binaryType: BinaryType = 'blob'
  bufferedAmount = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  readonly uploads = new Map<number, UploadState>()
  epoch = 7

  constructor(
    readonly url: string,
    readonly protocols?: string[]
  ) {
    FakeV2Socket.instances.push(this)
    queueMicrotask(() => {
      if (this.readyState !== FakeV2Socket.CONNECTING) return
      this.readyState = FakeV2Socket.OPEN
      this.onopen?.({})
    })
  }

  send(data: string | ArrayBuffer | Uint8Array): void {
    if (this.readyState !== FakeV2Socket.OPEN) throw new Error('socket not open')
    if (typeof data === 'string') throw new Error('v2 不接受文本帧')
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    this.handle(decodeFrame(bytes))
  }

  close(code = 1000): void {
    if (this.readyState === FakeV2Socket.CLOSED) return
    this.readyState = FakeV2Socket.CLOSED
    queueMicrotask(() => this.onclose?.({ code }))
  }

  private reply(frame: Omit<Frame, 'connEpoch'>): void {
    const bytes = encodeFrame({ ...frame, connEpoch: this.epoch } as Frame)
    const copy = bytes.slice()
    queueMicrotask(() => this.onmessage?.({ data: copy.buffer }))
  }

  private handle(frame: Frame): void {
    if (frame.type === FrameType.HELLO) {
      const hello = decodeCbor(frame.payload ?? new Uint8Array()) as Record<string, unknown>
      this.reply({
        type: FrameType.HELLO_ACK,
        payload: encodeCborStrings({
          version: 2,
          encoding: 0,
          compAlg: 0,
          compThreshold: 1024,
          compMinRatio: 115,
          schemaHash: hello.schemaHash,
          server: {
            version: '0.3.0',
            apiVersion: 2,
            dataDir: '/data',
            uptime: 5,
            formats: ['oce', 'json', 'md', 'html'],
            maxAssetBytes: 26214400,
            wsPath: '/ws/v2'
          },
          modOps: [],
          caps: 1,
          auth: {
            mode: 'pbkdf2-sha256',
            salt: Buffer.from(new Uint8Array(16).fill(7)).toString('base64'),
            iterations: 10000,
            digest: 'sha256',
            required: true,
            methods: ['password', 'apikey', 'session', 'invite', 'bootstrap']
          }
        })
      })
      return
    }

    if (frame.type === FrameType.PING) {
      this.reply({ type: FrameType.PONG, corrId: frame.reqId, payload: frame.payload })
      return
    }

    if (frame.type === FrameType.STREAM) {
      const upload = this.uploads.get(frame.reqId ?? 0)
      if (!upload || frame.streamId !== upload.streamId) return
      upload.chunks.push(frame.payload ?? new Uint8Array(0))
      if (frame.flags?.more) return
      const total = upload.chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
      this.uploads.delete(frame.reqId ?? 0)
      this.reply({
        type: FrameType.RES,
        reqId: frame.reqId,
        payload: encodeCborStrings({
          id: 'asset_1',
          projectId: 'p1',
          name: 'big.png',
          mime: 'image/png',
          size: total,
          sha256: 'f'.repeat(64),
          createdAt: '2026-01-01T00:00:00.000Z'
        })
      })
      return
    }

    if (frame.type !== FrameType.REQ) return

    const opId = frame.opId ?? 0
    if (opId === 33) {
      const body = decodeCbor(frame.payload ?? new Uint8Array()) as Record<string, unknown>
      if (typeof body.authProof !== 'string') {
        this.reply({
          type: FrameType.RES,
          reqId: frame.reqId,
          payload: encodeCborStrings({
            ok: true,
            step: 'challenge',
            userSalt: Buffer.from(new Uint8Array(16).fill(3)).toString('base64'),
            passwordIterations: 10000,
            iterations: 10000
          })
        })
        return
      }
      this.reply({
        type: FrameType.RES,
        reqId: frame.reqId,
        payload: encodeCborStrings({
          ok: true,
          userId: 'usr_1',
          username: 'alice',
          role: 'server_admin',
          permissions: ['server.status.read'],
          sessionToken: 'ocp_tok_abc0123456789abcdef',
          sessionExpiresAt: '2099-01-01T00:00:00.000Z'
        })
      })
      return
    }
    if (opId === 35) {
      this.reply({
        type: FrameType.RES,
        reqId: frame.reqId,
        payload: encodeCborStrings({
          userId: 'usr_1',
          username: 'alice',
          displayName: 'Alice',
          role: 'server_admin',
          permissions: ['server.status.read'],
          expiresAt: '2099-01-01T00:00:00.000Z'
        })
      })
      return
    }
    if (opId === 1) {
      this.reply({
        type: FrameType.RES,
        reqId: frame.reqId,
        payload: encodeCborStrings([{ id: 'p1' }, { id: 'p2' }])
      })
      return
    }
    if (opId === 9) {
      this.reply({
        type: FrameType.RES,
        reqId: frame.reqId,
        payload: encodeCborStrings({ marker: decodeCbor(frame.payload ?? new Uint8Array()) })
      })
      return
    }
    if (opId === 29) {
      const bytes = new TextEncoder().encode('hello export')
      this.reply({
        type: FrameType.RES,
        reqId: frame.reqId,
        payload: encodeCborStrings({
          streamMeta: { mime: 'text/plain', filename: 'demo.txt', size: bytes.byteLength }
        })
      })
      this.reply({
        type: FrameType.STREAM,
        reqId: frame.reqId,
        streamId: 3,
        seq: 0,
        payload: bytes,
        flags: { more: false }
      })
      return
    }
    if (opId === 26) {
      const streamId = 9
      this.uploads.set(frame.reqId ?? 0, { chunks: [], streamId })
      this.reply({
        type: FrameType.RES,
        reqId: frame.reqId,
        payload: encodeCborStrings({ uploadReady: true, streamId, maxBytes: 262144 })
      })
      return
    }

    this.reply({
      type: FrameType.RES,
      reqId: frame.reqId,
      statusCode: 22,
      flags: { hasStatus: true },
      payload: encodeCborStrings({
        code: 'revision_conflict',
        message: '版本冲突：数据已被其他窗口修改',
        details: { currentRevision: 7 }
      })
    })
  }
}

function client() {
  return createRpcClient({
    baseUrl: 'https://example.com:4318',
    auth: { method: 'password', username: 'alice', secret: 'secret-pass' },
    protocol: 'v2',
    WebSocketImpl: FakeV2Socket as unknown as typeof WebSocket
  })
}

beforeEach(() => {
  FakeV2Socket.instances = []
})

describe('toV2WsUrl', () => {
  it('使用 /ws/v2', () => {
    expect(toV2WsUrl('http://127.0.0.1:4318')).toBe('ws://127.0.0.1:4318/ws/v2')
    expect(toV2WsUrl('https://example.com')).toBe('wss://example.com/ws/v2')
  })
})

describe('rpc v2 client', () => {
  it('握手使用 oceditor-v2 并回填协议信息', async () => {
    const rpc = client()
    const hello = await rpc.connect()
    expect(hello).toMatchObject({
      url: 'https://example.com:4318',
      version: '0.3.0',
      apiVersion: 2,
      protocol: 'v2'
    })
    expect(hello.identity).toEqual({
      userId: 'usr_1',
      username: 'alice',
      displayName: 'Alice',
      role: 'server_admin',
      permissions: ['server.status.read']
    })
    expect(FakeV2Socket.instances[0]?.protocols).toEqual([WS_SUBPROTOCOL_V2])

    const [a, b] = await Promise.all([
      rpc.call<Array<{ id: string }>>('projects.list', {}),
      rpc.call<{ marker: unknown }>('history.list', { id: 'p1' })
    ])
    expect(a.map((item) => item.id)).toEqual(['p1', 'p2'])
    expect(b.marker).toEqual({ id: 'p1' })
    rpc.close()
  })

  it('错误响应按 statusCode 映射为 RepositoryError', async () => {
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

  it('下载拼装 STREAM 分片', async () => {
    const rpc = client()
    await rpc.connect()
    const file = await rpc.download('export.download', { projectId: 'p1', format: 'json' })
    expect(file.filename).toBe('demo.txt')
    expect(file.mime).toBe('text/plain')
    expect(await file.blob.text()).toBe('hello export')
    rpc.close()
  })

  it('上传两阶段：先 uploadReady，再流式分片并拿到结果', async () => {
    const rpc = client()
    await rpc.connect()
    const bytes = new Uint8Array(600 * 1024)
    bytes.fill(7)
    const result = await rpc.upload<{ size: number; name: string }>(
      'assets.upload',
      { projectId: 'p1', name: 'big.png', mime: 'image/png' },
      bytes
    )
    expect(result.size).toBe(bytes.byteLength)
    expect(result.name).toBe('big.png')
    rpc.close()
  })
})
