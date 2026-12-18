import Link from 'next/link'
import { cn } from '@/lib/utils'

export interface TabLink {
  id: string
  label: string
  href: string
}

export interface TabStripProps {
  /** The navigation's accessible name, for example the section the tabs belong to. */
  label: string
  tabs: TabLink[]
  /** The id of the current tab. */
  active: string
}

/**
 * Links between the pages of one section, styled as tabs. The current tab has
 * `aria-current="page"`, a heavier weight and an underline, not only a colour.
 * The row wraps rather than scrolling sideways.
 */
export function TabStrip({ label, tabs, active }: TabStripProps) {
  return (
    <nav aria-label={label} className="mb-6 border-b border-slate-200">
      <ul className="-mb-px flex flex-wrap gap-x-6 gap-y-1">
        {tabs.map((tab) => {
          const current = tab.id === active
          return (
            <li key={tab.id}>
              <Link
                href={tab.href}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'inline-block border-b-2 px-1 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]',
                  current
                    ? 'border-[color:var(--brand,#0066FF)] font-semibold text-slate-900'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900',
                )}
              >
                {tab.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
