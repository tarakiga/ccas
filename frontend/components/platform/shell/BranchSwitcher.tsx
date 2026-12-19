'use client'

import { Check, ChevronDown, MapPin } from 'lucide-react'
import type { Branch, Workspace } from '@/lib/platform/api/types'
import { t } from '@/lib/platform/messages'
import { useSession } from '@/lib/platform/session/useSession'
import { usePopover } from './menu'

/** The live branches a workspace uses (all of them when it names none). */
export function workspaceBranches(branches: Branch[], workspace: Workspace): Branch[] {
  return branches.filter(
    (b) => !b.archived_at && (workspace.branch_ids.length === 0 || workspace.branch_ids.includes(b.id)),
  )
}

/** Chooses the branch every dashboard and list filters by. Hidden when the workspace uses one branch. */
export function BranchSwitcher() {
  const { branches, workspace, branchId, setBranchId } = useSession()
  const menu = usePopover()
  const options = workspaceBranches(branches, workspace)
  if (options.length <= 1) return null

  const current = options.find((b) => b.id === branchId)
  const choose = (id: string | null) => {
    setBranchId(id)
    menu.close()
  }

  return (
    <div ref={menu.rootRef} className="relative">
      <button
        ref={menu.buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
        className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-left hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]"
      >
        <MapPin aria-hidden="true" className="h-4 w-4 text-slate-500" />
        <span className="leading-tight">
          <span className="block text-[11px] text-slate-500">{t('shell.branch.label')}</span>
          <span className="block text-sm font-semibold text-slate-900">{current?.name ?? t('shell.branch.all')}</span>
        </span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 text-slate-400" />
      </button>

      {menu.open ? (
        <div
          ref={menu.menuRef}
          role="menu"
          aria-label={t('shell.branch.menu')}
          onKeyDown={menu.onMenuKeyDown}
          className="absolute right-0 top-12 z-40 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-lg"
        >
          <BranchRow
            checked={!current}
            name={t('shell.branch.all')}
            sub={t('shell.branch.compare', { count: options.length })}
            onSelect={() => choose(null)}
          />
          {options.map((b) => (
            <BranchRow key={b.id} checked={b.id === current?.id} name={b.name} sub={b.city} onSelect={() => choose(b.id)} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function BranchRow({
  checked,
  name,
  sub,
  onSelect,
}: {
  checked: boolean
  name: string
  sub: string | null
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onSelect}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-slate-900">{name}</span>
        {sub ? <span className="block truncate text-xs text-slate-500">{sub}</span> : null}
      </span>
      {/* The selected branch has a tick, not only a colour. */}
      {checked ? <Check aria-hidden="true" className="h-4 w-4 text-[var(--brand-link,#0052CC)]" /> : null}
    </button>
  )
}
