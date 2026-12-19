'use client'

/**
 * The staff console's frame, on the staff host only. Sign-in there omits the
 * organisation; the API answers 401 (sign-in starts) or 403 (not on
 * `STAFF_EMAILS`), which the pages show.
 */
import type { ReactNode } from 'react'
import { StatusScreen } from '@/components/platform/session/StatusScreen'
import { getAuth } from '@/lib/platform/auth'
import { t } from '@/lib/platform/messages'
import { usePlatform } from '@/lib/platform/session/useSession'

export default function StaffLayout({ children }: { children: ReactNode }) {
  const { publicOrg, authReady } = usePlatform()

  if (publicOrg.status === 'loading') return <StatusScreen busy title={t('staff.loading')} />
  if (publicOrg.status === 'error') {
    return (
      <StatusScreen
        title={t('signIn.loadError')}
        action={
          <button
            type="button"
            onClick={publicOrg.retry}
            className="rounded-lg bg-[var(--brand,#0066FF)] px-4 py-2 text-sm font-medium text-[var(--brand-on,#FFFFFF)] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            {t('signIn.retry')}
          </button>
        }
      />
    )
  }
  if (publicOrg.status !== 'staff') {
    return <StatusScreen title={t('signIn.notFound.title')} body={t('signIn.notFound.body')} />
  }
  if (!authReady) return <StatusScreen busy title={t('staff.loading')} />

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow"
      >
        {t('shell.skipToContent')}
      </a>
      <header className="flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-6">
        <p className="text-sm font-semibold text-slate-900">{t('app.productName')}</p>
        <button
          type="button"
          onClick={() => void getAuth().signOut()}
          className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
        >
          {t('staff.signOut')}
        </button>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl space-y-6 p-6 focus:outline-none">
        {children}
      </main>
    </div>
  )
}
