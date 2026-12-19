'use client'

import Link from 'next/link'
import { X } from 'lucide-react'
import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { t } from '@/lib/platform/messages'
import { can, type Level } from '@/lib/platform/permissions'
import { useSession } from '@/lib/platform/session/useSession'

export interface Guide {
  id: string
  title: string
  body: string
  action: string
  href: string
}

/**
 * The guides each level sees (inventory section 11). Guides that point to
 * Admin pages not built yet (people, workflows, on-time rules) are left out.
 */
export function guidesFor(level: Level, itemOne: string, itemLabel: string): Guide[] {
  const vars = { item: itemOne, items: itemLabel }
  const guide = (id: string, href: string): Guide => ({
    id,
    title: t(`shell.howTo.${id}.title`, vars),
    body: t(`shell.howTo.${id}.body`, vars),
    action: t(`shell.howTo.${id}.action`, vars),
    href,
  })
  const out = [guide('insights', '/insights/bottlenecks'), guide('work', '/work')]
  // Everyone but auditors completes steps (ruling R7: level 1 completes the
  // steps they own). Level 1 and auditors also get the guide to follow an item.
  if (level !== 'auditor') out.push(guide('complete', '/work'))
  if (level === '1' || level === 'auditor') out.push(guide('follow', '/items'))
  if (can(level, 'createItem')) out.push(guide('create', '/items'))
  return out
}

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function HowToDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { level, workspace } = useSession()
  const titleId = useId()
  const descId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (open) closeRef.current?.focus()
  }, [open])

  if (!open) return null
  const guides = guidesFor(level, workspace.item_one, workspace.item_label)

  // Escape closes; Tab stays inside the dialog.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key !== 'Tab' || !dialogRef.current) return
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  // In a portal on <body>, so no sticky ancestor's stacking context can put
  // the header above the backdrop.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onKeyDown={onKeyDown}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl bg-white text-slate-900 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold">
              {t('shell.howTo.title')}
            </h2>
            <p id={descId} className="mt-1 text-sm text-slate-600">
              {t('shell.howTo.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('shell.howTo.close')}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>
        <ul className="flex-1 space-y-3 overflow-y-auto px-6 py-4">
          {guides.map((g) => (
            <li key={g.id} className="rounded-lg border border-slate-200 p-4">
              <h3 className="text-sm font-semibold">{g.title}</h3>
              <p className="mt-1 text-sm text-slate-600">{g.body}</p>
              <Link
                href={g.href}
                onClick={onClose}
                className="mt-3 inline-block rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-[var(--brand-link,#0052CC)] hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
              >
                {g.action}
              </Link>
            </li>
          ))}
        </ul>
        <div className="flex justify-end border-t border-slate-200 px-6 py-3">
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[var(--brand,#0066FF)] px-4 py-2 text-sm font-medium text-[var(--brand-on,#FFFFFF)] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            {t('shell.howTo.close')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
