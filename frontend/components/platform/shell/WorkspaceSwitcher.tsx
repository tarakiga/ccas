'use client'

import { Check } from 'lucide-react'
import { t } from '@/lib/platform/messages'
import { useSession } from '@/lib/platform/session/useSession'
import { initials, usePopover } from './menu'

/**
 * The sidebar's brand block: logo or initials, display name, and the tagline
 * (or, with more than one workspace, the current workspace's name). The whole
 * block opens the workspace menu.
 */
export function WorkspaceSwitcher() {
  const { organisation, workspaces, workspace, setWorkspaceId } = useSession()
  const menu = usePopover()
  const live = workspaces.filter((w) => !w.archived_at)
  const subline = live.length > 1 ? workspace.name : organisation.tagline
  const name = organisation.display_name || organisation.name

  return (
    <div ref={menu.rootRef} className="relative">
      <button
        ref={menu.buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
        className="flex h-20 w-full items-center gap-3 px-5 text-left hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white max-[1099px]:justify-center max-[1099px]:px-0"
      >
        {organisation.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={organisation.logo_url}
            alt={t('signIn.logoAlt', { name })}
            className="h-10 w-10 shrink-0 rounded-lg bg-white object-contain"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--brand-400,#3385FF)] to-[var(--brand-700,#003D99)] text-sm font-bold text-white"
          >
            {initials(name)}
          </span>
        )}
        <span className="min-w-0 max-[1099px]:sr-only">
          <span className="block truncate text-sm font-bold text-white">{name}</span>
          {subline ? (
            <span className="block truncate text-[11px] uppercase tracking-wider text-white/60">{subline}</span>
          ) : null}
        </span>
        <span className="sr-only">{t('shell.workspace.switch')}</span>
      </button>

      {menu.open ? (
        <div
          ref={menu.menuRef}
          role="menu"
          aria-label={t('shell.workspace.heading')}
          onKeyDown={menu.onMenuKeyDown}
          className="absolute left-3 top-[76px] z-40 w-64 rounded-xl border border-slate-200 bg-white p-2 text-slate-900 shadow-lg"
        >
          <p role="presentation" className="px-3 py-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            {t('shell.workspace.heading')}
          </p>
          {live.map((w) => {
            const current = w.id === workspace.id
            return (
              <button
                key={w.id}
                type="button"
                role="menuitemradio"
                aria-checked={current}
                onClick={() => {
                  setWorkspaceId(w.id)
                  menu.close()
                }}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
              >
                <span className="min-w-0 flex-1 truncate font-medium">{w.name}</span>
                {current ? <Check aria-hidden="true" className="h-4 w-4 text-[var(--brand-link,#0052CC)]" /> : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
