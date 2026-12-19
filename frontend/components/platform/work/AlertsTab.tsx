'use client'

/** The Alerts tab of /work (inventory §5.2). */
import Link from 'next/link'
import { useState } from 'react'
import { workspaceBranches } from '@/components/platform/shell/BranchSwitcher'
import { escalationLabel } from '@/components/platform/shell/options'
import { BranchFilter } from '@/components/platform/ui/BranchFilter'
import { DataTable, type DataColumn } from '@/components/platform/ui/DataTable'
import { EmptyState } from '@/components/platform/ui/EmptyState'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { SegmentedControl } from '@/components/platform/ui/SegmentedControl'
import { todayIn, useAcknowledge, useAlerts, type AlertRow } from '@/lib/platform/api/endpoints/work'
import { t } from '@/lib/platform/messages'
import { can } from '@/lib/platform/permissions'
import { useSession } from '@/lib/platform/session/useSession'
import { branchName, safeDate } from './WorkTable'

/** Rows shown before "Show all N". */
export const ALERT_ROWS = 14

/** The escalation levels with their own filter button, highest first: with management, with department head, late. */
export const FILTER_LEVELS = [4, 3, 2] as const

type LevelFilter = 'all' | `${(typeof FILTER_LEVELS)[number]}`

const ACTIVE_STEP = new Set(['open', 'waiting_external'])

/**
 * "<step> is N days overdue"; for an open step not yet overdue (a due alert)
 * "<step> is due today"; for a waiting step not counted as overdue, that it is
 * waiting; closed copy only once the step is neither open nor waiting.
 */
export function alertText(a: Pick<AlertRow, 'step_name' | 'step_status' | 'overdue_days'>): string {
  if (!ACTIVE_STEP.has(a.step_status)) return t('alerts.rowClosed', { step: a.step_name })
  if (a.overdue_days > 0) return t('alerts.row', { step: a.step_name, count: a.overdue_days })
  if (a.step_status === 'waiting_external') return t('alerts.rowWaiting', { step: a.step_name })
  return t('alerts.rowDue', { step: a.step_name })
}

export function AlertsTab() {
  const session = useSession()
  const { workspace, branchId, setBranchId, format, optionByKey, level } = session
  const [filter, setFilter] = useState<LevelFilter>('all')
  const query = useAlerts(workspace.id, branchId)
  const acknowledge = useAcknowledge(workspace.id, branchId)
  const mayAcknowledge = can(level, 'acknowledge')
  const branches = workspaceBranches(session.branches, workspace)
  const today = todayIn(format.timeZone)

  const all = query.data ?? []
  const unread = all.filter((a) => !a.acknowledged_by_me)
  const rows = filter === 'all' ? all : all.filter((a) => a.level === Number(filter))
  const pending = acknowledge.isPending ? acknowledge.variables ?? [] : []

  const header = (
    <PageHeader
      title={t('alerts.title')}
      description={t('alerts.description')}
      actions={
        mayAcknowledge ? (
          <button
            type="button"
            disabled={unread.length === 0 || acknowledge.isPending}
            onClick={() => acknowledge.mutate(unread.map((a) => a.id))}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('alerts.markAll')}
          </button>
        ) : null
      }
    />
  )

  if (query.isError) {
    return (
      <>
        {header}
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>{t('alerts.error')}</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
          >
            {t('work.retry')}
          </button>
        </div>
      </>
    )
  }
  if (!query.data) {
    return (
      <>
        {header}
        <p role="status" className="text-sm text-slate-600">
          {t('alerts.loading')}
        </p>
      </>
    )
  }

  const columns: DataColumn<AlertRow>[] = [
    {
      key: 'level',
      header: t('alerts.col.level'),
      width: '18%',
      render: (a) => {
        const label = escalationLabel(optionByKey, a.level)
        return <OptionBadge list={undefined} label={label.label} fallbackColour={label.colour ?? undefined} />
      },
    },
    {
      key: 'alert',
      header: t('alerts.col.alert'),
      width: '42%',
      render: (a) => (
        <div>
          <span className="block font-medium">
            {alertText(a)}
          </span>
          <Link
            href={`/items/${a.item_id}`}
            className="text-sm font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            {a.item_reference}
          </Link>
          <span className="block text-xs text-slate-500">
            {t('alerts.where', { department: a.department_name, branch: branchName(session, a.branch_id) })}
          </span>
        </div>
      ),
    },
    {
      key: 'raised',
      header: t('alerts.col.raised'),
      width: '16%',
      render: (a) => {
        const day = todayIn(format.timeZone, new Date(a.created_at))
        return day === today ? t('alerts.raised.today') : safeDate(a.created_at, format)
      },
    },
    {
      key: 'seen',
      header: t('alerts.col.seen'),
      render: (a) => {
        if (a.acknowledged_by_me) return <span className="text-slate-700">{t('alerts.seen.you')}</span>
        if (!mayAcknowledge) return <span className="text-slate-500">{t('alerts.seen.not')}</span>
        return (
          <button
            type="button"
            aria-label={t('alerts.acknowledgeFor', { ref: a.item_reference })}
            disabled={pending.includes(a.id)}
            onClick={() => acknowledge.mutate([a.id])}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('alerts.acknowledge')}
          </button>
        )
      },
    },
  ]

  const options = [
    { value: 'all' as LevelFilter, label: t('alerts.level.all'), count: all.length },
    ...FILTER_LEVELS.map((n) => ({
      value: `${n}` as LevelFilter,
      label: escalationLabel(optionByKey, n).label,
      count: all.filter((a) => a.level === n).length,
    })),
  ]

  return (
    <>
      {header}
      <div className="mb-6 flex flex-wrap items-center gap-3">
        {branches.length > 1 ? <BranchFilter branches={branches} value={branchId} onChange={setBranchId} /> : null}
        {all.length > 0 ? (
          <SegmentedControl label={t('alerts.level.label')} value={filter} options={options} onChange={setFilter} />
        ) : null}
      </div>
      {acknowledge.isError ? (
        <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {t('alerts.ackError')}
        </p>
      ) : null}
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(a) => a.id}
          initialCount={ALERT_ROWS}
          caption={t('alerts.title')}
          emptyState={
            all.length === 0 ? (
              <EmptyState title={t('alerts.empty.title')} description={t('alerts.empty.body')} />
            ) : (
              <EmptyState title={t('alerts.emptyLevel.title')} description={t('alerts.emptyLevel.body')} />
            )
          }
        />
        <p className="px-3 pt-3 text-xs text-slate-500">{t('alerts.footer')}</p>
      </div>
    </>
  )
}
