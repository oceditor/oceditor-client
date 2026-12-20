import { useAppStore } from '../app/store'
import { Button, Modal } from './ui'

export function ConflictDialog() {
  const conflict = useAppStore((state) => state.conflict)
  const resolveConflict = useAppStore((state) => state.resolveConflict)
  const dismissConflict = useAppStore((state) => state.dismissConflict)

  return (
    <Modal
      open={conflict !== null}
      onOpenChange={(open) => {
        if (!open) dismissConflict()
      }}
      title="同步冲突"
      description="服务器上的工程已被其他窗口修改，本地还有未推送的内容。请选择保留哪一份。"
      footer={
        <>
          <Button size="sm" onClick={dismissConflict}>
            稍后处理
          </Button>
          <Button size="sm" onClick={() => void resolveConflict('remote')}>
            以服务器为准
          </Button>
          <Button size="sm" variant="primary" onClick={() => void resolveConflict('local')}>
            用本地覆盖服务器
          </Button>
        </>
      }
    >
      {conflict ? (
        <dl className="grid grid-cols-2 gap-2 rounded-xl border border-line px-3 py-3 text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-muted">本地基线</dt>
            <dd className="font-mono text-ink">v{conflict.localRevision}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted">服务器版本</dt>
            <dd className="font-mono text-ink">v{conflict.remoteRevision}</dd>
          </div>
        </dl>
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-muted">
        选择「以服务器为准」会先导出本地草稿备份，再重新载入服务器内容；选择「用本地覆盖服务器」会以当前本地内容直接推送。
      </p>
    </Modal>
  )
}
