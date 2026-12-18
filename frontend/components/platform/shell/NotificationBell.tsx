'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import { apiFetch } from '@/lib/platform/api/client'
import { t } from '@/lib/platform/messages'
import { useSession } from '@/lib/platform/session/useSession'
import { optionBadgeStyle, usePopover } from './menu'
import { escalationLabel } from './options'

/** `AlertOut`: one open overdue step the person is alerted about. */
export interface AlertRow {
  id: string
  instance_id: string
  item_id: string
  level: number
  opened_at: string
  created_at: string
  acknowledged_at: string | null
  item_reference: string
  step_name: string
  department_name: string
  owner_name: string | null
  overdue_days: number
  branch_id: string
  acknowledged_by_me: boolean
}

export const BELL_ROWS = 4

/** The unread count, and the most overdue alerts in a menu. */
export function NotificationBell() {
  const { workspace, optionByKey } = useSession()
  const menu = usePopover()
  const query = useQuery({
    // Under ['ws', id] so acknowledging anywhere in the workspace refreshes it.
    queryKey: ['ws', workspace.id, 'alerts', 'unread'],
    queryFn: () =>
      apiFetch<AlertRow[]>('/alerts', { query: { workspace_id: workspace.id, unread_only: true } }),
  })
  const alerts = query.data ?? []
  const count = alerts.length
  const top = [...alerts].sort((a, b) => b.overdue_days - a.overdue_days).slice(0, BELL_ROWS)

  return (
    <div ref={menu.rootRef} className="relative">
      <button
        ref={menu.buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={count > 0 ? t('shell.bell.label', { count }) : t('shell.bell.labelNone')}
        onClick={menu.toggle}
        className="relative flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
      >
        <Bell aria-hidden="true" className="h-5 w-5" />
        {count > 0 ? (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 min-w-4 rounded-full bg-red-600 px-1 text-[10px] font-bold leading-4 text-white"
          >
            {count}
          </span>
        ) : null}
      </button>

      {menu.open ? (
        <div
          ref={menu.menuRef}
          role="menu"
          aria-label={t('shell.bell.heading')}
          onKeyDown={menu.onMenuKeyDown}
          className="absolute right-0 top-12 z-40 w-80 rounded-xl border border-slate-200 bg-white p-2 shadow-lg"
        >
          <p role="presentation" className="px-3 py-2 text-sm font-semibold text-slate-900">
            {t('shell.bell.heading')}
          </p>
          {query.isError ? (
            <p role="presentation" className="px-3 py-2 text-sm text-slate-600">
              {t('shell.bell.error')}
            </p>
          ) : top.length === 0 ? (
            <p role="presentation" className="px-3 py-2 text-sm text-slate-600">
              {query.isPending ? null : t('shell.bell.empty')}
            </p>
          ) : (
            top.map((a) => {
              const level = escalationLabel(optionByKey, a.level)
              const vars = { count: a.overdue_days, owner: a.owner_name ?? '' }
              return (
                <Link
                  key={a.id}
                  href={`/items/${a.item_id}`}
                  role="menuitem"
                  onClick={() => menu.close(false)}
                  className="flex items-start gap-3 rounded-lg px-3 py-2 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
                >
                  <span className="mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-medium" style={optionBadgeStyle(level.colour)}>
                    {level.label}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900">
                      {t('shell.bell.row', { ref: a.item_reference, step: a.step_name })}
                    </span>
                    <span className="block truncate text-xs text-slate-600">
                      {a.owner_name ? t('shell.bell.sub', vars) : t('shell.bell.subNoOwner', vars)}
                    </span>
                  </span>
                </Link>
              )
            })
          )}
          <Link
            href="/work?tab=alerts"
            role="menuitem"
            onClick={() => menu.close(false)}
            className="mt-1 block border-t border-slate-100 px-3 pt-2 text-sm font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:underline"
          >
            {t('shell.bell.viewAll')}
          </Link>
        </div>
      ) : null}
    </div>
  )
}
