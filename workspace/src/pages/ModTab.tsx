import { ENTITY_KIND_TO_COLLECTION } from '@oceditor/core'
import { useParams } from 'react-router-dom'
import { useAppStore } from '../app/store'
import { findModTab } from '../ui/registry'

function renderValue(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(renderValue).join('、')
  return '…'
}

/**
 * 模组标签页宿主：只渲染声明式 view（当前实现 list 类型）。
 * 这里不执行模组代码，数据全部来自工程自身的实体集合。
 */
export function ModTabPage() {
  const { modId, tabId } = useParams()
  const project = useAppStore((state) => state.project)
  const tab = modId && tabId ? findModTab(modId, tabId) : null

  if (!tab) {
    return (
      <div className="space-y-2">
        <h1 className="page-title">模组页面不可用</h1>
        <p className="text-sm text-muted">该模组未安装或已被禁用。</p>
      </div>
    )
  }

  if (tab.view.type !== 'list' || !tab.view.source) {
    return (
      <div className="space-y-2">
        <h1 className="page-title">{tab.titleKey}</h1>
        <p className="text-sm text-muted">
          当前宿主仅实现 list 视图；{tab.view.type} 视图将在后续宿主版本提供。
        </p>
      </div>
    )
  }

  const collection = ENTITY_KIND_TO_COLLECTION[tab.view.source.entityKind]
  const items = project
    ? (project.entities[collection] as unknown as Array<Record<string, unknown>>).filter(
        (item) => !item.deletedAt
      )
    : []
  const fields = tab.view.fields.length > 0 ? tab.view.fields : ['id']

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h1 className="page-title">{tab.titleKey}</h1>
        <span className="text-xs text-muted">{modId}</span>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted">该模组视图暂无可展示的数据。</p>
      ) : (
        <div className="card divide-y divide-line">
          {items.map((item) => (
            <div key={String(item.id)} className="flex flex-wrap gap-x-6 gap-y-1 px-4 py-3 text-sm">
              {fields.map((field) => (
                <span key={field} className="min-w-0">
                  <span className="mr-1 text-muted">{field}</span>
                  <span className="text-ink">{renderValue(item[field])}</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
