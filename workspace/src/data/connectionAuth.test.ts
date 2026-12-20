import { describe, expect, it } from 'vitest'
import {
  AUTH_METHOD_OPTIONS,
  EMPTY_AUTH,
  authSlot,
  canConnect,
  connectBlocker,
  isAuthReady,
  isLoopbackTarget,
  migrateLegacyAuth,
  normalizeAuth,
  type ConnectionAuth
} from './connectionAuth'

const password: ConnectionAuth = { method: 'password', username: 'alice', secret: 'Passw0rd!' }

describe('登录方式', () => {
  it('提供密码 / API 密钥 / 邀请码 / 引导码四种方式', () => {
    expect(AUTH_METHOD_OPTIONS.map((item) => item.value)).toEqual([
      'password',
      'apikey',
      'invite',
      'bootstrap'
    ])
    expect(AUTH_METHOD_OPTIONS.find((item) => item.value === 'bootstrap')?.loopbackOnly).toBe(true)
  })

  it('凭据是否填写完整', () => {
    expect(isAuthReady(EMPTY_AUTH)).toBe(false)
    expect(isAuthReady({ ...password, username: '  ' })).toBe(false)
    expect(isAuthReady(password)).toBe(true)
  })

  it('保管库槽位按地址 + 方式 + 用户区分', () => {
    expect(authSlot('ws://127.0.0.1:4318', password)).toBe(
      'ws://127.0.0.1:4318|password|alice'
    )
    expect(authSlot('ws://127.0.0.1:4318', { ...password, username: 'ALICE ' })).toBe(
      'ws://127.0.0.1:4318|password|alice'
    )
  })

  it('规范化会去掉首尾空格', () => {
    expect(normalizeAuth({ method: 'apikey', username: ' bob ', secret: ' ocp_x_y ' })).toEqual({
      method: 'apikey',
      username: 'bob',
      secret: 'ocp_x_y'
    })
  })
})

describe('连接前置校验', () => {
  it('回环地址缺少凭据仍被拦截（不再免登录）', () => {
    expect(canConnect('ws://127.0.0.1:4318', EMPTY_AUTH)).toBe(false)
    expect(canConnect('http://localhost:4318', EMPTY_AUTH)).toBe(false)
    expect(connectBlocker('ws://127.0.0.1:4318', EMPTY_AUTH)).toContain('登录')
    expect(canConnect('ws://127.0.0.1:4318', password)).toBe(true)
    expect(isLoopbackTarget('ws://127.0.0.1:4318')).toBe(true)
    expect(isLoopbackTarget('https://evil.localhost.example.com')).toBe(false)
  })

  it('远端必须填写凭据，并给出可操作提示', () => {
    expect(canConnect('ws://192.168.1.5:4318', EMPTY_AUTH)).toBe(false)
    expect(connectBlocker('ws://192.168.1.5:4318', EMPTY_AUTH)).toContain('用户名')
    expect(canConnect('ws://192.168.1.5:4318', password)).toBe(true)
    expect(connectBlocker('ws://192.168.1.5:4318', password)).toBeNull()
  })

  it('引导码只允许回环使用', () => {
    const bootstrap: ConnectionAuth = { method: 'bootstrap', username: 'owner', secret: 'ocb_abc' }
    expect(canConnect('ws://192.168.1.5:4318', bootstrap)).toBe(false)
    expect(connectBlocker('ws://192.168.1.5:4318', bootstrap)).toContain('回环')
    expect(canConnect('ws://127.0.0.1:4318', bootstrap)).toBe(true)
  })

  it('旧共享令牌配置给出迁移提示并清空', () => {
    const migrated = migrateLegacyAuth()
    expect(migrated.auth).toEqual(EMPTY_AUTH)
    expect(migrated.notice).toContain('移除')
  })
})
