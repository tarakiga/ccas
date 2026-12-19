'use client'

/**
 * The item's Activity tab: its audit entries (the item and its steps), newest
 * first, as When, Who and What changed. "Show changes" adds each entry's
 * field changes and reason. Administrators and auditors also get a link to
 * the full audit trail, searched for the item's reference.
 */
import type { UseQueryResult } from '@tanstack/react-query'
import Link from 'next/link'
import { useId, useState } from 'react'
import { DataTable, type DataColumn } from '@/components/platform/ui/DataTable'
import { EmptyState } from '@/components/platform/ui/EmptyState'
import { safeDate, WorkCard } from '@/components/platform/work/WorkTable'
import type { AuditEntry, ItemDetail } from '@/lib/platform/api/endpoints/items'
import { t } from '@/lib/platform/messages'
import { can } from '@/lib/platform/permissions'
import type { Session } from '@/lib/platform/session/useSession'

const LINK =
  'text-sm font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]'

function plain(value: unknown): string {
  if (value === null || value === undefined || value === '') return t('item.activity.emptyValue')
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

function Changes({ entry }: { entry: AuditEntry }) {
  const changes = entry.changes.filter((c) => typeof c.field === 'string')
  if (changes.length === 0 && !entry.reason) return null
  return (
    <ul className="mt-2 space-y-1 text-xs text-slate-700">
      {changes.map((c, index) => {
        const before = c.before
        const after = plain(c.after)
        return (
          <li key={`${index}-${String(c.field)}`} className="flex flex-wrap gap-x-2">
            <span className="font-medium">{String(c.field)}</span>
            <span>
              {before === null || before === undefined || before === ''
                ? t('item.activity.setValue', { after })
                : t('item.activity.changeValue', { before: plain(before), after })}
            </span>
          </li>
        )
      })}
      {entry.reason ? <li>{t('item.activity.reason', { reason: entry.reason })}</li> : null}
    </ul>
  )
}

export interface ActivityTabProps {
  item: ItemDetail
  session: Session
  activity: UseQueryResult<AuditEntry[]>
}

export function ActivityTab({ item, session, activity }: ActivityTabProps) {
  const [showChanges, setShowChanges] = useState(false)
  const toggleId = useId()
  const workspace = session.workspaces.find((w) => w.id === item.workspace_id) ?? session.workspace
  const title = t('item.activity.title', { reference: item.reference })

  const columns: DataColumn<AuditEntry>[] = [
    { key: 'when', header: t('item.activity.when'), width: '20%', render: (e) => safeDate(e.at, session.format) },
    { key: 'who', header: t('item.activity.who'), width: '22%', render: (e) => e.actor_label },
    {
      key: 'what',
      header: t('item.activity.what'),
      render: (e) => (
        <div>
          <span className="block font-medium">{e.action}</span>
          <span className="block text-xs text-slate-500">{e.entity_label}</span>
          {showChanges ? <Changes entry={e} /> : null}
        </div>
      ),
    },
  ]

  let body
  if (activity.isError) {
    body = (
      <p role="alert" className="px-3 pb-2 text-sm text-red-800">
        {t('item.activity.error')}
      </p>
    )
  } else if (!activity.data) {
    body = (
      <p role="status" className="px-3 pb-2 text-sm text-slate-600">
        {t('item.activity.loading')}
      </p>
    )
  } else {
    body = (
      <DataTable
        columns={columns}
        rows={activity.data}
        rowKey={(e) => e.id}
        caption={title}
        emptyState={<EmptyState title={t('item.activity.empty', { item: workspace.item_one.toLowerCase() })} />}
      />
    )
  }

  return (
    <WorkCard
      id="item-activity"
      title={title}
      badge={
        can(session.level, 'audit') ? (
          <Link href={`/admin/audit?q=${encodeURIComponent(item.reference)}`} className={LINK}>
            {t('item.activity.fullTrail')}
          </Link>
        ) : null
      }
    >
      <div className="mb-3 flex items-center gap-2 px-3">
        <input
          id={toggleId}
          type="checkbox"
          checked={showChanges}
          onChange={(e) => setShowChanges(e.target.checked)}
          className="h-4 w-4 rounded border-slate-300 focus:ring-2 focus:ring-[var(--brand,#0066FF)]"
        />
        <label htmlFor={toggleId} className="text-sm text-slate-700">
          {t('item.activity.showChanges')}
        </label>
      </div>
      {body}
    </WorkCard>
  )
}
