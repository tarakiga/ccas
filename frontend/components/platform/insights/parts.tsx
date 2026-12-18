'use client'

/** Pieces shared by the Metrics and Reports pages. */
import { useId, type ReactNode } from 'react'
import { Select } from '@/components/ui/Select'
import type { LinePoint } from '@/components/platform/charts/LineChart'
import type { WeekPoint } from '@/lib/platform/api/endpoints/insights'
import { formatDate, type OrgFormat } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import type { Session } from '@/lib/platform/session/useSession'
import type { PeriodKey } from './period'

/** The workspace's item word for a count: "shipment" for one, "shipments" otherwise. */
export function itemsWord(count: number, session: Session): string {
  return count === 1 ? session.workspace.item_one : session.workspace.item_label.toLowerCase()
}

export function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** `formatDate`, or the raw value when it cannot be read (`formatDate` throws on bad input). */
export function safeDate(value: string, format: OrgFormat): string {
  try {
    return formatDate(value, format)
  } catch {
    return value
  }
}

export function Card({
  id,
  title,
  sub,
  children,
}: {
  id: string
  title: string
  sub?: string
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="rounded-xl border border-slate-200 bg-white p-6">
      <h2 id={id} className="text-base font-semibold text-slate-900">
        {title}
      </h2>
      {sub ? <p className="mt-1 text-sm text-slate-600">{sub}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  )
}

/** A card whose heading is its chart's title. */
export function ChartCard({ id, children }: { id: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-6">
      {children}
    </section>
  )
}

export function StatCard({ label, value, sub }: { label: string; value: ReactNode; sub: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <dt className="text-sm font-medium text-slate-600">{label}</dt>
      <dd className="mt-2">
        <span className="block text-2xl font-semibold text-slate-900">{value}</span>
        <span className="mt-1 block text-xs text-slate-500">{sub}</span>
      </dd>
    </div>
  )
}

export function PeriodSelect<P extends PeriodKey>({
  value,
  options,
  onChange,
}: {
  value: P
  options: readonly P[]
  onChange: (period: P) => void
}) {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-sm font-medium text-slate-700">
        {t('metrics.period.label')}
      </label>
      <Select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as P)}
        className="focus:ring-[var(--brand,#0066FF)]"
        options={options.map((p) => ({ value: p, label: t(`metrics.period.${p}`) }))}
      />
    </div>
  )
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <p>{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
      >
        {t('metrics.retry')}
      </button>
    </div>
  )
}

/**
 * The eight weeks as chart points: every point is named "Week of <date>"; every
 * other week shows its date under the axis, and the last reads "This week"
 * when it is the current week.
 */
export function weekPoints(
  weekly: WeekPoint[],
  pick: (week: WeekPoint) => number | null,
  format: OrgFormat,
  today: string,
): LinePoint[] {
  return weekly.map((week, i) => {
    const date = safeDate(week.week_start, format)
    const last = i === weekly.length - 1
    const current = last && week.week_start <= today && today <= addDays(week.week_start, 6)
    const showTick = (weekly.length - 1 - i) % 2 === 0
    return {
      label: t('metrics.weekOf', { date }),
      value: pick(week),
      tick: showTick ? (current ? t('metrics.thisWeek') : date) : undefined,
    }
  })
}

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + n))
  return date.toISOString().slice(0, 10)
}
