'use client'

/** The "Steps to complete" table and the cells it shares with the Unowned card. */
import Link from 'next/link'
import { MoreHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import { initials, usePopover } from '@/components/platform/shell/menu'
import { useStepDialogs, type StepDialogTarget } from '@/components/platform/steps/StepDialogs'
import { DataTable, type DataColumn } from '@/components/platform/ui/DataTable'
import { EmptyState } from '@/components/platform/ui/EmptyState'
import type { WorkRow } from '@/lib/platform/api/endpoints/work'
import type { Step, StepInstance } from '@/lib/platform/api/types'
import { formatDate, type OrgFormat } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import { stepActions, type StepActions } from '@/lib/platform/permissions'
import type { Session } from '@/lib/platform/session/useSession'
import { StepStatusBadge } from './StepStatusBadge'

/** Rows shown before "Show all N". */
export const WORK_ROWS = 12

const OWNER_SOURCES = new Set(['role_at_branch', 'role_all_branches', 'alternate', 'department_head', 'unowned', 'automatic'])

const NO_ACTIONS: StepActions = { complete: null, skip: false, waiting: false, sendBack: false, reassign: false, reopen: false }

/** `formatDate`, or the raw value when it cannot be read. */
export function safeDate(value: string, format: OrgFormat): string {
  try {
    return formatDate(value, format)
  } catch {
    return value
  }
}

export function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

export function branchName(session: Session, id: string): string {
  const branch = session.branches.find((b) => b.id === id)
  return branch ? branch.name : t('work.branch.unknown')
}

/**
 * The row's own step definition, as `stepActions` reads it. The row carries its
 * instance's step (its workflow version), so a republished workflow, whose
 * steps have new ids, never changes what may be done with a row.
 */
export function stepOf(row: WorkRow): Step {
  return {
    id: row.step_id,
    key: row.step_key,
    stage_id: '',
    name: row.step_name,
    department_id: row.department_id,
    owner_role_id: row.owner_role_id,
    alternate_role_id: row.alternate_role_id,
    target_days: 0,
    after_keys: [],
    critical: false,
    automatic: row.automatic,
    optional: row.optional,
    kit: row.kit,
    position: 0,
  }
}

/** The row as the step instance `stepActions` reads. */
function instanceOf(row: WorkRow): StepInstance {
  return {
    instance_id: row.instance_id,
    step_id: row.step_id,
    step_key: row.step_key,
    step_name: row.step_name,
    status: row.waiting ? 'waiting_external' : 'open',
    owner_person_id: row.owner_person_id,
    owner_source: row.owner_source,
    opened_at: null,
    target_date: row.target_date,
    completed_at: null,
    done_on: null,
    completed_by: null,
    on_behalf_reason: null,
    backdated: false,
    values: {},
    escalation_level: row.level,
    lock_version: row.lock_version,
    waiting_party_label: row.waiting_party_label,
    waiting_expected_on: row.waiting_expected_on,
  }
}

/**
 * What the signed-in person may do with a row, by `stepActions`. My work lists
 * only steps of open items (the API filters on that), so every row's item is
 * open; `itemOpen: false` would give no actions, as the API refuses them.
 */
export function rowActions(session: Session, row: WorkRow, itemOpen = true): StepActions {
  if (!itemOpen) return NO_ACTIONS
  return stepActions({
    me: session.me,
    level: session.level,
    instance: instanceOf(row),
    step: stepOf(row),
    departments: session.departments,
    itemBranchId: row.branch_id,
  })
}

export function rowTarget(workspaceId: string, row: WorkRow): StepDialogTarget {
  return {
    workspaceId,
    itemId: row.item_id,
    itemReference: row.item_reference,
    branchId: row.branch_id,
    instanceId: row.instance_id,
    stepId: row.step_id,
    stepKey: row.step_key,
    stepName: row.step_name,
    departmentName: row.department_name,
    ownerName: row.owner_name,
    ownerRoleId: row.owner_role_id,
    alternateRoleId: row.alternate_role_id,
    optional: row.optional,
    automatic: row.automatic,
    kit: row.kit,
    lockVersion: row.lock_version,
  }
}

/** A card with a heading (its region's name), an optional badge beside it and a line under it. */
export function WorkCard({
  id,
  title,
  sub,
  badge,
  children,
}: {
  id: string
  title: string
  sub?: string
  badge?: ReactNode
  children: ReactNode
}) {
  const headingId = `${id}-heading`
  return (
    <section id={id} aria-labelledby={headingId} className="rounded-xl border border-slate-200 bg-white">
      <div className="px-6 pt-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={headingId} className="text-base font-semibold text-slate-900">
            {title}
          </h2>
          {badge}
        </div>
        {sub ? <p className="mt-1 text-sm text-slate-600">{sub}</p> : null}
      </div>
      <div className="px-3 pb-3 pt-3">{children}</div>
    </section>
  )
}

const LINK =
  'font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]'

export function ItemCell({ session, row }: { session: Session; row: WorkRow }) {
  return (
    <div>
      <Link href={`/items/${row.item_id}`} className={LINK}>
        {row.item_reference}
      </Link>
      <span className="block text-xs text-slate-500">{branchName(session, row.branch_id)}</span>
    </div>
  )
}

export function StepCell({ row }: { row: WorkRow }) {
  return (
    <div>
      <span className="font-medium">{row.step_name}</span>
      <span className="block text-xs text-slate-500">{row.department_name}</span>
    </div>
  )
}

function OwnerCell({ row }: { row: WorkRow }) {
  return (
    <div className="flex items-start gap-2">
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-700"
      >
        {row.owner_name ? initials(row.owner_name) : null}
      </span>
      <div className="min-w-0">
        <span className="block">{row.owner_name ?? t('work.owner.nobody')}</span>
        {OWNER_SOURCES.has(row.owner_source) ? (
          <span className="block text-xs text-slate-500">{t(`work.ownerSource.${row.owner_source}`)}</span>
        ) : null}
      </div>
    </div>
  )
}

function TargetCell({ row, format }: { row: WorkRow; format: OrgFormat }) {
  if (row.waiting && row.waiting_expected_on) {
    return (
      <div>
        {row.target_date ? <span className="block">{safeDate(row.target_date, format)}</span> : null}
        <span className="block text-xs text-slate-500">
          {t('work.target.expected', { date: safeDate(row.waiting_expected_on, format) })}
        </span>
      </div>
    )
  }
  return row.target_date ? <>{safeDate(row.target_date, format)}</> : <span className="text-slate-500">{t('work.target.none')}</span>
}

const MENU_ITEM =
  'block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none'

/** Complete (or complete on behalf) and a menu with the other actions `actions` allows. */
export function RowActions({ actions, target, waiting }: { actions: StepActions; target: StepDialogTarget; waiting: boolean }) {
  const dialogs = useStepDialogs()
  const menu = usePopover()
  const ref = target.itemReference
  const items: { key: string; label: string; run: () => void }[] = []
  if (actions.waiting) {
    items.push({
      key: 'waiting',
      label: waiting ? t('work.action.resume') : t('work.action.startWaiting'),
      run: () => dialogs.openWaiting(target, { waiting: !waiting }),
    })
  }
  if (actions.skip) items.push({ key: 'skip', label: t('work.action.skip'), run: () => dialogs.openSkip(target) })
  if (actions.sendBack) items.push({ key: 'sendBack', label: t('work.action.sendBack'), run: () => dialogs.openSendBack(target) })
  if (actions.reassign) items.push({ key: 'reassign', label: t('work.action.reassign'), run: () => dialogs.openReassign(target) })

  return (
    <div className="flex flex-wrap items-center gap-2">
      {actions.complete ? (
        <button
          type="button"
          onClick={() => dialogs.openComplete(target, { onBehalf: actions.complete === 'on_behalf' })}
          className="rounded-lg bg-[var(--brand,#0066FF)] px-3 py-1.5 text-sm font-medium text-[var(--brand-on,#FFFFFF)] hover:bg-[var(--brand-600,#0052CC)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2"
        >
          {actions.complete === 'on_behalf' ? t('work.action.onBehalf') : t('work.action.complete')}
        </button>
      ) : null}
      {items.length > 0 ? (
        <div ref={menu.rootRef} className="relative">
          <button
            ref={menu.buttonRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menu.open}
            aria-label={t('work.action.more', { ref })}
            onClick={menu.toggle}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </button>
          {menu.open ? (
            <div
              ref={menu.menuRef}
              role="menu"
              aria-label={t('work.action.menu', { ref })}
              onKeyDown={menu.onMenuKeyDown}
              className="absolute right-0 top-10 z-30 w-64 rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
            >
              {items.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    menu.close(false)
                    item.run()
                  }}
                  className={MENU_ITEM}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export interface WorkTableProps {
  session: Session
  rows: WorkRow[]
  today: string
}

/** The steps, most overdue first as the API returns them: 12 rows, then "Show all N". */
export function WorkTable({ session, rows, today }: WorkTableProps) {
  const { workspace, format, optionByKey } = session
  const columns: DataColumn<WorkRow>[] = [
    { key: 'item', header: capitalise(workspace.item_one), width: '15%', render: (r) => <ItemCell session={session} row={r} /> },
    { key: 'step', header: t('work.col.step'), width: '20%', render: (r) => <StepCell row={r} /> },
    { key: 'owner', header: t('work.col.owner'), width: '20%', render: (r) => <OwnerCell row={r} /> },
    { key: 'target', header: t('work.col.target'), width: '13%', render: (r) => <TargetCell row={r} format={format} /> },
    {
      key: 'status',
      header: t('work.col.status'),
      width: '14%',
      render: (r) => <StepStatusBadge row={r} today={today} optionByKey={optionByKey} />,
    },
    {
      key: 'actions',
      header: t('work.col.actions'),
      render: (r) => (
        <RowActions actions={rowActions(session, r)} target={rowTarget(workspace.id, r)} waiting={r.waiting} />
      ),
    },
  ]
  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.instance_id}
      initialCount={WORK_ROWS}
      caption={t('work.card.title')}
      emptyState={<EmptyState title={t('work.empty.title')} description={t('work.empty.body')} />}
    />
  )
}
