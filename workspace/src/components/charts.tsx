import { cn } from './ui'

export interface ChartDatum {
  label: string
  value: number
  color?: string
}

const ACCENT = 'rgb(var(--accent))'

export function BarChart({
  data,
  max,
  unit = '',
  className
}: {
  data: ChartDatum[]
  max?: number
  unit?: string
  className?: string
}) {
  if (data.length === 0) return <p className="text-xs text-muted">暂无数据</p>
  const peak = max ?? Math.max(1, ...data.map((item) => item.value))
  return (
    <div className={cn('space-y-2', className)}>
      {data.map((item) => (
        <div key={item.label} className="flex items-center gap-2">
          <span className="w-20 shrink-0 truncate text-[11px] text-muted">{item.label}</span>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-raised">
            <span
              className="block h-full rounded-full transition-all"
              style={{
                width: `${Math.max(item.value === 0 ? 0 : 4, (item.value / peak) * 100)}%`,
                backgroundColor: item.color ?? ACCENT
              }}
            />
          </span>
          <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted">
            {item.value}
            {unit}
          </span>
        </div>
      ))}
    </div>
  )
}

export function DonutChart({
  data,
  size = 148,
  thickness = 16
}: {
  data: ChartDatum[]
  size?: number
  thickness?: number
}) {
  const total = data.reduce((sum, item) => sum + item.value, 0)
  const radius = (size - thickness) / 2
  const circumference = 2 * Math.PI * radius
  let offset = 0
  return (
    <div className="flex items-center gap-4">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgb(var(--raised))"
          strokeWidth={thickness}
        />
        {total > 0
          ? data.map((item, index) => {
              const length = (item.value / total) * circumference
              const dash = `${Math.max(0, length - 2)} ${circumference}`
              const element = (
                <circle
                  key={item.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={item.color ?? palette(index)}
                  strokeWidth={thickness}
                  strokeDasharray={dash}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                  strokeLinecap="butt"
                />
              )
              offset += length
              return element
            })
          : null}
        <text
          x="50%"
          y="47%"
          textAnchor="middle"
          className="fill-[rgb(var(--ink))] text-lg font-semibold"
          dominantBaseline="middle"
        >
          {total}
        </text>
        <text
          x="50%"
          y="62%"
          textAnchor="middle"
          className="fill-[rgb(var(--muted))] text-[10px]"
          dominantBaseline="middle"
        >
          总计
        </text>
      </svg>
      <ul className="min-w-0 flex-1 space-y-1.5">
        {data.map((item, index) => (
          <li key={item.label} className="flex items-center gap-2 text-xs">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: item.color ?? palette(index) }}
            />
            <span className="min-w-0 flex-1 truncate text-muted">{item.label}</span>
            <span className="tabular-nums text-ink">{item.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ActivityChart({
  data,
  height = 88
}: {
  data: Array<{ date: string; count: number }>
  height?: number
}) {
  if (data.length === 0) return <p className="text-xs text-muted">暂无活动数据</p>
  const width = 480
  const peak = Math.max(1, ...data.map((point) => point.count))
  const step = data.length > 1 ? width / (data.length - 1) : width
  const points = data.map((point, index) => {
    const x = index * step
    const y = height - (point.count / peak) * (height - 10) - 4
    return `${x},${y}`
  })
  const area = `0,${height} ${points.join(' ')} ${width},${height}`
  return (
    <div className="space-y-1">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-24 w-full" preserveAspectRatio="none">
        <polygon points={area} fill="rgb(var(--accent) / 0.16)" />
        <polyline
          points={points.join(' ')}
          fill="none"
          stroke="rgb(var(--accent))"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="flex justify-between text-[10px] text-muted">
        <span>{data[0]?.date.slice(5)}</span>
        <span>提交峰值 {peak}</span>
        <span>{data[data.length - 1]?.date.slice(5)}</span>
      </div>
    </div>
  )
}

const PALETTE = ['#8a5a3b', '#0284c7', '#059669', '#d97706', '#7c3aed', '#db2777']

function palette(index: number): string {
  return PALETTE[index % PALETTE.length]!
}
