'use client'

/**
 * /staff: every organisation on the platform, with "Resend invitation" per
 * row, and the templates (read only).
 *
 * Every staff member may do everything here: the API's only rule is a
 * verified email on `STAFF_EMAILS` (403 otherwise). "Resend invitation" shows
 * only for an active organisation, as the API refuses any other with 409; its
 * other 409 replies (the first admin has signed in) are shown on the row.
 */
import { Plus } from 'lucide-react'
import Link from 'next/link'
import { useRef, useState, type ReactNode } from 'react'
import { DataTable, type DataColumn } from '@/components/platform/ui/DataTable'
import { EmptyState } from '@/components/platform/ui/EmptyState'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { safeDate } from '@/components/platform/work/WorkTable'
import { ApiError } from '@/lib/platform/api/client'
import {
  resendInvitation,
  useStaffOrganisations,
  useStaffTemplates,
  type StaffOrganisationSummary,
  type StaffTemplate,
} from '@/lib/platform/api/endpoints/staff'
import type { OrgFormat } from '@/lib/platform/format'
import { hasMessage, t } from '@/lib/platform/messages'

/** Staff belong to no organisation: dates read in the browser's own time zone. */
function staffFormat(): OrgFormat {
  return {
    dateFormat: 'd MMM yyyy',
    numberFormat: '1,234.50',
    currency: null,
    currencyDecimals: 2,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    dayMode: 'calendar',
  }
}

const SECONDARY =
  'inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'
const PRIMARY =
  'inline-flex items-center gap-2 rounded-lg bg-[var(--brand,#0066FF)] px-3 py-2 text-sm font-medium text-[var(--brand-on,#FFFFFF)] hover:bg-[var(--brand-600,#0052CC)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2'

type ResendState = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'refused'; message: string }

function ResendCell({ org }: { org: StaffOrganisationSummary }) {
  const [state, setState] = useState<ResendState>({ kind: 'idle' })
  const inFlight = useRef(false)

  if (org.status !== 'active') return null

  async function send() {
    if (inFlight.current) return
    inFlight.current = true
    setState({ kind: 'sending' })
    try {
      await resendInvitation(org.id)
      setState({ kind: 'sent' })
    } catch (e) {
      const message =
        e instanceof ApiError && (e.status === 409 || e.status === 404) && e.detail ? e.detail : t('staff.orgs.resendFailed')
      setState({ kind: 'refused', message })
    } finally {
      inFlight.current = false
    }
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => void send()}
        disabled={state.kind === 'sending'}
        aria-busy={state.kind === 'sending' || undefined}
        aria-label={t('staff.orgs.resendFor', { name: org.name })}
        className={SECONDARY}
      >
        {t('staff.orgs.resend')}
      </button>
      <div aria-live="polite" aria-atomic="true">
        {state.kind === 'sent' ? (
          <p role="status" className="text-xs text-slate-700">
            {t('staff.orgs.resent')}
          </p>
        ) : state.kind === 'refused' ? (
          <p role="alert" className="text-xs font-medium text-red-700">
            {state.message}
          </p>
        ) : null}
      </div>
    </div>
  )
}

/** An organisation status from the catalogue; a status with no label shows as stored. */
export function statusLabel(status: string): string {
  const key = `staff.orgs.status.${status}`
  return status !== 'other' && hasMessage(key) ? t(key) : t('staff.orgs.status.other', { status })
}

/** The refusal for a signed-in person who is not platform staff (the API's 403). */
export function StaffRefusal() {
  return (
    <section className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center">
      <h1 className="text-lg font-semibold text-slate-900">{t('staff.forbidden.title')}</h1>
      <p className="mt-2 text-sm text-slate-600">{t('staff.forbidden.body')}</p>
    </section>
  )
}

function Card({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-xl border border-slate-200 bg-white">
      <div className="px-6 pb-2 pt-4">
        <h2 id={id} className="text-base font-semibold text-slate-900">
          {title}
        </h2>
        {description ? <p className="text-sm text-slate-600">{description}</p> : null}
      </div>
      <div className="px-3 pb-3">{children}</div>
    </section>
  )
}

function Templates() {
  const templates = useStaffTemplates()
  const columns: DataColumn<StaffTemplate>[] = [
    {
      key: 'name',
      header: t('staff.templates.col.name'),
      width: '45%',
      render: (row) => (
        <div>
          <span className="block font-medium">{row.name}</span>
          <span className="block text-xs text-slate-500">{row.blurb}</span>
        </div>
      ),
    },
    { key: 'category', header: t('staff.templates.col.category'), render: (row) => row.category },
    {
      key: 'version',
      header: t('staff.templates.col.version'),
      render: (row) => t('staff.templates.version', { version: row.version }),
    },
  ]
  let body: ReactNode
  if (templates.isError) body = <p role="alert" className="px-3 text-sm text-red-700">{t('staff.error')}</p>
  else if (!templates.data) body = <p role="status" className="px-3 text-sm text-slate-600">{t('staff.loading')}</p>
  else
    body = (
      <DataTable
        columns={columns}
        rows={templates.data}
        rowKey={(row) => row.code}
        caption={t('staff.templates.title')}
        emptyState={<p className="px-3 text-sm text-slate-600">{t('staff.templates.empty')}</p>}
      />
    )
  return (
    <Card id="staff-templates" title={t('staff.templates.title')} description={t('staff.templates.description')}>
      {body}
    </Card>
  )
}

export function StaffOrganisations() {
  const orgs = useStaffOrganisations()
  const [format] = useState(staffFormat)
  const error = orgs.error

  if (error instanceof ApiError && error.status === 403) {
    return <StaffRefusal />
  }
  if (error instanceof ApiError && error.status === 401) {
    // apiFetch has started sign-in.
    return (
      <p role="status" className="text-sm text-slate-600">
        {t('session.signingIn')}
      </p>
    )
  }

  const newLink = (
    <Link href="/staff/organisations/new" className={PRIMARY}>
      <Plus aria-hidden="true" className="h-4 w-4" />
      {t('staff.orgs.new')}
    </Link>
  )

  const columns: DataColumn<StaffOrganisationSummary>[] = [
    {
      key: 'name',
      header: t('staff.orgs.col.name'),
      width: '30%',
      render: (row) => (
        <div>
          <span className="block font-medium">{row.name}</span>
          <span className="block text-xs text-slate-500">{t('staff.orgs.people', { count: row.people_count })}</span>
          <span className="block text-xs text-slate-500">{t('staff.orgs.workspaces', { count: row.workspaces_count })}</span>
        </div>
      ),
    },
    { key: 'subdomain', header: t('staff.orgs.col.subdomain'), render: (row) => row.subdomain },
    {
      key: 'status',
      header: t('staff.orgs.col.status'),
      render: (row) => statusLabel(row.status),
    },
    { key: 'created', header: t('staff.orgs.col.created'), render: (row) => safeDate(row.created_at, format) },
    { key: 'invitation', header: t('staff.orgs.col.invitation'), width: '22%', render: (row) => <ResendCell org={row} /> },
  ]

  let body: ReactNode
  if (orgs.isError) {
    body = (
      <div role="alert" className="m-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p>{t('staff.error')}</p>
        <button
          type="button"
          onClick={() => void orgs.refetch()}
          className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
        >
          {t('staff.retry')}
        </button>
      </div>
    )
  } else if (!orgs.data) {
    body = (
      <p role="status" className="px-3 text-sm text-slate-600">
        {t('staff.loading')}
      </p>
    )
  } else {
    body = (
      <DataTable
        columns={columns}
        rows={orgs.data}
        rowKey={(row) => row.id}
        caption={t('staff.orgs.title')}
        emptyState={<EmptyState title={t('staff.orgs.empty.title')} description={t('staff.orgs.empty.body')} action={newLink} />}
      />
    )
  }

  return (
    <>
      <PageHeader title={t('staff.title')} description={t('staff.description')} actions={orgs.data ? newLink : null} />
      <div className="space-y-6">
        <Card id="staff-organisations" title={t('staff.orgs.title')}>
          {body}
        </Card>
        {orgs.data ? <Templates /> : null}
      </div>
    </>
  )
}
