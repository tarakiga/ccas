'use client'

/**
 * The items list's "Columns" menu: a checkbox for each optional column. The
 * choice is kept per person and workspace in this browser, in
 * `localStorage['platform.columns.' + workspaceId]`, as `{ [columnId]: shown }`
 * for the columns the person changed; every other column keeps its default.
 */
import { Check, Columns3 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { usePopover } from '@/components/platform/shell/menu'
import { t } from '@/lib/platform/messages'

export interface ColumnChoice {
  id: string
  label: string
  /** Shown when the person has not chosen. */
  defaultShown: boolean
}

export type ColumnPrefs = Record<string, boolean>

export const columnsStorageKey = (workspaceId: string) => `platform.columns.${workspaceId}`

function readPrefs(workspaceId: string): ColumnPrefs {
  try {
    const raw = window.localStorage.getItem(columnsStorageKey(workspaceId))
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'boolean')) as ColumnPrefs
  } catch {
    return {}
  }
}

function writePrefs(workspaceId: string, prefs: ColumnPrefs) {
  try {
    window.localStorage.setItem(columnsStorageKey(workspaceId), JSON.stringify(prefs))
  } catch {
    // Storage full or blocked: the choice lasts until the page is left.
  }
}

/** The person's column choices for the workspace, read after mount (no server render mismatch). */
export function useColumnPrefs(workspaceId: string) {
  const [prefs, setPrefs] = useState<ColumnPrefs>({})
  useEffect(() => setPrefs(readPrefs(workspaceId)), [workspaceId])
  const setShown = useCallback(
    (id: string, shown: boolean) => {
      setPrefs((current) => {
        const next = { ...current, [id]: shown }
        writePrefs(workspaceId, next)
        return next
      })
    },
    [workspaceId],
  )
  return { prefs, setShown }
}

export function isShown(choice: ColumnChoice, prefs: ColumnPrefs): boolean {
  return prefs[choice.id] ?? choice.defaultShown
}

const ITEM =
  'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none'

export interface ColumnsMenuProps {
  choices: ColumnChoice[]
  prefs: ColumnPrefs
  onChange: (id: string, shown: boolean) => void
}

/** A button that opens a menu of checkboxes. A ticked column shows a tick and `aria-checked`, not only colour. */
export function ColumnsMenu({ choices, prefs, onChange }: ColumnsMenuProps) {
  const menu = usePopover()
  return (
    <div ref={menu.rootRef} className="relative">
      <button
        ref={menu.buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
        className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
      >
        <Columns3 aria-hidden="true" className="h-4 w-4" />
        {t('items.columns.button')}
      </button>
      {menu.open ? (
        <div
          ref={menu.menuRef}
          role="menu"
          aria-label={t('items.columns.menu')}
          onKeyDown={menu.onMenuKeyDown}
          className="absolute right-0 top-11 z-30 max-h-[60vh] w-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
        >
          <p aria-hidden="true" className="px-3 pb-1 pt-2 text-xs font-semibold text-slate-500">
            {t('items.columns.menu')}
          </p>
          {choices.map((choice) => {
            const shown = isShown(choice, prefs)
            return (
              <button
                key={choice.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={shown}
                onClick={() => onChange(choice.id, !shown)}
                className={ITEM}
              >
                <span
                  aria-hidden="true"
                  className={
                    shown
                      ? 'flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[var(--brand,#0066FF)] bg-[var(--brand,#0066FF)] text-[var(--brand-on,#FFFFFF)]'
                      : 'h-4 w-4 shrink-0 rounded border border-slate-400 bg-white'
                  }
                >
                  {shown ? <Check className="h-3 w-3" /> : null}
                </span>
                <span className="min-w-0 break-words">{choice.label}</span>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
