'use client'

import Link from 'next/link'
import { getAuth } from '@/lib/platform/auth'
import { t } from '@/lib/platform/messages'
import { can } from '@/lib/platform/permissions'
import { useSession } from '@/lib/platform/session/useSession'
import { initials, usePopover } from './menu'

/** Avatar menu: Profile and preferences, Admin (admins only) and Sign out. */
export function AccountMenu() {
  const { me, level } = useSession()
  const menu = usePopover()
  const itemClass =
    'block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-900 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none'

  return (
    <div ref={menu.rootRef} className="relative">
      <button
        ref={menu.buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={t('shell.account.label', { name: me.full_name })}
        onClick={menu.toggle}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--brand-100,#CCE0FF)] text-sm font-bold text-[var(--brand-800,#002966)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2"
      >
        <span aria-hidden="true">{initials(me.full_name)}</span>
      </button>

      {menu.open ? (
        <div
          ref={menu.menuRef}
          role="menu"
          aria-label={me.full_name}
          onKeyDown={menu.onMenuKeyDown}
          className="absolute right-0 top-12 z-40 w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-lg"
        >
          <p role="presentation" className="truncate px-3 py-2 text-sm font-semibold text-slate-900">
            {me.full_name}
          </p>
          <Link href="/profile" role="menuitem" onClick={() => menu.close(false)} className={itemClass}>
            {t('shell.account.profile')}
          </Link>
          {can(level, 'admin') ? (
            <Link href="/admin/audit" role="menuitem" onClick={() => menu.close(false)} className={itemClass}>
              {t('shell.account.admin')}
            </Link>
          ) : null}
          <div role="separator" className="my-1 border-t border-slate-100" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              menu.close(false)
              void getAuth().signOut()
            }}
            className={itemClass}
          >
            {t('shell.account.signOut')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
