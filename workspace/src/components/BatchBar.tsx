import type { ReactNode } from 'react'
import { Button, Icon } from './ui'

export function BatchBar({
  count,
  onClear,
  children
}: {
  count: number
  onClear?: () => void
  children?: ReactNode
}) {
  if (count <= 0) return null
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm text-ink">
      <span className="font-medium">已选 {count} 项</span>
      {children}
      {onClear ? (
        <Button size="sm" variant="ghost" onClick={onClear} className="ml-auto">
          <Icon name="close" />
          取消选择
        </Button>
      ) : null}
    </div>
  )
}
