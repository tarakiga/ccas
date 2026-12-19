'use client'

/**
 * /admin/audit: who changed what, when, with the value before and after
 * (inventory §10). For administrators and auditors only, the same levels the
 * API's `require("auditor")` lets through; anyone else goes to the
 * access-denied page.
 *
 * The search (`q`, after a 300 ms pause) and the action filter go to the API;
 * pages hold 50 entries. Every value is shown as text, never as markup.
 *
 * Left out on purpose: Export (a placeholder in the mockup) and the IP
 * address (the API does not record it).
 */
import { Search } from 'lucide-react'
import { Fragment, useId, useState, type ReactNode } from 'react'
import { useDebounced } from '@/components/platform/shell/GlobalSearch'
import { initials } from '@/components/platform/shell/menu'
import { RequireLevel } from '@/components/platform/shell/RequireLevel'
import { EmptyState } from '@/components/platform/ui/EmptyState'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { safeDate } from '@/components/platform/work/WorkTable'
import { AUDIT_PAGE_SIZE, useAudit, type AuditEntry } from '@/lib/platform/api/endpoints/admin'
import { formatTime, type OrgFormat } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import { can, LEVELS } from '@/lib/platform/permissions'
import { useSession } from '@/lib/platform/session/useSession'

export const AUDIT_SEARCH_DEBOUNCE_MS = 300

/** Who may open the trail: the levels `can(level, 'audit')` allows. */
export const AUDIT_LEVELS = LEVELS.filter((level) => can(level, 'audit'))

/**
 * The action filter: the verbs the API records, matched exactly. The value is
 * what the API stores; the label comes from the catalogue.
 */
export const AUDIT_ACTIONS: readonly { value: string; label: string }[] = [
  { value: 'Created', label: 'audit.action.created' },
  { value: 'Updated', label: 'audit.action.updated' },
  { value: 'Deleted', label: 'audit.action.deleted' },
  { value: 'Completed', label: 'audit.action.completed' },
  { value: 'Skipped', label: 'audit.action.skipped' },
  { value: 'Published', label: 'audit.action.published' },
  { value: 'Exported', label: 'audit.action.exported' },
  { value: 'Reassigned', label: 'audit.action.reassigned' },
  { value: 'Flagged', label: 'audit.action.flagged' },
  { value: 'Sent back', label: 'audit.action.sentBack' },
  { value: 'Reopened', label: 'audit.action.reopened' },
  { value: 'Claimed', label: 'audit.action.claimed' },
  { value: 'Acknowledged', label: 'audit.action.acknowledged' },
  { value: 'Requested', label: 'audit.action.requested' },
  { value: 'Unlocked', label: 'audit.action.unlocked' },
  { value: 'Added', label: 'audit.action.added' },
  { value: 'Discarded', label: 'audit.action.discarded' },
]

const SECONDARY =
  'inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'
const CONTROL =
  'rounded-lg border border-slate-300 bg-white py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-[var(--brand,#0066FF)] focus:outline-none focus:ring-2 focus:ring-[var(--brand,#0066FF)]'

function safeTime(value: string, format: OrgFormat): string | null {
  try {
    return formatTime(value, format)
  } catch {
    return null
  }
}

/** A stored value as text. Null when there is none. */
export function valueText(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return value ? t('audit.value.yes') : t('audit.value.no')
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) {
    const parts = value.map((v) => valueText(v)).filter((v): v is string => v !== null)
    return parts.length ? new Intl.ListFormat('en-GB', { style: 'narrow', type: 'unit' }).format(parts) : null
  }
  return JSON.stringify(value)
}

function Changes({ entry, id }: { entry: AuditEntry; id: string }) {
  if (entry.changes.length === 0) {
    return (
      <p id={id} className="text-sm text-slate-600">
        {t('audit.diff.none')}
      </p>
    )
  }
  return (
    <table id={id} className="w-full table-fixed border-collapse text-left text-sm">
      <caption className="sr-only">{t('audit.diff.caption', { record: entry.entity_label })}</caption>
      <thead>
        <tr className="text-xs uppercase tracking-wide text-slate-500">
          <th scope="col" className="w-1/4 py-1 pr-3 font-semibold">
            {t('audit.diff.field')}
          </th>
          <th scope="col" className="py-1 pr-3 font-semibold">
            {t('audit.diff.before')}
          </th>
          <th scope="col" className="py-1 font-semibold">
            {t('audit.diff.after')}
          </th>
        </tr>
      </thead>
      <tbody>
        {entry.changes.map((change, i) => {
          const before = valueText(change.before)
          const after = valueText(change.after)
          return (
            <tr key={`${i}-${change.field}`} className="border-t border-slate-200 align-top">
              <th scope="row" className="break-words py-1.5 pr-3 font-medium text-slate-800">
                {change.field}
              </th>
              <td className="break-words py-1.5 pr-3">
                {before === null ? (
                  <span className="text-slate-500">{t('audit.diff.empty')}</span>
                ) : (
                  <del className="text-red-800">{before}</del>
                )}
              </td>
              <td className="break-words py-1.5">
                {after === null ? (
                  <span className="text-slate-500">{t('audit.diff.removed')}</span>
                ) : (
                  <ins className="text-green-800 no-underline">{after}</ins>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Badge({ children, tone, title }: { children: ReactNode; tone: 'neutral' | 'danger'; title?: string }) {
  return (
    <span
      title={title}
      className={
        tone === 'danger'
          ? 'inline-flex rounded-full border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-800'
          : 'inline-flex rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800'
      }
    >
      {children}
    </span>
  )
}

function EntryRows({ entry, format }: { entry: AuditEntry; format: OrgFormat }) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const time = safeTime(entry.at, format)
  return (
    <Fragment>
      <tr className="border-t border-slate-200 align-top">
        <td className="break-words px-3 py-3">
          <time dateTime={entry.at}>
            <span className="block text-slate-900">{safeDate(entry.at, format)}</span>
            {time ? <span className="block text-xs text-slate-500">{time}</span> : null}
          </time>
        </td>
        <td className="px-3 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--brand-100,#CCE0FF)] text-xs font-bold text-[var(--brand-800,#002966)]"
            >
              {initials(entry.actor_label)}
            </span>
            <span className="min-w-0 break-words">{entry.actor_label}</span>
          </div>
        </td>
        <td className="px-3 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">{entry.action}</Badge>
            {entry.backdated ? (
              <Badge tone="danger" title={t('audit.backdated.tip')}>
                {t('audit.backdated')}
              </Badge>
            ) : null}
          </div>
          <span className="mt-1 block break-words font-medium text-slate-900">{entry.entity_label}</span>
          <span className="block break-words text-xs text-slate-500">{entry.entity}</span>
          {entry.reason ? (
            <span className="mt-1 block break-words text-xs text-slate-600">{t('audit.reason', { reason: entry.reason })}</span>
          ) : null}
        </td>
        <td className="px-3 py-3 text-right">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            onClick={() => setOpen((v) => !v)}
            className="rounded-lg px-2 py-1 text-sm font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            {open ? t('audit.hide') : t('audit.show')}
          </button>
        </td>
      </tr>
      {open ? (
        <tr className="bg-slate-50">
          <td colSpan={4} className="px-3 pb-3 pt-1">
            <Changes entry={entry} id={detailId} />
          </td>
        </tr>
      ) : null}
    </Fragment>
  )
}

function AuditTrailBody({ initialQuery }: { initialQuery: string }) {
  const { format, workspace } = useSession()
  const searchId = useId()
  const actionId = useId()
  const tableId = useId()

  const [text, setText] = useState(initialQuery)
  const q = useDebounced(text.trim(), AUDIT_SEARCH_DEBOUNCE_MS)
  const [action, setAction] = useState('')
  // The page belongs to the filters it was chosen for: new filters start at page 1.
  const filterKey = JSON.stringify([q, action])
  const [paging, setPaging] = useState({ key: filterKey, page: 1 })
  const page = paging.key === filterKey ? paging.page : 1
  const goTo = (next: number) => setPaging({ key: filterKey, page: next })

  const list = useAudit({ q, action: action || null, page })

  let body: ReactNode
  if (list.isError) {
    body = (
      <div role="alert" className="m-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p>{t('audit.error')}</p>
        <button
          type="button"
          onClick={() => void list.refetch()}
          className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
        >
          {t('audit.retry')}
        </button>
      </div>
    )
  } else if (!list.data) {
    body = (
      <p role="status" className="px-6 py-4 text-sm text-slate-600">
        {t('audit.loading')}
      </p>
    )
  } else if (list.data.items.length === 0) {
    body = (
      <div className="p-3">
        <EmptyState title={t('audit.empty.title')} description={t('audit.empty.body')} />
      </div>
    )
  } else {
    const { items, total } = list.data
    // The rows' own page: while the next page loads, the previous rows (and their numbers) stay.
    const shownPage = list.data.page
    const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE))
    const from = (shownPage - 1) * AUDIT_PAGE_SIZE + 1
    body = (
      <>
        <div className="px-3 pb-3" aria-busy={list.isPlaceholderData}>
          <table aria-labelledby={tableId} className="w-full table-fixed border-collapse text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-slate-500">
                <th scope="col" className="w-[18%] px-3 py-2 font-semibold">
                  {t('audit.col.when')}
                </th>
                <th scope="col" className="w-[22%] px-3 py-2 font-semibold">
                  {t('audit.col.who')}
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  {t('audit.col.action')}
                </th>
                <th scope="col" className="w-[9rem] px-3 py-2 text-right font-semibold">
                  <span className="sr-only">{t('audit.col.changes')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((entry) => (
                <EntryRows key={entry.id} entry={entry} format={format} />
              ))}
            </tbody>
          </table>
        </div>
        <nav
          aria-label={t('audit.paging.label')}
          className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-6 py-3"
        >
          <p role="status" aria-live="polite" className="text-sm text-slate-600">
            {t('audit.paging.showing', { from, to: from + items.length - 1, total })}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" disabled={page <= 1} onClick={() => goTo(page - 1)} className={SECONDARY}>
              {t('audit.paging.previous')}
            </button>
            <span className="text-sm text-slate-700">{t('audit.paging.page', { page: shownPage, pages })}</span>
            <button type="button" disabled={page >= pages} onClick={() => goTo(page + 1)} className={SECONDARY}>
              {t('audit.paging.next')}
            </button>
          </div>
        </nav>
      </>
    )
  }

  return (
    <>
      <PageHeader title={t('audit.title')} description={t('audit.description')} />
      <section aria-labelledby={tableId} className="rounded-xl border border-slate-200 bg-white">
        <div className="px-6 pb-2 pt-4">
          <h2 id={tableId} className="text-base font-semibold text-slate-900">
            {t('audit.entries.title')}
          </h2>
          <p className="text-sm text-slate-600">{t('audit.entries.description')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3 px-6 pb-4">
          <div className="relative min-w-[16rem] flex-1">
            <label htmlFor={searchId} className="sr-only">
              {t('audit.search.label')}
            </label>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id={searchId}
              type="search"
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('audit.search.placeholder', { prefix: workspace.reference_prefix })}
              className={`${CONTROL} w-full pl-9 pr-3`}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={actionId} className="block text-sm font-medium text-slate-800">
              {t('audit.action.label')}
            </label>
            <select
              id={actionId}
              value={action}
              autoComplete="off"
              onChange={(e) => setAction(e.target.value)}
              className={`${CONTROL} px-3`}
            >
              <option value="">{t('audit.action.all')}</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a.value} value={a.value}>
                  {t(a.label)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {body}
      </section>
    </>
  )
}

export function AuditTrail({ initialQuery = '' }: { initialQuery?: string }) {
  return (
    <RequireLevel allow={AUDIT_LEVELS}>
      <AuditTrailBody initialQuery={initialQuery} />
    </RequireLevel>
  )
}
