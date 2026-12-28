import { formatDate, formatShortDate } from '@/lib/shared/clinician/format'

export type TrendPoint = { date: string; value: number; detail?: string }

const W = 360, H = 190, LEFT = 74, RIGHT = 18, TOP = 18, BOTTOM = 26

/**
 * One series over time against labelled horizontal zones. Static SVG so it
 * also prints; each point has a native tooltip and a visible value while they
 * fit. The caller provides the table view.
 */
export function TrendChart({ label, points, min, max, zones, showValues = true }: {
  label: string
  points: TrendPoint[]
  min: number
  max: number
  /** Start value and name of each zone, ascending. */
  zones: Array<{ from: number; label: string }>
  showValues?: boolean
}) {
  if (points.length === 0) return null
  const times = points.map(p => new Date(p.date).getTime())
  const start = Math.min(...times), span = Math.max(...times) - start
  const x = (t: number) => span === 0 ? (LEFT + W - RIGHT) / 2 : LEFT + 8 + ((t - start) / span) * (W - RIGHT - LEFT - 16)
  const y = (v: number) => TOP + ((max - v) / (max - min)) * (H - TOP - BOTTOM)
  const placed = points.map((p, i) => ({ ...p, cx: x(times[i]!), cy: y(p.value) }))
  const everyValue = showValues && points.length <= 8
  const last = placed.at(-1)!
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" className="h-auto w-full max-w-lg" aria-label={`${label}: ${points.map(p => `${formatShortDate(p.date)}, ${p.detail ?? p.value}`).join('; ')}`}>
      {zones.map((zone, i) => {
        const top = y(zones[i + 1]?.from ?? max), bottom = y(zone.from)
        return (
          <g key={zone.from}>
            <rect x={LEFT} y={top} width={W - LEFT - RIGHT} height={Math.max(0, bottom - top)} className={i % 2 ? 'fill-stone-100' : 'fill-stone-50'} />
            {i > 0 && <line x1={LEFT} x2={W - RIGHT} y1={bottom} y2={bottom} className="stroke-stone-200" strokeWidth={1} />}
            <text x={LEFT - 8} y={(top + bottom) / 2} textAnchor="end" dominantBaseline="middle" fontSize={10.5} className="fill-stone-600">{zone.label}</text>
          </g>
        )
      })}
      {placed.length > 1 && (
        <polyline points={placed.map(p => `${p.cx},${p.cy}`).join(' ')} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      )}
      {placed.map((p, i) => (
        <g key={`${p.date}-${i}`}>
          <circle cx={p.cx} cy={p.cy} r={points.length > 20 ? 2.5 : 4.5} strokeWidth={2} className="fill-primary stroke-white" />
          <circle cx={p.cx} cy={p.cy} r={12} fill="transparent"><title>{`${formatDate(p.date)}: ${p.detail ?? p.value}`}</title></circle>
          {(everyValue || (showValues && (i === 0 || p === last))) && (
            <text x={p.cx} y={p.cy < TOP + 12 ? p.cy + 17 : p.cy - 9} textAnchor="middle" fontSize={12} fontWeight={600} className="pointer-events-none fill-stone-900">{p.value}</text>
          )}
        </g>
      ))}
      <text x={placed[0]!.cx} y={H - 8} textAnchor={span === 0 ? 'middle' : 'start'} fontSize={10.5} className="fill-stone-600">{formatShortDate(points[0]!.date)}</text>
      {span > 0 && <text x={last.cx} y={H - 8} textAnchor="end" fontSize={10.5} className="fill-stone-600">{formatShortDate(last.date)}</text>}
    </svg>
  )
}
