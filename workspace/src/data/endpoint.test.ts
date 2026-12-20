import { describe, expect, it } from 'vitest'
import { RepositoryError } from './repository'
import { formatEndpoint, parseEndpoint, toSocketUrl } from './endpoint'

function formatted(input: string): string {
  return formatEndpoint(parseEndpoint(input))
}

function errorCodeOf(input: string): string {
  try {
    parseEndpoint(input)
  } catch (error) {
    if (error instanceof RepositoryError) return error.code
    throw error
  }
  throw new Error(`「${input}」应当解析失败`)
}

describe('parseEndpoint 输入规则', () => {
  it('裸 IP 补 ws 与 4318', () => {
    expect(formatted('1.2.3.4')).toBe('ws://1.2.3.4:4318')
  })

  it('裸 host:port 保留端口', () => {
    expect(formatted('1.2.3.4:9000')).toBe('ws://1.2.3.4:9000')
  })

  it('允许纯主机名', () => {
    expect(formatted('nas.local')).toBe('ws://nas.local:4318')
    expect(formatted('localhost')).toBe('ws://localhost:4318')
  })

  it('ws 缺端口用应用默认端口而不是 80', () => {
    expect(formatted('ws://1.2.3.4')).toBe('ws://1.2.3.4:4318')
  })

  it('wss 缺端口用 443', () => {
    expect(formatted('wss://example.com')).toBe('wss://example.com:443')
  })

  it('http 折叠为 ws', () => {
    expect(formatted('http://host:4318')).toBe('ws://host:4318')
    expect(formatted('http://127.0.0.1:52031')).toBe('ws://127.0.0.1:52031')
  })

  it('https 折叠为 wss', () => {
    expect(formatted('https://example.com')).toBe('wss://example.com:443')
  })

  it('tcp 补 4319 且不是 WebSocket 传输', () => {
    const target = parseEndpoint('tcp://1.2.3.4')
    expect(formatEndpoint(target)).toBe('tcp://1.2.3.4:4319')
    expect(target.transport).toBe('tcp')
    expect(target.secure).toBe(false)
  })

  it('tls 补 443 并使用 tcp 传输', () => {
    const target = parseEndpoint('tls://host')
    expect(formatEndpoint(target)).toBe('tls://host:443')
    expect(target.transport).toBe('tcp')
    expect(target.secure).toBe(true)
  })

  it('IPv6 保留方括号写法的端口', () => {
    expect(formatted('[::1]:4318')).toBe('ws://[::1]:4318')
    expect(formatted('::1')).toBe('ws://[::1]:4318')
    expect(formatted('ws://[::1]')).toBe('ws://[::1]:4318')
  })

  it('显式路径记入 wsPath', () => {
    const target = parseEndpoint('ws://h:4318/custom')
    expect(target.wsPath).toBe('/custom')
    expect(formatEndpoint(target)).toBe('ws://h:4318/custom')
    // 只有末尾斜杠不算路径
    expect(parseEndpoint('ws://h:4318/').wsPath).toBeUndefined()
  })

  it('端口越界报 invalid_url', () => {
    expect(errorCodeOf('1.2.3.4:99999')).toBe('invalid_url')
    expect(errorCodeOf('1.2.3.4:0')).toBe('invalid_url')
  })

  it('端口非数字报 invalid_url', () => {
    expect(errorCodeOf('1.2.3.4:abc')).toBe('invalid_url')
    expect(errorCodeOf('1.2.3.4:')).toBe('invalid_url')
  })

  it('缺主机或空串报 invalid_url', () => {
    expect(errorCodeOf('ws://')).toBe('invalid_url')
    expect(errorCodeOf('')).toBe('invalid_url')
    expect(errorCodeOf('   ')).toBe('invalid_url')
    expect(errorCodeOf('http:///ws/v1')).toBe('invalid_url')
  })

  it('不支持的协议与非法主机字符报 invalid_url', () => {
    expect(errorCodeOf('ftp://1.2.3.4')).toBe('invalid_url')
    expect(errorCodeOf('1.2.3.4:4318?x=1')).toBe('invalid_url')
    expect(errorCodeOf('ho st:4318')).toBe('invalid_url')
  })

  it('标记补全字段并回显原始输入', () => {
    const inferredAll = parseEndpoint('1.2.3.4')
    expect(inferredAll.inferred).toEqual({ scheme: true, port: true })
    expect(inferredAll.raw).toBe('1.2.3.4')

    const explicit = parseEndpoint('wss://example.com:9443')
    expect(explicit.inferred).toEqual({ scheme: false, port: false })
    expect(explicit.secure).toBe(true)

    const portOnly = parseEndpoint('1.2.3.4:9000')
    expect(portOnly.inferred).toEqual({ scheme: true, port: false })
  })

  it('默认端口可注入', () => {
    expect(
      formatEndpoint(parseEndpoint('1.2.3.4', { defaultWsPort: 5000, defaultTcpPort: 5001 }))
    ).toBe('ws://1.2.3.4:5000')
    expect(formatEndpoint(parseEndpoint('tcp://1.2.3.4', { defaultTcpPort: 5001 }))).toBe(
      'tcp://1.2.3.4:5001'
    )
  })

  it('规范串可以再解析（可回写）', () => {
    for (const input of ['1.2.3.4', '1.2.3.4:9000', 'wss://example.com', '[::1]:4318']) {
      const once = formatEndpoint(parseEndpoint(input))
      const twice = formatEndpoint(parseEndpoint(once))
      expect(twice).toBe(once)
      expect(parseEndpoint(once).inferred).toEqual({ scheme: false, port: false })
    }
  })
})

describe('toSocketUrl 派生入口', () => {
  it('ws 目标补协议路径', () => {
    expect(toSocketUrl(parseEndpoint('http://127.0.0.1:4318'), '/ws/v1')).toBe(
      'ws://127.0.0.1:4318/ws/v1'
    )
    expect(toSocketUrl(parseEndpoint('1.2.3.4'), '/ws/v2')).toBe('ws://1.2.3.4:4318/ws/v2')
    expect(toSocketUrl(parseEndpoint('https://example.com'), '/ws/v2')).toBe(
      'wss://example.com/ws/v2'
    )
    expect(toSocketUrl(parseEndpoint('wss://example.com:9443'), '/ws/v2')).toBe(
      'wss://example.com:9443/ws/v2'
    )
  })

  it('显式路径优先于协议路径', () => {
    expect(toSocketUrl(parseEndpoint('ws://h:4318/custom'), '/ws/v1')).toBe(
      'ws://h:4318/custom'
    )
  })

  it('IPv6 主机在 URL 中带方括号', () => {
    expect(toSocketUrl(parseEndpoint('[::1]:4318'), '/ws/v1')).toBe('ws://[::1]:4318/ws/v1')
  })

  it('tcp 目标不能直接当 WebSocket 用', () => {
    let code = ''
    try {
      toSocketUrl(parseEndpoint('tcp://1.2.3.4'), '/ws/v2')
    } catch (error) {
      if (!(error instanceof RepositoryError)) throw error
      code = error.code
    }
    expect(code).toBe('unsupported_transport')
  })
})
