'use client'

import type { ReactNode } from 'react'

/**
 * A full-page message: loading, not found, errors. Copy is passed in already
 * translated.
 */
export function StatusScreen({
  title,
  body,
  busy = false,
  action,
}: {
  title: string
  body?: string
  busy?: boolean
  action?: ReactNode
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-12">
      <div
        className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm"
        role={busy ? 'status' : undefined}
        aria-live={busy ? 'polite' : undefined}
      >
        {busy ? (
          <span
            aria-hidden="true"
            className="mx-auto mb-4 block h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-[var(--brand,#0066FF)]"
          />
        ) : null}
        <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
        {body ? <p className="mt-2 text-sm text-slate-600">{body}</p> : null}
        {action ? <div className="mt-6">{action}</div> : null}
      </div>
    </main>
  )
}
