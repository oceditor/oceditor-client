/**
 * 连接地址解析。
 *
 * 用户只需要输入主机或 `主机:端口`（例如 `1.2.3.4`、`1.2.3.4:9000`），
 * 缺协议按 `ws` 补、缺端口按默认值补；`http(s)://` 折叠为 `ws(s)://`，
 * `tcp://` / `tls://` 仅描述传输目标（需要宿主支持裸 TCP）。
 *
 * 放在数据层而不是 `@oceditor/core`：地址是宿主策略（浏览器只能 ws/wss，
 * 桌面可以 tcp/tls），core 被 server 共用，不应含宿主假设。
 */
import { RepositoryError } from './repository'

export type TransportKind = 'ws' | 'tcp'
export type EndpointScheme = 'ws' | 'wss' | 'tcp' | 'tls'

export interface EndpointTarget {
  /** 用户原始输入，仅用于错误提示回显 */
  readonly raw: string
  /** 归一化 scheme：http/https 已折叠为 ws/wss */
  readonly scheme: EndpointScheme
  /** 主机名；IPv6 去掉方括号后原样保存 */
  readonly host: string
  readonly port: number
  readonly secure: boolean
  readonly transport: TransportKind
  /** 仅当用户显式给了路径时存在；否则由协议版本决定（/ws/v2 或 /ws/v1） */
  readonly wsPath?: string
  /** 哪些字段是补出来的，用于 UI 提示“已按默认补全” */
  readonly inferred: { scheme: boolean; port: boolean }
}

export interface ParseOptions {
  /** 明文默认端口，默认 4318（对齐 server 的默认监听端口） */
  defaultWsPort?: number
  /** TLS 默认端口，默认 443 */
  defaultSecurePort?: number
  /** 桌面端 TCP 默认端口，默认 4319 */
  defaultTcpPort?: number
}

const DEFAULT_WS_PORT = 4318
const DEFAULT_SECURE_PORT = 443
const DEFAULT_TCP_PORT = 4319
/** wss/tls 的标准端口，派生 socket 地址时省略，保持地址简洁 */
const STANDARD_SECURE_PORT = 443

const SCHEME_ALIASES: Record<string, EndpointScheme> = {
  ws: 'ws',
  http: 'ws',
  wss: 'wss',
  https: 'wss',
  tcp: 'tcp',
  tls: 'tls'
}

function invalid(raw: string, reason: string): RepositoryError {
  return new RepositoryError(`服务器地址「${raw}」无效：${reason}`, 'invalid_url')
}

function splitAuthority(authority: string, raw: string): { host: string; portText?: string } {
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']')
    if (end < 0) throw invalid(raw, 'IPv6 地址缺少右方括号')
    const host = authority.slice(1, end)
    const tail = authority.slice(end + 1)
    if (!tail) return { host }
    if (!tail.startsWith(':')) throw invalid(raw, '方括号后只能是端口')
    return { host, portText: tail.slice(1) }
  }

  const colons = authority.split(':').length - 1
  if (colons > 1) {
    // 裸 IPv6（如 ::1）：整体视为主机，端口必须写成 [::1]:4318
    return { host: authority }
  }
  if (colons === 1) {
    const host = authority.slice(0, authority.indexOf(':'))
    return { host, portText: authority.slice(authority.indexOf(':') + 1) }
  }
  return { host: authority }
}

function validateHost(host: string, raw: string): string {
  if (!host) throw invalid(raw, '缺少主机名')
  const isIpv6 = host.includes(':')
  const pattern = isIpv6 ? /^[0-9A-Fa-f:.]+$/ : /^[A-Za-z0-9._-]+$/
  if (!pattern.test(host)) {
    throw invalid(raw, isIpv6 ? 'IPv6 地址包含非法字符' : '主机名包含非法字符')
  }
  return host.toLowerCase()
}

/** 解析用户输入的连接地址；失败统一抛 `RepositoryError('invalid_url')`。 */
export function parseEndpoint(input: string, options: ParseOptions = {}): EndpointTarget {
  const raw = input.trim()
  if (!raw) throw invalid(input, '地址为空')

  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(raw)
  const schemeName = schemeMatch?.[1]?.toLowerCase() ?? null
  const rest = schemeMatch ? raw.slice(schemeMatch[0].length) : raw
  const scheme = SCHEME_ALIASES[schemeName ?? 'ws']
  if (!scheme) {
    throw invalid(raw, `不支持的协议 ${schemeName}://，可用 ws / wss / http / https / tcp / tls`)
  }

  const slashIndex = rest.indexOf('/')
  const authority = (slashIndex >= 0 ? rest.slice(0, slashIndex) : rest).trim()
  if (!authority) throw invalid(raw, '缺少主机名')
  const rawPath = slashIndex >= 0 ? rest.slice(slashIndex) : ''

  const { host, portText } = splitAuthority(authority, raw)
  const normalizedHost = validateHost(host, raw)

  const secure = scheme === 'wss' || scheme === 'tls'
  const transport: TransportKind = scheme === 'tcp' || scheme === 'tls' ? 'tcp' : 'ws'

  const defaultPort = secure
    ? (options.defaultSecurePort ?? DEFAULT_SECURE_PORT)
    : transport === 'tcp'
      ? (options.defaultTcpPort ?? DEFAULT_TCP_PORT)
      : (options.defaultWsPort ?? DEFAULT_WS_PORT)

  let port = defaultPort
  if (portText !== undefined) {
    if (!/^\d+$/.test(portText)) throw invalid(raw, '端口必须是数字')
    port = Number(portText)
    if (port < 1 || port > 65535) throw invalid(raw, '端口需在 1-65535 之间')
  }

  const wsPath = rawPath.replace(/\/+$/, '')

  return {
    raw: input,
    scheme,
    host: normalizedHost,
    port,
    secure,
    transport,
    ...(wsPath ? { wsPath } : {}),
    inferred: { scheme: schemeName === null, port: portText === undefined }
  }
}

function hostForUrl(host: string): string {
  return host.includes(':') ? `[${host}]` : host
}

/** 规范回写串：始终带 scheme 与端口，例如 ws://1.2.3.4:4318 */
export function formatEndpoint(target: EndpointTarget): string {
  return `${target.scheme}://${hostForUrl(target.host)}:${target.port}${target.wsPath ?? ''}`
}

/**
 * 派生 WebSocket 入口：显式路径优先，否则用调用方给的协议路径（/ws/v2 或 /ws/v1）。
 * 标准 TLS 端口（443）不写进地址，其余端口显式带上。
 */
export function toSocketUrl(target: EndpointTarget, wsPath: string): string {
  if (target.transport !== 'ws') {
    throw new RepositoryError(
      `服务器地址「${target.raw}」需要裸 TCP 传输，当前宿主只支持 ws / wss`,
      'unsupported_transport'
    )
  }
  const port = target.secure && target.port === STANDARD_SECURE_PORT ? '' : `:${target.port}`
  return `${target.scheme}://${hostForUrl(target.host)}${port}${target.wsPath ?? wsPath}`
}
