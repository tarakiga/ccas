import { useId, type ReactNode } from 'react'

/**
 * The colour of a single-series mark: the brand shade that keeps 4.5:1 against
 * white (`--brand-link`), so a light brand colour still draws a visible line.
 */
export const SERIES_COLOUR = 'var(--brand-link, #0052CC)'
/** Gridlines and axes: one step off the white surface, recessive. */
export const GRID_COLOUR = '#E2E8F0'
/** Reference lines and axis text: the secondary text ink, never a series colour. */
export const MUTED_INK = '#64748B'
/** Primary text ink. */
export const INK = '#0F172A'
/** The card surface, for the 2px gaps and rings between marks. */
export const SURFACE = '#FFFFFF'

export interface TableRow {
  key: string
  label: string
  value: string
}

export interface ChartFigureProps {
  title: string
  description: string
  categoryHeader: string
  valueHeader: string
  /** The same numbers as the chart, for screen readers. */
  rows: TableRow[]
  /** Extra text for the table caption, for example a reference line's name and value. */
  captionNote?: string
  /** Heading level of the title: 2 when the chart is a card of its own, 3 inside a card. */
  level?: 2 | 3
  /** An id for the title, so a surrounding card can be labelled by it. */
  titleId?: string
  children: (ids: { titleId: string; descId: string }) => ReactNode
}

/** A chart's title, description and accessible table view around its picture. */
export function ChartFigure({
  title,
  description,
  categoryHeader,
  valueHeader,
  rows,
  captionNote,
  level = 3,
  titleId: givenTitleId,
  children,
}: ChartFigureProps) {
  const ownTitleId = useId()
  const titleId = givenTitleId ?? ownTitleId
  const descId = useId()
  const Heading = level === 2 ? 'h2' : 'h3'
  return (
    <figure className="min-w-0">
      <figcaption>
        <Heading id={titleId} className={level === 2 ? 'text-base font-semibold text-slate-900' : 'text-sm font-semibold text-slate-900'}>
          {title}
        </Heading>
        <p id={descId} className={level === 2 ? 'mt-1 text-sm text-slate-600' : 'mt-0.5 text-xs text-slate-600'}>
          {description}
        </p>
      </figcaption>
      <div className="relative mt-3">{children({ titleId, descId })}</div>
      <table className="sr-only">
        <caption>
          <span>{title}</span> {captionNote ? <span>{captionNote}</span> : null}
        </caption>
        <thead>
          <tr>
            <th scope="col">{categoryHeader}</th>
            <th scope="col">{valueHeader}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              <td>{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

/** A tooltip box placed over the chart at `x` (0 to 1 of the width). */
export function ChartTooltip({ x, label, value }: { x: number; label: string; value: string }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 py-1 text-xs shadow-sm"
      style={{ left: `${Math.min(90, Math.max(10, x * 100))}%` }}
    >
      <span className="block text-slate-600">{label}</span>
      <span className="block font-semibold text-slate-900">{value}</span>
    </div>
  )
}

/** A clean upper bound for an axis that starts at zero. */
export function niceMax(value: number): number {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * power >= value) return step * power
  }
  return 10 * power
}
