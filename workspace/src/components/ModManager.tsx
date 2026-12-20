import { useMemo, useRef, useState } from 'react'
import type { CapabilityName } from '@oceditor/core'
import { Badge, Button, Checkbox, Icon, Modal, Spinner, cn } from './ui'
import {
  installModPackage,
  previewModPackage,
  useModsStore,
  type ModAuditEntry,
  type ModPreview
} from '../mod/runtime'
import { useAppStore } from '../app/store'

const CAPABILITY_LABELS: Record<CapabilityName, string> = {
  repoRead: '读取工程与历史',
  repoWrite: '写入工程（经提交管线）',
  entity: '读写六类实体',
  hooks: '提交钩子（可改写批次）',
  search: '搜索与索引读取',
  assets: '素材读写与删除',
  export: '请求导出（只读渲染）',
  ui: '注册标签页与命令',
  theme: '覆盖主题 token',
  storage: '模组命名空间 KV（5 MiB）',
  notify: '发送通知',
  modData: '模组自有 SQL 表'
}

const SENSITIVE_CAPABILITIES = new Set<CapabilityName>(['repoWrite', 'entity', 'hooks', 'assets', 'modData'])

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function CapabilityChips({ capabilities }: { capabilities: readonly CapabilityName[] }) {
  if (capabilities.length === 0) return <span className="text-xs text-muted">无额外能力</span>
  return (
    <div className="flex flex-wrap gap-1">
      {capabilities.map((capability) => (
        <span
          key={capability}
          title={CAPABILITY_LABELS[capability]}
          className={cn(
            'rounded px-1.5 py-0.5 text-[11px]',
            SENSITIVE_CAPABILITIES.has(capability)
              ? 'bg-warning-soft text-warning'
              : 'bg-raised text-muted'
          )}
        >
          {CAPABILITY_LABELS[capability]}
        </span>
      ))}
    </div>
  )
}

function TrustBadge({ trust }: { trust: 'verified' | 'developer' }) {
  return trust === 'verified' ? (
    <Badge tone="success">签名可信</Badge>
  ) : (
    <Badge tone="warning">开发者模式</Badge>
  )
}

function AuditList({ audit }: { audit: ModAuditEntry[] }) {
  if (audit.length === 0) return <p className="text-xs text-muted">暂无审计记录。</p>
  return (
    <ul className="space-y-1 text-xs">
      {audit.slice(0, 12).map((entry, index) => (
        <li
          key={`${entry.at}-${index}`}
          className={cn(
            'flex flex-wrap gap-x-2',
            entry.tone === 'error' ? 'text-danger' : entry.tone === 'warn' ? 'text-warning' : 'text-muted'
          )}
        >
          <span className="font-mono">{formatTime(entry.at)}</span>
          <span className="font-mono">{entry.modId}</span>
          <span>{entry.kind}</span>
          <span className="min-w-0 flex-1 break-all">{entry.detail}</span>
        </li>
      ))}
    </ul>
  )
}

export function ModManager() {
  const records = useModsStore((state) => state.records)
  const loading = useModsStore((state) => state.loading)
  const audit = useModsStore((state) => state.audit)
  const developerMode = useModsStore((state) => state.developerMode)
  const setDeveloperMode = useModsStore((state) => state.setDeveloperMode)
  const setEnabled = useModsStore((state) => state.setEnabled)
  const uninstall = useModsStore((state) => state.uninstall)
  const toast = useAppStore((state) => state.toast)

  const fileRef = useRef<HTMLInputElement | null>(null)
  const [pending, setPending] = useState<{ bytes: Uint8Array; preview: ModPreview } | null>(null)
  const [busy, setBusy] = useState(false)

  const sorted = useMemo(
    () => [...records].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name)),
    [records]
  )

  async function handlePick(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const preview = await previewModPackage(bytes)
      setPending({ bytes, preview })
    } catch (error) {
      toast(`无法读取模组包：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmInstall() {
    if (!pending) return
    setBusy(true)
    try {
      const record = await installModPackage(pending.bytes)
      toast(`已安装「${record.name}」v${record.version}`, 'success')
      setPending(null)
    } catch (error) {
      toast(`安装失败：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function handleToggle(id: string, enabled: boolean) {
    try {
      await setEnabled(id, enabled)
    } catch (error) {
      toast(`操作失败：${error instanceof Error ? error.message : String(error)}`, 'error')
    }
  }

  async function handleUninstall(id: string, name: string) {
    if (!window.confirm(`卸载「${name}」会删除其安装记录与模组数据，确定继续？`)) return
    try {
      await uninstall(id)
      toast(`已卸载「${name}」`, 'info')
    } catch (error) {
      toast(`卸载失败：${error instanceof Error ? error.message : String(error)}`, 'error')
    }
  }

  const preview = pending?.preview ?? null
  const installable = preview !== null && preview.trust !== null

  return (
    <section className="card-pad space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="section-title">模组</h2>
          <p className="mt-1 text-xs text-muted">
            安装 <code className="font-mono">.ocmod</code> 包；模组只能使用声明式标签页、主题 token
            与白名单能力，不能访问文件、进程或网络。
          </p>
        </div>
        <div className="flex gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".ocmod,application/zip"
            className="hidden"
            onChange={(event) => void handlePick(event.target.files?.[0])}
          />
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            安装模组…
          </Button>
        </div>
      </div>

      <Checkbox
        checked={developerMode}
        onChange={(checked) => void setDeveloperMode(checked)}
        label="开发者模式：允许安装未签名或公钥未知的模组（仅本机生效）"
      />

      {loading ? (
        <Spinner label="读取已安装模组…" />
      ) : sorted.length === 0 ? (
        <p className="text-sm text-muted">尚未安装任何模组。</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {sorted.map((record) => (
            <li key={record.id} className="space-y-2 px-3 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">{record.name}</span>
                <span className="font-mono text-xs text-muted">v{record.version}</span>
                <TrustBadge trust={record.trust} />
                {record.enabled ? null : <Badge tone="neutral">已禁用</Badge>}
                <span className="ml-auto flex items-center gap-2">
                  <Button size="sm" onClick={() => void handleToggle(record.id, !record.enabled)}>
                    {record.enabled ? '禁用' : '启用'}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => void handleUninstall(record.id, record.name)}
                  >
                    卸载
                  </Button>
                </span>
              </div>
              <p className="text-xs text-muted">
                发布者 {record.publisher} · {record.id} · {formatSize(record.sizeBytes)} · 安装于{' '}
                {formatTime(record.installedAt)}
              </p>
              <CapabilityChips capabilities={record.capabilities} />
              {record.tabs.length > 0 || record.commands.length > 0 ? (
                <p className="text-xs text-muted">
                  贡献：{record.tabs.length} 个标签页 · {record.commands.length} 条命令
                  {Object.keys(record.theme).length > 0
                    ? ` · ${Object.keys(record.theme).length} 个主题 token`
                    : ''}
                </p>
              ) : null}
              {record.disabledReason ? (
                <p className="text-xs text-danger">自动禁用原因：{record.disabledReason}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-ink">审计日志</h3>
          <Button size="sm" variant="ghost" onClick={() => useModsStore.getState().clearAudit()}>
            清空
          </Button>
        </div>
        <AuditList audit={audit} />
      </div>

      <Modal
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
        title={preview ? `安装「${preview.pkg.manifest.name}」` : '安装模组'}
        description="请确认模组声明的能力；安装后可在列表中随时禁用或卸载。"
        footer={
          <>
            <Button onClick={() => setPending(null)} disabled={busy}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={!installable || busy}
              onClick={() => void handleConfirmInstall()}
            >
              {busy ? '安装中…' : installable ? '授权并安装' : '无法安装'}
            </Button>
          </>
        }
      >
        {preview ? (
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-2 gap-2 rounded-xl border border-line px-3 py-2 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-muted">标识</dt>
                <dd className="min-w-0 truncate font-mono text-ink" title={preview.pkg.manifest.id}>
                  {preview.pkg.manifest.id}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">版本</dt>
                <dd className="font-mono text-ink">{preview.pkg.manifest.version}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">发布者</dt>
                <dd className="min-w-0 truncate text-ink">{preview.pkg.manifest.publisher}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">体积</dt>
                <dd className="text-ink">{formatSize(preview.pkg.totalBytes)}</dd>
              </div>
            </dl>

            <div className="flex items-center gap-2">
              <span className="text-xs text-muted">信任状态</span>
              {preview.trust ? (
                <TrustBadge trust={preview.trust} />
              ) : (
                <Badge tone="danger">未通过</Badge>
              )}
            </div>

            <div className="space-y-1">
              <span className="text-xs text-muted">申请能力</span>
              <CapabilityChips capabilities={preview.pkg.manifest.capabilities} />
            </div>

            <p className="text-xs leading-relaxed text-muted">
              贡献：{preview.pkg.ui.tabs.length} 个标签页 · {preview.pkg.ui.commands.length} 条命令 ·{' '}
              {Object.keys(preview.pkg.theme).length} 个主题 token
            </p>

            {preview.error ? (
              <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs leading-relaxed text-danger">
                {preview.error}
                {preview.errorCode === 'unsigned_mod' || preview.errorCode === 'publisher_untrusted' ? (
                  <span className="mt-1 block text-muted">
                    可在上方开启「开发者模式」后重新安装，或在可信公钥表中登记该发布者。
                  </span>
                ) : null}
              </p>
            ) : (
              <p className="flex items-start gap-1.5 rounded-lg bg-raised px-3 py-2 text-xs leading-relaxed text-muted">
                <Icon name="settings" size={14} />
                安装即表示授权上述能力；模组始终无法访问文件系统、进程、网络套接字、剪贴板或原始 SQL。
              </p>
            )}
          </div>
        ) : null}
      </Modal>
    </section>
  )
}
