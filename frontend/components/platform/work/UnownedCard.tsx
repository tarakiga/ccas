'use client'

/** Administrators only: open steps nobody owns, each with a Reassign action (inventory §5.1). */
import { useStepDialogs } from '@/components/platform/steps/StepDialogs'
import { DataTable, type DataColumn } from '@/components/platform/ui/DataTable'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import type { Workflow } from '@/lib/platform/api/endpoints/items'
import { useUnowned, type WorkRow } from '@/lib/platform/api/endpoints/work'
import { t } from '@/lib/platform/messages'
import type { Session } from '@/lib/platform/session/useSession'
import { capitalise, ItemCell, rowTarget, StepCell, stepFor, WorkCard } from './WorkTable'

/** Rows shown before "Show all N". */
export const UNOWNED_ROWS = 10

const NONE_COLOUR = '#10B981'
const SOME_COLOUR = '#DC2626'

export function UnownedCard({ session, workflow }: { session: Session; workflow: Workflow | undefined }) {
  const { workspace, branchId } = session
  const dialogs = useStepDialogs()
  const query = useUnowned(workspace.id, branchId, true)
  const rows = query.data ?? []

  const roleName = (row: WorkRow) => {
    const step = stepFor(workflow, row)
    const role = step ? session.roles.find((r) => r.id === step.owner_role_id) : undefined
    return role?.name ?? t('work.unowned.roleUnknown')
  }

  const columns: DataColumn<WorkRow>[] = [
    { key: 'item', header: capitalise(workspace.item_one), width: '22%', render: (r) => <ItemCell session={session} row={r} /> },
    { key: 'step', header: t('work.col.step'), width: '30%', render: (r) => <StepCell row={r} /> },
    {
      key: 'needs',
      header: t('work.col.needs'),
      width: '28%',
      render: (r) => (
        <div>
          <span className="block">{roleName(r)}</span>
          <span className="block text-xs text-slate-500">{r.department_name}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: t('work.col.actions'),
      render: (r) => (
        <button
          type="button"
          aria-label={t('work.action.reassignFor', { ref: r.item_reference })}
          onClick={() => dialogs.openReassign(rowTarget(workspace.id, r))}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
        >
          {t('work.action.reassign')}
        </button>
      ),
    },
  ]

  const badge = query.data ? (
    <OptionBadge
      list={undefined}
      label={rows.length > 0 ? t('work.unowned.badge', { count: rows.length }) : t('work.unowned.none')}
      fallbackColour={rows.length > 0 ? SOME_COLOUR : NONE_COLOUR}
    />
  ) : null

  return (
    <WorkCard id="unowned" title={t('work.unowned.title')} sub={t('work.unowned.sub')} badge={badge}>
      {query.isError ? (
        <p role="alert" className="px-3 text-sm text-red-800">
          {t('work.unowned.error')}
        </p>
      ) : query.data ? (
        <>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.instance_id}
            initialCount={UNOWNED_ROWS}
            caption={t('work.unowned.title')}
            emptyState={<p className="px-3 py-2 text-sm text-slate-600">{t('work.unowned.empty')}</p>}
          />
          {rows.length > 0 ? <p className="px-3 pt-2 text-xs text-slate-500">{t('work.unowned.fix')}</p> : null}
        </>
      ) : null}
    </WorkCard>
  )
}
