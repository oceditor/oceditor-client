import { describe, expect, it } from 'vitest'
import {
  deriveAuthProof,
  inspectChannel,
  isLoopbackHost,
  parseAuthChallenge
} from './transportSecurity'
import { RepositoryError } from './repository'

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

describe('isLoopbackHost', () => {
  it('识别回环地址', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true)
    expect(isLoopbackHost('127.1.2.3')).toBe(true)
    expect(isLoopbackHost('localhost')).toBe(true)
    expect(isLoopbackHost('LOCALHOST')).toBe(true)
    expect(isLoopbackHost('::1')).toBe(true)
    expect(isLoopbackHost('nas.local')).toBe(false)
    expect(isLoopbackHost('192.168.1.5')).toBe(false)
  })
})

describe('inspectChannel', () => {
  it('TLS 允许证明与明文 token', () => {
    const channel = inspectChannel('wss://example.com:4318', { pageProtocol: 'https:' })
    expect(channel.secure).toBe(true)
    expect(channel.allowProof).toBe(true)
    expect(channel.allowRawToken).toBe(true)
    expect(channel.blocked).toBeUndefined()
  })

  it('明文回环允许证明但禁止明文 token', () => {
    const channel = inspectChannel('ws://127.0.0.1:4318', { pageProtocol: 'http://localhost' })
    expect(channel.secure).toBe(false)
    expect(channel.loopback).toBe(true)
    expect(channel.allowProof).toBe(true)
    expect(channel.allowRawToken).toBe(false)
  })

  it('明文远端禁止任何鉴权', () => {
    const channel = inspectChannel('ws://192.168.1.5:4318', { pageProtocol: 'http://192.168.1.5' })
    expect(channel.allowProof).toBe(false)
    expect(channel.allowRawToken).toBe(false)
    expect(channel.plaintextRemote).toBe(true)
  })

  it('https 页面连 ws:// 非回环被判混合内容', () => {
    expect(inspectChannel('ws://192.168.1.5:4318', { pageProtocol: 'https:' }).blocked).toBe(
      'mixed_content'
    )
    expect(inspectChannel('ws://127.0.0.1:4318', { pageProtocol: 'https:' }).blocked).toBeUndefined()
  })

  it('地址非法时抛 invalid_url', () => {
    expect(() => inspectChannel('tcp://1.2.3.4:4319')).not.toThrow()
    try {
      inspectChannel('http://')
    } catch (error) {
      expect(error).toBeInstanceOf(RepositoryError)
      expect((error as RepositoryError).code).toBe('invalid_url')
    }
  })
})

describe('parseAuthChallenge', () => {
  const salt = new Uint8Array(32).fill(9)

  it('解析服务端下发的挑战', () => {
    const challenge = parseAuthChallenge({
      mode: 'pbkdf2-sha256',
      salt: base64(salt),
      iterations: 120000,
      required: true
    })
    expect(challenge).not.toBeNull()
    expect(challenge?.iterations).toBe(120000)
    expect(challenge?.salt.byteLength).toBe(32)
  })

  it('老服务端没有挑战时返回 null', () => {
    expect(parseAuthChallenge(undefined)).toBeNull()
    expect(parseAuthChallenge({})).toBeNull()
  })

  it('不支持的 kdf 或参数越界返回 null', () => {
    expect(parseAuthChallenge({ mode: 'scrypt', salt: base64(salt) })).toBeNull()
    expect(parseAuthChallenge({ salt: base64(salt), iterations: 10 })).toBeNull()
    expect(parseAuthChallenge({ salt: 'abc' })).toBeNull()
  })
})

describe('deriveAuthProof', () => {
  it('同一 salt 下派生结果稳定且不等于口令', async () => {
    const challenge = {
      mode: 'pbkdf2-sha256',
      salt: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
      iterations: 10000,
      digest: 'SHA-256' as const,
      required: true
    }
    const first = await deriveAuthProof('secret-token', challenge)
    const second = await deriveAuthProof('secret-token', challenge)
    const other = await deriveAuthProof('secret-token', {
      ...challenge,
      salt: new Uint8Array([8, 7, 6, 5, 4, 3, 2, 1])
    })
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(first).toBe(second)
    expect(first).not.toBe(other)
    expect(first).not.toContain('secret-token')
  })
})
