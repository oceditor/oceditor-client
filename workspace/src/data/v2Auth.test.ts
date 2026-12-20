import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { protocolV2 } from '@oceditor/core'
import { RepositoryError, type ConnectionStatusDetail } from './repository'
import { createV2RpcClient } from './v2Client'
import type { RpcClient } from './wsClient'
import type { ConnectionAuth } from './connectionAuth'

const {
  FrameType,
  WS_SUBPROTOCOL_V2,
  decodeCbor,
  decodeFrame,
  encodeCbor,
  encodeFrame
} = protocolV2

type Frame = Parameters<typeof encodeFrame>[0]

const USER = 'alice'
const PASSWORD = 'correct-horse'
const USER_SALT = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
const SALT = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 11, 12, 13, 14, 15, 16])
const PASSWORD_ITERATIONS = 10000
const ITERATIONS = 10000
const SESSION_TOKEN = 'ocp_tok_abc0123456789abcdef'

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

async function pbkdf2(secret: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, [
    'deriveBits'
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256
  )
  return Buffer.from(new Uint8Array(bits)).toString('hex')
}

type ServerMode = 'loopback' | 'challenge'

interface AuthCall {
  method: string
  proof?: string
}

class AuthSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 3
  static instances: AuthSocket[] = []
  static mode: ServerMode = 'challenge'
  static calls: AuthCall[] = []

  readyState = AuthSocket.CONNECTING
  binaryType: BinaryType = 'blob'
  bufferedAmount = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null

  constructor(
    readonly url: string,
    readonly protocols?: string[]
  ) {
    AuthSocket.instances.push(this)
    queueMicrotask(() => {
      if (this.readyState !== AuthSocket.CONNECTING) return
      this.readyState = AuthSocket.OPEN
      this.onopen?.({})
    })
  }

  send(data: string | ArrayBuffer | Uint8Array): void {
    if (typeof data === 'string') throw new Error('v2 不接受文本帧')
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    void this.handle(decodeFrame(bytes))
  }

  close(code = 1000): void {
    if (this.readyState === AuthSocket.CLOSED) return
    this.readyState = AuthSocket.CLOSED
    queueMicrotask(() => this.onclose?.({ code }))
  }

  drop(code: number): void {
    this.close(code)
  }

  bye(closeCode: number, message: string): void {
    this.reply({ type: FrameType.BYE, payload: encodeCbor({ code: 'bye', message, closeCode }) })
    this.close(1008)
  }

  private reply(frame: Omit<Frame, 'connEpoch'>): void {
    const bytes = encodeFrame({ ...frame, connEpoch: 1 } as Frame)
    const copy = bytes.slice()
    queueMicrotask(() => this.onmessage?.({ data: copy.buffer }))
  }

  private ack(required: boolean): void {
    this.reply({
      type: FrameType.HELLO_ACK,
      payload: encodeCbor({
        version: 2,
        encoding: 0,
        compAlg: 0,
        compThreshold: 1024,
        compMinRatio: 115,
        schemaHash: '3',
        server: { version: '0.3.0', dataDir: '/data', uptime: 1, wsPath: '/ws/v2' },
        modOps: [],
        caps: 1,
        auth: required
          ? {
              mode: 'pbkdf2-sha256',
              salt: base64(SALT),
              iterations: ITERATIONS,
              digest: 'sha256',
              required: true,
              methods: ['password', 'apikey', 'session', 'invite', 'bootstrap']
            }
          : { required: false }
      })
    })
  }

  private session(): void {
    this.reply({
      type: FrameType.RES,
      reqId: this.currentReqId,
      payload: encodeCbor({
        ok: true,
        username: USER,
        role: 'member',
        sessionToken: SESSION_TOKEN,
        sessionExpiresAt: '2099-01-01T00:00:00.000Z'
      })
    })
  }

  private currentReqId = 0

  private async handle(frame: Frame): Promise<void> {
    if (frame.type === FrameType.HELLO) {
      this.ack(AuthSocket.mode === 'challenge')
      return
    }
    if (frame.type === FrameType.PING) {
      this.reply({ type: FrameType.PONG, corrId: frame.reqId, payload: frame.payload })
      return
    }
    if (frame.type !== FrameType.REQ) return

    const body = decodeCbor(frame.payload ?? new Uint8Array()) as Record<string, unknown>
    this.currentReqId = frame.reqId ?? 0

    if (frame.opId === 35) {
      // auth.whoami：返回身份与权限
      this.reply({
        type: FrameType.RES,
        reqId: this.currentReqId,
        payload: encodeCbor({
          userId: 'usr_1',
          username: USER,
          displayName: 'Alice',
          role: 'server_admin',
          permissions: ['server.users.read'],
          expiresAt: '2099-01-01T00:00:00.000Z'
        })
      })
      return
    }
    if (frame.opId === 36) {
      // auth.bootstrap：引导码
      AuthSocket.calls.push({ method: 'bootstrap' })
      this.session()
      return
    }
    if (frame.opId !== 33) return

    const method = typeof body.authMethod === 'string' ? body.authMethod : ''
    AuthSocket.calls.push({
      method,
      ...(typeof body.authProof === 'string' ? { proof: body.authProof } : {})
    })

    if (method === 'password') {
      if (typeof body.authProof !== 'string') {
        this.reply({
          type: FrameType.RES,
          reqId: this.currentReqId,
          payload: encodeCbor({
            ok: true,
            step: 'challenge',
            userSalt: base64(USER_SALT),
            passwordIterations: PASSWORD_ITERATIONS
          })
        })
        return
      }
      const digest = await pbkdf2(PASSWORD, USER_SALT, PASSWORD_ITERATIONS)
      const expected = await pbkdf2(digest, SALT, ITERATIONS)
      if (body.authProof !== expected || body.authUser !== USER) {
        this.bye(4401, '用户名或密码不正确')
        return
      }
      this.session()
      return
    }

    if (method === 'invite' || method === 'apikey' || method === 'session') {
      if (method === 'session' && body.sessionToken !== SESSION_TOKEN) {
        this.reply({
          type: FrameType.RES,
          reqId: this.currentReqId,
          statusCode: 27,
          flags: { hasStatus: true },
          payload: encodeCbor({ code: 'session_expired', message: '会话已过期' })
        })
        return
      }
      this.session()
      return
    }

    this.bye(4401, '不支持的登录方式')
  }
}

function client(baseUrl: string, auth: ConnectionAuth): RpcClient {
  return createV2RpcClient({
    baseUrl,
    auth,
    protocol: 'v2',
    WebSocketImpl: AuthSocket as unknown as typeof WebSocket
  })
}

const SECURE = 'https://example.com:4318'
const PLAINTEXT_REMOTE = 'ws://192.168.1.5:4318'
const LOOPBACK = 'ws://127.0.0.1:4318'

const PASSWORD_AUTH: ConnectionAuth = { method: 'password', username: USER, secret: PASSWORD }

beforeEach(() => {
  AuthSocket.instances = []
  AuthSocket.instances.length = 0
  AuthSocket.calls = []
  AuthSocket.mode = 'challenge'
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('network down')))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('v2 账号登录', () => {
  it('密码走两段式挑战，密码本身不上线路', async () => {
    const rpc = client(SECURE, PASSWORD_AUTH)
    await rpc.connect()
    const calls = AuthSocket.calls
    expect(calls).toHaveLength(2)
    expect(calls[0]?.method).toBe('password')
    expect(calls[0]?.proof).toBeUndefined()
    expect(calls[1]?.proof).toMatch(/^[0-9a-f]{64}$/)
    expect(calls[1]?.proof).not.toContain(PASSWORD)
    rpc.close()
  })

  it('密码错误时报 unauthorized 且带 4401', async () => {
    const rpc = client(SECURE, { ...PASSWORD_AUTH, secret: 'wrong-password' })
    const error = (await rpc.connect().catch((reason: unknown) => reason)) as RepositoryError
    expect(error).toBeInstanceOf(RepositoryError)
    expect(error.code).toBe('unauthorized')
    expect(error.details).toMatchObject({ closeCode: 4401 })
    rpc.close()
  })

  it('邀请码登录只发一次请求', async () => {
    const rpc = client(SECURE, { method: 'invite', username: 'bob', secret: 'oci_inv_abcdef1234567890' })
    await rpc.connect()
    expect(AuthSocket.calls).toHaveLength(1)
    expect(AuthSocket.calls[0]?.method).toBe('invite')
    rpc.close()
  })

  it('登录后取回身份与权限', async () => {
    const rpc = client(SECURE, PASSWORD_AUTH)
    const info = await rpc.connect()
    expect(info.identity).toEqual({
      userId: 'usr_1',
      username: USER,
      displayName: 'Alice',
      role: 'server_admin',
      permissions: ['server.users.read']
    })
    rpc.close()
  })

  it('旧服务端返回 required=false 时只完成握手，不发登录请求', async () => {
    AuthSocket.mode = 'loopback'
    const rpc = client(LOOPBACK, { method: 'password', username: '', secret: '' })
    const info = await rpc.connect()
    expect(AuthSocket.calls).toHaveLength(0)
    expect(info.identity).toBeUndefined()
    rpc.close()
  })

  it('断线重连优先用会话令牌续期', async () => {
    vi.useFakeTimers()
    const rpc = client(SECURE, PASSWORD_AUTH)
    const events: Array<{ state: string; detail: ConnectionStatusDetail }> = []
    rpc.onStateChange((state, detail) => events.push({ state, detail }))
    await rpc.connect()
    expect(AuthSocket.calls).toHaveLength(2)

    AuthSocket.instances[0]!.drop(1006)
    await Promise.resolve()
    const reconnecting = events.find((event) => event.state === 'reconnecting')
    expect(reconnecting?.detail.attempt).toBe(1)
    vi.advanceTimersByTime(reconnecting?.detail.delayMs ?? 0)
    await Promise.resolve()
    await Promise.resolve()
    // 第二次连接只用 session，不再跑密码两段
    expect(AuthSocket.calls.at(-1)?.method).toBe('session')
    rpc.close()
  })

  it('明文远端拒绝发送登录凭据', async () => {
    const rpc = client(PLAINTEXT_REMOTE, PASSWORD_AUTH)
    await expect(rpc.connect()).rejects.toMatchObject({ code: 'auth_requires_tls' })
    expect(AuthSocket.calls).toHaveLength(0)
    rpc.close()
  })
})

describe('v2 重连策略', () => {
  const events: Array<{ state: string; detail: ConnectionStatusDetail }> = []

  function watch(rpc: RpcClient): void {
    events.length = 0
    rpc.onStateChange((state, detail) => events.push({ state, detail }))
  }

  it('网络断开走指数退避重连，并给出次数与等待时间', async () => {
    vi.useFakeTimers()
    const rpc = client(SECURE, PASSWORD_AUTH)
    watch(rpc)
    await rpc.connect()
    AuthSocket.instances[0]!.drop(1006)
    await Promise.resolve()

    const reconnecting = events.find((event) => event.state === 'reconnecting')
    expect(reconnecting?.detail.attempt).toBe(1)
    expect(reconnecting?.detail.delayMs).toBeGreaterThan(0)
    expect(reconnecting?.detail.maxAttempts).toBe(6)

    vi.advanceTimersByTime(reconnecting?.detail.delayMs ?? 0)
    await Promise.resolve()
    expect(AuthSocket.instances.length).toBeGreaterThan(1)
    rpc.close()
  })

  it('4401 不重连，直接给出终止状态', async () => {
    vi.useFakeTimers()
    const rpc = client(SECURE, PASSWORD_AUTH)
    watch(rpc)
    await rpc.connect()
    AuthSocket.instances[0]!.bye(4401, '会话被吊销')
    await Promise.resolve()
    await Promise.resolve()

    const gaveUp = events.find((event) => event.detail.gaveUp)
    expect(gaveUp?.state).toBe('disconnected')
    expect(gaveUp?.detail.closeCode).toBe(4401)
    expect(events.some((event) => event.state === 'reconnecting')).toBe(false)
    rpc.close()
  })

  it('服务端重启（4409）可重连', async () => {
    vi.useFakeTimers()
    const rpc = client(SECURE, PASSWORD_AUTH)
    watch(rpc)
    await rpc.connect()
    AuthSocket.instances[0]!.bye(4409, 'bye')
    await Promise.resolve()
    await Promise.resolve()

    expect(events.find((event) => event.state === 'reconnecting')?.detail.attempt).toBe(1)
    rpc.close()
  })
})
