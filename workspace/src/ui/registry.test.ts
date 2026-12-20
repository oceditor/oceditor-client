import { beforeEach, describe, expect, it } from 'vitest'
import type { ModTab } from '@oceditor/core'
import { BUILTIN_NAV, findModTab, listNavItems, registerModTabs, unregisterMod } from './registry'

const tab: ModTab = {
  id: 'notes.panel',
  titleKey: '笔记',
  icon: 'notebook',
  placement: 'project',
  view: { type: 'list', source: { kind: 'entity', entityKind: 'character' }, fields: ['name'] }
}

describe('导航注册表', () => {
  beforeEach(() => {
    unregisterMod('example.notes')
  })

  it('初始只有内置导航', () => {
    expect(listNavItems().length).toBe(BUILTIN_NAV.length)
  })

  it('注册模组标签页后追加导航项', () => {
    registerModTabs('example.notes', [tab])
    const items = listNavItems()
    expect(items.length).toBe(BUILTIN_NAV.length + 1)
    expect(items.at(-1)).toMatchObject({
      path: 'mod/example.notes/notes.panel',
      label: '笔记',
      modId: 'example.notes'
    })
    expect(findModTab('example.notes', 'notes.panel')?.view.type).toBe('list')
  })

  it('卸载模组后导航项消失', () => {
    registerModTabs('example.notes', [tab])
    unregisterMod('example.notes')
    expect(listNavItems().length).toBe(BUILTIN_NAV.length)
    expect(findModTab('example.notes', 'notes.panel')).toBeNull()
  })

  it('global 占位的标签页不进入项目侧边栏', () => {
    registerModTabs('example.notes', [{ ...tab, placement: 'global' }])
    expect(listNavItems().length).toBe(BUILTIN_NAV.length)
  })
})
