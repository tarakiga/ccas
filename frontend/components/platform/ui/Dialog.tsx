'use client'

import { X } from 'lucide-react'
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { t } from '@/lib/platform/messages'

export interface DialogProps {
  open: boolean
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  footer?: ReactNode
  children?: ReactNode
  size?: 'md' | 'wide'
  /** Whether a click on the backdrop closes the dialog. Turn off while a form holds input. */
  dismissOnBackdrop?: boolean
  /** Whether Escape closes the dialog. Turn off while a form holds input; the close button still works. */
  dismissOnEscape?: boolean
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
}

/**
 * A modal dialog in a portal on <body>. The header and footer stay in view and
 * the body scrolls between them. Escape and a backdrop click close it (unless
 * turned off), Tab stays inside it, the
 * page behind does not scroll, and focus goes back to whatever opened it.
 */
export function Dialog({
  open,
  title,
  subtitle,
  onClose,
  footer,
  children,
  size = 'md',
  dismissOnBackdrop = true,
  dismissOnEscape = true,
}: DialogProps) {
  const titleId = useId()
  const descId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // On open: remember the opener, lock the page and move focus in.
  // On close (or unmount): unlock and put focus back on the opener.
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const panel = panelRef.current
    const first = (bodyRef.current && focusables(bodyRef.current)[0]) ?? (panel && focusables(panel)[0]) ?? panel
    first?.focus()

    return () => {
      document.body.style.overflow = previousOverflow
      if (opener && opener.isConnected) opener.focus()
    }
  }, [open])

  if (!open || typeof document === 'undefined') return null

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (dismissOnEscape) onCloseRef.current()
      return
    }
    if (e.key !== 'Tab' || !panelRef.current) return
    const items = focusables(panelRef.current)
    if (items.length === 0) {
      e.preventDefault()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === panelRef.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onMouseDown={() => {
        if (dismissOnBackdrop) onCloseRef.current()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? descId : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onMouseDown={(e) => e.stopPropagation()}
        className={cn(
          'flex max-h-[85vh] w-full flex-col rounded-xl bg-white text-slate-900 shadow-xl focus:outline-none',
          size === 'wide' ? 'max-w-3xl' : 'max-w-lg',
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="break-words text-lg font-semibold">
              {title}
            </h2>
            {subtitle ? (
              <p id={descId} className="mt-1 break-words text-sm text-slate-600">
                {subtitle}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            aria-label={t('ui.dialog.close')}
            className="shrink-0 rounded-lg p-1 text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>
        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {children}
        </div>
        {footer ? (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-200 px-6 py-3">{footer}</div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
