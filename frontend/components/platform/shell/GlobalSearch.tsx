'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { searchItems, type ItemRow } from '@/lib/platform/api/endpoints/items'
import { t } from '@/lib/platform/messages'
import { useSession } from '@/lib/platform/session/useSession'
import { optionBadgeStyle } from './menu'
import { itemStatusLabel } from './options'

export const SEARCH_DEBOUNCE_MS = 300

/** `value`, once it has stayed the same for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return debounced
}

/**
 * The header search: live results for the current workspace (and branch), up
 * to six, after a 300 ms pause. Enter opens the highlighted (or first) result;
 * Ctrl+K focuses the field from anywhere.
 */
export function GlobalSearch() {
  const { workspace, branchId, optionByKey } = useSession()
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const statusId = useId()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const q = useDebounced(text.trim(), SEARCH_DEBOUNCE_MS)

  const query = useQuery({
    queryKey: ['ws', workspace.id, 'search', q, branchId],
    queryFn: () => searchItems(workspace.id, q, branchId),
    enabled: q.length > 0,
    staleTime: 10_000,
  })

  // Results only count once they answer what is typed now.
  const settled = q.length > 0 && q === text.trim()
  const rows: ItemRow[] = settled && query.data ? query.data.items : []
  const total = settled && query.data ? query.data.total : 0
  const showPanel = open && text.trim().length > 0

  useEffect(() => setActive(-1), [q])

  // Ctrl+K (or Cmd+K) focuses the search from anywhere.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // A click outside closes the results.
  useEffect(() => {
    if (!open) return
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    return () => document.removeEventListener('mousedown', onPointer)
  }, [open])

  function openItem(row: ItemRow) {
    setOpen(false)
    router.push(`/items/${row.id}`)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    if (e.key === 'ArrowDown' && rows.length > 0) {
      e.preventDefault()
      setOpen(true)
      setActive((i) => (i + 1) % rows.length)
    } else if (e.key === 'ArrowUp' && rows.length > 0) {
      e.preventDefault()
      setActive((i) => (i <= 0 ? rows.length - 1 : i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const row = rows[active] ?? rows[0]
      if (row) openItem(row)
    }
  }

  let summary: string
  if (!settled || query.isPending) summary = t('shell.search.searching')
  else if (query.isError) summary = t('shell.search.error')
  else if (total === 0) summary = t('shell.search.empty', { q, prefix: workspace.reference_prefix })
  else if (total > rows.length) summary = t('shell.search.resultsShown', { count: total, shown: rows.length })
  else summary = t('shell.search.results', { count: total })

  const items = workspace.item_label.toLowerCase()
  const activeId = active >= 0 && rows[active] ? `${listId}-${active}` : undefined

  return (
    <div ref={rootRef} className="relative w-full max-w-xl">
      <label htmlFor={`${listId}-input`} className="sr-only">
        {t('shell.search.label', { items })}
      </label>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        ref={inputRef}
        id={`${listId}-input`}
        type="search"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={showPanel}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-describedby={showPanel ? statusId : undefined}
        placeholder={t('shell.search.placeholder', { items })}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="h-10 w-full rounded-full border border-slate-200 bg-slate-50 pl-9 pr-16 text-sm text-slate-900 placeholder:text-slate-500 focus:border-[var(--brand,#0066FF)] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[var(--brand-200,#99C2FF)]"
      />
      <kbd
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-500"
      >
        {t('shell.search.shortcut')}
      </kbd>

      <div
        hidden={!showPanel}
        className="absolute left-0 right-0 top-12 z-40 rounded-xl border border-slate-200 bg-white p-2 shadow-lg"
      >
        <p id={statusId} role="status" aria-live="polite" className="px-3 py-2 text-xs text-slate-600">
          {showPanel ? summary : ''}
        </p>
        <ul id={listId} role="listbox" aria-label={t('shell.search.label', { items })}>
          {rows.map((row, i) => {
            const status = itemStatusLabel(optionByKey, row)
            const step = row.current_steps[0]
            return (
              <li
                key={row.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => openItem(row)}
                onMouseEnter={() => setActive(i)}
                className={
                  'flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2 ' + (i === active ? 'bg-slate-100' : '')
                }
              >
                <span
                  className="mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-medium"
                  style={optionBadgeStyle(status.colour)}
                >
                  {status.label}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-900">{row.reference}</span>
                  {step ? (
                    <span className="block truncate text-xs text-slate-600">{t('shell.search.waitingAt', { step })}</span>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
        {total > 0 ? (
          <Link
            href={`/items?q=${encodeURIComponent(q)}`}
            onClick={() => setOpen(false)}
            className="mt-1 block border-t border-slate-100 px-3 pt-2 text-sm font-medium text-[var(--brand-link,#0052CC)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
          >
            {t('shell.search.seeAll', { count: total })}
          </Link>
        ) : null}
      </div>
    </div>
  )
}
