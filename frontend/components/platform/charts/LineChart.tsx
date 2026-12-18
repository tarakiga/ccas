'use client'

import { useState } from 'react'
import { ChartFigure, ChartTooltip, GRID_COLOUR, MUTED_INK, niceMax, SERIES_COLOUR, SURFACE } from './ChartFigure'

export interface LinePoint {
  /** The full name of the point, for the tooltip and the table. */
  label: string
  /** Null leaves a gap in the line, never a zero. */
  value: number | null
  /** Text under the axis; points without one show no tick label. */
  tick?: string
}

export interface LineChartProps {
  title: string
  description: string
  level?: 2 | 3
  titleId?: string
  categoryHeader: string
  valueHeader: string
  /** Shown in the table and tooltip for a point without a value. */
  noValue: string
  points: LinePoint[]
  formatValue: (value: number) => string
  /** Axis tick text; defaults to `formatValue`. */
  formatTick?: (value: number) => string
  /** A fixed top for the value axis, for example 100 for a percentage. */
  max?: number
  /** A target or goal drawn as a dashed line, named with its value (`label`). */
  reference?: { label: string; value: number }
}

const W = 640
const H = 220
const M = { top: 16, right: 16, bottom: 28, left: 48 }
const PLOT_W = W - M.left - M.right
const PLOT_H = H - M.top - M.bottom

/** One series over time: a 2px line with end markers, a hover crosshair and a table view. */
export function LineChart({
  title,
  description,
  level,
  titleId,
  categoryHeader,
  valueHeader,
  noValue,
  points,
  formatValue,
  formatTick = formatValue,
  max,
  reference,
}: LineChartProps) {
  const [active, setActive] = useState<number | null>(null)
  const values = points.map((p) => p.value).filter((v): v is number => v !== null)
  const top = max ?? niceMax(Math.max(0, ...values, reference?.value ?? 0))
  const step = points.length > 1 ? PLOT_W / (points.length - 1) : 0
  const x = (i: number) => M.left + (points.length > 1 ? i * step : PLOT_W / 2)
  const y = (v: number) => M.top + PLOT_H - (Math.min(v, top) / top) * PLOT_H
  const ticks = [0, top / 2, top]

  // Break the line where a point has no value.
  const segments: string[] = []
  let current = ''
  points.forEach((p, i) => {
    if (p.value === null) {
      if (current) segments.push(current)
      current = ''
      return
    }
    current += `${current ? 'L' : 'M'}${x(i)},${y(p.value)}`
  })
  if (current) segments.push(current)

  const rows = points.map((p, i) => ({
    key: String(i),
    label: p.label,
    value: p.value === null ? noValue : formatValue(p.value),
  }))
  const hovered = active === null ? null : points[active]

  return (
    <ChartFigure
      title={title}
      description={description}
      level={level}
      titleId={titleId}
      categoryHeader={categoryHeader}
      valueHeader={valueHeader}
      rows={rows}
      captionNote={reference?.label}
    >
      {({ titleId, descId }) => (
        <>
          <svg
            role="img"
            aria-labelledby={titleId}
            aria-describedby={descId}
            viewBox={`0 0 ${W} ${H}`}
            className="h-auto w-full"
            onMouseLeave={() => setActive(null)}
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={M.left} x2={W - M.right} y1={y(tick)} y2={y(tick)} stroke={GRID_COLOUR} strokeWidth={1} />
                <text x={M.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={11} fill={MUTED_INK} className="tabular-nums">
                  {formatTick(tick)}
                </text>
              </g>
            ))}
            {points.map((p, i) =>
              p.tick ? (
                <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} fontSize={11} fill={MUTED_INK}>
                  {p.tick}
                </text>
              ) : null,
            )}
            {reference ? (
              <g>
                <line
                  x1={M.left}
                  x2={W - M.right}
                  y1={y(reference.value)}
                  y2={y(reference.value)}
                  stroke={MUTED_INK}
                  strokeWidth={1.5}
                  strokeDasharray="6 4"
                />
                <text x={W - M.right} y={y(reference.value) - 6} textAnchor="end" fontSize={11} fill={MUTED_INK}>
                  {reference.label}
                </text>
              </g>
            ) : null}
            {active !== null ? (
              <line x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + PLOT_H} stroke={GRID_COLOUR} strokeWidth={1} />
            ) : null}
            {segments.map((d, i) => (
              <path key={i} d={d} fill="none" stroke={SERIES_COLOUR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {points.map((p, i) =>
              p.value === null ? null : (
                <circle
                  key={i}
                  data-point=""
                  cx={x(i)}
                  cy={y(p.value)}
                  r={active === i ? 5 : 4}
                  fill={SERIES_COLOUR}
                  stroke={SURFACE}
                  strokeWidth={2}
                />
              ),
            )}
            {points.map((_, i) => (
              <rect
                key={i}
                data-week=""
                x={x(i) - (step || PLOT_W) / 2}
                y={M.top}
                width={step || PLOT_W}
                height={PLOT_H}
                fill="transparent"
                onMouseEnter={() => setActive(i)}
              />
            ))}
          </svg>
          {hovered && active !== null ? (
            <ChartTooltip
              x={x(active) / W}
              label={hovered.label}
              value={hovered.value === null ? noValue : formatValue(hovered.value)}
            />
          ) : null}
        </>
      )}
    </ChartFigure>
  )
}
