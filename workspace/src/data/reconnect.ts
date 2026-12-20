/**
 * 断线重连策略。
 *
 * 可重试：网络抖动、服务端重启、空闲超时、服务端主动断开 → 指数退避 + 抖动，次数封顶。
 * 不可重试：未授权、版本不兼容、地址非法、TLS/证书失败、CSP 拦截 → 立刻停手，把原因交给 UI。
 * 判定只依赖合同关闭码与客户端结论，不看错误文案。
 */

export interface BackoffOptions {
  baseMs: number
  factor: number
  maxMs: number
  /** 抖动幅度（占比），0.2 表示 ±20%。 */
  jitterRatio: number
  /** 最多重连次数；用完即放弃。 */
  maxAttempts: number
}

export const DEFAULT_BACKOFF: BackoffOptions = {
  baseMs: 1000,
  factor: 2,
  maxMs: 30000,
  jitterRatio: 0.2,
  maxAttempts: 6
}

/**
 * 第 attempt 次重连（从 1 开始）前的等待时间。
 * `random` 可注入，便于测试；抖动保证多客户端不会同时打服务端。
 */
export function backoffDelay(
  attempt: number,
  options: BackoffOptions = DEFAULT_BACKOFF,
  random: () => number = Math.random
): number {
  const safeAttempt = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1
  const exponent = options.factor ** (safeAttempt - 1)
  const ceiling = Math.min(options.maxMs, options.baseMs * exponent)
  const jitter = ceiling * options.jitterRatio * (random() * 2 - 1)
  return Math.max(0, Math.round(ceiling + jitter))
}

/** 合同关闭码是否值得重连。未知码按可重试处理，由次数上限兜底。 */
export function isRetryableCloseCode(code: number): boolean {
  switch (code) {
    case 4401: // unauthorized
    case 4403: // forbidden_origin
    case 4400: // protocol_error / 版本不交集
    case 1000: // normal closure
      return false
    case 4408: // idle_timeout
    case 4409: // server_shutdown
    case 1001: // going away
    case 1006: // abnormal
    case 1011: // internal error
    case 1012: // service restart
    case 1013: // try again later
    case 1014: // bad gateway
      return true
    default:
      return true
  }
}

/** 客户端自行判定的不可重试错误码。 */
const NON_RETRYABLE_CODES = new Set([
  'invalid_url',
  'unsupported_transport',
  'unauthorized',
  'credentials_required',
  'session_expired',
  'invite_invalid',
  'rate_limited',
  'forbidden',
  'role_invalid',
  'device_revoked',
  'invalid_request',
  'auth_requires_tls',
  'auth_unsupported',
  'forbidden_origin',
  'protocol_version',
  'unsupported_version',
  'subprotocol_missing',
  'tls_error',
  'tls_certificate',
  'csp_blocked',
  'mixed_content'
])

export function isRetryableErrorCode(code: string): boolean {
  return !NON_RETRYABLE_CODES.has(code)
}

export interface RetryDecision {
  retry: boolean
  /** 不重连时给出原因码，便于日志与 UI 展示。 */
  reason?: string
}

/** 综合合同码与客户端错误码给出重连决定。 */
export function decideRetry(closeCode: number | undefined, errorCode?: string): RetryDecision {
  if (errorCode && !isRetryableErrorCode(errorCode)) {
    return { retry: false, reason: errorCode }
  }
  if (closeCode !== undefined && !isRetryableCloseCode(closeCode)) {
    return { retry: false, reason: `close_${closeCode}` }
  }
  return { retry: true }
}
