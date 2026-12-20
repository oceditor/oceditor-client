/**
 * 连接失败归因。
 *
 * 目标：任何一次失败都能回答三个问题——失败在哪一环、原始错误码是什么、下一步该做什么。
 * 归因顺序：客户端已知结论（地址/混合内容/CSP）→ 服务端合同码（BYE.closeCode / RepositoryError.code）
 * → 网络探测兜底。探测只用于区分「服务端不可达」与「服务端可达但握手被拒」，不改变原始错误。
 */
import { RepositoryError } from './repository'
import type { ChannelSecurity } from './transportSecurity'

export type ConnectionIssueKind =
  | 'credentials_invalid'
  | 'credentials_required'
  | 'session_expired'
  | 'invite_invalid'
  | 'rate_limited'
  | 'forbidden'
  | 'device_revoked'
  | 'request_invalid'
  | 'auth_requires_tls'
  | 'auth_unsupported'
  | 'forbidden_origin'
  | 'protocol_version'
  | 'subprotocol_missing'
  | 'invalid_endpoint'
  | 'unreachable'
  | 'tls_certificate'
  | 'csp_blocked'
  | 'mixed_content'
  | 'idle_timeout'
  | 'server_shutdown'
  | 'unknown'

export interface ConnectionIssue {
  readonly kind: ConnectionIssueKind
  readonly title: string
  readonly detail: string
  readonly hint: string
  readonly retryable: boolean
  /** 原始错误码，原样保留便于贴日志。 */
  readonly code: string
  /** 服务端合同关闭码（4401/4400/4408/4409…），没有则不填。 */
  readonly closeCode?: number
  /** 服务端给出的原始说明（BYE.message 或错误帧 message）。 */
  readonly serverMessage?: string
  readonly url: string
  readonly at: string
}

interface IssueCopy {
  title: string
  detail: string
  hint: string
  retryable: boolean
}

const COPY: Record<ConnectionIssueKind, IssueCopy> = {
  credentials_invalid: {
    title: '登录失败：用户名或密码不正确',
    detail:
      '服务端拒绝了本次登录（closeCode 4401 / error unauthorized）。用户名不存在、密码或密钥错误，或该凭据已被吊销。',
    hint: '核对用户名与密码 / API 密钥（区分大小写、注意首尾空格）；忘记密码请让管理员重置。同一连接连续失败 5 次会被服务端断开。',
    retryable: false
  },
  credentials_required: {
    title: '登录失败：缺少登录凭据',
    detail: '服务端要求登录，但客户端没有可用的用户名或密钥。',
    hint: '在地址下方选择登录方式，填写用户名与对应的密码、API 密钥（ocp_…）或邀请码；所有地址（含本机回环）都需要账号登录。',
    retryable: false
  },
  session_expired: {
    title: '登录失败：会话已过期',
    detail: '短期会话令牌已过期或被吊销（error session_expired），需要重新登录。',
    hint: '重新输入密码或邀请码即可换发新会话；无人值守的客户端建议改用 API 密钥，避免会话到期中断。',
    retryable: false
  },
  invite_invalid: {
    title: '登录失败：邀请码无效',
    detail: '邀请码不存在、已过期或已经被使用——邀请码一次性有效，用过即失效（error invite_invalid）。',
    hint: '向管理员索取新的邀请码（服务端可用 --new-invite 签发），或改用用户名 + API 密钥登录。',
    retryable: false
  },
  rate_limited: {
    title: '登录失败：尝试过于频繁',
    detail: '同一连接连续 5 次登录失败，服务端主动关闭了连接（error rate_limited / closeCode 4401）。',
    hint: '稍等片刻再试，并先核对凭据；若忘记密码，请让管理员重置后再登录。',
    retryable: false
  },
  forbidden: {
    title: '登录失败：当前操作不被允许',
    detail:
      '服务端拒绝了这次操作（error forbidden / role_invalid）：权限不足，或引导码被用在了非回环连接上。',
    hint: '引导码只能在本机 127.0.0.1 连接上使用；远程入场请改用邀请码，或请管理员调整账号角色。',
    retryable: false
  },
  device_revoked: {
    title: '登录失败：设备已被吊销',
    detail: '该设备令牌已被管理员吊销（error device_revoked），不能继续使用。',
    hint: '重新用密码或新的邀请码登录，以签发新的设备令牌。',
    retryable: false
  },
  request_invalid: {
    title: '登录失败：登录参数不合法',
    detail: '服务端认为登录表单内容不合法（error invalid_request），例如用户名过短。',
    hint: '用户名至少 2 个字符；按提示修正表单后重试。',
    retryable: false
  },
  auth_requires_tls: {
    title: '登录失败：明文连接不允许发送凭据',
    detail:
      '当前是 ws:// 明文连接，目标又不是本机回环地址。为了避免账号与密钥在网络上被旁听，客户端不会在这种通道上登录。',
    hint: '改用 wss://（服务端配置 TLS 或放在 TLS 反代后）；或先用 SSH / VPN 把端口转发到本机，再连 127.0.0.1。',
    retryable: false
  },
  auth_unsupported: {
    title: '登录失败：当前环境不支持口令派生',
    detail: '页面不在安全上下文（https 或 localhost），浏览器不提供 WebCrypto，无法用服务端下发的盐派生证明。',
    hint: '通过 https 或 http://localhost 打开工作台；桌面客户端不受此限制。',
    retryable: false
  },
  forbidden_origin: {
    title: '登录失败：页面来源被拒绝',
    detail: '服务端以 4403 forbidden_origin 拒绝了该页面的来源。',
    hint: '在服务端用 --allow-origin 加上当前页面来源，或直接在本机用桌面客户端打开。',
    retryable: false
  },
  protocol_version: {
    title: '登录失败：协议版本不兼容',
    detail: '双方的协议主版本没有交集，服务端以 4400 拒绝握手（也可能是帧格式非法）。',
    hint: '把客户端与服务端升级到同一版本；客户端会先试 v2，被拒后才回退 v1。',
    retryable: false
  },
  subprotocol_missing: {
    title: '登录失败：WebSocket 子协议不匹配',
    detail:
      '地址可达，但 WebSocket 握手被拒：缺少 oceditor-v2 子协议，或该路径不是 OCEditor 服务（常见于反向代理未透传 Sec-WebSocket-Protocol）。',
    hint: '确认地址指向 oceditor-server 的 /ws/v2（默认端口 4318）；反向代理需放行 Upgrade 与 Sec-WebSocket-Protocol 头。',
    retryable: false
  },
  invalid_endpoint: {
    title: '服务器地址无效',
    detail: '地址无法解析成可用的 ws / wss 入口。',
    hint: '按「主机:端口」填写，例如 192.168.1.5:4318；不要带空格、多余路径或中文标点。',
    retryable: false
  },
  unreachable: {
    title: '无法连接服务器',
    detail: '连接没有到达服务端：服务未启动、端口不可达，或被防火墙 / 代理拦截。',
    hint: '确认服务已启动（终端会打印监听地址等启动信息），端口未被占用或拦截，设备处于同一网段。',
    retryable: true
  },
  tls_certificate: {
    title: '无法建立 TLS 连接',
    detail: 'wss 握手在 TLS 层失败：证书自签名、域名不匹配、证书过期，或该端口没有提供 TLS。',
    hint: '用浏览器打开 https://主机:端口 查看证书告警；自签名证书需要先在本机受信任，或改走内网明文 + 回环转发。',
    retryable: false
  },
  csp_blocked: {
    title: '连接被页面安全策略拦截',
    detail: '页面 CSP 的 connect-src 不允许连接该地址，浏览器在发起前就拦下了请求。',
    hint: '在托管页面的服务器上把该来源加入 connect-src；GitHub Pages 等静态托管改不了，请改用桌面客户端。',
    retryable: false
  },
  mixed_content: {
    title: '连接被混合内容策略拦截',
    detail: '页面是 https，浏览器不允许它打开 ws:// 明文连接（本机回环除外）。',
    hint: '把服务地址改成 wss://，或让服务端在本机反代后连接 127.0.0.1。',
    retryable: false
  },
  idle_timeout: {
    title: '连接空闲超时',
    detail: '服务端 60 秒没收到任何帧，主动关闭了连接（4408 idle_timeout）。',
    hint: '客户端会自动重连；若反复出现，检查链路是否丢包、代理是否掐断长连接。',
    retryable: true
  },
  server_shutdown: {
    title: '服务端关闭了连接',
    detail: '服务端发来 BYE（4409 server_shutdown），通常是服务重启、停止或主动断开。',
    hint: '客户端会自动重连；本地编辑不受影响，服务恢复后会继续同步。',
    retryable: true
  },
  unknown: {
    title: '连接失败',
    detail: '未能归因的失败，原始信息见下方错误码与服务端说明。',
    hint: '打开浏览器控制台与服务端日志对照时间点排查；反馈时请附上错误码与 closeCode。',
    retryable: true
  }
}

export type ServerProbe = 'reachable' | 'unreachable' | 'unknown'

/** 合同关闭码 → 客户端错误码，两个协议版本共用。 */
export function codeFromCloseCode(closeCode: number | undefined): string {
  switch (closeCode) {
    case 4401:
      return 'unauthorized'
    case 4403:
      return 'forbidden_origin'
    case 4400:
      return 'protocol_version'
    case 4408:
      return 'idle_timeout'
    case 4409:
      return 'server_shutdown'
    default:
      return 'network_error'
  }
}

/** 合同关闭码 → 中文短说明。 */
export const CLOSE_CODE_MESSAGES: Record<number, string> = {
  4401: '登录凭据无效或已过期',
  4403: '服务器拒绝了当前页面来源',
  4400: '协议版本不兼容或帧格式非法',
  4408: '连接空闲超时，服务器已断开',
  4409: '服务器已重启或关闭连接'
}

export interface ClassifyInput {
  error: unknown
  url: string
  /** 客户端是否已准备好可用的登录凭据。 */
  credentialsProvided: boolean
  channel?: ChannelSecurity
  /** 握手失败后的可达性探测结果；不传表示未探测。 */
  probe?: ServerProbe
  /** 近期是否捕获到 CSP 违规。 */
  cspViolation?: boolean
}

const TLS_PATTERN = /(certificate|\bSSL\b|\bTLS\b|self[-\s]?signed|CERT_|ERR_CERT|handshake)/i
const SUBPROTOCOL_PATTERN = /(subprotocol|Sec-WebSocket-Protocol)/i

interface RawFailure {
  code: string
  message: string
  closeCode?: number
  serverMessage?: string
}

function readRawFailure(error: unknown): RawFailure {
  if (error instanceof RepositoryError) {
    const details =
      error.details && typeof error.details === 'object'
        ? (error.details as Record<string, unknown>)
        : null
    const closeCode =
      details && typeof details.closeCode === 'number' ? details.closeCode : undefined
    const serverMessage =
      details && typeof details.serverMessage === 'string' ? details.serverMessage : undefined
    return {
      code: error.code,
      message: error.message,
      ...(closeCode !== undefined ? { closeCode } : {}),
      ...(serverMessage !== undefined ? { serverMessage } : {})
    }
  }
  if (error instanceof Error) return { code: 'unknown', message: error.message }
  return { code: 'unknown', message: String(error) }
}

function kindFromCloseCode(closeCode: number | undefined): ConnectionIssueKind | null {
  switch (closeCode) {
    case 4401:
      return 'credentials_invalid'
    case 4403:
      return 'forbidden_origin'
    case 4400:
      return 'protocol_version'
    case 4408:
      return 'idle_timeout'
    case 4409:
      return 'server_shutdown'
    default:
      return null
  }
}

function kindFromCode(code: string): ConnectionIssueKind | null {
  switch (code) {
    case 'invalid_url':
    case 'unsupported_transport':
      return 'invalid_endpoint'
    case 'unauthorized':
      return 'credentials_invalid'
    case 'credentials_required':
      return 'credentials_required'
    case 'session_expired':
      return 'session_expired'
    case 'invite_invalid':
      return 'invite_invalid'
    case 'rate_limited':
      return 'rate_limited'
    case 'forbidden':
    case 'role_invalid':
      return 'forbidden'
    case 'device_revoked':
      return 'device_revoked'
    case 'invalid_request':
      return 'request_invalid'
    case 'auth_requires_tls':
      return 'auth_requires_tls'
    case 'auth_unsupported':
      return 'auth_unsupported'
    case 'forbidden_origin':
      return 'forbidden_origin'
    case 'protocol_version':
    case 'unsupported_version':
      return 'protocol_version'
    case 'subprotocol_missing':
      return 'subprotocol_missing'
    case 'tls_error':
    case 'tls_certificate':
      return 'tls_certificate'
    case 'csp_blocked':
      return 'csp_blocked'
    case 'mixed_content':
      return 'mixed_content'
    case 'idle_timeout':
      return 'idle_timeout'
    case 'server_shutdown':
      return 'server_shutdown'
    default:
      return null
  }
}

/** 把任意连接错误归一成可展示的连接问题。 */
export function classifyConnectionIssue(input: ClassifyInput): ConnectionIssue {
  const raw = readRawFailure(input.error)
  let kind: ConnectionIssueKind | null = kindFromCode(raw.code) ?? kindFromCloseCode(raw.closeCode)

  if (!kind) {
    if (input.cspViolation) kind = 'csp_blocked'
    else if (input.channel?.blocked === 'mixed_content') kind = 'mixed_content'
    else if (SUBPROTOCOL_PATTERN.test(raw.message)) kind = 'subprotocol_missing'
    else if (TLS_PATTERN.test(raw.message)) kind = 'tls_certificate'
    else if (input.probe === 'reachable') kind = 'subprotocol_missing'
    else if (input.probe === 'unreachable') kind = 'unreachable'
    else if (input.credentialsProvided === false && raw.code === 'unauthorized')
      kind = 'credentials_required'
    else kind = 'unknown'
  }

  if (kind === 'credentials_invalid' && input.credentialsProvided === false)
    kind = 'credentials_required'

  const copy = COPY[kind]
  const serverMessage = raw.serverMessage?.trim()
  const detail = kind === 'unknown' && raw.message ? raw.message : copy.detail

  return {
    kind,
    title: copy.title,
    detail,
    hint: copy.hint,
    retryable: copy.retryable,
    code: raw.code,
    ...(raw.closeCode !== undefined ? { closeCode: raw.closeCode } : {}),
    ...(serverMessage ? { serverMessage } : {}),
    url: input.url,
    at: new Date().toISOString()
  }
}

/** 单行文案，用于 toast。 */
export function formatConnectionIssue(issue: ConnectionIssue): string {
  const codePart = issue.closeCode ? `${issue.code} / closeCode ${issue.closeCode}` : issue.code
  return `${issue.title}（${codePart}）：${issue.detail} ${issue.hint}`
}

/** 明细行，用于错误面板。 */
export function describeConnectionIssue(issue: ConnectionIssue): string {
  const parts = [`错误码 ${issue.code}`]
  if (issue.closeCode) parts.push(`closeCode ${issue.closeCode}`)
  if (issue.serverMessage) parts.push(`服务端说明：${issue.serverMessage}`)
  return parts.join(' · ')
}

/** 把 ws(s) 入口换成 http(s) 入口，用于握手失败后的可达性探测。 */
export function toProbeUrl(socketUrl: string): string | null {
  try {
    const parsed = new URL(socketUrl)
    const scheme = parsed.protocol === 'wss:' ? 'https:' : 'http:'
    return `${scheme}//${parsed.host}${parsed.pathname}`
  } catch {
    return null
  }
}

/**
 * 探测服务端是否可达：只区分「连不上」与「连得上但被拒」，因此用 no-cors
 * （读不到状态码也没关系，拿到响应就说明端口通）。
 */
export async function probeServer(socketUrl: string, timeoutMs = 3000): Promise<ServerProbe> {
  if (typeof fetch !== 'function') return 'unknown'
  const target = toProbeUrl(socketUrl)
  if (!target) return 'unknown'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    await fetch(target, { method: 'GET', mode: 'no-cors', cache: 'no-store', signal: controller.signal })
    return 'reachable'
  } catch {
    return controller.signal.aborted ? 'unknown' : 'unreachable'
  } finally {
    clearTimeout(timer)
  }
}

let cspViolationAt = 0
let cspWatcherInstalled = false

/** 记录页面 CSP 拦截事件，供归因使用；可重复调用。 */
export function startCspWatch(): void {
  if (cspWatcherInstalled || typeof document === 'undefined') return
  cspWatcherInstalled = true
  document.addEventListener('securitypolicyviolation', (event) => {
    const directive = (event as SecurityPolicyViolationEvent).effectiveDirective ?? ''
    const blocked = (event as SecurityPolicyViolationEvent).blockedURI ?? ''
    if (directive.startsWith('connect-src') || /^(wss?|https?):/i.test(blocked)) {
      cspViolationAt = Date.now()
    }
  })
}

/** 最近一次 CSP 违规是否发生在给定时间窗内。 */
export function hasRecentCspViolation(windowMs = 10000): boolean {
  return cspViolationAt > 0 && Date.now() - cspViolationAt <= windowMs
}
