'use client'

import Link from 'next/link'
import { Lock } from 'lucide-react'
import { t } from '@/lib/platform/messages'

/** Access denied: a level without access to a route lands here. */
export default function NoAccessPage() {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <span
        aria-hidden="true"
        className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-600"
      >
        <Lock className="h-6 w-6" />
      </span>
      <h1 className="mt-4 text-xl font-semibold text-slate-900">{t('shell.noAccess.title')}</h1>
      <p className="mt-2 text-sm text-slate-600">{t('shell.noAccess.body')}</p>
      <Link
        href="/insights/bottlenecks"
        className="mt-6 inline-block rounded-lg bg-[var(--brand,#0066FF)] px-4 py-2 text-sm font-medium text-[var(--brand-on,#FFFFFF)] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--brand,#0066FF)]"
      >
        {t('shell.noAccess.action')}
      </Link>
    </div>
  )
}
