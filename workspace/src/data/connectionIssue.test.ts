import { describe, expect, it } from 'vitest'
import { RepositoryError } from './repository'
import {
  classifyConnectionIssue,
  describeConnectionIssue,
  formatConnectionIssue,
  toProbeUrl
} from './connectionIssue'
import { inspectChannel } from './transportSecurity'

const base = {
  url: 'ws://192.168.1.5:4318',
  credentialsProvided: true
}

describe('classifyConnectionIssue', () => {
  it('4401 映射为凭据无效且不重试', () => {
    const issue = classifyConnectionIssue({
      ...base,
      error: new RepositoryError('登录凭据无效或已过期', 'unauthorized', undefined, { closeCode: 4401 })
    })
    expect(issue.kind).toBe('credentials_invalid')
    expect(issue.retryable).toBe(false)
    expect(issue.closeCode).toBe(4401)
    expect(issue.title).toContain('用户名或密码')
    expect(issue.hint.length).toBeGreaterThan(0)
  })

  it('未填凭据时 4401 归因为“需要凭据”', () => {
    const issue = classifyConnectionIssue({
      ...base,
      credentialsProvided: false,
      error: new RepositoryError('登录凭据无效或已过期', 'unauthorized', undefined, { closeCode: 4401 })
    })
    expect(issue.kind).toBe('credentials_required')
  })

  it('账号类错误码各自归因且都不重试', () => {
    const cases: ReadonlyArray<[string, string, string]> = [
      ['session_expired', 'session_expired', '会话'],
      ['invite_invalid', 'invite_invalid', '邀请码'],
      ['rate_limited', 'rate_limited', '频繁'],
      ['forbidden', 'forbidden', '不被允许'],
      ['role_invalid', 'forbidden', '不被允许'],
      ['device_revoked', 'device_revoked', '吊销'],
      ['invalid_request', 'request_invalid', '不合法']
    ]
    for (const [code, kind, keyword] of cases) {
      const issue = classifyConnectionIssue({
        ...base,
        error: new RepositoryError('登录失败', code)
      })
      expect(issue.kind).toBe(kind)
      expect(issue.retryable).toBe(false)
      expect(`${issue.title}${issue.detail}`).toContain(keyword)
      expect(issue.code).toBe(code)
    }
  })

  it('客户端未填凭据时给出可操作提示', () => {
    const issue = classifyConnectionIssue({
      ...base,
      credentialsProvided: false,
      error: new RepositoryError('请填写密码', 'credentials_required')
    })
    expect(issue.kind).toBe('credentials_required')
    expect(issue.hint).toContain('回环')
  })

  it('4400 映射为协议版本不兼容', () => {
    const issue = classifyConnectionIssue({
      ...base,
      error: new RepositoryError('服务器拒绝了连接', 'network_error', undefined, { closeCode: 4400 })
    })
    expect(issue.kind).toBe('protocol_version')
    expect(issue.retryable).toBe(false)
  })

  it('4408 / 4409 可重试', () => {
    const idle = classifyConnectionIssue({
      ...base,
      error: new RepositoryError('空闲超时', 'network_error', undefined, { closeCode: 4408 })
    })
    expect(idle.kind).toBe('idle_timeout')
    expect(idle.retryable).toBe(true)

    const shutdown = classifyConnectionIssue({
      ...base,
      error: new RepositoryError('服务器已关闭连接', 'network_error', undefined, { closeCode: 4409 })
    })
    expect(shutdown.kind).toBe('server_shutdown')
    expect(shutdown.retryable).toBe(true)
  })

  it('地址非法直接给出地址提示', () => {
    const issue = classifyConnectionIssue({
      ...base,
      error: new RepositoryError('服务器地址「x y」无效：主机名包含非法字符', 'invalid_url')
    })
    expect(issue.kind).toBe('invalid_endpoint')
    expect(issue.retryable).toBe(false)
  })

  it('https 页面连 ws:// 非回环地址归因为混合内容', () => {
    const channel = inspectChannel('ws://192.168.1.5:4318', { pageProtocol: 'https:' })
    const issue = classifyConnectionIssue({
      ...base,
      channel,
      error: new RepositoryError('无法连接服务器', 'network_error')
    })
    expect(issue.kind).toBe('mixed_content')
  })

  it('CSP 违规优先于网络错误', () => {
    const issue = classifyConnectionIssue({
      ...base,
      cspViolation: true,
      error: new RepositoryError('无法连接服务器', 'network_error')
    })
    expect(issue.kind).toBe('csp_blocked')
  })

  it('可达性探测为可达时归因为子协议不匹配', () => {
    const issue = classifyConnectionIssue({
      ...base,
      probe: 'reachable',
      error: new RepositoryError('无法连接服务器', 'network_error')
    })
    expect(issue.kind).toBe('subprotocol_missing')
    expect(issue.retryable).toBe(false)
  })

  it('可达性探测为不可达时归因为服务端不可达且可重试', () => {
    const issue = classifyConnectionIssue({
      ...base,
      probe: 'unreachable',
      error: new RepositoryError('无法连接服务器', 'network_error')
    })
    expect(issue.kind).toBe('unreachable')
    expect(issue.retryable).toBe(true)
  })

  it('TLS 证书文案按错误信息识别', () => {
    const issue = classifyConnectionIssue({
      ...base,
      error: new RepositoryError('net::ERR_CERT_AUTHORITY_INVALID', 'network_error')
    })
    expect(issue.kind).toBe('tls_certificate')
    expect(issue.retryable).toBe(false)
  })

  it('明文远端鉴权被拒时给出 TLS 建议', () => {
    const issue = classifyConnectionIssue({
      ...base,
      error: new RepositoryError('明文连接不允许发送 token', 'auth_requires_tls')
    })
    expect(issue.kind).toBe('auth_requires_tls')
    expect(issue.hint).toContain('wss')
  })

  it('保留原始错误码与服务端说明', () => {
    const issue = classifyConnectionIssue({
      ...base,
      error: new RepositoryError('连接密钥无效或已过期', 'unauthorized', undefined, {
        closeCode: 4401,
        serverMessage: 'token 无效'
      })
    })
    const text = describeConnectionIssue(issue)
    expect(text).toContain('unauthorized')
    expect(text).toContain('4401')
    expect(text).toContain('token 无效')
    expect(formatConnectionIssue(issue)).toContain(issue.title)
  })
})

describe('toProbeUrl', () => {
  it('ws/wss 换成 http/https', () => {
    expect(toProbeUrl('ws://127.0.0.1:4318/ws/v2')).toBe('http://127.0.0.1:4318/ws/v2')
    expect(toProbeUrl('wss://example.com/ws/v2')).toBe('https://example.com/ws/v2')
  })

  it('非法地址返回 null', () => {
    expect(toProbeUrl('not a url')).toBeNull()
  })
})
