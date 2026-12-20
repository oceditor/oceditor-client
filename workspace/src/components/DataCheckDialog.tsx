import { useEffect, useRef, useState } from 'react'
import { inspectProject, type RepairReport } from '@oceditor/core'
import { useAppStore } from '../app/store'
import { Badge, Button, Modal } from './ui'

/**
 * 打开工程数秒后执行一次数据检查；发现异常时提示，并允许一键修复安全项。
 */
export function DataCheckGate() {
  const project = useAppStore((state) => state.project)
  const applyRepair = useAppStore((state) => state.applyRepair)
  const toast = useAppStore((state) => state.toast)
  const [report, setReport] = useState<RepairReport | null>(null)
  const [open, setOpen] = useState(false)
  const checkedRef = useRef<string | null>(null)
  const projectId = project?.id ?? null

  useEffect(() => {
    if (!project || !projectId) return
    if (checkedRef.current === projectId) return
    checkedRef.current = projectId
    const timer = window.setTimeout(() => {
      const result = inspectProject(project)
      if (result.issues.length > 0) {
        setReport(result)
        setOpen(true)
      }
    }, 4000)
    return () => window.clearTimeout(timer)
    // 仅在切换工程时检查一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  const handleRepair = () => {
    const result = applyRepair(true)
    if (!result) return
    setReport(result.report)
    if (result.fixed === 0) {
      toast('没有可自动修复的安全项', 'info')
      return
    }
    toast(`已修复 ${result.fixed} 项数据问题`, 'success')
    if (result.remaining === 0) setOpen(false)
  }

  if (!report) return null

  return (
    <Modal
      open={open}
      onOpenChange={setOpen}
      title="数据检查"
      description="打开工程后发现一些可能影响使用的问题。安全项可自动修复，其余项建议手动确认。"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge tone="warning">共 {report.issues.length} 项</Badge>
        <Badge tone="danger">可安全修复 {report.safeCount}</Badge>
        {report.riskyCount > 0 ? <Badge tone="neutral">需人工确认 {report.riskyCount}</Badge> : null}
      </div>
      <ul className="mt-3 max-h-64 space-y-1.5 overflow-auto text-xs">
        {report.issues.slice(0, 30).map((issue) => (
          <li key={issue.id} className="rounded border border-line bg-raised/60 px-2 py-1.5">
            <span className={issue.safe ? 'text-success' : 'text-warning'}>
              {issue.safe ? '可修复' : '需确认'}
            </span>
            <span className="mx-1.5 text-muted">·</span>
            <span className="text-ink">{issue.message}</span>
            <span className="ml-2 font-mono text-[10px] text-muted">{issue.path}</span>
          </li>
        ))}
        {report.issues.length > 30 ? (
          <li className="px-2 py-1 text-muted">还有 {report.issues.length - 30} 项未显示…</li>
        ) : null}
      </ul>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button onClick={() => setOpen(false)}>稍后处理</Button>
        {report.safeCount > 0 ? (
          <Button variant="primary" onClick={handleRepair}>
            自动修复安全项
          </Button>
        ) : null}
      </div>
    </Modal>
  )
}
