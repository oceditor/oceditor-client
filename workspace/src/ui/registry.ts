import { useSyncExternalStore } from 'react'
import type { ModCommand, ModTab } from '@oceditor/core'

/** 侧边栏导航项：内置项 + 模组声明项共用同一结构。 */
export interface NavItem {
  path: string
  label: string
  icon: string
  modId?: string
}

export const BUILTIN_NAV: readonly NavItem[] = [
  { path: 'overview', label: '总览', icon: 'home' },
  { path: 'characters', label: '角色', icon: 'users' },
  { path: 'world', label: '世界观', icon: 'globe' },
  { path: 'graph', label: '关系图谱', icon: 'share' },
  { path: 'timeline', label: '时间线', icon: 'clock' },
  { path: 'maps', label: '地图', icon: 'map' },
  { path: 'write', label: '正文写作', icon: 'pen' },
  { path: 'assets', label: '素材库', icon: 'image' },
  { path: 'versions', label: '版本历史', icon: 'history' },
  { path: 'trash', label: '回收站', icon: 'trash' },
  { path: 'settings', label: '工程设置', icon: 'settings' }
]

interface RegisteredMod {
  modId: string
  tabs: ModTab[]
}

const registry = new Map<string, RegisteredMod>()
const listeners = new Set<() => void>()
let snapshot: NavItem[] = [...BUILTIN_NAV]
let version = 0

function rebuild(): void {
  const items: NavItem[] = [...BUILTIN_NAV]
  for (const entry of registry.values()) {
    for (const tab of entry.tabs) {
      if (tab.placement !== 'project') continue
      items.push({
        path: `mod/${entry.modId}/${tab.id}`,
        label: tab.titleKey,
        icon: tab.icon,
        modId: entry.modId
      })
    }
  }
  snapshot = items
  version += 1
  for (const listener of listeners) listener()
}

export function registerModTabs(modId: string, tabs: readonly ModTab[]): void {
  if (tabs.length === 0) {
    registry.delete(modId)
  } else {
    registry.set(modId, { modId, tabs: [...tabs] })
  }
  rebuild()
}

export function unregisterMod(modId: string): void {
  let changed = registry.delete(modId)
  if (unregisterModCommands(modId)) changed = true
  if (changed) rebuild()
}

export function listNavItems(): NavItem[] {
  return snapshot
}

export function getNavVersion(): number {
  return version
}

export function subscribeNav(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNavItems(): NavItem[] {
  return useSyncExternalStore(subscribeNav, listNavItems, listNavItems)
}

export function findModTab(modId: string, tabId: string): ModTab | null {
  const entry = registry.get(modId)
  return entry?.tabs.find((tab) => tab.id === tabId) ?? null
}

export function registeredModIds(): string[] {
  return [...registry.keys()]
}

/** 模组声明的命令：进入命令面板，执行时回到模组 WASM。 */
export interface ModCommandItem {
  modId: string
  id: string
  title: string
  name: string
}

const commandRegistry = new Map<string, ModCommandItem[]>()
const commandListeners = new Set<() => void>()
let commandSnapshot: ModCommandItem[] = []

function rebuildCommands(): void {
  commandSnapshot = [...commandRegistry.values()].flat()
  for (const listener of commandListeners) listener()
}

export function registerModCommands(modId: string, commands: readonly ModCommand[]): void {
  if (commands.length === 0) {
    commandRegistry.delete(modId)
  } else {
    commandRegistry.set(
      modId,
      commands.map((command) => ({
        modId,
        id: command.id,
        title: command.titleKey,
        name: command.action.name
      }))
    )
  }
  rebuildCommands()
}

export function unregisterModCommands(modId: string): boolean {
  if (!commandRegistry.delete(modId)) return false
  rebuildCommands()
  return true
}

export function listModCommands(): ModCommandItem[] {
  return commandSnapshot
}

export function subscribeModCommands(listener: () => void): () => void {
  commandListeners.add(listener)
  return () => commandListeners.delete(listener)
}

export function useModCommands(): ModCommandItem[] {
  return useSyncExternalStore(subscribeModCommands, listModCommands, listModCommands)
}
