'use client'

/**
 * /items: every open item, the step it is waiting at and who owns it
 * (inventory §6.1). The search text, the status filter and the page live in
 * the URL (`/items?q=&status=&page=`); the branch is the session's.
 *
 * Left out on purpose: Import, Export, the Filters panel, row selection, bulk
 * actions and the row menu's Duplicate, Archive and Delete (placeholders in
 * the mockup).
 */
import Link from 'next/link'
import { Plus, Search } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useItemFormLauncher } from '@/components/platform/items/ItemFormLauncher'
import { workspaceBranches } from '@/components/platform/shell/BranchSwitcher'
import { useDebounced } from '@/components/platform/shell/GlobalSearch'
import { itemStatusLabel, riskLabel, statusOption } from '@/components/platform/shell/options'
import { BranchFilter } from '@/components/platform/ui/BranchFilter'
import { DataTable, type DataColumn } from '@/components/platform/ui/DataTable'
import { EmptyState } from '@/components/platform/ui/EmptyState'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { SegmentedControl } from '@/components/platform/ui/SegmentedControl'
import { safeDate } from '@/components/platform/work/WorkTable'
import {
  useItemCount,
  useItems,
  useWorkflow,
  type ItemRow,
  type ItemsDue,
  type WorkflowField,
} from '@/lib/platform/api/endpoints/items'
import { formatMoney, formatNumber } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import { can } from '@/lib/platform/permissions'
import { useSession, type Session } from '@/lib/platform/session/useSession'
import { ColumnsMenu, isShown, useColumnPrefs, type ColumnChoice } from './ColumnsMenu'

export const ITEMS_PAGE_SIZE = 10
export const ITEMS_SEARCH_DEBOUNCE_MS = 300

/** `open`: every open item. `soon` and `overdue` map to the API's `due`. */
export type ItemsStatus = 'open' | 'soon' | 'overdue'

export interface ItemsQuery {
  q: string
  status: ItemsStatus
  page: number
}

const STATUSES: readonly ItemsStatus[] = ['open', 'soon', 'overdue']

function isItemsStatus(value: unknown): value is ItemsStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

/** The list's state from the URL. Unknown or out-of-range values fall back to the defaults. */
export function parseItemsQuery(params: URLSearchParams | null): ItemsQuery {
  const status = params?.get('status')
  const page = Number.parseInt(params?.get('page') ?? '', 10)
  return {
    q: params?.get('q') ?? '',
    status: isItemsStatus(status) ? status : 'open',
    page: Number.isFinite(page) && page >= 1 ? page : 1,
  }
}

/** The URL for the list's state, leaving out the defaults. */
export function itemsHref({ q, status, page }: ItemsQuery): string {
  const params = new URLSearchParams()
  if (q) params.set('q', q)
  if (status !== 'open') params.set('status', status)
  if (page > 1) params.set('page', String(page))
  const query = params.toString()
  return query ? `/items?${query}` : '/items'
}

const dueOf = (status: ItemsStatus): ItemsDue | null => (status === 'open' ? null : status)

// --- Item fields -----------------------------------------------------------------------------

/** The item's own fields (not step fields), in form order. */
function itemFields(fields: WorkflowField[]): WorkflowField[] {
  return fields.filter((f) => f.step_id === null).sort((a, b) => a.position - b.position)
}

function decimalsOf(value: string): number {
  const dot = value.indexOf('.')
  return dot < 0 ? 0 : Math.min(3, value.length - dot - 1)
}

/** A field value as text, by its type. Null when there is nothing to show. */
export function fieldText(field: WorkflowField, value: unknown, session: Session): string | null {
  if (value === null || value === undefined || value === '') return null
  const { format } = session
  switch (field.type) {
    case 'number': {
      const n = Number(value)
      return Number.isFinite(n) ? formatNumber(n, format, decimalsOf(String(value))) : null
    }
    case 'money': {
      const n = Number(value)
      return Number.isFinite(n) ? formatMoney(n, format) : null
    }
    case 'date':
      return typeof value === 'string' ? safeDate(value, format) : null
    case 'option': {
      const list = session.optionLists.find((l) => l.id === field.option_list_id)
      return list?.values.find((v) => v.id === value)?.label ?? null
    }
    case 'lines':
      return Array.isArray(value) ? t('items.value.lines', { count: value.length }) : null
    case 'person':
      // People are not loaded on this screen; the item page shows them.
      return null
    default:
      return typeof value === 'string' || typeof value === 'number' ? String(value) : null
  }
}

// --- Cells -----------------------------------------------------------------------------------

const LINK =
  'font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]'

const NEUTRAL = '#6B7280'

function ReferenceCell({ row, first, session }: { row: ItemRow; first: WorkflowField | undefined; session: Session }) {
  const sub = first ? fieldText(first, row.values[first.key], session) : null
  return (
    <div>
      <Link href={`/items/${row.id}`} className={LINK}>
        {row.reference}
      </Link>
      {sub ? <span className="block text-xs text-slate-500">{sub}</span> : null}
    </div>
  )
}

function WaitingAtCell({ row }: { row: ItemRow }) {
  const [current, ...others] = row.open_steps
  if (!current) return <span className="text-slate-500">{t('items.noStepOpen')}</span>
  return (
    <div className="space-y-2">
      <div>
        <span className="block font-medium">{current.step_name}</span>
        <span className="block text-xs text-slate-500">{current.department_name}</span>
        <span className="block text-xs text-slate-500">
          {current.owner_name ? t('items.owner', { name: current.owner_name }) : t('items.owner.nobody')}
        </span>
      </div>
      {others.map((s) => (
        <div key={s.instance_id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <OptionBadge list={undefined} label={t('items.alsoOpen')} fallbackColour={NEUTRAL} />
          <span className="text-xs font-medium">{s.step_name}</span>
          <span className="text-xs text-slate-500">{s.department_name}</span>
        </div>
      ))}
    </div>
  )
}

function StatusCell({ row, session }: { row: ItemRow; session: Session }) {
  const { optionByKey } = session
  const status = itemStatusLabel(optionByKey, row)
  const risk = riskLabel(optionByKey, row.risk)
  return (
    <div className="space-y-1">
      <OptionBadge list={optionByKey('item_status')} label={status.label} fallbackColour={status.colour ?? undefined} />
      {row.days_late > 0 ? (
        <span className="block text-xs font-medium text-slate-700">{t('items.daysLate', { count: row.days_late })}</span>
      ) : null}
      {row.risk !== 'low' ? (
        <span className="block">
          <OptionBadge
            list={optionByKey('risk_level')}
            valueKey={risk.label}
            label={t('items.risk', { risk: risk.label })}
            fallbackColour={risk.colour ?? undefined}
          />
        </span>
      ) : null}
    </div>
  )
}

// --- The screen ------------------------------------------------------------------------------

export interface ItemsListProps {
  query: ItemsQuery
  onQueryChange: (next: ItemsQuery) => void
}

const BUTTON =
  'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2'
const PRIMARY = `${BUTTON} bg-[var(--brand,#0066FF)] text-[var(--brand-on,#FFFFFF)] hover:bg-[var(--brand-600,#0052CC)]`
const SECONDARY = `${BUTTON} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50`

export function ItemsList({ query, onQueryChange }: ItemsListProps) {
  const session = useSession()
  const { workspace, branchId, setBranchId, level, optionByKey } = session
  const launcher = useItemFormLauncher()
  const searchId = useId()
  const items = workspace.item_label.toLowerCase()

  // Always call the latest props from effects without re-running them.
  const latest = useRef({ query, onQueryChange })
  latest.current = { query, onQueryChange }

  // Search: typed text, pushed into the URL after a 300 ms pause (page back to 1).
  const [text, setText] = useState(query.q)
  const debounced = useDebounced(text.trim(), ITEMS_SEARCH_DEBOUNCE_MS)
  const pushed = useRef(query.q)
  useEffect(() => {
    const { query: current, onQueryChange: change } = latest.current
    if (debounced === current.q) return
    pushed.current = debounced
    change({ ...current, q: debounced, page: 1 })
  }, [debounced])
  // The URL changed from elsewhere (for example "See all" in the header search).
  useEffect(() => {
    if (query.q === pushed.current) return
    pushed.current = query.q
    setText(query.q)
  }, [query.q])

  // A new branch starts again at page 1.
  const lastBranch = useRef(branchId)
  useEffect(() => {
    if (lastBranch.current === branchId) return
    lastBranch.current = branchId
    const { query: current, onQueryChange: change } = latest.current
    if (current.page !== 1) change({ ...current, page: 1 })
  }, [branchId])

  const due = dueOf(query.status)
  const list = useItems(workspace.id, { branchId, q: query.q, due, page: query.page, pageSize: ITEMS_PAGE_SIZE })
  const workflow = useWorkflow(workspace.id)
  const countAll = useItemCount(workspace.id, { branchId, q: query.q, due: null })
  const countSoon = useItemCount(workspace.id, { branchId, q: query.q, due: 'soon' })
  const countOverdue = useItemCount(workspace.id, { branchId, q: query.q, due: 'overdue' })
  // Every open item in the workspace, whatever the branch: decides "No items yet".
  const countWorkspace = useItemCount(workspace.id, { branchId: null, q: '', due: null })

  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / ITEMS_PAGE_SIZE))
  // A page past the end (an old link, or fewer items now): go to the last page.
  useEffect(() => {
    if (!list.data || list.isPlaceholderData) return
    const { query: current, onQueryChange: change } = latest.current
    if (current.page > pages) change({ ...current, page: pages })
  }, [list.data, list.isPlaceholderData, pages])

  // Columns: the key date, Waiting at, Status and the item fields after the first.
  const fields = itemFields(workflow.data?.fields ?? [])
  const keyDateField = fields.find((f) => f.key_date)
  const plainFields = fields.filter((f) => !f.key_date)
  const [firstField, ...columnFields] = plainFields
  const choices: ColumnChoice[] = [
    ...(keyDateField ? [{ id: 'key_date', label: keyDateField.label, defaultShown: true }] : []),
    { id: 'waiting_at', label: t('items.columns.waitingAt'), defaultShown: true },
    { id: 'status', label: t('items.columns.status'), defaultShown: true },
    // Ruling: the first three item fields show by default (the first under the reference).
    ...columnFields.map((f, index) => ({ id: f.key, label: f.label, defaultShown: index < 2 })),
  ]
  const { prefs, setShown } = useColumnPrefs(workspace.id)
  const shown = (id: string) => {
    const choice = choices.find((c) => c.id === id)
    return choice ? isShown(choice, prefs) : false
  }

  const columns: DataColumn<ItemRow>[] = [
    {
      key: 'reference',
      header: t('items.col.reference'),
      width: '18%',
      render: (r) => <ReferenceCell row={r} first={firstField} session={session} />,
    },
  ]
  if (keyDateField && shown('key_date')) {
    columns.push({
      key: 'key_date',
      header: keyDateField.label,
      render: (r) => (r.key_date ? safeDate(r.key_date, session.format) : null),
    })
  }
  if (shown('waiting_at')) {
    columns.push({ key: 'waiting_at', header: t('items.col.waitingAt'), width: '26%', render: (r) => <WaitingAtCell row={r} /> })
  }
  if (shown('status')) {
    columns.push({ key: 'status', header: t('items.col.status'), render: (r) => <StatusCell row={r} session={session} /> })
  }
  for (const f of columnFields) {
    if (!shown(f.key)) continue
    columns.push({ key: `field-${f.key}`, header: f.label, render: (r) => fieldText(f, r.values[f.key], session) })
  }

  const canCreate = can(level, 'createItem')
  const newButton = canCreate ? (
    <button type="button" onClick={() => launcher.openItemForm({ mode: 'create' })} className={PRIMARY}>
      <Plus aria-hidden="true" className="h-4 w-4" />
      {t('items.new', { item: workspace.item_one })}
    </button>
  ) : null

  const branches = workspaceBranches(session.branches, workspace)
  const atRisk = statusOption(optionByKey, 'atRisk')
  const delayed = statusOption(optionByKey, 'delayed')
  const change = (next: Partial<ItemsQuery>) => onQueryChange({ ...query, ...next })

  const filters = (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      {branches.length > 1 ? <BranchFilter branches={branches} value={branchId} onChange={setBranchId} /> : null}
      <SegmentedControl<ItemsStatus>
        label={t('items.status.label')}
        value={query.status}
        onChange={(status) => change({ status, page: 1 })}
        options={[
          { value: 'open', label: t('items.status.all'), count: countAll.data },
          { value: 'soon', label: atRisk.label, count: countSoon.data },
          { value: 'overdue', label: delayed.label, count: countOverdue.data },
        ]}
      />
      <div className="relative min-w-[16rem] flex-1">
        <label htmlFor={searchId} className="sr-only">
          {t('items.search.label', { items })}
        </label>
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          id={searchId}
          type="search"
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('items.search.placeholder', {
            prefix: workspace.reference_prefix,
            party: firstField ? firstField.label.toLowerCase() : t('items.search.partyFallback'),
          })}
          className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-[var(--brand,#0066FF)] focus:outline-none focus:ring-2 focus:ring-[var(--brand,#0066FF)]"
        />
      </div>
      <ColumnsMenu choices={choices} prefs={prefs} onChange={setShown} />
    </div>
  )

  let body: ReactNode
  if (list.isError) {
    body = (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p>{t('items.error', { items })}</p>
        <button
          type="button"
          onClick={() => void list.refetch()}
          className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
        >
          {t('items.retry')}
        </button>
      </div>
    )
  } else if (!list.data) {
    body = (
      <p role="status" className="text-sm text-slate-600">
        {t('items.loading', { items })}
      </p>
    )
  } else {
    const rows = list.data.items
    const empty = countWorkspace.data === 0 ? (
      <EmptyState title={t('items.empty.title', { items })} description={t('items.empty.body', { items })} action={newButton} />
    ) : (
      <EmptyState title={t('items.noMatch.title', { items })} description={t('items.noMatch.body')} />
    )
    // The rows' own page: while the next page loads, the previous rows (and their numbers) stay.
    const shownPage = list.data.page
    const from = (shownPage - 1) * ITEMS_PAGE_SIZE + 1
    body = (
      <section aria-label={workspace.item_label} className="rounded-xl border border-slate-200 bg-white">
        <div className="px-3 pb-3 pt-3" aria-busy={list.isPlaceholderData}>
          <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} caption={workspace.item_label} emptyState={empty} />
        </div>
        {rows.length > 0 ? (
          <nav
            aria-label={t('items.paging.label')}
            className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-6 py-3"
          >
            <p role="status" aria-live="polite" className="text-sm text-slate-600">
              {t('items.paging.showing', { from, to: from + rows.length - 1, total })}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={query.page <= 1}
                onClick={() => change({ page: query.page - 1 })}
                className={SECONDARY}
              >
                {t('items.paging.previous')}
              </button>
              <span className="text-sm text-slate-700">{t('items.paging.page', { page: shownPage, pages })}</span>
              <button
                type="button"
                disabled={query.page >= pages}
                onClick={() => change({ page: query.page + 1 })}
                className={SECONDARY}
              >
                {t('items.paging.next')}
              </button>
            </div>
          </nav>
        ) : null}
      </section>
    )
  }

  return (
    <>
      <PageHeader
        title={workspace.item_label}
        description={t('items.description', { item: workspace.item_one })}
        actions={newButton}
      />
      {filters}
      {body}
    </>
  )
}
