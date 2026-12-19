'use client'

import Link from 'next/link'
import { AlertTriangle, Check, Info } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { workspaceBranches } from '@/components/platform/shell/BranchSwitcher'
import { initials } from '@/components/platform/shell/menu'
import { escalationLabel } from '@/components/platform/shell/options'
import { BranchFilter } from '@/components/platform/ui/BranchFilter'
import { DataTable, type DataColumn } from '@/components/platform/ui/DataTable'
import { EmptyState } from '@/components/platform/ui/EmptyState'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import {
  useInsights,
  useItemCount,
  type BranchInsight,
  type DepartmentInsight,
  type Insights,
  type OverdueStep,
  type SlowStep,
} from '@/lib/platform/api/endpoints/insights'
import { dayWord, formatNumber, type OrgFormat } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import { useSession, type Session } from '@/lib/platform/session/useSession'
import { cn } from '@/lib/utils'
import { FirstRun } from './FirstRun'
import { StageColumns } from './StageColumns'

/** Rows shown in the overdue table before "Show all N". */
export const OVERDUE_ROWS = 8

export type OnTimeBand = 'onTrack' | 'slipping' | 'behind'

/** On track at goal minus 5 or better, slipping down to goal minus 20, behind below that. */
export function onTimeBand(rate: number, goal: number): OnTimeBand {
  if (rate >= goal - 5) return 'onTrack'
  if (rate >= goal - 20) return 'slipping'
  return 'behind'
}

const BAND_STYLE: Record<OnTimeBand, string> = {
  onTrack: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  slipping: 'bg-amber-50 text-amber-800 ring-amber-200',
  behind: 'bg-red-50 text-red-800 ring-red-200',
}

function OnTimeBadge({ rate, goal, format }: { rate: number | null; goal: number; format: OrgFormat }) {
  if (rate === null) return <span className="text-sm text-slate-500">{t('insights.band.noData')}</span>
  const band = onTimeBand(rate, goal)
  // The word carries the meaning; the colour only repeats it.
  return (
    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', BAND_STYLE[band])}>
      {t(`insights.band.${band}`, { value: formatNumber(rate, format, 0) })}
    </span>
  )
}

const OWNER_SOURCES = new Set(['role_at_branch', 'role_all_branches', 'alternate', 'department_head', 'unowned', 'automatic'])

function itemsWord(count: number, session: Session): string {
  return count === 1 ? session.workspace.item_one : session.workspace.item_label.toLowerCase()
}

function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

function branchName(session: Session, id: string): string {
  const branch = session.branches.find((b) => b.id === id)
  return branch ? branch.city || branch.name : t('insights.branches.unknown')
}

function days(value: number | null, format: OrgFormat): ReactNode {
  if (value === null) return <span className="text-slate-500">{t('insights.stats.noData')}</span>
  return t('insights.days', { value: formatNumber(value, format, 1) })
}

/** A thin horizontal bar: the whole is `value` of `max`, the red end the overdue part. */
function LoadBar({ value, overdue, max }: { value: number; overdue: number; max: number }) {
  const whole = max > 0 ? (value / max) * 100 : 0
  const late = value > 0 ? (Math.min(overdue, value) / value) * 100 : 0
  return (
    <div aria-hidden="true" className="h-2 w-full rounded-full bg-slate-100">
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" style={{ width: `${whole}%` }}>
        {late < 100 ? <div className="h-2 flex-1 bg-[var(--brand,#0066FF)] opacity-60" /> : null}
        {late > 0 ? <div className="h-2 bg-red-600" style={{ width: `${late}%` }} /> : null}
      </div>
    </div>
  )
}

function Section({
  id,
  title,
  sub,
  actions,
  children,
  headingRef,
}: {
  id: string
  title: string
  sub?: string
  actions?: ReactNode
  children: ReactNode
  headingRef?: React.Ref<HTMLHeadingElement>
}) {
  return (
    <section aria-labelledby={id} className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 px-6 pt-5">
        <div className="min-w-0">
          <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="text-base font-semibold text-slate-900 focus:outline-none">
            {title}
          </h2>
          {sub ? <p className="mt-1 text-sm text-slate-600">{sub}</p> : null}
        </div>
        {actions}
      </div>
      <div className="px-3 pb-3 pt-3">{children}</div>
    </section>
  )
}

function StatCard({ label, value, sub }: { label: string; value: ReactNode; sub: ReactNode }) {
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

/** The department holding the most overdue steps, and the longest queue it owns. */
function finding(data: Insights): { dept: DepartmentInsight; step: SlowStep | null } | null {
  const ranked = [...data.departments].filter((d) => d.overdue > 0).sort((a, b) => b.overdue - a.overdue)
  const dept = ranked[0]
  if (!dept) return null
  const steps = data.slowest_steps
    .filter((s) => s.department_name === dept.name && s.avg_overrun_days > 0)
    .sort((a, b) => b.waiting - a.waiting || b.avg_overrun_days - a.avg_overrun_days)
  return { dept, step: steps[0] ?? null }
}

/** The Bottlenecks page (inventory §4.1), or the first-run page when the workspace has no items. */
export function Bottlenecks() {
  const session = useSession()
  const { workspace, branchId } = session
  const insights = useInsights(workspace.id, branchId)
  const noneOpen = insights.data?.stats.open_items === 0
  const itemCount = useItemCount(workspace.id, noneOpen)

  if (insights.isError || (noneOpen && itemCount.isError)) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p>{t('insights.error')}</p>
        <button
          type="button"
          onClick={() => {
            void insights.refetch()
            if (noneOpen) void itemCount.refetch()
          }}
          className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
        >
          {t('insights.retry')}
        </button>
      </div>
    )
  }
  if (!insights.data || (noneOpen && itemCount.data === undefined)) {
    return (
      <p role="status" className="text-sm text-slate-600">
        {t('insights.loading')}
      </p>
    )
  }
  if (noneOpen && itemCount.data === 0) return <FirstRun />
  return <BottlenecksView data={insights.data} />
}

function BottlenecksView({ data }: { data: Insights }) {
  const session = useSession()
  const { workspace, branchId, setBranchId, format, optionByKey } = session
  const [deptId, setDeptId] = useState<string | null>(null)
  const overdueHeading = useRef<HTMLHeadingElement>(null)
  const branches = workspaceBranches(session.branches, workspace)
  const { stats } = data
  const goal = stats.goal_percent

  const scope = branchId
    ? branchName(session, branchId)
    : branches.length > 1
      ? t('insights.scope.all')
      : t('insights.scope.organisation')

  const header = (
    <>
      <PageHeader title={t('insights.title')} description={t('insights.description')} />
      {branches.length > 1 ? (
        <div className="mb-6">
          <BranchFilter branches={branches} value={branchId} onChange={setBranchId} />
        </div>
      ) : null}
    </>
  )

  if (branchId && stats.open_items === 0) {
    return (
      <>
        {header}
        <div className="rounded-xl border border-slate-200 bg-white">
          <EmptyState
            title={t('insights.emptyBranch.title', { branch: scope })}
            description={t('insights.emptyBranch.body', { items: workspace.item_label })}
            action={
              <button
                type="button"
                onClick={() => setBranchId(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
              >
                {t('insights.emptyBranch.action')}
              </button>
            }
          />
        </div>
      </>
    )
  }

  const dept = data.departments.find((d) => d.id === deptId) ?? null
  const overdueRows = dept ? data.overdue.filter((r) => r.department_id === dept.id) : data.overdue
  const slowRows = dept ? data.slowest_steps.filter((s) => s.department_name === dept.name) : data.slowest_steps
  const found = finding(data)

  const showHolding = (id: string) => {
    setDeptId(id)
    // After the filter renders, move to the list it filtered.
    setTimeout(() => {
      overdueHeading.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      overdueHeading.current?.focus()
    }, 0)
  }

  const maxOpen = Math.max(0, ...data.departments.map((d) => d.open))
  const maxOverrun = Math.max(0, ...data.slowest_steps.map((s) => s.avg_overrun_days))

  const deptColumns: DataColumn<DepartmentInsight>[] = [
    {
      key: 'name',
      header: t('insights.depts.department'),
      width: '28%',
      render: (d) => {
        const selected = d.id === deptId
        return (
          <button
            type="button"
            aria-pressed={selected}
            onClick={() => setDeptId(selected ? null : d.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-1 text-left text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]',
              selected && 'font-semibold underline',
            )}
          >
            {selected ? <Check aria-hidden="true" className="h-4 w-4 shrink-0" /> : null}
            {d.name}
          </button>
        )
      },
    },
    {
      key: 'open',
      header: t('insights.depts.open'),
      width: '24%',
      render: (d) => (
        <div className="flex items-center gap-2">
          <LoadBar value={d.open} overdue={d.overdue} max={maxOpen} />
          <span className="w-8 shrink-0 text-right">{d.open}</span>
        </div>
      ),
    },
    { key: 'overdue', header: t('insights.depts.overdue'), render: (d) => d.overdue },
    {
      key: 'rate',
      header: t('insights.depts.onTime'),
      width: '20%',
      render: (d) => <OnTimeBadge rate={d.on_time_percent} goal={goal} format={format} />,
    },
    { key: 'delay', header: t('insights.depts.delay'), render: (d) => days(d.avg_delay_days, format) },
  ]

  const slowColumns: DataColumn<SlowStep>[] = [
    {
      key: 'step',
      header: t('insights.slowest.step'),
      width: '34%',
      render: (s) => (
        <div>
          <span className="font-medium">{s.name}</span>
          {s.critical ? (
            <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800 ring-1 ring-inset ring-red-200">
              <AlertTriangle aria-hidden="true" className="h-3 w-3" />
              {t('insights.slowest.critical')}
            </span>
          ) : null}
          <span className="block text-xs text-slate-500">
            {t('insights.slowest.owner', { dept: s.department_name, role: s.role_name })}
          </span>
        </div>
      ),
    },
    { key: 'target', header: t('insights.slowest.target'), render: (s) => dayWord(s.target_days, format) },
    {
      key: 'overrun',
      header: t('insights.slowest.overrun'),
      width: '24%',
      render: (s) =>
        s.avg_overrun_days > 0 ? (
          <div className="flex items-center gap-2">
            <LoadBar value={s.avg_overrun_days} overdue={s.avg_overrun_days} max={maxOverrun} />
            <span className="shrink-0">
              {t('insights.slowest.overrunValue', { value: formatNumber(s.avg_overrun_days, format, 1) })}
            </span>
          </div>
        ) : (
          <span className="text-slate-600">{t('insights.slowest.onTarget')}</span>
        ),
    },
    { key: 'waiting', header: t('insights.slowest.waiting'), render: (s) => s.waiting },
    { key: 'overdue', header: t('insights.slowest.overdue'), render: (s) => s.overdue },
  ]

  const overdueColumns: DataColumn<OverdueStep>[] = [
    {
      key: 'item',
      header: capitalise(workspace.item_one),
      width: '18%',
      render: (r) => (
        <Link
          href={`/items/${r.item_id}`}
          className="font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
        >
          {r.item_reference}
        </Link>
      ),
    },
    {
      key: 'step',
      header: t('insights.overdue.waitingAt'),
      width: '26%',
      render: (r) => (
        <div>
          <span className="font-medium">{r.step_name}</span>
          <span className="block text-xs text-slate-500">
            {r.department_name}
            {r.waiting_cap_passed ? ` · ${t('insights.overdue.capPassed')}` : null}
          </span>
        </div>
      ),
    },
    {
      key: 'owner',
      header: t('insights.overdue.owner'),
      width: '24%',
      render: (r) => (
        <div className="flex items-start gap-2">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-700"
          >
            {r.owner_name ? initials(r.owner_name) : null}
          </span>
          <div className="min-w-0">
            <span className="block">{r.owner_name ?? t('insights.overdue.noOwner')}</span>
            {OWNER_SOURCES.has(r.owner_source) ? (
              <span className="block text-xs text-slate-500">{t(`insights.ownerSource.${r.owner_source}`)}</span>
            ) : null}
          </div>
        </div>
      ),
    },
    { key: 'branch', header: t('insights.overdue.branch'), render: (r) => branchName(session, r.branch_id) },
    {
      key: 'by',
      header: t('insights.overdue.by'),
      width: '18%',
      render: (r) => {
        const level = escalationLabel(optionByKey, r.level)
        return (
          <OptionBadge
            list={undefined}
            label={t('insights.overdue.days', { count: r.overdue_days, level: level.label })}
            fallbackColour={level.colour ?? undefined}
          />
        )
      },
    },
  ]

  const branchColumns: DataColumn<BranchInsight>[] = [
    {
      key: 'branch',
      header: t('insights.branches.branch'),
      render: (b) => (
        <button
          type="button"
          onClick={() => setBranchId(b.branch_id)}
          className="rounded-md px-1 text-left font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
        >
          {branchName(session, b.branch_id)}
        </button>
      ),
    },
    {
      key: 'open',
      header: t('insights.branches.open', { items: capitalise(workspace.item_label.toLowerCase()) }),
      render: (b) => b.open_items,
    },
    { key: 'overdue', header: t('insights.branches.overdue'), render: (b) => b.overdue_steps },
    {
      key: 'rate',
      header: t('insights.branches.onTime'),
      width: '18%',
      render: (b) => <OnTimeBadge rate={b.on_time_percent} goal={goal} format={format} />,
    },
    { key: 'delay', header: t('insights.branches.delay'), render: (b) => days(b.avg_delay_days, format) },
    {
      key: 'hold',
      header: t('insights.branches.holdUp'),
      width: '26%',
      render: (b) =>
        b.biggest_hold_up
          ? t('insights.branches.holdUpValue', {
              step: b.biggest_hold_up.step_name,
              dept: b.biggest_hold_up.department_name,
              count: b.biggest_hold_up.count,
            })
          : t('insights.none'),
    },
  ]

  const clearFilter = dept ? (
    <button
      type="button"
      onClick={() => setDeptId(null)}
      className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
    >
      {t('insights.depts.clear')}
    </button>
  ) : null

  return (
    <>
      {header}

      <div className="space-y-6">
        {found ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4">
            <p className="min-w-0 flex-1 text-sm text-red-900">
              <AlertTriangle aria-hidden="true" className="mr-2 inline h-4 w-4 align-[-2px]" />
              {t('insights.finding.holding', {
                dept: found.dept.name,
                held: found.dept.overdue,
                count: stats.overdue_steps,
                scope,
              })}
              {found.step ? (
                <>
                  {' '}
                  {t('insights.finding.queue', {
                    step: found.step.name,
                    days: formatNumber(found.step.avg_overrun_days, format, 1),
                  })}
                </>
              ) : null}
            </p>
            <button
              type="button"
              onClick={() => showHolding(found.dept.id)}
              className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-red-900 ring-1 ring-inset ring-red-300 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
            >
              {t('insights.finding.action', { dept: found.dept.name })}
            </button>
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              {t('insights.finding.none', {
                scope,
                count: stats.open_items,
                items: itemsWord(stats.open_items, session),
              })}
            </p>
          </div>
        )}

        <dl aria-label={t('insights.stats.label')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={t('insights.stats.onTime')}
            value={
              stats.on_time_by_step === null
                ? t('insights.stats.noData')
                : t('insights.stats.percent', { value: formatNumber(stats.on_time_by_step, format, 0) })
            }
            sub={t('insights.stats.onTimeSub', {
              byItem:
                stats.on_time_by_item === null
                  ? t('insights.stats.noData')
                  : t('insights.stats.percent', { value: formatNumber(stats.on_time_by_item, format, 0) }),
              goal,
            })}
          />
          <StatCard
            label={t('insights.stats.delay')}
            value={
              stats.avg_delay_days === null
                ? t('insights.stats.noData')
                : t('insights.stats.delayValue', { value: formatNumber(stats.avg_delay_days, format, 1) })
            }
            sub={t(`insights.stats.delaySub.${format.dayMode}`)}
          />
          <StatCard
            label={t('insights.stats.overdue')}
            value={stats.overdue_steps}
            sub={`${t('insights.stats.overdueSub', {
              count: stats.overdue_items,
              items: itemsWord(stats.overdue_items, session),
            })} ${
              stats.with_management > 0
                ? t('insights.stats.withManagement', { count: stats.with_management })
                : t('insights.stats.noneWithManagement')
            }`}
          />
          <StatCard
            label={t('insights.stats.open')}
            value={stats.open_steps}
            sub={`${t('insights.stats.openSub', {
              count: stats.open_items,
              items: itemsWord(stats.open_items, session),
            })} ${t('insights.stats.dueSoon', { count: stats.due_within_2_days })}`}
          />
        </dl>

        {stats.waiting_external_steps > 0 ? (
          <div className="flex flex-wrap items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
            <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="min-w-0 flex-1">
              {t('insights.waiting.body', {
                count: stats.waiting_external_steps,
                days: stats.waiting_external_days,
              })}{' '}
              <Link
                href="/insights/metrics"
                className="font-medium underline focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-700"
              >
                {t('insights.waiting.link')}
              </Link>
            </p>
          </div>
        ) : null}

        <StageColumns stages={data.stages} itemOne={workspace.item_one} />

        <Section id="by-department" title={t('insights.depts.title')} sub={t('insights.depts.sub')} actions={clearFilter}>
          <DataTable
            columns={deptColumns}
            rows={data.departments}
            rowKey={(d) => d.id}
            emptyState={<p className="px-3 py-4 text-sm text-slate-600">{t('insights.depts.empty')}</p>}
          />
        </Section>

        <Section
          id="slowest-steps"
          title={dept ? t('insights.slowest.titleIn', { dept: dept.name }) : t('insights.slowest.title')}
        >
          <DataTable
            columns={slowColumns}
            rows={slowRows}
            rowKey={(s) => s.step_id}
            emptyState={
              <p className="px-3 py-4 text-sm text-slate-600">
                {dept ? t('insights.slowest.emptyFiltered', { dept: dept.name }) : t('insights.slowest.empty')}
              </p>
            }
          />
        </Section>

        <Section
          id="overdue-steps"
          headingRef={overdueHeading}
          title={dept ? t('insights.overdue.titleIn', { dept: dept.name }) : t('insights.overdue.title')}
          sub={t('insights.overdue.sub', { item: workspace.item_one })}
        >
          <DataTable
            columns={overdueColumns}
            rows={overdueRows}
            rowKey={(r) => r.instance_id}
            initialCount={OVERDUE_ROWS}
            emptyState={
              <p className="px-3 py-4 text-sm text-slate-600">
                {t('insights.overdue.empty', { item: workspace.item_one })}
              </p>
            }
          />
        </Section>

        {branchId === null && data.branches.length > 1 ? (
          <Section id="branch-comparison" title={t('insights.branches.title')} sub={t('insights.branches.sub')}>
            <DataTable columns={branchColumns} rows={data.branches} rowKey={(b) => b.branch_id} emptyState={null} />
          </Section>
        ) : null}
      </div>
    </>
  )
}
