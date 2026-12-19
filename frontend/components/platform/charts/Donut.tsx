'use client'

import { useState } from 'react'
import { ChartFigure, ChartTooltip, GRID_COLOUR, INK, MUTED_INK, SURFACE } from './ChartFigure'

export interface DonutSegment {
  key: string
  label: string
  value: number
  /** The option colour for this part. */
  colour: string
}

export interface DonutProps {
  title: string
  description: string
  level?: 2 | 3
  titleId?: string
  categoryHeader: string
  valueHeader: string
  /** The word under the total in the middle, and the table's total row. */
  totalLabel: string
  segments: DonutSegment[]
  formatValue?: (value: number) => string
}

const SIZE = 160
const RADIUS = 62
const STROKE = 20
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
/** The 2px surface gap between neighbouring parts. */
const GAP = 2

/**
 * One whole split into parts. A part at zero draws nothing; the legend names
 * every part with its count, so colour is never the only signal.
 */
export function Donut({
  title,
  description,
  level,
  titleId,
  categoryHeader,
  valueHeader,
  totalLabel,
  segments,
  formatValue = String,
}: DonutProps) {
  const [active, setActive] = useState<string | null>(null)
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0)
  const drawn = segments.filter((s) => s.value > 0)
  const gap = drawn.length > 1 ? GAP : 0

  let offset = 0
  const arcs = drawn.map((s) => {
    const share = s.value / total
    const length = share * CIRCUMFERENCE
    const arc = { segment: s, share, start: offset, length: Math.max(0, length - gap) }
    offset += length
    return arc
  })

  const rows = [
    ...segments.map((s) => ({ key: s.key, label: s.label, value: formatValue(s.value) })),
    { key: '__total', label: totalLabel, value: formatValue(total) },
  ]
  const hovered = drawn.find((s) => s.key === active) ?? null

  return (
    <ChartFigure title={title} description={description} level={level} titleId={titleId} categoryHeader={categoryHeader} valueHeader={valueHeader} rows={rows}>
      {({ titleId, descId }) => (
        <div className="flex flex-wrap items-center gap-6">
          <div className="relative">
            <svg
              role="img"
              aria-labelledby={titleId}
              aria-describedby={descId}
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              width={SIZE}
              height={SIZE}
              onMouseLeave={() => setActive(null)}
            >
              <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke={GRID_COLOUR} strokeWidth={STROKE} />
              <g transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}>
                {arcs.map(({ segment, share, start, length }) => (
                  <circle
                    key={segment.key}
                    data-segment=""
                    data-value={segment.value}
                    data-share={share}
                    cx={SIZE / 2}
                    cy={SIZE / 2}
                    r={RADIUS}
                    fill="none"
                    stroke={segment.colour}
                    strokeWidth={active === segment.key ? STROKE + 4 : STROKE}
                    strokeDasharray={`${length} ${CIRCUMFERENCE - length}`}
                    strokeDashoffset={-start}
                    onMouseEnter={() => setActive(segment.key)}
                  />
                ))}
              </g>
              <text x={SIZE / 2} y={SIZE / 2 - 4} textAnchor="middle" fontSize={24} fontWeight={600} fill={INK}>
                {formatValue(total)}
              </text>
              <text x={SIZE / 2} y={SIZE / 2 + 16} textAnchor="middle" fontSize={11} fill={MUTED_INK}>
                {totalLabel}
              </text>
              {/* A ring in the surface colour keeps the inner edge crisp. */}
              <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS - STROKE / 2} fill="none" stroke={SURFACE} strokeWidth={1} />
            </svg>
            {hovered ? <ChartTooltip x={0.5} label={hovered.label} value={formatValue(hovered.value)} /> : null}
          </div>
          <ul aria-label={title} className="min-w-0 flex-1 space-y-1.5 text-sm">
            {segments.map((s) => (
              <li key={s.key} className="flex items-center gap-2">
                <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: s.colour }} />
                <span className="min-w-0 flex-1 break-words text-slate-700">{s.label}</span>
                <span className="font-semibold tabular-nums text-slate-900">{formatValue(s.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ChartFigure>
  )
}
