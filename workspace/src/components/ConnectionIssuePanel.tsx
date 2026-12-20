import { Badge, Button } from './ui'
import { describeConnectionIssue, type ConnectionIssue } from '../data/connectionIssue'

interface ConnectionIssuePanelProps {
  issue: ConnectionIssue | null
  /** 可选的“重试”动作；不传则不渲染按钮。 */
  onRetry?: () => void
  retrying?: boolean
}

/**
 * 连接失败明细：标题 + 原因 + 可操作建议 + 原始错误码。
 * 目的不是好看，而是让人能照着提示自己修好。
 */
export function ConnectionIssuePanel({ issue, onRetry, retrying }: ConnectionIssuePanelProps) {
  if (!issue) return null

  return (
    <div className="space-y-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-[11px] leading-relaxed">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-danger">{issue.title}</span>
        <Badge tone={issue.retryable ? 'warning' : 'danger'}>
          {issue.retryable ? '可重试' : '不自动重试'}
        </Badge>
      </div>
      <p className="text-ink">{issue.detail}</p>
      <p className="text-muted">建议：{issue.hint}</p>
      <p className="font-mono text-[10px] text-muted">{describeConnectionIssue(issue)}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" disabled={retrying} onClick={onRetry}>
          {retrying ? '重试中…' : '立即重试'}
        </Button>
      ) : null}
    </div>
  )
}
