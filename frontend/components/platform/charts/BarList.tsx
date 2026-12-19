import { ChartFigure, GRID_COLOUR, SERIES_COLOUR } from './ChartFigure'

export interface BarRow {
  key: string
  label: string
  value: number
}

export interface BarListProps {
  title: string
  description: string
  level?: 2 | 3
  titleId?: string
  categoryHeader: string
  valueHeader: string
  rows: BarRow[]
  formatValue: (value: number) => string
  /** Shown instead of the bars when there are no rows. */
  empty?: string
}

const BAR_H = 12
const END = 4

/**
 * Horizontal bars, one per row, longest first as given. Every bar has its
 * name on the left and its value at the tip, so nothing relies on colour.
 */
export function BarList({ title, description, level, titleId, categoryHeader, valueHeader, rows, formatValue, empty }: BarListProps) {
  const max = Math.max(0, ...rows.map((r) => r.value))
  const tableRows = rows.map((r) => ({ key: r.key, label: r.label, value: formatValue(r.value) }))

  return (
    <ChartFigure title={title} description={description} level={level} titleId={titleId} categoryHeader={categoryHeader} valueHeader={valueHeader} rows={tableRows}>
      {() =>
        rows.length === 0 ? (
          <p className="text-sm text-slate-600">{empty}</p>
        ) : (
          <ul aria-hidden="true" className="space-y-2">
            {rows.map((r) => {
              // Percent of the track; a value above zero always shows a sliver.
              const width = max > 0 && r.value > 0 ? Math.max(1, (r.value / max) * 100) : 0
              return (
                <li key={r.key} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] items-center gap-3 text-sm">
                  <span className="break-words text-slate-700">{r.label}</span>
                  <span className="flex min-w-0 items-center gap-2">
                    <svg height={BAR_H} className="min-w-0 flex-1">
                      <line x1={0} x2={0} y1={0} y2={BAR_H} stroke={GRID_COLOUR} strokeWidth={2} />
                      {width > 0 ? (
                        <>
                          {/* Rounded at the data end; the left half squares it off at the baseline. */}
                          <rect data-bar="" width={`${width}%`} height={BAR_H} rx={END} fill={SERIES_COLOUR} />
                          <rect width={`${width / 2}%`} height={BAR_H} fill={SERIES_COLOUR} />
                        </>
                      ) : null}
                    </svg>
                    <span className="shrink-0 font-medium tabular-nums text-slate-900">{formatValue(r.value)}</span>
                  </span>
                </li>
              )
            })}
          </ul>
        )
      }
    </ChartFigure>
  )
}
