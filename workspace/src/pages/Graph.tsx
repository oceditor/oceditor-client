import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  buildGraph,
  computeLayout,
  createRelation,
  liveList,
  neighborhood,
  type GraphData,
  type GraphLayoutMode,
  type GraphNode,
  type Project,
  type RelationRow
} from '@oceditor/core'
import { useAppStore } from '../app/store'
import { RelationList } from '../components/RelationList'
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  Icon,
  Input,
  Modal,
  PageHeader,
  Select,
  Toolbar,
  cn
} from '../components/ui'

const RELATION_COLORS: Record<string, string> = {
  rose: '#e11d48',
  sky: '#0284c7',
  red: '#dc2626',
  teal: '#0d9488',
  amber: '#d97706',
  pink: '#db2777',
  violet: '#7c3aed',
  slate: '#64748b',
  orange: '#ea580c',
  emerald: '#059669',
  stone: '#78716c'
}

const DEFAULT_EDGE_COLOR = '#94a3b8'

const STATUS_COLORS: Record<string, string> = {
  concept: '#d97706',
  draft: '#0284c7',
  active: '#059669',
  archived: '#94a3b8'
}

const STATUS_LABELS: Record<string, string> = {
  concept: '构思',
  draft: '草稿',
  active: '活跃',
  archived: '归档'
}

const STATUS_TONES: Record<string, 'neutral' | 'accent' | 'success' | 'warning'> = {
  concept: 'warning',
  draft: 'accent',
  active: 'success',
  archived: 'neutral'
}

function relationColor(color: string): string {
  return RELATION_COLORS[color] ?? DEFAULT_EDGE_COLOR
}

function NodeLabel({ node }: { node: GraphNode }) {
  return (
    <div className="flex w-[132px] flex-col items-center gap-1">
      <span
        className="flex h-10 w-10 items-center justify-center rounded-full border-[3px] bg-accent-soft text-sm font-semibold text-accent"
        style={{ borderColor: STATUS_COLORS[node.status] ?? '#94a3b8' }}
      >
        {node.name.slice(0, 1)}
      </span>
      <span className="max-w-full truncate text-xs font-medium text-ink">{node.name}</span>
      <span className="chip !px-1.5 !py-0 text-[10px]">关联 {node.degree}</span>
    </div>
  )
}

function circlePosition(index: number, total: number): { x: number; y: number } {
  const count = Math.max(1, total)
  const radius = Math.max(180, count * 46)
  const angle = (2 * Math.PI * index) / count - Math.PI / 2
  return {
    x: Math.cos(angle) * radius + radius + 80,
    y: Math.sin(angle) * radius + radius + 80
  }
}

export function GraphPage() {
  const project = useAppStore((state) => state.project)
  const { pid } = useParams<{ pid: string }>()
  const navigate = useNavigate()

  if (!project) {
    return <EmptyState title="请先打开工程" description="打开工程后即可查看角色关系图谱。" />
  }

  if (liveList(project.entities.characters).length === 0) {
    return (
      <div>
        <PageHeader title="关系图谱" description="角色之间的关系网络。" />
        <EmptyState
          title="还没有角色"
          description="先创建角色，再回到这里梳理他们之间的关系。"
          action={
            <Button variant="primary" onClick={() => navigate(`/p/${pid ?? project.id}/characters`)}>
              去创建角色
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <ReactFlowProvider>
      <GraphView project={project} pid={pid ?? project.id} />
    </ReactFlowProvider>
  )
}

function GraphView({ project, pid }: { project: Project; pid: string }) {
  const navigate = useNavigate()
  const updateEntity = useAppStore((state) => state.updateEntity)
  const deleteEntity = useAppStore((state) => state.deleteEntity)
  const toast = useAppStore((state) => state.toast)

  const graph = useMemo(() => buildGraph(project), [project])
  const { fitView, getNode, setCenter } = useReactFlow()

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({})
  const [typeFilter, setTypeFilter] = useState('all')
  const [showIsolated, setShowIsolated] = useState(true)
  const [search, setSearch] = useState('')
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ id: string; depth: 1 | 2 } | null>(null)
  const [relationOpen, setRelationOpen] = useState(false)
  const [view, setView] = useState<'graph' | 'list'>('graph')
  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>('force')

  const [fromId, setFromId] = useState('')
  const [toId, setToId] = useState('')
  const [typeId, setTypeId] = useState('')
  const [label, setLabel] = useState('')
  const [directed, setDirected] = useState(false)
  const [strength, setStrength] = useState(2)

  const didFit = useRef(false)

  const visible = useMemo<GraphData>(() => {
    let data = graph
    if (typeFilter !== 'all') {
      const edges = graph.edges.filter((edge) => edge.typeId === typeFilter)
      const ids = new Set<string>()
      for (const edge of edges) {
        ids.add(edge.from)
        ids.add(edge.to)
      }
      data = { nodes: graph.nodes.filter((node) => ids.has(node.id)), edges, isolated: [] }
    }
    if (focus) data = neighborhood(data, focus.id, focus.depth)
    if (!showIsolated) {
      const connected = new Set<string>()
      for (const edge of data.edges) {
        connected.add(edge.from)
        connected.add(edge.to)
      }
      data = {
        ...data,
        nodes: data.nodes.filter((node) => connected.has(node.id) || node.id === focus?.id),
        isolated: data.isolated.filter((id) => connected.has(id))
      }
    }
    return data
  }, [graph, typeFilter, focus, showIsolated])

  useEffect(() => {
    if (selectedNodeId && !visible.nodes.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null)
    }
    if (selectedEdgeId && !visible.edges.some((edge) => edge.id === selectedEdgeId)) {
      setSelectedEdgeId(null)
    }
  }, [visible, selectedNodeId, selectedEdgeId])

  useEffect(() => {
    setNodes((current) => {
      const currentPositions = new Map(current.map((node) => [node.id, node.position]))
      return visible.nodes.map((node, index) => ({
        id: node.id,
        position: positions[node.id] ?? currentPositions.get(node.id) ?? circlePosition(index, visible.nodes.length),
        data: { label: <NodeLabel node={node} /> },
        selected: node.id === selectedNodeId,
        draggable: true,
        style: {
          width: 156,
          padding: 8,
          border: '1px solid rgb(var(--line))',
          borderRadius: 14,
          background: 'rgb(var(--surface))',
          color: 'rgb(var(--ink))',
          boxShadow: '0 1px 3px rgb(0 0 0 / 0.06)'
        }
      }))
    })
  }, [visible, positions, selectedNodeId, setNodes])

  useEffect(() => {
    if (didFit.current || nodes.length === 0) return
    const timer = window.setTimeout(() => {
      didFit.current = true
      void fitView({ padding: 0.25, duration: 250 })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [nodes.length, fitView])

  const edges = useMemo<Edge[]>(
    () =>
      visible.edges.map((edge) => {
        const color = relationColor(edge.color)
        return {
          id: edge.id,
          source: edge.from,
          target: edge.to,
          label: edge.label ?? edge.typeName,
          selected: edge.id === selectedEdgeId,
          style: { stroke: color, strokeWidth: 1.2 + edge.strength * 0.5 },
          labelStyle: { fill: 'rgb(var(--ink))', fontSize: 11 },
          labelBgStyle: { fill: 'rgb(var(--surface))', fillOpacity: 0.92 },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 4,
          markerEnd: edge.directed ? { type: MarkerType.ArrowClosed, color } : undefined
        }
      }),
    [visible, selectedEdgeId]
  )

  const nodeById = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph])
  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) : undefined
  const selectedEdge = selectedEdgeId ? graph.edges.find((edge) => edge.id === selectedEdgeId) : undefined
  const selectedCharacter = selectedNode
    ? project.entities.characters.find((character) => character.id === selectedNode.id)
    : undefined

  const locate = () => {
    const query = search.trim().toLowerCase()
    if (!query) return
    const hit = visible.nodes.find((node) => node.name.toLowerCase().includes(query)) ??
      graph.nodes.find((node) => node.name.toLowerCase().includes(query))
    if (!hit) {
      toast('没有找到匹配的角色', 'info')
      return
    }
    if (!visible.nodes.some((node) => node.id === hit.id)) {
      setTypeFilter('all')
      setFocus(null)
      setShowIsolated(true)
    }
    setSelectedNodeId(hit.id)
    setSelectedEdgeId(null)
    const flowNode = getNode(hit.id)
    if (flowNode) {
      void setCenter(flowNode.position.x + 78, flowNode.position.y + 44, { zoom: 1.2, duration: 400 })
      return
    }
    const index = graph.nodes.findIndex((node) => node.id === hit.id)
    const position = positions[hit.id] ?? circlePosition(Math.max(0, index), graph.nodes.length)
    void setCenter(position.x + 78, position.y + 44, { zoom: 1.2, duration: 400 })
  }

  const openRelationModal = () => {
    const firstType = project.settings.relationTypes[0]
    const candidates = visible.nodes
    setFromId(candidates[0]?.id ?? '')
    setToId(candidates[1]?.id ?? '')
    setTypeId(firstType?.id ?? '')
    setDirected(firstType?.directed ?? false)
    setStrength(2)
    setLabel('')
    setRelationOpen(true)
  }

  const createNewRelation = () => {
    if (!fromId || !toId || fromId === toId || !typeId) return
    const relation = createRelation({ fromId, toId, typeId, directed })
    updateEntity('relation', {
      ...relation,
      ...(label.trim() ? { label: label.trim() } : {}),
      strength
    })
    setRelationOpen(false)
    toast('关系已创建', 'success')
  }

  const removeRelation = (relationId: string) => {
    deleteEntity('relation', relationId)
    setSelectedEdgeId(null)
    toast('关系已删除', 'info')
  }

  const toggleFocus = (id: string, depth: 1 | 2) => {
    setFocus((current) => (current && current.id === id && current.depth === depth ? null : { id, depth }))
  }

  const applyLayout = (mode: GraphLayoutMode) => {
    setLayoutMode(mode)
    setPositions(computeLayout(visible.nodes, visible.edges, mode))
    window.setTimeout(() => {
      void fitView({ padding: 0.25, duration: 300 })
    }, 60)
  }

  const previewRelation = (row: RelationRow) => {
    setView('graph')
    setSelectedEdgeId(row.id)
    setSelectedNodeId(null)
    setFocus(row.fromKind === 'character' ? { id: row.fromId, depth: 1 } : null)
    window.setTimeout(() => {
      void fitView({ padding: 0.25, duration: 300 })
    }, 80)
  }

  const typeName = (id: string) => project.settings.relationTypes.find((type) => type.id === id)?.name ?? '关系'

  return (
    <div>
      <PageHeader
        title="关系图谱"
        description={`${graph.nodes.length} 个角色 · ${graph.edges.length} 条关系`}
        actions={
          <Button variant="primary" onClick={openRelationModal} disabled={graph.nodes.length < 2}>
            <Icon name="link" />
            新建关系
          </Button>
        }
      />

      <Toolbar>
        <div className="flex items-center gap-1 rounded-lg border border-line p-0.5">
          <button
            type="button"
            onClick={() => setView('graph')}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs transition',
              view === 'graph' ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'
            )}
          >
            图谱
          </button>
          <button
            type="button"
            onClick={() => setView('list')}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs transition',
              view === 'list' ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'
            )}
          >
            总列表
          </button>
        </div>
        {view === 'graph' ? (
          <>
        <label className="flex items-center gap-2 text-xs text-muted">
          关系类型
          <Select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
            className="w-36 !py-1.5 text-xs"
          >
            <option value="all">全部类型</option>
            {project.settings.relationTypes.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </Select>
        </label>

        <div className="flex items-center gap-2">
          <Input
            value={search}
            placeholder="搜索角色并居中…"
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') locate()
            }}
            className="h-8 w-48 !py-1 text-xs"
          />
          <Button size="sm" onClick={locate}>
            <Icon name="search" />
            定位
          </Button>
        </div>

        <Checkbox checked={showIsolated} onChange={setShowIsolated} label="显示孤立节点" />

        {focus ? (
          <span className="chip">
            聚焦 {nodeById.get(focus.id)?.name ?? '角色'} · {focus.depth} 度
            <button type="button" className="ml-1 text-accent" onClick={() => setFocus(null)}>
              取消
            </button>
          </span>
        ) : null}
          </>
        ) : null}
        {view === 'graph' ? (
        <div className="ml-auto flex items-center gap-2">
          <Select
            value={layoutMode}
            onChange={(event) => applyLayout(event.target.value as GraphLayoutMode)}
            className="h-8 w-28 !py-1 text-xs"
          >
            <option value="force">力导向</option>
            <option value="circle">环形</option>
            <option value="radial">径向</option>
          </Select>
          <Button size="sm" onClick={() => void fitView({ padding: 0.25, duration: 300 })}>
            适应画布
          </Button>
        </div>
        ) : null}
      </Toolbar>

      {view === 'list' ? (
        <RelationList project={project} onPreview={previewRelation} onDelete={removeRelation} />
      ) : (
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="relative h-[calc(100vh-260px)] min-h-[420px] overflow-hidden rounded-2xl border border-line bg-surface">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onNodeClick={(_, node) => {
              setSelectedNodeId(node.id)
              setSelectedEdgeId(null)
            }}
            onEdgeClick={(_, edge) => {
              setSelectedEdgeId(edge.id)
              setSelectedNodeId(null)
            }}
            onPaneClick={() => {
              setSelectedNodeId(null)
              setSelectedEdgeId(null)
            }}
            onNodeDragStop={(_, node) => {
              setPositions((current) => ({ ...current, [node.id]: node.position }))
            }}
            fitView
            fitViewOptions={{ padding: 0.25 }}
            minZoom={0.2}
            maxZoom={2.5}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
          {visible.nodes.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <p className="rounded-xl border border-dashed border-line bg-surface/95 px-4 py-3 text-xs text-muted">
                当前筛选下没有角色
              </p>
            </div>
          ) : null}
        </div>

        <aside className="card-pad h-fit space-y-4 lg:sticky lg:top-20">
          {selectedEdge ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="section-title">关系</h2>
                <Badge tone="accent">{typeName(selectedEdge.typeId)}</Badge>
              </div>
              <p className="text-sm text-ink">
                {nodeById.get(selectedEdge.from)?.name ?? '未知角色'}
                <span className="mx-1 text-muted">{selectedEdge.directed ? '→' : '—'}</span>
                {nodeById.get(selectedEdge.to)?.name ?? '未知角色'}
              </p>
              {selectedEdge.label ? <p className="text-xs text-muted">标签：{selectedEdge.label}</p> : null}
              <p className="text-xs text-muted">强度：{selectedEdge.strength} / 5</p>
              <Button variant="danger" onClick={() => removeRelation(selectedEdge.id)}>
                <Icon name="trash" />
                删除关系
              </Button>
            </div>
          ) : selectedNode ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-ink">{selectedNode.name}</h2>
                  <p className="text-xs text-muted">关联度 {selectedNode.degree}</p>
                </div>
                <Badge tone={STATUS_TONES[selectedNode.status] ?? 'neutral'}>
                  {STATUS_LABELS[selectedNode.status] ?? selectedNode.status}
                </Badge>
              </div>

              <p className="max-h-40 overflow-auto text-xs leading-relaxed text-muted">
                {selectedCharacter?.tagline || selectedCharacter?.summary || '这个角色还没有简介。'}
              </p>

              {selectedCharacter && selectedCharacter.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {selectedCharacter.tags.map((tag) => (
                    <span key={tag} className="chip">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-2">
                <Button size="sm" onClick={() => navigate(`/p/${pid}/characters/${selectedNode.id}`)}>
                  <Icon name="users" />
                  打开角色卡
                </Button>
                <Button size="sm" onClick={() => toggleFocus(selectedNode.id, 1)}>
                  1 度展开
                </Button>
                <Button size="sm" onClick={() => toggleFocus(selectedNode.id, 2)}>
                  2 度展开
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setFocus(null)} disabled={!focus}>
                  取消聚焦
                </Button>
              </div>

              <div className="space-y-1 border-t border-line pt-3">
                <h3 className="label">关系</h3>
                <div className="max-h-52 space-y-1 overflow-auto">
                  {visible.edges
                    .filter((edge) => edge.from === selectedNode.id || edge.to === selectedNode.id)
                    .map((edge) => {
                      const other = edge.from === selectedNode.id ? edge.to : edge.from
                      return (
                        <button
                          key={edge.id}
                          type="button"
                          onClick={() => {
                            setSelectedEdgeId(edge.id)
                            setSelectedNodeId(null)
                          }}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted transition hover:bg-raised hover:text-ink"
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: relationColor(edge.color) }}
                          />
                          <span className="truncate">
                            {edge.typeName} · {nodeById.get(other)?.name ?? '未知'}
                          </span>
                        </button>
                      )
                    })}
                  {visible.edges.every((edge) => edge.from !== selectedNode.id && edge.to !== selectedNode.id) ? (
                    <p className="text-xs text-muted">暂无关系</p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <h2 className="section-title">图谱概览</h2>
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-raised px-2 py-3">
                  <p className="text-lg font-semibold text-ink">{graph.nodes.length}</p>
                  <p className="text-[11px] text-muted">角色</p>
                </div>
                <div className="rounded-xl bg-raised px-2 py-3">
                  <p className="text-lg font-semibold text-ink">{graph.edges.length}</p>
                  <p className="text-[11px] text-muted">关系</p>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-muted">
                点击节点查看角色档案，点击连线查看关系详情。
              </p>
              <div className="space-y-1 border-t border-line pt-3">
                <h3 className="label">关系图例</h3>
                {project.settings.relationTypes.map((type) => (
                  <button
                    key={type.id}
                    type="button"
                    onClick={() => setTypeFilter((current) => (current === type.id ? 'all' : type.id))}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition hover:bg-raised',
                      typeFilter === type.id ? 'bg-accent-soft text-accent' : 'text-muted'
                    )}
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: relationColor(type.color) }}
                    />
                    {type.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
      )}

      <Modal
        open={relationOpen}
        onOpenChange={setRelationOpen}
        title="新建关系"
        description="选择两名角色与关系类型。"
        footer={
          <>
            <Button onClick={() => setRelationOpen(false)}>取消</Button>
            <Button
              variant="primary"
              onClick={createNewRelation}
              disabled={!fromId || !toId || fromId === toId || !typeId}
            >
              创建
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="起点角色">
              <Select value={fromId} onChange={(event) => setFromId(event.target.value)}>
                <option value="">请选择</option>
                {graph.nodes.map((node) => (
                  <option key={node.id} value={node.id}>
                    {node.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="终点角色">
              <Select value={toId} onChange={(event) => setToId(event.target.value)}>
                <option value="">请选择</option>
                {graph.nodes.map((node) => (
                  <option key={node.id} value={node.id}>
                    {node.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="关系类型">
            <Select
              value={typeId}
              onChange={(event) => {
                const nextId = event.target.value
                setTypeId(nextId)
                const nextType = project.settings.relationTypes.find((type) => type.id === nextId)
                if (nextType) setDirected(nextType.directed)
              }}
            >
              <option value="">请选择</option>
              {project.settings.relationTypes.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="标签" hint="可选，用于覆盖关系类型的显示名称。">
            <Input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="例如：结拜兄弟" />
          </Field>

          <div className="grid grid-cols-2 items-end gap-3">
            <Field label="强度">
              <Select value={strength} onChange={(event) => setStrength(Number(event.target.value))}>
                {[1, 2, 3, 4, 5].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="pb-1">
              <Checkbox checked={directed} onChange={setDirected} label="有向关系" />
            </div>
          </div>
        </div>
      </Modal>
    </div>
  )
}
