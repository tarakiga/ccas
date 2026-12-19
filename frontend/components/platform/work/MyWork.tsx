'use client'

/**
 * /work: the "Steps to complete" and "Alerts (n)" tabs (inventory §5). The
 * steps tab is `MyWork`; the alerts tab is `AlertsTab`.
 */
import { useId, useState, type ReactNode } from 'react'
import { Select } from '@/components/ui/Select'
import { workspaceBranches } from '@/components/platform/shell/BranchSwitcher'
import { BranchFilter } from '@/components/platform/ui/BranchFilter'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { SegmentedControl } from '@/components/platform/ui/SegmentedControl'
import { TabStrip } from '@/components/platform/ui/TabStrip'
import { useInsights } from '@/lib/platform/api/endpoints/insights'
import { useWorkflow } from '@/lib/platform/api/endpoints/items'
import { daysBetween, todayIn, useUnreadAlerts, useWork, type WorkRow, type WorkScope } from '@/lib/platform/api/endpoints/work'
import { formatNumber } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import { useSession, type Session } from '@/lib/platform/session/useSession'
import { AlertsTab } from './AlertsTab'
import { UnownedCard } from './UnownedCard'
import { WorkCard, WorkTable } from './WorkTable'

export { WORK_ROWS } from './WorkTable'

export type WorkTab = 'steps' | 'alerts'

export function isWorkTab(value: unknown): value is WorkTab {
  return value === 'steps' || value === 'alerts'
}

/** The tab strip and the chosen tab. The alerts count is the bell's unread count. */
export function WorkScreen({ tab }: { tab: WorkTab }) {
  const { workspace } = useSession()
  const unread = useUnreadAlerts(workspace.id)
  const alertsLabel = unread.data ? t('work.tabs.alerts', { count: unread.data.length }) : t('work.tabs.alertsPlain')
  return (
    <div>
      <TabStrip
        label={t('work.tabs.label')}
        active={tab}
        tabs={[
          { id: 'steps', label: t('work.tabs.steps'), href: '/work?tab=steps' },
          { id: 'alerts', label: alertsLabel, href: '/work?tab=alerts' },
        ]}
      />
      {tab === 'alerts' ? <AlertsTab /> : <MyWork />}
    </div>
  )
}

/** The department of the person's role, if any. */
function myDepartment(session: Session) {
  const role = session.roles.find((r) => r.id === session.me.role_id)
  return role ? session.departments.find((d) => d.id === role.department_id) : undefined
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

function dueWithin2Days(row: WorkRow, today: string): boolean {
  if (row.status === 'waiting' || row.overdue_days > 0 || !row.target_date) return false
  const days = daysBetween(today, row.target_date)
  return days !== null && days >= 0 && days <= 2
}

const READ_ONLY_COLOUR = '#6B7280'

/** The "Steps to complete" tab (inventory §5.1). */
export function MyWork() {
  const session = useSession()
  const { me, workspace, branchId, setBranchId, format, level } = session
  const selectId = useId()
  const department = myDepartment(session)
  const manager = level === 'admin' || level === 'auditor'
  const isHead = session.departments.some((d) => d.head_person_id === me.id)
  const [scope, setScope] = useState<WorkScope>(manager ? 'all' : isHead ? 'department' : 'mine')
  const [departmentId, setDepartmentId] = useState<string | null>(null)

  const work = useWork(workspace.id, { scope, departmentId: manager ? departmentId : null, branchId })
  const workflow = useWorkflow(workspace.id)
  const insights = useInsights(workspace.id, branchId)
  const branches = workspaceBranches(session.branches, workspace)
  const today = todayIn(format.timeZone)

  const description = manager
    ? t('work.description.all')
    : scope === 'department' && department
      ? t('work.description.department', { department: department.name, name: me.full_name, item: workspace.item_one })
      : t('work.description.mine', { name: me.full_name, item: workspace.item_one })

  const controls = (
    <div className="mb-6 flex flex-wrap items-center gap-3">
      {manager ? (
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor={selectId} className="text-sm font-medium text-slate-700">
            {t('work.department.label')}
          </label>
          <Select
            id={selectId}
            value={departmentId ?? ''}
            onChange={(e) => setDepartmentId(e.target.value || null)}
            className="max-w-xs focus:ring-[var(--brand,#0066FF)]"
            options={[
              { value: '', label: t('work.department.all') },
              ...session.departments.map((d) => ({ value: d.id, label: d.name })),
            ]}
          />
        </div>
      ) : (
        <SegmentedControl<WorkScope>
          label={t('work.scope.label')}
          value={scope}
          onChange={setScope}
          options={[
            { value: 'mine', label: t('work.scope.mine') },
            { value: 'department', label: t('work.scope.department') },
          ]}
        />
      )}
      {branches.length > 1 ? <BranchFilter branches={branches} value={branchId} onChange={setBranchId} /> : null}
    </div>
  )

  const header = (
    <>
      <PageHeader title={t('work.title')} description={description} />
      {controls}
    </>
  )

  if (work.isError) {
    return (
      <>
        {header}
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>{t('work.error')}</p>
          <button
            type="button"
            onClick={() => void work.refetch()}
            className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
          >
            {t('work.retry')}
          </button>
        </div>
      </>
    )
  }

  const rows = work.data ?? []
  const overdue = rows.filter((r) => r.overdue_days > 0).length
  const dueSoon = rows.filter((r) => dueWithin2Days(r, today)).length

  // The department's on-time rate when one department is shown, else the organisation's.
  const shownDepartmentId = manager ? departmentId : scope === 'department' ? department?.id ?? null : null
  const stats = insights.data
  const deptInsight = shownDepartmentId ? stats?.departments.find((d) => d.id === shownDepartmentId) : undefined
  const rate = deptInsight ? deptInsight.on_time_percent : (stats?.stats.on_time_by_step ?? null)
  const goal = stats?.stats.goal_percent ?? 0

  return (
    <>
      {header}
      {work.data ? (
        <div className="space-y-6">
          <dl aria-label={t('work.stats.label')} className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label={t('work.stats.waiting')} value={rows.length} sub={t('work.stats.waitingSub')} />
            <StatCard
              label={t('work.stats.overdue')}
              value={overdue}
              sub={overdue > 0 ? t('work.stats.overdueSub') : t('work.stats.overdueNone')}
            />
            <StatCard label={t('work.stats.dueSoon')} value={dueSoon} sub={t('work.stats.dueSoonSub')} />
            <StatCard
              label={t('work.stats.onTime')}
              value={rate === null || !stats ? t('work.stats.noData') : t('work.stats.percent', { value: formatNumber(rate, format, 0) })}
              sub={
                stats
                  ? deptInsight
                    ? t('work.stats.onTimeDepartment', { department: deptInsight.name, goal })
                    : t('work.stats.onTimeOrganisation', { goal })
                  : null
              }
            />
          </dl>

          <WorkCard
            id="steps"
            title={t('work.card.title')}
            badge={
              level === '1' || level === 'auditor' ? (
                <OptionBadge list={undefined} label={t('work.card.readOnly')} fallbackColour={READ_ONLY_COLOUR} />
              ) : null
            }
          >
            <WorkTable session={session} rows={rows} workflow={workflow.data} today={today} />
          </WorkCard>

          {level === 'admin' ? <UnownedCard session={session} workflow={workflow.data} /> : null}
        </div>
      ) : (
        <p role="status" className="text-sm text-slate-600">
          {t('work.loading')}
        </p>
      )}
    </>
  )
}
