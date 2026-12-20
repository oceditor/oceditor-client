import { WasmModHost, type CapabilityName } from '@oceditor/core'
import type { ModWorkerRequest, ModWorkerResponse, ModWorkerEmit, ModWorkerLog } from './workerProtocol'

const decoder = new TextDecoder()

function post(message: ModWorkerResponse): void {
  ;(globalThis as unknown as { postMessage: (value: unknown) => void }).postMessage(message)
}

let host: WasmModHost | null = null
let emitCursor = 0
let logCursor = 0

function drain(): { logs: ModWorkerLog[]; emits: ModWorkerEmit[] } {
  if (!host) return { logs: [], emits: [] }
  const logs = host.logs.slice(logCursor).map((entry) => ({
    level: entry.level,
    message: decoder.decode(entry.message)
  }))
  const emits = host.emits.slice(emitCursor).map((entry) => ({
    topic: decoder.decode(entry.topic),
    payload: decoder.decode(entry.payload)
  }))
  logCursor = host.logs.length
  emitCursor = host.emits.length
  return { logs, emits }
}

async function handle(message: ModWorkerRequest): Promise<void> {
  if (message.type === 'load') {
    try {
      host = await WasmModHost.load(new Uint8Array(message.wasm), {
        granted: message.granted as CapabilityName[]
      })
      emitCursor = 0
      logCursor = 0
      post({ id: message.id, ok: true, type: 'load', abiVersion: host.abiVersion })
    } catch (error) {
      post({ id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) })
    }
    return
  }

  if (!host) {
    post({ id: message.id, ok: false, error: '模组实例尚未加载' })
    return
  }

  try {
    if (message.type === 'stop') {
      host.stop()
      post({ id: message.id, ok: true, type: 'stop' })
      return
    }
    const outcome = host.event(message.kind, new Uint8Array(message.body))
    const { logs, emits } = drain()
    post({
      id: message.id,
      ok: true,
      type: 'event',
      ret: outcome.ret,
      result: outcome.result.buffer.slice(
        outcome.result.byteOffset,
        outcome.result.byteOffset + outcome.result.byteLength
      ) as ArrayBuffer,
      logs,
      emits
    })
  } catch (error) {
    post({ id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}

globalThis.addEventListener('message', (event: MessageEvent<ModWorkerRequest>) => {
  void handle(event.data)
})
