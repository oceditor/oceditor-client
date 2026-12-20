/** 主线程 ↔ 模组 Worker 的消息协议；超时由主线程 terminate() 强制终止实例。 */

export interface ModWorkerLog {
  level: number
  message: string
}

export interface ModWorkerEmit {
  topic: string
  payload: string
}

export type ModWorkerRequest =
  | { id: number; type: 'load'; wasm: ArrayBuffer; granted: string[] }
  | { id: number; type: 'event'; kind: number; body: ArrayBuffer }
  | { id: number; type: 'stop' }

export type ModWorkerResponse =
  | { id: number; ok: true; type: 'load'; abiVersion: number }
  | {
      id: number
      ok: true
      type: 'event'
      ret: number
      result: ArrayBuffer
      logs: ModWorkerLog[]
      emits: ModWorkerEmit[]
    }
  | { id: number; ok: true; type: 'stop' }
  | { id: number; ok: false; error: string }
