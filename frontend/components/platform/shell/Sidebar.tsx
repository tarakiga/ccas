'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, ChevronRight, CircleHelp, Clock, ListChecks, Package, SlidersHorizontal, type LucideIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { apiFetch } from '@/lib/platform/api/client'
import { t } from '@/lib/platform/messages'
import { can, type Level } from '@/lib/platform/permissions'
import { useSession } from '@/lib/platform/session/useSession'
import { HowToDialog } from './HowToDialog'
import { initials } from './menu'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'

export interface NavItem {
  id: 'insights' | 'work' | 'items' | 'admin' | 'audit'
  label: string
  href: string
  /** Paths under this prefix mark the item as current. */
  prefix: string
  icon: LucideIcon
}

/** At most five destinations, filtered by level. */
export function navItems(level: Level, itemLabel: string): NavItem[] {
  const out: NavItem[] = [
    { id: 'insights', label: t('shell.nav.insights'), href: '/insights/bottlenecks', prefix: '/insights', icon: BarChart3 },
    { id: 'work', label: t('shell.nav.work'), href: '/work', prefix: '/work', icon: ListChecks },
    { id: 'items', label: itemLabel, href: '/items', prefix: '/items', icon: Package },
  ]
  // Admin goes to the audit trail until Plan 2b adds the Admin home.
  if (can(level, 'admin')) {
    out.push({ id: 'admin', label: t('shell.nav.admin'), href: '/admin/audit', prefix: '/admin', icon: SlidersHorizontal })
  } else if (can(level, 'audit')) {
    out.push({ id: 'audit', label: t('shell.nav.audit'), href: '/admin/audit', prefix: '/admin', icon: Clock })
  }
  return out
}

function isCurrent(pathname: string | null, prefix: string): boolean {
  return !!pathname && (pathname === prefix || pathname.startsWith(prefix + '/'))
}

/** `GET /workspaces/{id}/insights`; the same query key as the Insights pages, so they share one request. */
function useOverdueSteps(workspaceId: string, branchId: string | null): number | null {
  const query = useQuery({
    queryKey: ['ws', workspaceId, 'insights', branchId],
    queryFn: () => apiFetch<unknown>(`/workspaces/${workspaceId}/insights`, { query: { branch_id: branchId } }),
    select: (data) => {
      const n = (data as { stats?: { overdue_steps?: unknown } } | null)?.stats?.overdue_steps
      return typeof n === 'number' ? n : null
    },
  })
  return query.data ?? null
}

export function accessLabel(level: Level): string {
  if (level === 'admin') return t('shell.access.admin')
  // Auditors are read-only: level 1.
  return t('shell.access.level', { level: level === 'auditor' ? '1' : level })
}

export function Sidebar() {
  const { me, level, workspace, branchId } = useSession()
  const pathname = usePathname()
  const overdue = useOverdueSteps(workspace.id, branchId)
  const [howToOpen, setHowToOpen] = useState(false)
  const howToButton = useRef<HTMLButtonElement>(null)
  const items = navItems(level, workspace.item_label)

  return (
    <aside className="sticky top-0 flex h-screen w-72 shrink-0 flex-col overflow-hidden bg-[var(--sidebar-bg,#0F172A)] text-white max-[1099px]:w-20">
      <WorkspaceSwitcher />

      <nav aria-label={t('shell.nav.label')} className="flex-1 px-3 py-4">
        <ul className="space-y-1">
          {items.map((item) => {
            const current = isCurrent(pathname, item.prefix)
            const Icon = item.icon
            const badge = item.id === 'items' && overdue !== null && overdue > 0 ? overdue : null
            return (
              <li key={item.id}>
                <Link
                  href={item.href}
                  aria-current={current ? 'page' : undefined}
                  title={item.label}
                  className={
                    'relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-white max-[1099px]:justify-center max-[1099px]:px-0 ' +
                    (current
                      ? 'bg-gradient-to-r from-[var(--brand-600,#0052CC)] to-[var(--brand,#0066FF)] text-white shadow'
                      : 'text-white/75 hover:bg-white/10 hover:text-white')
                  }
                >
                  <span
                    aria-hidden="true"
                    className={
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ' +
                      (current ? 'bg-white text-[var(--brand-700,#003D99)]' : 'bg-white/10')
                    }
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate max-[1099px]:sr-only">{item.label}</span>
                  {badge !== null ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white max-[1099px]:absolute max-[1099px]:right-1 max-[1099px]:top-0 max-[1099px]:px-1.5 max-[1099px]:text-[10px]"
                      >
                        {badge}
                      </span>
                      <span className="sr-only">{t('shell.nav.overdue', { count: badge })}</span>
                    </>
                  ) : null}
                  {/* The current item is marked by a chevron as well as colour. */}
                  {current ? <ChevronRight aria-hidden="true" className="h-4 w-4 max-[1099px]:hidden" /> : null}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="space-y-2 border-t border-white/10 px-3 py-4">
        <button
          ref={howToButton}
          type="button"
          onClick={() => setHowToOpen(true)}
          title={t('shell.footer.howTo')}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-white/80 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white max-[1099px]:justify-center max-[1099px]:px-0"
        >
          <CircleHelp aria-hidden="true" className="h-5 w-5 shrink-0" />
          <span className="min-w-0 max-[1099px]:sr-only">
            <span className="block text-sm font-medium">{t('shell.footer.howTo')}</span>
            <span className="block text-xs text-white/60">{t('shell.footer.howToHint')}</span>
          </span>
        </button>
        <div className="flex items-center gap-3 rounded-xl px-3 py-2 max-[1099px]:justify-center max-[1099px]:px-0">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-xs font-bold"
          >
            {initials(me.full_name)}
          </span>
          <span className="min-w-0 max-[1099px]:sr-only">
            <span className="block truncate text-sm font-medium">{me.full_name}</span>
            <span className="block truncate text-xs text-white/60">{accessLabel(level)}</span>
          </span>
        </div>
      </div>

      <HowToDialog
        open={howToOpen}
        onClose={() => {
          setHowToOpen(false)
          howToButton.current?.focus()
        }}
      />
    </aside>
  )
}
