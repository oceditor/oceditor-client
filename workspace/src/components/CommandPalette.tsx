import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createCharacter, createDocument, createWorldEntry, searchEntities, type EntityKind } from '@oceditor/core'
import { cycleTheme, THEME_LABELS, useAppStore } from '../app/store'
import { runModCommand } from '../mod/runtime'
import { useModCommands } from '../ui/registry'
import { Icon, Input, Modal, cn } from './ui'

interface PaletteItem {
  id: string
  group: string
  title: string
  subtitle?: string
  run: () => void
}

export function CommandPalette({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const searchIndex = useAppStore((state) => state.searchIndex)
  const updateEntity = useAppStore((state) => state.updateEntity)
  const exportProject = useAppStore((state) => state.exportProject)
  const setTheme = useAppStore((state) => state.setTheme)
  const theme = useAppStore((state) => state.theme)
  const modCommands = useModCommands()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActive(0)
    }
  }, [open])

  const kindPath: Record<EntityKind, string> = {
    character: 'characters',
    worldEntry: 'world',
    relation: 'graph',
    event: 'timeline',
    map: 'maps',
    document: 'write'
  }

  const items = useMemo<PaletteItem[]>(() => {
    if (!project) return []
    const pid = project.id
    const commands: PaletteItem[] = [
      {
        id: 'cmd-overview',
        group: '跳转',
        title: '工程总览',
        run: () => navigate(`/p/${pid}/overview`)
      },
      {
        id: 'cmd-characters',
        group: '跳转',
        title: '角色',
        run: () => navigate(`/p/${pid}/characters`)
      },
      {
        id: 'cmd-world',
        group: '跳转',
        title: '世界观百科',
        run: () => navigate(`/p/${pid}/world`)
      },
      {
        id: 'cmd-graph',
        group: '跳转',
        title: '关系图谱',
        run: () => navigate(`/p/${pid}/graph`)
      },
      {
        id: 'cmd-timeline',
        group: '跳转',
        title: '时间线',
        run: () => navigate(`/p/${pid}/timeline`)
      },
      {
        id: 'cmd-maps',
        group: '跳转',
        title: '地图',
        run: () => navigate(`/p/${pid}/maps`)
      },
      {
        id: 'cmd-write',
        group: '跳转',
        title: '正文写作',
        run: () => navigate(`/p/${pid}/write`)
      },
      {
        id: 'cmd-assets',
        group: '跳转',
        title: '素材库',
        run: () => navigate(`/p/${pid}/assets`)
      },
      {
        id: 'cmd-versions',
        group: '跳转',
        title: '版本历史',
        run: () => navigate(`/p/${pid}/versions`)
      },
      {
        id: 'cmd-trash',
        group: '跳转',
        title: '回收站',
        run: () => navigate(`/p/${pid}/trash`)
      },
      {
        id: 'cmd-settings',
        group: '跳转',
        title: '工程设置',
        run: () => navigate(`/p/${pid}/settings`)
      },
      {
        id: 'cmd-new-character',
        group: '新建',
        title: '新建角色',
        run: () => {
          const character = createCharacter()
          updateEntity('character', character)
          navigate(`/p/${pid}/characters/${character.id}`)
        }
      },
      {
        id: 'cmd-new-entry',
        group: '新建',
        title: '新建世界观条目',
        run: () => {
          const category =
            project.settings.categories.find((item) => item.name === '未分类') ?? project.settings.categories[0]
          if (!category) return
          const entry = createWorldEntry({ categoryId: category.id })
          updateEntity('worldEntry', entry)
          navigate(`/p/${pid}/world/${entry.id}`)
        }
      },
      {
        id: 'cmd-new-doc',
        group: '新建',
        title: '新建章节',
        run: () => {
          const doc = createDocument({ order: project.entities.documents.length })
          updateEntity('document', doc)
          navigate(`/p/${pid}/write/${doc.id}`)
        }
      },
      {
        id: 'cmd-export',
        group: '命令',
        title: '导出工程（.oce）',
        run: () => void exportProject('oce')
      },
      {
        id: 'cmd-theme',
        group: '命令',
        title: `切换主题（当前：${THEME_LABELS[theme]}）`,
        run: () => setTheme(cycleTheme(theme))
      }
    ]

    for (const command of modCommands) {
      commands.push({
        id: `mod-${command.modId}-${command.id}`,
        group: '模组',
        title: command.title,
        subtitle: command.modId,
        run: () => {
          void runModCommand(command.modId, command.name)
            .then((text) => {
              if (text) useAppStore.getState().toast(text, 'success')
            })
            .catch((error) => {
              useAppStore
                .getState()
                .toast(
                  `模组命令失败：${error instanceof Error ? error.message : String(error)}`,
                  'error'
                )
            })
        }
      })
    }

    const trimmed = query.trim().toLowerCase()
    const matchedCommands = trimmed
      ? commands.filter((item) => item.title.toLowerCase().includes(trimmed))
      : commands.slice(0, 8)

    if (!trimmed || !searchIndex) return matchedCommands

    const hits = searchEntities(searchIndex, query, { limit: 12 }).map<PaletteItem>((hit) => ({
      id: `hit-${hit.kind}-${hit.refId}`,
      group:
        hit.kind === 'character'
          ? '角色'
          : hit.kind === 'worldEntry'
            ? '条目'
            : hit.kind === 'document'
              ? '正文'
              : hit.kind === 'relation'
                ? '关系'
                : hit.kind === 'map'
                  ? '地图'
                  : '事件',
      title: hit.title,
      subtitle: hit.subtitle,
      run: () =>
        navigate(
          hit.kind === 'relation'
            ? `/p/${pid}/graph`
            : `/p/${pid}/${kindPath[hit.kind]}/${hit.refId}`
        )
    }))
    return [...hits, ...matchedCommands.filter((item) => item.group !== '跳转')]
  }, [project, query, searchIndex, theme, navigate, updateEntity, exportProject, setTheme, modCommands])

  useEffect(() => {
    setActive(0)
  }, [query])

  const select = (item: PaletteItem | undefined) => {
    if (!item) return
    onOpenChange(false)
    item.run()
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="命令面板" description="搜索实体或执行命令">
      <Input
        autoFocus
        value={query}
        placeholder="输入名称或命令，例如「角色」「导出」…"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setActive((index) => Math.min(items.length - 1, index + 1))
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setActive((index) => Math.max(0, index - 1))
          } else if (event.key === 'Enter') {
            event.preventDefault()
            select(items[active])
          }
        }}
      />
      <div className="mt-3 max-h-[50vh] overflow-auto">
        {items.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">没有匹配结果</p>
        ) : (
          items.map((item, index) => (
            <button
              key={item.id}
              type="button"
              onMouseEnter={() => setActive(index)}
              onClick={() => select(item)}
              className={cn(
                'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left transition',
                index === active ? 'bg-raised' : 'hover:bg-raised/60'
              )}
            >
              <span className="flex h-6 w-6 items-center justify-center rounded bg-surface text-muted">
                <Icon name={item.group === '命令' || item.group === '模组' ? 'command' : 'search'} size={13} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{item.title}</span>
                {item.subtitle ? (
                  <span className="block truncate text-xs text-muted">{item.subtitle}</span>
                ) : null}
              </span>
              <span className="text-[11px] text-muted">{item.group}</span>
            </button>
          ))
        )}
      </div>
      <p className="mt-3 text-[11px] text-muted">↑↓ 选择 · Enter 打开 · Esc 关闭</p>
    </Modal>
  )
}
