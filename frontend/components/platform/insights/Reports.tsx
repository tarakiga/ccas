'use client'

import { Download } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { LineChart } from '@/components/platform/charts/LineChart'
import { workspaceBranches } from '@/components/platform/shell/BranchSwitcher'
import { BranchFilter } from '@/components/platform/ui/BranchFilter'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { useMetrics, type Metrics as MetricsData } from '@/lib/platform/api/endpoints/insights'
import { formatMoney, formatNumber } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import { useSession, type Session } from '@/lib/platform/session/useSession'
import { capitalise, ChartCard, LoadError, PeriodSelect, safeDate, StatCard, weekPoints } from './parts'
import { periodRange, REPORT_PERIODS, todayIn, type PeriodRange } from './period'

type ReportPeriod = (typeof REPORT_PERIODS)[number]

interface SummaryValues {
  completed: string
  cycle: string
  cycleSub: string
  onTime: string
  byItem: string
  goal: string
  cost: string
  costSub: string
}

function percent(value: number | null, session: Session): string {
  return value === null ? t('metrics.noData') : t('metrics.percent', { value: formatNumber(value, session.format, 0) })
}

/** The four stat values, as shown on the page and written to the CSV. */
export function summaryValues(data: MetricsData, session: Session): SummaryValues {
  const { format } = session
  const { summary, on_time: onTime, weekly } = data
  const days = (n: number) => t('metrics.decimalDays', { value: formatNumber(n, format, 1) })
  const first = weekly[0]

  let cycleSub = t('reports.cycleSub')
  if (summary.avg_cycle_days !== null && first && first.avg_cycle_days !== null) {
    const vars = { value: formatNumber(first.avg_cycle_days, format, 1), date: safeDate(first.week_start, format) }
    if (summary.avg_cycle_days < first.avg_cycle_days) cycleSub = t('reports.cycleDown', vars)
    else if (summary.avg_cycle_days > first.avg_cycle_days) cycleSub = t('reports.cycleUp', vars)
    else cycleSub = t('reports.cycleSame', vars)
  }

  // No cost per day means no estimate: say so, never show zero.
  const costSet = summary.est_cost_of_delay !== null && summary.cost_per_day_late !== null
  return {
    completed: t('metrics.count', { count: summary.completed_items }),
    cycle: summary.avg_cycle_days === null ? t('metrics.noData') : days(summary.avg_cycle_days),
    cycleSub,
    onTime: percent(onTime.by_step, session),
    byItem: percent(onTime.by_item, session),
    goal: t('metrics.percent', { value: onTime.goal_percent }),
    cost: costSet ? formatMoney(summary.est_cost_of_delay as number, format) : t('metrics.notSet'),
    costSub: costSet
      ? t('reports.costSub', { count: summary.late_days, money: formatMoney(summary.cost_per_day_late as number, format) })
      : t('reports.costNotSet'),
  }
}

// A text cell starting with one of these runs as a formula in Excel or Sheets.
const FORMULA_START = /^[=+\-@\t\r]/

/**
 * One CSV cell. Text (labels and organisation-configured names) is neutralised
 * against formula injection with a leading single quote, then
 * always quoted (internal quotes doubled). Numbers take a separate path and are
 * written as plain numbers, so a negative number stays a number.
 */
export function csvCell(value: string | number): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  const safe = FORMULA_START.test(value) ? `'${value}` : value
  // Always quoted: a spreadsheet that splits on ';' or tab cannot start a new cell inside it.
  return `"${safe.replace(/"/g, '""')}"`
}

/** The visible summary as CSV text: one measure per line. */
export function summaryCsv(
  data: MetricsData,
  session: Session,
  period: ReportPeriod,
  range: PeriodRange,
): string {
  const values = summaryValues(data, session)
  const branch = session.branchId
    ? (session.branches.find((b) => b.id === session.branchId)?.name ?? session.branchId)
    : t('ui.branch.all')
  const rows: Array<[string, string | number]> = [
    [t('reports.csv.measure'), t('reports.csv.value')],
    [t('reports.csv.period'), t(`metrics.period.${period}`)],
    [t('reports.csv.from'), range.from],
    [t('reports.csv.to'), range.to],
    [t('reports.csv.branch'), branch],
    [t('reports.completed'), values.completed],
    [t('reports.cycle'), values.cycle],
    [t('reports.onTime'), values.onTime],
    [t('reports.csv.byItem', { item: session.workspace.item_one }), values.byItem],
    [t('reports.csv.goal'), values.goal],
    [t('reports.cost'), values.cost],
    [t('reports.csv.lateDays'), data.summary.late_days],
  ]
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

/** The UTF-8 byte order mark: without it Excel reads Arabic or accented names as garbage. */
const BOM = '\uFEFF'

function download(filename: string, text: string): boolean {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false
  const url = URL.createObjectURL(new Blob([BOM + text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  return true
}

/** The Reports page (inventory §4.3): four stat cards, the performance trend and CSV export. */
export function Reports() {
  const session = useSession()
  const { workspace, branchId, setBranchId, format } = session
  const [period, setPeriod] = useState<ReportPeriod>('last30Days')
  const [exported, setExported] = useState(false)
  const today = todayIn(format.timeZone)
  const range = periodRange(period, today)
  const metrics = useMetrics(workspace.id, { ...range, branchId })
  const branches = workspaceBranches(session.branches, workspace)
  const data = metrics.data

  // While a new period or branch loads, `data` still holds the previous numbers:
  // exporting them under the new period's labels would mislabel the file.
  const canExport = Boolean(data) && !metrics.isPlaceholderData

  const exportCsv = () => {
    if (!data || !canExport) return
    const ok = download(t('reports.csv.filename', { from: range.from, to: range.to }), summaryCsv(data, session, period, range))
    setExported(ok)
  }

  let body: ReactNode
  if (metrics.isError && !data) {
    body = <LoadError message={t('reports.error')} onRetry={() => void metrics.refetch()} />
  } else if (!data) {
    body = (
      <p role="status" className="text-sm text-slate-600">
        {t('reports.loading')}
      </p>
    )
  } else {
    const values = summaryValues(data, session)
    body = (
      <>
        <dl aria-label={t('reports.stats.label')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={t('reports.completed')}
            value={values.completed}
            sub={t('reports.completedSub', { items: capitalise(workspace.item_label.toLowerCase()) })}
          />
          <StatCard label={t('reports.cycle')} value={values.cycle} sub={values.cycleSub} />
          <StatCard
            label={t('reports.onTime')}
            value={values.onTime}
            sub={t('reports.onTimeSub', { item: workspace.item_one, byItem: values.byItem, goal: data.on_time.goal_percent })}
          />
          <StatCard label={t('reports.cost')} value={values.cost} sub={values.costSub} />
        </dl>

        <ChartCard id="performance-trend">
          <LineChart
            level={2}
            titleId="performance-trend"
            title={t('reports.trend.title')}
            description={t('reports.trend.description')}
            categoryHeader={t('metrics.week')}
            valueHeader={t('metrics.cycle.value')}
            noValue={t('metrics.noData')}
            points={weekPoints(data.weekly, (w) => w.avg_cycle_days, format, today)}
            formatValue={(n) => t('metrics.decimalDays', { value: formatNumber(n, format, 1) })}
            formatTick={(n) => formatNumber(n, format, 0)}
          />
        </ChartCard>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={t('reports.title')}
        description={t('reports.description')}
        actions={
          <>
            <PeriodSelect
              value={period}
              options={REPORT_PERIODS}
              onChange={(p) => {
                setPeriod(p)
                setExported(false)
              }}
            />
            <button
              type="button"
              onClick={exportCsv}
              disabled={!canExport}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Download aria-hidden="true" className="h-4 w-4" />
              {t('reports.export')}
            </button>
          </>
        }
      />
      {branches.length > 1 ? (
        <div className="mb-6">
          <BranchFilter branches={branches} value={branchId} onChange={setBranchId} />
        </div>
      ) : null}
      <p role="status" className="sr-only">
        {exported ? t('reports.exported') : ''}
      </p>
      <div aria-busy={metrics.isFetching} className="space-y-6">
        {body}
      </div>
    </>
  )
}
