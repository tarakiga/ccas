'use client'

/**
 * Small helpers for the shell's pop-up menus: open state, closing on an outside
 * click or Escape (focus goes back to the button), and arrow-key movement
 * between menu items.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'

const ITEM_SELECTOR = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'

export function usePopover() {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const close = useCallback((refocus = true) => {
    setOpen(false)
    if (refocus) buttonRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])

  // Focus the first (or the checked) item when the menu opens.
  useEffect(() => {
    if (!open || !menuRef.current) return
    const items = Array.from(menuRef.current.querySelectorAll<HTMLElement>(ITEM_SELECTOR))
    const checked = items.find((el) => el.getAttribute('aria-checked') === 'true')
    ;(checked ?? items[0])?.focus()
  }, [open])

  const onMenuKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (!menuRef.current) return
    const items = Array.from(menuRef.current.querySelectorAll<HTMLElement>(ITEM_SELECTOR))
    if (items.length === 0) return
    const index = items.indexOf(document.activeElement as HTMLElement)
    let next: number | null = null
    if (e.key === 'ArrowDown') next = (index + 1) % items.length
    else if (e.key === 'ArrowUp') next = (index - 1 + items.length) % items.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    else if (e.key === 'Tab') setOpen(false)
    if (next !== null) {
      e.preventDefault()
      items[next].focus()
    }
  }, [])

  return {
    open,
    setOpen,
    toggle: () => setOpen((o) => !o),
    close,
    rootRef,
    buttonRef,
    menuRef,
    onMenuKeyDown,
  }
}

/** Initials for an avatar: the first letters of the first two words. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return words
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}

/**
 * Badge colours for an option value: a 12% tint behind text in the colour
 * darkened by half. Unknown colours fall back to neutral grey.
 */
export function optionBadgeStyle(colour: string | null | undefined): { backgroundColor: string; color: string } {
  const m = /^#?([0-9a-f]{6})$/i.exec((colour ?? '').trim())
  const hex = m ? m[1] : '6B7280'
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const dark = rgb.map((c) => Math.round(c * 0.5).toString(16).padStart(2, '0')).join('')
  return { backgroundColor: `#${hex}1F`, color: `#${dark}` }
}
