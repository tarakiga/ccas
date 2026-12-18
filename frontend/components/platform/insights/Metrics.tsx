'use client'

import { useState, type ReactNode } from 'react'
import { BarList } from '@/components/platform/charts/BarList'
import { MUTED_INK } from '@/components/platform/charts/ChartFigure'
import { Donut } from '@/components/platform/charts/Donut'
import { LineChart } from '@/components/platform/charts/LineChart'
import { workspaceBranches } from '@/components/platform/shell/BranchSwitcher'
import { statusOption } from '@/components/platform/shell/options'
import { BranchFilter } from '@/components/platform/ui/BranchFilter'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { useInsights, useMetrics, type Metrics as MetricsData } from '@/lib/platform/api/endpoints/insights'
import { formatMoney, formatNumber } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import { useSession, type Session } from '@/lib/platform/session/useSession'
import { Card, ChartCard, itemsWord, LoadError, PeriodSelect, weekPoints } from './parts'
import { METRICS_PERIODS, periodRange, todayIn } from './period'

type MetricsPeriod = (typeof METRICS_PERIODS)[number]

function percent(value: number | null, session: Session): string {
  return value === null ? t('metrics.noData') : t('metrics.percent', { value: formatNumber(value, session.format, 0) })
}

/** The Metrics page (inventory §4.2). */
export function Metrics() {
  const session = useSession()
  const { workspace, branchId, setBranchId, format } = session
  const [period, setPeriod] = useState<MetricsPeriod>('last8Weeks')
  const today = todayIn(format.timeZone)
  const range = periodRange(period, today)
  const metrics = useMetrics(workspace.id, { ...range, branchId })
  const branches = workspaceBranches(session.branches, workspace)

  const header = (
    <>
      <PageHeader
        title={t('metrics.title')}
        description={t('metrics.description')}
        actions={<PeriodSelect value={period} options={METRICS_PERIODS} onChange={setPeriod} />}
      />
      {branches.length > 1 ? (
        <div className="mb-6">
          <BranchFilter branches={branches} value={branchId} onChange={setBranchId} />
        </div>
      ) : null}
    </>
  )

  let body: ReactNode
  if (metrics.isError && !metrics.data) {
    body = <LoadError message={t('metrics.error')} onRetry={() => void metrics.refetch()} />
  } else if (!metrics.data) {
    body = (
      <p role="status" className="text-sm text-slate-600">
        {t('metrics.loading')}
      </p>
    )
  } else {
    body = <MetricsView data={metrics.data} today={today} />
  }

  return (
    <>
      {header}
      <div aria-busy={metrics.isFetching} className="space-y-6">
        {body}
      </div>
    </>
  )
}

function Figure({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-4">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="mt-1">
        <span className="block text-xl font-semibold text-slate-900">{value}</span>
        {hint ? <span className="mt-0.5 block text-xs text-slate-500">{hint}</span> : null}
      </dd>
    </div>
  )
}

function MetricsView({ data, today }: { data: MetricsData; today: string }) {
  const session = useSession()
  const { workspace, branchId, format, optionByKey } = session
  // Delayed steps by department come from the Bottlenecks read model (open work now).
  const insights = useInsights(workspace.id, branchId)
  const item = workspace.item_one
  const { on_time: onTime, deadline, key_date_changes: keyDates, waiting, rework, status_counts: status } = data
  const count = (n: number) => t('metrics.count', { count: n })
  const decimalDays = (n: number) => t('metrics.decimalDays', { value: formatNumber(n, format, 1) })

  return (
    <>
      <Card
        id="on-time-two-ways"
        title={t('metrics.onTime.title')}
        sub={t('metrics.onTime.sub', { goal: onTime.goal_percent, automatic: onTime.automatic_steps })}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg bg-slate-50 p-4">
            <h3 className="text-sm font-semibold text-slate-900">{t('metrics.onTime.byStep.title')}</h3>
            <p className="mt-2 text-3xl font-semibold text-slate-900">{percent(onTime.by_step, session)}</p>
            <p className="mt-2 text-sm text-slate-700">{t('metrics.onTime.byStep.definition')}</p>
            <p className="mt-1 text-xs text-slate-500">
              {t('metrics.onTime.byStep.count', {
                onTime: onTime.steps_on_time,
                count: onTime.steps_measured,
                items: onTime.items_measured,
                itemWord: itemsWord(onTime.items_measured, session),
                skipped: onTime.skipped,
              })}
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 p-4">
            <h3 className="text-sm font-semibold text-slate-900">{t('metrics.onTime.byItem.title', { item })}</h3>
            <p className="mt-2 text-3xl font-semibold text-slate-900">{percent(onTime.by_item, session)}</p>
            <p className="mt-2 text-sm text-slate-700">{t('metrics.onTime.byItem.definition', { item })}</p>
          </div>
        </div>
      </Card>

      <Card id="deadline" title={t('metrics.deadline.title', { item })}>
        {deadline ? (
          <>
            <p className="text-sm text-slate-700">
              {t('metrics.deadline.rule', { count: deadline.days })}{' '}
              {deadline.cost_per_day !== null ? (
                <>
                  {t('metrics.deadline.cost', { day: deadline.days + 1, money: formatMoney(deadline.cost_per_day, format) })}{' '}
                </>
              ) : null}
              {t('metrics.deadline.separate', { item })}
            </p>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Figure
                label={t('metrics.deadline.past', { items: workspace.item_label.toLowerCase() })}
                value={t('metrics.deadline.pastValue', { count: deadline.open_past, total: deadline.open_total })}
              />
              <Figure label={t('metrics.deadline.daysPast')} value={t('metrics.daysValue', { count: deadline.days_past_total })} />
              <Figure
                label={t('metrics.deadline.costSoFar')}
                value={deadline.cost_so_far === null ? t('metrics.notSet') : formatMoney(deadline.cost_so_far, format)}
              />
              <Figure label={t('metrics.deadline.reaching')} value={count(deadline.reaching_in_3_days)} />
            </dl>
          </>
        ) : (
          <p className="text-sm text-slate-700">{t('metrics.deadline.none', { item })}</p>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard id="key-date-changes">
          <BarList
            level={2}
            titleId="key-date-changes"
            title={t('metrics.keyDate.title')}
            description={t('metrics.keyDate.description', { item })}
            categoryHeader={t('metrics.keyDate.department')}
            valueHeader={t('metrics.keyDate.changes')}
            rows={keyDates.by_department.map((d) => ({ key: d.department_name, label: d.department_name, value: d.count }))}
            formatValue={count}
            empty={t('metrics.keyDate.empty', { item })}
          />
          {keyDates.total > 0 || keyDates.items_at_limit > 0 ? (
            <p className="mt-4 text-sm text-slate-700">
              {t('metrics.keyDate.summary', { count: keyDates.total, unlocked: keyDates.unlocked })}{' '}
              {t('metrics.keyDate.atLimit', {
                count: keyDates.items_at_limit,
                item: itemsWord(keyDates.items_at_limit, session),
              })}
            </p>
          ) : null}
        </ChartCard>

        <ChartCard id="waiting-external">
          <BarList
            level={2}
            titleId="waiting-external"
            title={t('metrics.waiting.title')}
            description={t('metrics.waiting.description')}
            categoryHeader={t('metrics.waiting.reason')}
            valueHeader={t('metrics.waiting.days')}
            rows={waiting.by_reason.map((r) => ({ key: r.label, label: r.label, value: r.days }))}
            formatValue={(n) => t('metrics.daysValue', { count: n })}
            empty={t('metrics.waiting.empty')}
          />
          {waiting.open_waiting_steps > 0 || waiting.by_reason.length > 0 ? (
            <p className="mt-4 text-sm text-slate-700">
              {t('metrics.waiting.summary', { count: waiting.open_waiting_steps, days: waiting.waiting_days_total })}{' '}
              {t('metrics.waiting.passedCap', { count: waiting.passed_cap })}
            </p>
          ) : null}
        </ChartCard>
      </div>

      <Card id="rework" title={t('metrics.rework.title')} sub={t('metrics.rework.sub')}>
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Figure label={t('metrics.rework.sentBack')} value={rework.sent_back_or_reopened} hint={t('metrics.rework.sentBackHint')} />
          <Figure label={t('metrics.rework.reassigned')} value={rework.reassigned} hint={t('metrics.rework.reassignedHint')} />
          <Figure label={t('metrics.rework.onBehalf')} value={rework.on_behalf} hint={t('metrics.rework.onBehalfHint')} />
          <Figure label={t('metrics.rework.backdated')} value={rework.backdated} hint={t('metrics.rework.backdatedHint')} />
        </dl>
        <p className="mt-4 text-sm text-slate-600">{t('metrics.rework.note')}</p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard id="cycle-time">
          <LineChart
            level={2}
            titleId="cycle-time"
            title={t('metrics.cycle.title')}
            description={t('metrics.cycle.description')}
            categoryHeader={t('metrics.week')}
            valueHeader={t('metrics.cycle.value')}
            noValue={t('metrics.noData')}
            points={weekPoints(data.weekly, (w) => w.avg_cycle_days, format, today)}
            formatValue={decimalDays}
            formatTick={(n) => formatNumber(n, format, 0)}
          />
        </ChartCard>

        <ChartCard id="on-time-trend">
          <LineChart
            level={2}
            titleId="on-time-trend"
            title={t('metrics.onTimeTrend.title')}
            description={t('metrics.onTimeTrend.description')}
            categoryHeader={t('metrics.week')}
            valueHeader={t('metrics.onTimeTrend.value')}
            noValue={t('metrics.noData')}
            points={weekPoints(data.weekly, (w) => w.on_time_by_step, format, today)}
            formatValue={(n) => percent(n, session)}
            max={100}
            reference={{ label: t('metrics.onTimeTrend.goal', { value: onTime.goal_percent }), value: onTime.goal_percent }}
          />
        </ChartCard>

        <ChartCard id="delayed-by-department">
          <BarList
            level={2}
            titleId="delayed-by-department"
            title={t('metrics.delayed.title')}
            description={t('metrics.delayed.description')}
            categoryHeader={t('metrics.delayed.department')}
            valueHeader={t('metrics.delayed.value')}
            rows={(insights.data?.departments ?? [])
              .filter((d) => d.overdue > 0)
              .sort((a, b) => b.overdue - a.overdue)
              .map((d) => ({ key: d.id, label: d.name, value: d.overdue }))}
            formatValue={count}
            empty={insights.data ? t('metrics.delayed.empty') : t('metrics.loading')}
          />
        </ChartCard>

        <ChartCard id="status-distribution">
          <Donut
            level={2}
            titleId="status-distribution"
            title={t('metrics.status.title')}
            description={t('metrics.status.description', { items: workspace.item_label.toLowerCase() })}
            categoryHeader={t('metrics.status.status')}
            valueHeader={t('metrics.status.count')}
            totalLabel={t('metrics.status.total')}
            formatValue={count}
            segments={(
              [
                ['open', status.in_progress],
                ['atRisk', status.at_risk],
                ['delayed', status.delayed],
                ['done', status.completed],
              ] as const
            ).map(([key, value]) => {
              const option = statusOption(optionByKey, key)
              return { key, label: option.label, value, colour: option.colour ?? MUTED_INK }
            })}
          />
        </ChartCard>
      </div>

      <ChartCard id="avg-delay-by-department">
        <BarList
          level={2}
          titleId="avg-delay-by-department"
          title={t('metrics.avgDelay.title')}
          description={t('metrics.avgDelay.description')}
          categoryHeader={t('metrics.avgDelay.department')}
          valueHeader={t('metrics.avgDelay.value')}
          rows={data.avg_delay_by_department.map((d) => ({ key: d.department_name, label: d.department_name, value: d.days }))}
          formatValue={decimalDays}
          empty={t('metrics.avgDelay.empty')}
        />
      </ChartCard>
    </>
  )
}
