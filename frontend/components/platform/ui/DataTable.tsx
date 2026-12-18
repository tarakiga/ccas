'use client'

import { useId, useState, type ReactNode } from 'react'
import { t } from '@/lib/platform/messages'

export interface DataColumn<Row> {
  key: string
  header: ReactNode
  render: (row: Row) => ReactNode
  /** A CSS width for the column, for example `30%` or `8rem`. Others share the rest. */
  width?: string
}

export interface DataTableProps<Row> {
  columns: DataColumn<Row>[]
  rows: Row[]
  rowKey: (row: Row) => string
  /** Rows shown before "Show all N". Every row is shown when unset. */
  initialCount?: number
  /** Shown in place of the table when there are no rows. */
  emptyState: ReactNode
  /** The table's accessible name. */
  caption?: string
}

/**
 * A table that fits its container: fixed layout, cells wrap, and it never
 * scrolls sideways. Put secondary values under the primary one in a cell
 * rather than adding columns.
 */
export function DataTable<Row>({ columns, rows, rowKey, initialCount, emptyState, caption }: DataTableProps<Row>) {
  const [expanded, setExpanded] = useState(false)
  const bodyId = useId()

  if (rows.length === 0) return <>{emptyState}</>

  const limited = initialCount !== undefined && rows.length > initialCount
  const shown = limited && !expanded ? rows.slice(0, initialCount) : rows

  return (
    <div className="w-full">
      <table className="w-full table-fixed border-collapse text-left text-sm">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <colgroup>
          {columns.map((c) => (
            <col key={c.key} style={c.width ? { width: c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-slate-200">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className="px-3 py-2 align-bottom text-xs font-semibold text-slate-600 [overflow-wrap:anywhere]"
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody id={bodyId}>
          {shown.map((row) => (
            <tr key={rowKey(row)} className="border-b border-slate-100 last:border-b-0">
              {columns.map((c) => (
                <td key={c.key} className="px-3 py-3 align-top text-slate-900 [overflow-wrap:anywhere]">
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {limited ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 px-3 py-2">
          <button
            type="button"
            aria-controls={bodyId}
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="rounded-lg px-2 py-1 text-sm font-medium text-[var(--brand-link,#0052CC)] hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            {expanded ? t('ui.table.showFewer') : t('ui.table.showAll', { count: rows.length })}
          </button>
          <span role="status" aria-live="polite" className="text-xs text-slate-500">
            {expanded
              ? t('ui.table.showingAll', { count: rows.length })
              : t('ui.table.showing', { shown: shown.length, count: rows.length })}
          </span>
        </div>
      ) : null}
    </div>
  )
}
