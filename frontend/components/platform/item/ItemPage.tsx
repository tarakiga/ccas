'use client'

/**
 * /items/{id}: one item, its steps and what happened to it (inventory §6.2).
 * The tab lives in the URL (`?tab=overview|workflow|department|activity`).
 *
 * Left out until later plans: the Documents tab and the Financial summary
 * card (Plan 2b documents, Plan 3 calculated money fields).
 *
 * The status badge comes only from the API's `display_status`. Steps are read
 * from the item's own step instances (their workflow version), so a
 * republished workflow never changes what is shown or allowed here; the
 * published workflow is used only for the item's field labels, by `key`.
 */
import Link from 'next/link'
import { useEffect, type ReactNode } from 'react'
import { useItemFormLauncher } from '@/components/platform/items/ItemFormLauncher'
import { itemStatusLabel, riskLabel } from '@/components/platform/shell/options'
import { EmptyState } from '@/components/platform/ui/EmptyState'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import { TabStrip } from '@/components/platform/ui/TabStrip'
import { capitalise, safeDate } from '@/components/platform/work/WorkTable'
import { ApiError } from '@/lib/platform/api/client'
import {
  useItem,
  useItemActivity,
  useWorkflow,
  type ItemDetail,
  type WorkflowField,
} from '@/lib/platform/api/endpoints/items'
import { lower } from '@/lib/platform/forms/validate'
import { t } from '@/lib/platform/messages'
import { can, canChangeKeyDate } from '@/lib/platform/permissions'
import { useSession, type Session } from '@/lib/platform/session/useSession'
import { ActivityTab } from './ActivityTab'
import { ByDepartmentTab } from './ByDepartmentTab'
import { OverviewTab } from './OverviewTab'
import { ItemStatusContext, valueText } from './parts'
import { WorkflowTab } from './WorkflowTab'

export type ItemTab = 'overview' | 'workflow' | 'department' | 'activity'

const TABS: readonly ItemTab[] = ['overview', 'workflow', 'department', 'activity']

export function isItemTab(value: unknown): value is ItemTab {
  return typeof value === 'string' && (TABS as readonly string[]).includes(value)
}

export function itemHref(itemId: string, tab: ItemTab = 'overview'): string {
  return tab === 'overview' ? `/items/${itemId}` : `/items/${itemId}?tab=${tab}`
}

/** The item's own fields (not step fields), in form order. */
export function itemFields(fields: WorkflowField[]): WorkflowField[] {
  return fields.filter((f) => f.step_id === null).sort((a, b) => a.position - b.position)
}

const BUTTON =
  'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2'
const PRIMARY = `${BUTTON} bg-[var(--brand,#0066FF)] text-[var(--brand-on,#FFFFFF)] hover:bg-[var(--brand-600,#0052CC)]`
const SECONDARY = `${BUTTON} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`
const LINK =
  'font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]'
const NEUTRAL = '#6B7280'

/** "Arrival date 20 Dec 2026 · 1 change to the date, 1 left". */
export function keyDateLine(item: ItemDetail, keyField: WorkflowField, session: Session): string {
  const name = keyField.label
  const date = item.key_date ? safeDate(item.key_date, session.format) : t('item.keyDate.notSet')
  const changes = t('item.keyDate.changes', { count: item.key_date_changes })
  const limit = item.key_date_change_limit
  if (limit === null) return t('item.keyDate.line', { name, date, changes })
  const left = limit - item.key_date_changes
  return left > 0
    ? t('item.keyDate.lineLeft', { name, date, changes, left })
    : t('item.keyDate.lineLimit', { name, date, changes })
}

function Header({ item, session, fields }: { item: ItemDetail; session: Session; fields: WorkflowField[] }) {
  const { level, optionByKey } = session
  const launcher = useItemFormLauncher()
  const workspace = session.workspaces.find((w) => w.id === item.workspace_id) ?? session.workspace
  const status = itemStatusLabel(optionByKey, item)
  const risk = riskLabel(optionByKey, item.risk)
  const branch = session.branches.find((b) => b.id === item.branch_id)
  const branchText = branch ? branch.name : t('item.branch.unknown')
  const keyField = fields.find((f) => f.key_date)
  const [first, second] = fields
    .filter((f) => !f.key_date)
    .map((f) => valueText(f, item.values[f.key], session))
    .filter((v): v is string => v !== null)
  const sub = second
    ? t('item.sub.two', { first, second, branch: branchText })
    : first
      ? t('item.sub.one', { first, branch: branchText })
      : branchText

  const open = item.status === 'open'
  const canEdit = can(level, 'editItem')
  const canKeyDate = keyField !== undefined && canChangeKeyDate({ me: session.me, level, departments: session.departments, item })
  const actions: ReactNode[] = []
  if (canEdit && open) {
    actions.push(
      <button key="edit" type="button" className={SECONDARY} onClick={() => launcher.openItemForm({ mode: 'edit', item: { id: item.id } })}>
        {t('item.action.edit')}
      </button>,
    )
  }
  if (canKeyDate && keyField) {
    actions.push(
      <button
        key="keyDate"
        type="button"
        className={PRIMARY}
        onClick={() => launcher.openItemForm({ mode: 'keyDate', item: { id: item.id } })}
      >
        {t('item.action.updateKeyDate', { keyDate: lower(keyField.label) })}
      </button>,
    )
  }
  if (!canEdit) {
    // Level 1 may complete their own steps (ruling R7), but not on a closed item.
    actions.push(
      <OptionBadge
        key="access"
        list={undefined}
        label={level === '1' && open ? t('item.limited') : t('item.readOnly')}
        fallbackColour={NEUTRAL}
      />,
    )
  }

  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="break-words text-2xl font-semibold text-slate-900">
          {t('item.title', { item: capitalise(workspace.item_one), reference: item.reference })}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <OptionBadge list={optionByKey('item_status')} label={status.label} fallbackColour={status.colour ?? undefined} />
          {open ? (
            <OptionBadge
              list={optionByKey('risk_level')}
              valueKey={risk.label}
              label={t('items.risk', { risk: risk.label })}
              fallbackColour={risk.colour ?? undefined}
            />
          ) : null}
          {branch?.archived_at ? <OptionBadge list={undefined} label={t('item.branch.archived')} fallbackColour={NEUTRAL} /> : null}
          {open && item.days_late > 0 ? (
            <span className="text-xs font-medium text-slate-700">{t('items.daysLate', { count: item.days_late })}</span>
          ) : null}
        </div>
        <p className="mt-2 break-words text-sm text-slate-600">{sub}</p>
        {keyField ? <p className="mt-1 break-words text-sm text-slate-600">{keyDateLine(item, keyField, session)}</p> : null}
      </div>
      {actions.length ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export interface ItemPageProps {
  itemId: string
  tab: ItemTab
}

export function ItemPage({ itemId, tab }: ItemPageProps) {
  const session = useSession()
  const { workspace, workspaces, setWorkspaceId } = session
  const query = useItem(workspace.id, itemId)
  const item = query.data
  const workflow = useWorkflow(item?.workspace_id ?? workspace.id)
  const activity = useItemActivity(workspace.id, itemId)

  // An item of another workspace the person can see: switch to it, so the
  // workspace's words, workflow and refreshes after step actions all match.
  useEffect(() => {
    if (!item || item.workspace_id === workspace.id) return
    if (workspaces.some((w) => w.id === item.workspace_id)) setWorkspaceId(item.workspace_id)
  }, [item, workspace.id, workspaces, setWorkspaceId])

  const itemWorkspace = (item && workspaces.find((w) => w.id === item.workspace_id)) ?? workspace
  const itemOne = itemWorkspace.item_one.toLowerCase()
  const itemsWord = itemWorkspace.item_label.toLowerCase()
  const back = (
    <Link href="/items" className={LINK}>
      {t('item.back', { items: itemsWord })}
    </Link>
  )

  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return <EmptyState title={t('item.notFound.title', { item: itemOne })} description={t('item.notFound.body')} action={back} />
    }
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p>{t('item.error', { item: itemOne })}</p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
        >
          {t('item.retry')}
        </button>
      </div>
    )
  }
  if (!item) {
    return (
      <p role="status" className="text-sm text-slate-600">
        {t('item.loading', { item: itemOne })}
      </p>
    )
  }

  const fields = itemFields(workflow.data?.fields ?? [])
  const open = item.status === 'open'
  const tabs = [
    { id: 'overview', label: t('item.tabs.overview'), href: itemHref(item.id, 'overview') },
    { id: 'workflow', label: t('item.tabs.workflow'), href: itemHref(item.id, 'workflow') },
    // Only when some step belongs to a department (every step does, so: when there are steps).
    ...(item.steps.length > 0
      ? [{ id: 'department', label: t('item.tabs.department'), href: itemHref(item.id, 'department') }]
      : []),
    { id: 'activity', label: t('item.tabs.activity'), href: itemHref(item.id, 'activity') },
  ]
  const current = tab === 'department' && item.steps.length === 0 ? 'overview' : tab

  let body: ReactNode
  switch (current) {
    case 'workflow':
      body = <WorkflowTab item={item} session={session} />
      break
    case 'department':
      body = <ByDepartmentTab item={item} session={session} />
      break
    case 'activity':
      body = <ActivityTab item={item} session={session} activity={activity} />
      break
    default:
      body = <OverviewTab item={item} session={session} fields={fields} activity={activity.data} />
  }

  return (
    <ItemStatusContext.Provider value={{ status: item.status, open }}>
      <Header item={item} session={session} fields={fields} />
      {open ? null : (
        <div role="status" className="mb-6 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
          <p className="font-medium">{t('item.closed', { item: itemOne })}</p>
          <p className="mt-1">{back}</p>
        </div>
      )}
      <TabStrip label={t('item.tabs.label', { item: capitalise(itemWorkspace.item_one) })} tabs={tabs} active={current} />
      {body}
    </ItemStatusContext.Provider>
  )
}
