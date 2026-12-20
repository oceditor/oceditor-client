import { describe, expect, it } from 'vitest'
import { createMemoryVaultStore, createTokenVault, type VaultStore } from './tokenVault'

const SLOT = 'ws://127.0.0.1:4318'

describe('tokenVault', () => {
  it('加密落盘后能解回，且存储里没有明文', async () => {
    const store = createMemoryVaultStore()
    const vault = createTokenVault({ store })
    expect(await vault.save(SLOT, 'super-secret')).toBe('encrypted')

    const stored = await store.get(`oceditor:token:${SLOT}`)
    expect(typeof stored).toBe('object')
    expect(JSON.stringify(stored)).not.toContain('super-secret')
    expect(await vault.load(SLOT)).toBe('super-secret')
  })

  it('换一个进程（新 vault 实例）仍能读回，说明密钥已持久化', async () => {
    const store = createMemoryVaultStore()
    await createTokenVault({ store }).save(SLOT, 'persisted')
    const reopened = createTokenVault({ store })
    expect(await reopened.load(SLOT)).toBe('persisted')
  })

  it('旧版本明文条目读出来后自动转成密文', async () => {
    const store = createMemoryVaultStore()
    await store.set(`oceditor:token:${SLOT}`, 'legacy-plain')
    const vault = createTokenVault({ store })
    expect(await vault.load(SLOT)).toBe('legacy-plain')

    const stored = await store.get(`oceditor:token:${SLOT}`)
    expect(typeof stored).toBe('object')
    expect(JSON.stringify(stored)).not.toContain('legacy-plain')
    expect(await createTokenVault({ store }).load(SLOT)).toBe('legacy-plain')
  })

  it('存储不可用时退化为仅内存，不写明文', async () => {
    const brokenStore: VaultStore = {
      async get() {
        throw new Error('idb unavailable')
      },
      async set() {
        throw new Error('idb unavailable')
      },
      async delete() {
        throw new Error('idb unavailable')
      }
    }
    const vault = createTokenVault({ store: brokenStore })
    expect(await vault.save(SLOT, 'memory-only')).toBe('memory')
    expect(vault.persistence()).toBe('memory')
    expect(await vault.load(SLOT)).toBe('memory-only')
  })

  it('clear 之后读不到', async () => {
    const store = createMemoryVaultStore()
    const vault = createTokenVault({ store })
    await vault.save(SLOT, 'to-be-removed')
    await vault.clear(SLOT)
    expect(await createTokenVault({ store }).load(SLOT)).toBeNull()
  })

  it('损坏的密文不会抛错，直接当作没有口令', async () => {
    const store = createMemoryVaultStore()
    await store.set(`oceditor:token:${SLOT}`, { v: 1, alg: 'AES-GCM', iv: 'AA', data: 'BB' })
    const vault = createTokenVault({ store })
    expect(await vault.load(SLOT)).toBeNull()
  })
})
