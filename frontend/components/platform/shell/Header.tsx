'use client'

import { t } from '@/lib/platform/messages'
import { AccountMenu } from './AccountMenu'
import { BranchSwitcher } from './BranchSwitcher'
import { GlobalSearch } from './GlobalSearch'
import { NotificationBell } from './NotificationBell'

/** The 64px top bar: search on the left; branch, notifications and account on the right. */
export function Header() {
  return (
    <header
      aria-label={t('shell.header.label')}
      className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-4 border-b border-slate-200 bg-white px-6"
    >
      <div className="min-w-0 flex-1">
        <GlobalSearch />
      </div>
      <div className="flex items-center gap-2">
        <BranchSwitcher />
        <NotificationBell />
        <AccountMenu />
      </div>
    </header>
  )
}
