import { describe, expect, it } from 'vitest'
import {
  backoffDelay,
  decideRetry,
  DEFAULT_BACKOFF,
  isRetryableCloseCode,
  isRetryableErrorCode
} from './reconnect'

describe('backoffDelay', () => {
  it('按指数增长并封顶', () => {
    const stable = (): number => 0.5 // 抖动为 0
    expect(backoffDelay(1, DEFAULT_BACKOFF, stable)).toBe(1000)
    expect(backoffDelay(2, DEFAULT_BACKOFF, stable)).toBe(2000)
    expect(backoffDelay(3, DEFAULT_BACKOFF, stable)).toBe(4000)
    expect(backoffDelay(9, DEFAULT_BACKOFF, stable)).toBe(30000)
  })

  it('抖动落在 ±20% 区间内', () => {
    expect(backoffDelay(2, DEFAULT_BACKOFF, () => 0)).toBe(1600)
    expect(backoffDelay(2, DEFAULT_BACKOFF, () => 1)).toBe(2400)
  })

  it('非法次数按第一次处理', () => {
    expect(backoffDelay(0, DEFAULT_BACKOFF, () => 0.5)).toBe(1000)
    expect(backoffDelay(Number.NaN, DEFAULT_BACKOFF, () => 0.5)).toBe(1000)
  })

  it('抖动不会产生负值', () => {
    expect(backoffDelay(1, { ...DEFAULT_BACKOFF, jitterRatio: 2 }, () => 0)).toBe(0)
  })
})

describe('isRetryableCloseCode', () => {
  it('未授权 / 版本不兼容 / 正常关闭不重试', () => {
    expect(isRetryableCloseCode(4401)).toBe(false)
    expect(isRetryableCloseCode(4403)).toBe(false)
    expect(isRetryableCloseCode(4400)).toBe(false)
    expect(isRetryableCloseCode(1000)).toBe(false)
  })

  it('空闲超时 / 服务端重启 / 网络异常重试', () => {
    expect(isRetryableCloseCode(4408)).toBe(true)
    expect(isRetryableCloseCode(4409)).toBe(true)
    expect(isRetryableCloseCode(1006)).toBe(true)
    expect(isRetryableCloseCode(1012)).toBe(true)
  })
})

describe('isRetryableErrorCode', () => {
  it('客户端判定的终态错误不重试', () => {
    for (const code of [
      'invalid_url',
      'unauthorized',
      'credentials_required',
      'session_expired',
      'invite_invalid',
      'rate_limited',
      'forbidden',
      'device_revoked',
      'auth_requires_tls',
      'protocol_version',
      'subprotocol_missing',
      'tls_error',
      'csp_blocked',
      'mixed_content'
    ]) {
      expect(isRetryableErrorCode(code)).toBe(false)
    }
  })

  it('网络类错误可重试', () => {
    expect(isRetryableErrorCode('network_error')).toBe(true)
    expect(isRetryableErrorCode('timeout')).toBe(true)
    expect(isRetryableErrorCode('unknown')).toBe(true)
  })
})

describe('decideRetry', () => {
  it('错误码优先于关闭码', () => {
    expect(decideRetry(undefined, 'unauthorized')).toEqual({ retry: false, reason: 'unauthorized' })
  })

  it('无终止原因时重试', () => {
    expect(decideRetry(1006).retry).toBe(true)
    expect(decideRetry(undefined, 'network_error').retry).toBe(true)
  })

  it('协议错误给出关闭码原因', () => {
    expect(decideRetry(4400)).toEqual({ retry: false, reason: 'close_4400' })
  })
})
