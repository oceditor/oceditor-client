import { useCallback, useRef, useState } from 'react'

export interface SelectionApi {
  selected: Set<string>
  count: number
  isSelected(id: string): boolean
  toggle(id: string, event?: { shiftKey?: boolean } | null): void
  selectAll(ids: string[]): void
  clear(): void
  setSelected(ids: string[]): void
}

/** 支持全选、反选与 Shift 连选的轻量选择状态。order 用于确定连选区间。 */
export function useSelection(order: string[] = []): SelectionApi {
  const [selected, setSelectedState] = useState<Set<string>>(new Set())
  const anchorRef = useRef<string | null>(null)

  const toggle = useCallback(
    (id: string, event?: { shiftKey?: boolean } | null) => {
      setSelectedState((current) => {
        const next = new Set(current)
        if (event?.shiftKey && anchorRef.current) {
          const from = order.indexOf(anchorRef.current)
          const to = order.indexOf(id)
          if (from >= 0 && to >= 0) {
            const [start, end] = from < to ? [from, to] : [to, from]
            const shouldSelect = !current.has(id)
            for (let index = start; index <= end; index += 1) {
              const target = order[index]
              if (!target) continue
              if (shouldSelect) next.add(target)
              else next.delete(target)
            }
            anchorRef.current = id
            return next
          }
        }
        if (next.has(id)) next.delete(id)
        else next.add(id)
        anchorRef.current = id
        return next
      })
    },
    [order]
  )

  const selectAll = useCallback((ids: string[]) => {
    setSelectedState((current) => (current.size === ids.length ? new Set() : new Set(ids)))
  }, [])

  const clear = useCallback(() => {
    anchorRef.current = null
    setSelectedState(new Set())
  }, [])

  const setSelected = useCallback((ids: string[]) => {
    anchorRef.current = null
    setSelectedState(new Set(ids))
  }, [])

  return {
    selected,
    count: selected.size,
    isSelected: (id: string) => selected.has(id),
    toggle,
    selectAll,
    clear,
    setSelected
  }
}
