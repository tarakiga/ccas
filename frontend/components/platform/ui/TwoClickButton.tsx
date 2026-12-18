'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { t } from '@/lib/platform/messages'

/** How long the button stays armed before it goes back to its first label. */
const ARMED_MS = 5000

export interface TwoClickButtonProps {
  /** The first label, a verb such as "Remove". */
  label: string
  /** The label once armed, asking for the second click. */
  confirmLabel: string
  /** Runs on the second click. While a returned promise is pending the button is disabled. */
  onConfirm: () => void | Promise<unknown>
  disabled?: boolean
}

/**
 * A button for a change that is easy to make by mistake: the first click arms
 * it, the second runs it. Escape, leaving the button or five seconds without a
 * second click disarm it.
 */
export function TwoClickButton({ label, confirmLabel, onConfirm, disabled = false }: TwoClickButtonProps) {
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    if (!armed) return
    const timer = window.setTimeout(() => setArmed(false), ARMED_MS)
    return () => window.clearTimeout(timer)
  }, [armed])

  async function onClick() {
    if (busy) return
    if (!armed) {
      setArmed(true)
      return
    }
    setArmed(false)
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={armed ? 'danger' : 'ghost'}
        disabled={disabled || busy}
        onClick={onClick}
        onBlur={() => setArmed(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && armed) {
            e.stopPropagation()
            setArmed(false)
          }
        }}
        className={armed ? undefined : 'border border-slate-300 text-slate-800 focus:ring-[var(--brand,#0066FF)]'}
      >
        {armed ? confirmLabel : label}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {armed ? t('ui.twoClick.armed') : ''}
      </span>
    </>
  )
}
