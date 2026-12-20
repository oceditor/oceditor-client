import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  liveList,
  newId,
  type Category,
  type Era,
  type FieldDef,
  type FieldType,
  type RelationType
} from '@oceditor/core'
import { useAppStore } from '../app/store'
import { errorMessage, type ExportFormat } from '../data/repository'
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Textarea,
  cn
} from '../components/ui'

const TABS = [
  { key: 'basic', label: '基本信息' },
  { key: 'fields', label: '字段定义' },
  { key: 'categories', label: '分类' },
  { key: 'relations', label: '关系类型' },
  { key: 'eras', label: '纪年' },
  { key: 'io', label: '导出导入' },
  { key: 'danger', label: '危险区' }
] as const

type TabKey = (typeof TABS)[number]['key']

const SCOPES = ['character', 'worldEntry'] as const
type Scope = (typeof SCOPES)[number]

const SCOPE_LABELS: Record<Scope, string> = {
  character: '角色',
  worldEntry: '世界条目'
}

const FIELD_TYPES: ReadonlyArray<{ value: FieldType; label: string }> = [
  { value: 'text', label: '单行文本' },
  { value: 'longtext', label: '多行文本' },
  { value: 'number', label: '数字' },
  { value: 'date', label: '日期' },
  { value: 'select', label: '单选' },
  { value: 'multiSelect', label: '多选' },
  { value: 'tags', label: '标签' },
  { value: 'rating', label: '评分' },
  { value: 'boolean', label: '布尔' }
]

const COLOR_PALETTE = [
  'teal',
  'rose',
  'amber',
  'violet',
  'orange',
  'sky',
  'stone',
  'slate',
  'red',
  'pink',
  'emerald',
  'blue'
] as const

/** 用户为分类/类型选的内容色，保持原色；只补一圈不透明的描边保证深色下也可分辨。 */
const COLOR_CLASSES: Record<string, string> = {
  teal: 'bg-teal-500 ring-1 ring-line',
  rose: 'bg-rose-500 ring-1 ring-line',
  amber: 'bg-amber-500 ring-1 ring-line',
  violet: 'bg-violet-500 ring-1 ring-line',
  orange: 'bg-orange-500 ring-1 ring-line',
  sky: 'bg-sky-500 ring-1 ring-line',
  stone: 'bg-stone-500 ring-1 ring-line',
  slate: 'bg-slate-500 ring-1 ring-line',
  red: 'bg-red-500 ring-1 ring-line',
  pink: 'bg-pink-500 ring-1 ring-line',
  emerald: 'bg-emerald-500 ring-1 ring-line',
  blue: 'bg-blue-500 ring-1 ring-line'
}

const EXPORT_OPTIONS: ReadonlyArray<{ format: ExportFormat; label: string }> = [
  { format: 'oce', label: '导出 .oce 工程包' },
  { format: 'json', label: '导出 JSON' },
  { format: 'md', label: '导出 Markdown（zip）' },
  { format: 'html', label: '导出 HTML' }
]

function fieldTypeLabel(type: FieldType): string {
  return FIELD_TYPES.find((item) => item.value === type)?.label ?? type
}

function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {COLOR_PALETTE.map((color) => (
        <button
          key={color}
          type="button"
          title={color}
          aria-label={`颜色 ${color}`}
          onClick={() => onChange(color)}
          className={cn(
            'h-7 w-7 rounded-full border-2 transition',
            COLOR_CLASSES[color] ?? 'bg-slate-400',
            value === color ? 'border-ink' : 'border-transparent'
          )}
        />
      ))}
    </div>
  )
}

interface FieldDraft {
  label: string
  type: FieldType
  group: string
  required: boolean
}

interface ConfirmState {
  title: string
  description: string
  confirmLabel: string
  success: string
  action: () => Promise<void>
}

export function ProjectSettingsPage() {
  const navigate = useNavigate()
  const project = useAppStore((state) => state.project)
  const updateProjectMeta = useAppStore((state) => state.updateProjectMeta)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const exportProject = useAppStore((state) => state.exportProject)
  const importProject = useAppStore((state) => state.importProject)
  const deleteProject = useAppStore((state) => state.deleteProject)
  const toast = useAppStore((state) => state.toast)

  const [tab, setTab] = useState<TabKey>('basic')

  const [metaName, setMetaName] = useState(project?.name ?? '')
  const [metaDescription, setMetaDescription] = useState(project?.description ?? '')
  const [metaSaving, setMetaSaving] = useState(false)

  const [fieldOpen, setFieldOpen] = useState(false)
  const [fieldScope, setFieldScope] = useState<Scope>('character')
  const [fieldEditingId, setFieldEditingId] = useState<string | null>(null)
  const [fieldDraft, setFieldDraft] = useState<FieldDraft>({
    label: '',
    type: 'text',
    group: '基础',
    required: false
  })
  const [fieldSaving, setFieldSaving] = useState(false)

  const [categoryOpen, setCategoryOpen] = useState(false)
  const [categoryEditingId, setCategoryEditingId] = useState<string | null>(null)
  const [categoryDraft, setCategoryDraft] = useState({ name: '', color: 'teal', order: '0' })
  const [categorySaving, setCategorySaving] = useState(false)

  const [relationOpen, setRelationOpen] = useState(false)
  const [relationEditingId, setRelationEditingId] = useState<string | null>(null)
  const [relationDraft, setRelationDraft] = useState({
    name: '',
    color: 'sky',
    directed: false,
    inverseName: ''
  })
  const [relationSaving, setRelationSaving] = useState(false)

  const [eraOpen, setEraOpen] = useState(false)
  const [eraEditingId, setEraEditingId] = useState<string | null>(null)
  const [eraDraft, setEraDraft] = useState({ name: '', startYear: '0', endYear: '', color: 'stone' })
  const [eraSaving, setEraSaving] = useState(false)

  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  const [exporting, setExporting] = useState<ExportFormat | null>(null)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importOverwrite, setImportOverwrite] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importInputKey, setImportInputKey] = useState(0)

  const [deleteConfirm, setDeleteConfirm] = useState('')
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    setMetaName(project?.name ?? '')
    setMetaDescription(project?.description ?? '')
  }, [project?.id, project?.name, project?.description])

  if (!project) {
    return (
      <div>
        <PageHeader title="工程设置" description="管理当前工程的基本信息、字段与导出选项。" />
        <EmptyState
          title="尚未打开工程"
          description="请从欢迎页打开一个工程后再修改工程设置。"
          action={<Button onClick={() => navigate('/')}>返回欢迎页</Button>}
        />
      </div>
    )
  }

  const currentProject = project
  const settings = currentProject.settings

  async function saveMeta() {
    const name = metaName.trim()
    if (!name) {
      toast('工程名称不能为空', 'error')
      return
    }
    setMetaSaving(true)
    try {
      await updateProjectMeta({ name, description: metaDescription })
      toast('基本信息已保存', 'success')
    } catch (error) {
      toast(`保存失败：${errorMessage(error)}`, 'error')
    } finally {
      setMetaSaving(false)
    }
  }

  function openFieldCreate(scope: Scope) {
    setFieldScope(scope)
    setFieldEditingId(null)
    setFieldDraft({ label: '', type: 'text', group: '基础', required: false })
    setFieldOpen(true)
  }

  function openFieldEdit(def: FieldDef) {
    setFieldScope(def.scope)
    setFieldEditingId(def.id)
    setFieldDraft({
      label: def.label,
      type: def.type,
      group: def.group,
      required: Boolean(def.required)
    })
    setFieldOpen(true)
  }

  async function saveField() {
    const label = fieldDraft.label.trim()
    if (!label) {
      toast('请填写字段名称', 'error')
      return
    }
    const group = fieldDraft.group.trim() || '基础'
    const list = settings.fieldDefs
    const nextOrder =
      list
        .filter((item) => item.scope === fieldScope)
        .reduce((max, item) => Math.max(max, item.order), -1) + 1
    setFieldSaving(true)
    try {
      let next: FieldDef[]
      if (fieldEditingId) {
        next = list.map((item) =>
          item.id === fieldEditingId
            ? { ...item, label, type: fieldDraft.type, group, required: fieldDraft.required }
            : item
        )
      } else {
        next = [
          ...list,
          {
            id: newId('fld'),
            scope: fieldScope,
            group,
            label,
            type: fieldDraft.type,
            required: fieldDraft.required,
            order: nextOrder
          }
        ]
      }
      await updateSettings({ fieldDefs: next })
      setFieldOpen(false)
      toast(fieldEditingId ? '字段已更新' : '字段已新增', 'success')
    } catch (error) {
      toast(`保存字段失败：${errorMessage(error)}`, 'error')
    } finally {
      setFieldSaving(false)
    }
  }

  function requestDeleteField(def: FieldDef) {
    setConfirm({
      title: '删除字段',
      description: `删除字段「${def.label}」后，已有数据将保留但不可见。`,
      confirmLabel: '删除',
      success: '字段已删除',
      action: async () => {
        await updateSettings({ fieldDefs: settings.fieldDefs.filter((item) => item.id !== def.id) })
      }
    })
  }

  async function moveField(scope: Scope, id: string, delta: -1 | 1) {
    const scopeList = [...settings.fieldDefs]
      .filter((item) => item.scope === scope)
      .sort((a, b) => a.order - b.order)
    const index = scopeList.findIndex((item) => item.id === id)
    const target = index + delta
    const first = scopeList[index]
    const second = scopeList[target]
    if (!first || !second) return
    const orderMap = new Map<string, number>(scopeList.map((item, position) => [item.id, position]))
    orderMap.set(first.id, target)
    orderMap.set(second.id, index)
    const next = settings.fieldDefs.map((item) =>
      item.scope === scope ? { ...item, order: orderMap.get(item.id) ?? item.order } : item
    )
    try {
      await updateSettings({ fieldDefs: next })
    } catch (error) {
      toast(`调整顺序失败：${errorMessage(error)}`, 'error')
    }
  }

  function openCategoryCreate() {
    const nextOrder = settings.categories.reduce((max, item) => Math.max(max, item.order), -1) + 1
    setCategoryEditingId(null)
    setCategoryDraft({ name: '', color: 'teal', order: String(nextOrder) })
    setCategoryOpen(true)
  }

  function openCategoryEdit(category: Category) {
    setCategoryEditingId(category.id)
    setCategoryDraft({ name: category.name, color: category.color, order: String(category.order) })
    setCategoryOpen(true)
  }

  async function saveCategory() {
    const name = categoryDraft.name.trim()
    if (!name) {
      toast('请填写分类名称', 'error')
      return
    }
    const order = Number.parseInt(categoryDraft.order, 10)
    if (!Number.isFinite(order)) {
      toast('分类排序必须是整数', 'error')
      return
    }
    setCategorySaving(true)
    try {
      const next = categoryEditingId
        ? settings.categories.map((item) =>
            item.id === categoryEditingId
              ? { ...item, name, color: categoryDraft.color, order }
              : item
          )
        : [
            ...settings.categories,
            {
              id: newId('cat'),
              name,
              color: categoryDraft.color,
              order
            }
          ]
      await updateSettings({ categories: next })
      setCategoryOpen(false)
      toast(categoryEditingId ? '分类已更新' : '分类已新增', 'success')
    } catch (error) {
      toast(`保存分类失败：${errorMessage(error)}`, 'error')
    } finally {
      setCategorySaving(false)
    }
  }

  function requestDeleteCategory(category: Category) {
    const count = currentProject.entities.worldEntries.filter(
      (entry) => entry.categoryId === category.id
    ).length
    setConfirm({
      title: '删除分类',
      description: `删除分类「${category.name}」后，该分类下的 ${count} 条条目不会被删除，但会失去分类归属。`,
      confirmLabel: '删除',
      success: '分类已删除',
      action: async () => {
        await updateSettings({ categories: settings.categories.filter((item) => item.id !== category.id) })
      }
    })
  }

  function openRelationCreate() {
    setRelationEditingId(null)
    setRelationDraft({ name: '', color: 'sky', directed: false, inverseName: '' })
    setRelationOpen(true)
  }

  function openRelationEdit(type: RelationType) {
    setRelationEditingId(type.id)
    setRelationDraft({
      name: type.name,
      color: type.color,
      directed: type.directed,
      inverseName: type.inverseName ?? ''
    })
    setRelationOpen(true)
  }

  async function saveRelation() {
    const name = relationDraft.name.trim()
    if (!name) {
      toast('请填写关系类型名称', 'error')
      return
    }
    const inverseName = relationDraft.inverseName.trim()
    setRelationSaving(true)
    try {
      const next = relationEditingId
        ? settings.relationTypes.map((item) =>
            item.id === relationEditingId
              ? {
                  ...item,
                  name,
                  color: relationDraft.color,
                  directed: relationDraft.directed,
                  inverseName: inverseName || undefined
                }
              : item
          )
        : [
            ...settings.relationTypes,
            {
              id: newId('rtp'),
              name,
              color: relationDraft.color,
              directed: relationDraft.directed,
              inverseName: inverseName || undefined
            }
          ]
      await updateSettings({ relationTypes: next })
      setRelationOpen(false)
      toast(relationEditingId ? '关系类型已更新' : '关系类型已新增', 'success')
    } catch (error) {
      toast(`保存关系类型失败：${errorMessage(error)}`, 'error')
    } finally {
      setRelationSaving(false)
    }
  }

  function requestDeleteRelation(type: RelationType) {
    setConfirm({
      title: '删除关系类型',
      description: `删除关系类型「${type.name}」后，已有关联关系会保留，但不再显示该类型名称。`,
      confirmLabel: '删除',
      success: '关系类型已删除',
      action: async () => {
        await updateSettings({
          relationTypes: settings.relationTypes.filter((item) => item.id !== type.id)
        })
      }
    })
  }

  function openEraCreate() {
    setEraEditingId(null)
    setEraDraft({ name: '', startYear: '0', endYear: '', color: 'stone' })
    setEraOpen(true)
  }

  function openEraEdit(era: Era) {
    setEraEditingId(era.id)
    setEraDraft({
      name: era.name,
      startYear: String(era.startYear),
      endYear: era.endYear === undefined ? '' : String(era.endYear),
      color: era.color
    })
    setEraOpen(true)
  }

  async function saveEra() {
    const name = eraDraft.name.trim()
    if (!name) {
      toast('请填写纪年名称', 'error')
      return
    }
    if (!/^-?\d+$/.test(eraDraft.startYear.trim())) {
      toast('起始年必须是整数', 'error')
      return
    }
    const startYear = Number.parseInt(eraDraft.startYear.trim(), 10)
    const endRaw = eraDraft.endYear.trim()
    if (endRaw && !/^-?\d+$/.test(endRaw)) {
      toast('结束年必须是整数', 'error')
      return
    }
    const endYear = endRaw ? Number.parseInt(endRaw, 10) : undefined
    if (endYear !== undefined && endYear < startYear) {
      toast('结束年不能早于起始年', 'error')
      return
    }
    setEraSaving(true)
    try {
      const next = eraEditingId
        ? settings.eras.map((item) =>
            item.id === eraEditingId
              ? {
                  ...item,
                  name,
                  startYear,
                  endYear,
                  color: eraDraft.color
                }
              : item
          )
        : [
            ...settings.eras,
            {
              id: newId('era'),
              name,
              startYear,
              endYear,
              color: eraDraft.color
            }
          ]
      await updateSettings({ eras: next })
      setEraOpen(false)
      toast(eraEditingId ? '纪年已更新' : '纪年已新增', 'success')
    } catch (error) {
      toast(`保存纪年失败：${errorMessage(error)}`, 'error')
    } finally {
      setEraSaving(false)
    }
  }

  function requestDeleteEra(era: Era) {
    setConfirm({
      title: '删除纪年',
      description: `删除纪年「${era.name}」后，引用该纪年的事件不会删除，但时间显示可能缺失。`,
      confirmLabel: '删除',
      success: '纪年已删除',
      action: async () => {
        await updateSettings({ eras: settings.eras.filter((item) => item.id !== era.id) })
      }
    })
  }

  async function runConfirm() {
    if (!confirm) return
    const current = confirm
    setConfirmBusy(true)
    try {
      await current.action()
      toast(current.success, 'success')
      setConfirm(null)
    } catch (error) {
      toast(`操作失败：${errorMessage(error)}`, 'error')
    } finally {
      setConfirmBusy(false)
    }
  }

  async function handleExport(format: ExportFormat) {
    setExporting(format)
    try {
      await exportProject(format)
    } catch (error) {
      toast(`导出失败：${errorMessage(error)}`, 'error')
    } finally {
      setExporting(null)
    }
  }

  async function handleImport() {
    if (!importFile) {
      toast('请选择要导入的文件', 'error')
      return
    }
    setImporting(true)
    try {
      await importProject(importFile, importOverwrite)
      setImportFile(null)
      setImportOverwrite(false)
      setImportInputKey((value) => value + 1)
    } catch (error) {
      toast(`导入失败：${errorMessage(error)}`, 'error')
    } finally {
      setImporting(false)
    }
  }

  async function handleDeleteProject() {
    if (deleteConfirm !== currentProject.name) {
      toast('请输入完整的工程名称以确认删除', 'error')
      return
    }
    setDeleting(true)
    try {
      await deleteProject(currentProject.id)
      navigate('/')
    } catch (error) {
      toast(`删除失败：${errorMessage(error)}`, 'error')
      setDeleting(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="工程设置"
        description={`${project.name} · revision ${project.revision} · 格式版本 ${project.formatVersion}`}
      />

      <div className="mb-5 flex flex-wrap gap-1.5 border-b border-line pb-2">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={cn(
              'rounded-lg px-3 py-1.5 text-sm transition',
              tab === item.key
                ? 'bg-accent-soft font-medium text-accent'
                : 'text-muted hover:bg-raised hover:text-ink'
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'basic' ? (
        <>
          <section className="card-pad max-w-2xl space-y-4">
            <h2 className="section-title">基本信息</h2>
            <Field label="工程名称 *">
              <Input value={metaName} onChange={(event) => setMetaName(event.target.value)} />
            </Field>
            <Field label="工程描述" hint="简要说明世界观或写作目标，便于在欢迎页识别。">
              <Textarea
                value={metaDescription}
                onChange={(event) => setMetaDescription(event.target.value)}
                rows={4}
                className="min-h-24"
              />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[10px] text-muted">{project.id}</span>
              <Button variant="primary" onClick={() => void saveMeta()} disabled={metaSaving}>
                {metaSaving ? '保存中…' : '保存基本信息'}
              </Button>
            </div>
          </section>
          <section className="card-pad mt-4 max-w-2xl space-y-3">
            <h2 className="section-title">回收站</h2>
            <Field label="保留天数" hint="超过保留天数的内容可在回收站中一键清理。">
              <Input
                type="number"
                min={1}
                max={3650}
                value={settings.trashRetentionDays ?? 30}
                onChange={(event) => {
                  const next = Math.max(1, Math.min(3650, Number(event.target.value) || 30))
                  void updateSettings({ trashRetentionDays: next })
                }}
              />
            </Field>
            <Checkbox
              checked={settings.autoPurgeTrash === true}
              onChange={(checked) => void updateSettings({ autoPurgeTrash: checked })}
              label="打开工程时自动清理过期项"
            />
          </section>
        </>
      ) : null}

      {tab === 'fields' ? (
        <section className="space-y-4">
          <p className="text-xs leading-relaxed text-muted">
            字段定义仅影响角色与世界条目的编辑表单；删除定义不会删除已有数据。
          </p>
          {SCOPES.map((scope) => {
            const defs = settings.fieldDefs
              .filter((item) => item.scope === scope)
              .sort((a, b) => a.order - b.order)
            return (
              <div key={scope} className="card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                  <h2 className="section-title">{SCOPE_LABELS[scope]}字段</h2>
                  <Button size="sm" onClick={() => openFieldCreate(scope)}>
                    新增字段
                  </Button>
                </div>
                {defs.length === 0 ? (
                  <p className="px-4 py-6 text-xs text-muted">暂无字段定义。</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {defs.map((def, index) => (
                      <li key={def.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                        <span className="font-medium text-ink">{def.label}</span>
                        <span className="chip">{fieldTypeLabel(def.type)}</span>
                        <span className="text-xs text-muted">{def.group}</span>
                        {def.required ? <Badge tone="warning">必填</Badge> : null}
                        <span className="text-xs text-muted">order {def.order}</span>
                        <div className="ml-auto flex flex-wrap items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            title="上移"
                            disabled={index === 0}
                            onClick={() => void moveField(scope, def.id, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            title="下移"
                            disabled={index === defs.length - 1}
                            onClick={() => void moveField(scope, def.id, 1)}
                          >
                            ↓
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => openFieldEdit(def)}>
                            编辑
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => requestDeleteField(def)}>
                            删除
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </section>
      ) : null}

      {tab === 'categories' ? (
        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div>
              <h2 className="section-title">分类</h2>
              <p className="mt-1 text-xs text-muted">用于世界观条目归类；删除分类不会删除条目。</p>
            </div>
            <Button size="sm" onClick={openCategoryCreate}>
              新增分类
            </Button>
          </div>
          {settings.categories.length === 0 ? (
            <p className="px-4 py-6 text-xs text-muted">暂无分类。</p>
          ) : (
            <ul className="divide-y divide-line">
              {[...settings.categories]
                .sort((a, b) => a.order - b.order)
                .map((category) => {
                  const count = liveList(project.entities.worldEntries).filter(
                    (entry) => entry.categoryId === category.id
                  ).length
                  return (
                    <li key={category.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                      <span
                        className={cn(
                          'h-3.5 w-3.5 rounded-full',
                          COLOR_CLASSES[category.color] ?? 'bg-slate-400'
                        )}
                      />
                      <span className="font-medium text-ink">{category.name}</span>
                      <span className="chip">{count} 条条目</span>
                      <span className="text-xs text-muted">{category.color}</span>
                      <span className="text-xs text-muted">order {category.order}</span>
                      <div className="ml-auto flex items-center gap-1">
                        <Button size="sm" variant="ghost" onClick={() => openCategoryEdit(category)}>
                          编辑
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => requestDeleteCategory(category)}>
                          删除
                        </Button>
                      </div>
                    </li>
                  )
                })}
            </ul>
          )}
        </section>
      ) : null}

      {tab === 'relations' ? (
        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div>
              <h2 className="section-title">关系类型</h2>
              <p className="mt-1 text-xs text-muted">用于角色、条目之间的关系连线。</p>
            </div>
            <Button size="sm" onClick={openRelationCreate}>
              新增关系类型
            </Button>
          </div>
          {settings.relationTypes.length === 0 ? (
            <p className="px-4 py-6 text-xs text-muted">暂无关系类型。</p>
          ) : (
            <ul className="divide-y divide-line">
              {settings.relationTypes.map((type) => (
                <li key={type.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                  <span
                    className={cn('h-3.5 w-3.5 rounded-full', COLOR_CLASSES[type.color] ?? 'bg-slate-400')}
                  />
                  <span className="font-medium text-ink">{type.name}</span>
                  <Badge tone={type.directed ? 'accent' : 'neutral'}>
                    {type.directed ? '有向' : '无向'}
                  </Badge>
                  {type.inverseName ? (
                    <span className="text-xs text-muted">反向：{type.inverseName}</span>
                  ) : null}
                  <span className="text-xs text-muted">{type.color}</span>
                  <div className="ml-auto flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => openRelationEdit(type)}>
                      编辑
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => requestDeleteRelation(type)}>
                      删除
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {tab === 'eras' ? (
        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div>
              <h2 className="section-title">纪年</h2>
              <p className="mt-1 text-xs text-muted">用于时间线事件的时间标注。</p>
            </div>
            <Button size="sm" onClick={openEraCreate}>
              新增纪年
            </Button>
          </div>
          {settings.eras.length === 0 ? (
            <p className="px-4 py-6 text-xs text-muted">暂无纪年。</p>
          ) : (
            <ul className="divide-y divide-line">
              {settings.eras.map((era) => (
                <li key={era.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                  <span
                    className={cn('h-3.5 w-3.5 rounded-full', COLOR_CLASSES[era.color] ?? 'bg-slate-400')}
                  />
                  <span className="font-medium text-ink">{era.name}</span>
                  <span className="text-xs text-muted">
                    {era.startYear} ~ {era.endYear === undefined ? '至今' : era.endYear}
                  </span>
                  <span className="text-xs text-muted">{era.color}</span>
                  <div className="ml-auto flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => openEraEdit(era)}>
                      编辑
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => requestDeleteEra(era)}>
                      删除
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {tab === 'io' ? (
        <section className="max-w-3xl space-y-4">
          <div className="card-pad space-y-3">
            <h2 className="section-title">导出</h2>
            <p className="text-xs leading-relaxed text-muted">
              导出的 .oce 工程包会包含资产；JSON 只包含工程数据，Markdown 与 HTML 用于阅读与分享。
            </p>
            <div className="flex flex-wrap gap-2">
              {EXPORT_OPTIONS.map((option) => (
                <Button
                  key={option.format}
                  disabled={exporting !== null}
                  onClick={() => void handleExport(option.format)}
                >
                  {exporting === option.format ? '导出中…' : option.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="card-pad space-y-3">
            <h2 className="section-title">导入</h2>
            <Field label="选择 .oce 或 .json 文件">
              <Input
                key={importInputKey}
                type="file"
                accept=".oce,.json,application/json"
                onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
              />
            </Field>
            <Checkbox
              checked={importOverwrite}
              onChange={setImportOverwrite}
              label="覆盖同 ID 工程"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" disabled={!importFile || importing} onClick={() => void handleImport()}>
                {importing ? '导入中…' : '开始导入'}
              </Button>
              {importFile ? <span className="text-xs text-muted">已选择：{importFile.name}</span> : null}
            </div>
          </div>
        </section>
      ) : null}

      {tab === 'danger' ? (
        <section className="card-pad max-w-2xl space-y-3 border-danger/40">
          <h2 className="section-title text-danger">危险区</h2>
          <p className="text-sm leading-relaxed text-muted">
            工程将移入回收站，30 天内可在欢迎页的「工程回收站」恢复；彻底删除后不可恢复。请输入工程名称「{project.name}」确认。
          </p>
          <Field label="工程名称">
            <Input
              value={deleteConfirm}
              onChange={(event) => setDeleteConfirm(event.target.value)}
              placeholder={project.name}
            />
          </Field>
          <Button
            variant="danger"
            disabled={deleteConfirm !== project.name || deleting}
            onClick={() => void handleDeleteProject()}
          >
            {deleting ? '处理中…' : '移入回收站'}
          </Button>
        </section>
      ) : null}

      <Modal
        open={fieldOpen}
        onOpenChange={setFieldOpen}
        title={fieldEditingId ? '编辑字段' : '新增字段'}
        description={`作用范围：${SCOPE_LABELS[fieldScope]}`}
        footer={
          <>
            <Button onClick={() => setFieldOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void saveField()} disabled={fieldSaving}>
              {fieldSaving ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="字段名称 *">
            <Input
              value={fieldDraft.label}
              onChange={(event) => setFieldDraft({ ...fieldDraft, label: event.target.value })}
              placeholder="例如：阵营"
            />
          </Field>
          <Field label="字段类型">
            <Select
              value={fieldDraft.type}
              onChange={(event) =>
                setFieldDraft({ ...fieldDraft, type: event.target.value as FieldType })
              }
            >
              {FIELD_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="分组">
            <Input
              value={fieldDraft.group}
              onChange={(event) => setFieldDraft({ ...fieldDraft, group: event.target.value })}
              placeholder="例如：基础"
            />
          </Field>
          <Checkbox
            checked={fieldDraft.required}
            onChange={(checked) => setFieldDraft({ ...fieldDraft, required: checked })}
            label="必填字段"
          />
        </div>
      </Modal>

      <Modal
        open={categoryOpen}
        onOpenChange={setCategoryOpen}
        title={categoryEditingId ? '编辑分类' : '新增分类'}
        footer={
          <>
            <Button onClick={() => setCategoryOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void saveCategory()} disabled={categorySaving}>
              {categorySaving ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="分类名称 *">
            <Input
              value={categoryDraft.name}
              onChange={(event) => setCategoryDraft({ ...categoryDraft, name: event.target.value })}
            />
          </Field>
          <Field label="颜色">
            <ColorPicker
              value={categoryDraft.color}
              onChange={(color) => setCategoryDraft({ ...categoryDraft, color })}
            />
          </Field>
          <Field label="排序">
            <Input
              type="number"
              value={categoryDraft.order}
              onChange={(event) => setCategoryDraft({ ...categoryDraft, order: event.target.value })}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={relationOpen}
        onOpenChange={setRelationOpen}
        title={relationEditingId ? '编辑关系类型' : '新增关系类型'}
        footer={
          <>
            <Button onClick={() => setRelationOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void saveRelation()} disabled={relationSaving}>
              {relationSaving ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="名称 *">
            <Input
              value={relationDraft.name}
              onChange={(event) => setRelationDraft({ ...relationDraft, name: event.target.value })}
            />
          </Field>
          <Field label="颜色">
            <ColorPicker
              value={relationDraft.color}
              onChange={(color) => setRelationDraft({ ...relationDraft, color })}
            />
          </Field>
          <Checkbox
            checked={relationDraft.directed}
            onChange={(checked) => setRelationDraft({ ...relationDraft, directed: checked })}
            label="有向关系"
          />
          <Field label="反向名称" hint="可留空，例如「师徒」的反向名称是「徒弟」。">
            <Input
              value={relationDraft.inverseName}
              onChange={(event) =>
                setRelationDraft({ ...relationDraft, inverseName: event.target.value })
              }
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={eraOpen}
        onOpenChange={setEraOpen}
        title={eraEditingId ? '编辑纪年' : '新增纪年'}
        footer={
          <>
            <Button onClick={() => setEraOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void saveEra()} disabled={eraSaving}>
              {eraSaving ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="名称 *">
            <Input
              value={eraDraft.name}
              onChange={(event) => setEraDraft({ ...eraDraft, name: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="起始年">
              <Input
                type="number"
                value={eraDraft.startYear}
                onChange={(event) => setEraDraft({ ...eraDraft, startYear: event.target.value })}
              />
            </Field>
            <Field label="结束年" hint="留空表示至今">
              <Input
                type="number"
                value={eraDraft.endYear}
                onChange={(event) => setEraDraft({ ...eraDraft, endYear: event.target.value })}
              />
            </Field>
          </div>
          <Field label="颜色">
            <ColorPicker
              value={eraDraft.color}
              onChange={(color) => setEraDraft({ ...eraDraft, color })}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null)
        }}
        title={confirm?.title ?? ''}
        description={confirm?.description}
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>取消</Button>
            <Button variant="danger" onClick={() => void runConfirm()} disabled={confirmBusy}>
              {confirmBusy ? '处理中…' : confirm?.confirmLabel ?? '确认'}
            </Button>
          </>
        }
      />
    </div>
  )
}
