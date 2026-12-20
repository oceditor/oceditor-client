/**
 * 连接凭据模型。
 *
 * 登录方式：
 * - password：用户名 + 密码，两段式挑战应答，密码不上线路；
 * - apikey：用户名 + API 密钥（ocp_<id>_<secret>），适合无人值守客户端；
 * - invite：用户名 + 一次性邀请码，入场即建号并签发设备令牌（密码可选）；
 * - bootstrap：仅本机回环可用，用服务端启动日志里的一次性引导码创建首个管理员。
 *
 * 共享 `--token` 已彻底移除：检测到旧配置只会给出迁移提示，不会静默沿用。
 */
import { parseEndpoint } from './endpoint'

export type LoginMethod = 'password' | 'apikey' | 'invite' | 'bootstrap'

export interface ConnectionAuth {
  method: LoginMethod
  username: string
  secret: string
}

export const EMPTY_AUTH: ConnectionAuth = { method: 'password', username: '', secret: '' }

export interface AuthMethodOption {
  value: LoginMethod
  label: string
  /** 表单里该填什么。 */
  secretLabel: string
  usernameLabel: string
  hint: string
  loopbackOnly?: boolean
}

export const AUTH_METHOD_OPTIONS: AuthMethodOption[] = [
  {
    value: 'password',
    label: '账号密码',
    secretLabel: '密码',
    usernameLabel: '用户名',
    hint: '密码只在本地派生证明，不明文发送；服务端只保存加盐哈希。'
  },
  {
    value: 'apikey',
    label: 'API 密钥',
    secretLabel: 'API 密钥',
    usernameLabel: '用户名',
    hint: '适合脚本或无人值守客户端；密钥形如 ocp_<id>_<secret>，可随时吊销。'
  },
  {
    value: 'invite',
    label: '邀请码',
    secretLabel: '邀请码',
    usernameLabel: '用户名',
    hint: '一次性邀请码，入场即建号并签发设备令牌；密码可以留空，之后由管理员补设。'
  },
  {
    value: 'bootstrap',
    label: '引导码（仅本机）',
    secretLabel: '一次性引导码',
    usernameLabel: '新管理员用户名',
    hint: '服务端首次启动会在日志里打印引导码（30 分钟有效）；仅本机回环连接可用。',
    loopbackOnly: true
  }
]

export function authMethodOption(method: LoginMethod): AuthMethodOption {
  return AUTH_METHOD_OPTIONS.find((item) => item.value === method) ?? AUTH_METHOD_OPTIONS[0]!
}

/** 凭据在本地保管库里的槽位：同一地址下不同用户名互不覆盖。 */
export function authSlot(url: string, auth: ConnectionAuth): string {
  return `${url}|${auth.method}|${auth.username.trim().toLowerCase()}`
}

/** 该凭据是否填写完整。 */
export function isAuthReady(auth: ConnectionAuth): boolean {
  return auth.username.trim().length > 0 && auth.secret.trim().length > 0
}

/** 目标是否本机回环：仅用于引导码回环校验与明文传输策略，不作为免登录依据。 */
export function isLoopbackTarget(url: string): boolean {
  try {
    const target = parseEndpoint(url)
    const host = target.host.toLowerCase()
    return (
      host === 'localhost' ||
      host === '::1' ||
      host === '0:0:0:0:0:0:0:1' ||
      host.endsWith('.localhost') ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    )
  } catch {
    return false
  }
}

/** 无法发起连接的原因；可以连时返回 null（用于表单提示）。所有地址都必须填写完整凭据。 */
export function connectBlocker(url: string, auth: ConnectionAuth): string | null {
  if (auth.method === 'bootstrap' && !isLoopbackTarget(url)) {
    return '引导码只能在本机回环（127.0.0.1）使用；远程入场请改用邀请码或 API 密钥'
  }
  if (isAuthReady(auth)) return null
  return '请填写用户名与密码 / 密钥（所有连接都需要账号登录）'
}

/** 能否发起连接：必须填写完整凭据。 */
export function canConnect(url: string, auth: ConnectionAuth): boolean {
  return connectBlocker(url, auth) === null
}

/** 旧版共享 Token 配置的迁移结果：丢弃无效令牌，并提示改用账号。 */
export function migrateLegacyAuth(): { auth: ConnectionAuth; notice: string } {
  return {
    auth: EMPTY_AUTH,
    notice: '检测到旧版共享 Token 配置：该方式已被移除，令牌不再可用。请用服务端引导码或邀请码创建账号后，改用密码 / API 密钥登录。'
  }
}

export function normalizeAuth(auth: ConnectionAuth): ConnectionAuth {
  return {
    method: auth.method,
    username: auth.username.trim(),
    secret: auth.secret.trim()
  }
}
