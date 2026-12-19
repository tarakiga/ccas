'use client'

/**
 * /profile: the person's account (read-only here), theme and email alerts,
 * and a link by email to set a new password (inventory §9).
 *
 * The app never shows a password field: "Change password" asks the identity
 * provider to email a link. Left out: name editing (with People, Plan 2b),
 * "Daily summary email" and "Sign out of other devices".
 */
import { useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState, type ReactNode } from 'react'
import { initials } from '@/components/platform/shell/menu'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { cn } from '@/lib/utils'
import { putPreferences, requestPasswordReset, type PreferencesBody } from '@/lib/platform/api/endpoints/admin'
import { coreKeys } from '@/lib/platform/api/endpoints/core'
import type { Me } from '@/lib/platform/api/types'
import { t } from '@/lib/platform/messages'
import { useSession } from '@/lib/platform/session/useSession'
import { isTheme, setPageTheme, THEMES, type Theme } from '@/lib/platform/theme'

const THEME_LABEL: Record<Theme, string> = {
  light: 'profile.theme.light',
  dark: 'profile.theme.dark',
  system: 'profile.theme.system',
}

const BUTTON =
  'inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'

function Card({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="rounded-xl border border-slate-200 bg-white p-6">
      <h2 id={id} className="mb-4 text-base font-semibold text-slate-900">
        {title}
      </h2>
      {children}
    </section>
  )
}

/** An on or off switch. The words On and Off show beside it, so the state never rests on colour. */
function Switch({
  label,
  hint,
  checked,
  disabled,
  busy,
  onChange,
}: {
  label: string
  hint: string
  checked: boolean
  disabled?: boolean
  busy?: boolean
  onChange?: (next: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p id={`${id}-label`} className="text-sm font-medium text-slate-900">
          {label}
        </p>
        <p id={`${id}-hint`} className="text-sm text-slate-600">
          {hint}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span aria-hidden="true" className="text-sm text-slate-700">
          {checked ? t('profile.switch.on') : t('profile.switch.off')}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          aria-busy={busy || undefined}
          disabled={disabled || busy}
          onClick={() => onChange?.(!checked)}
          className={cn(
            'relative inline-flex h-6 w-11 items-center rounded-full border-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2 disabled:cursor-not-allowed',
            checked ? 'border-[var(--brand,#0066FF)] bg-[var(--brand,#0066FF)]' : 'border-slate-400 bg-slate-200',
            disabled && 'opacity-60',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'inline-block h-4 w-4 rounded-full bg-white shadow transition-transform',
              checked ? 'translate-x-5' : 'translate-x-0.5',
            )}
          />
        </button>
      </div>
    </div>
  )
}

function roleLine(me: Me, session: ReturnType<typeof useSession>): string | null {
  const role = session.roles.find((r) => r.id === me.role_id)
  if (!role) return null
  const department = session.departments.find((d) => d.id === role.department_id)
  return department
    ? t('profile.account.roleDepartment', { role: role.name, department: department.name })
    : t('profile.account.role', { role: role.name })
}

type Notice = { kind: 'saved' | 'failed'; n: number } | null
type ResetState = 'idle' | 'sending' | 'sent' | 'failed'

export function Profile() {
  const session = useSession()
  const { me } = session
  const client = useQueryClient()
  const themeId = useId()

  // What the person sees: their choice straight away, put back if the API refuses it.
  const [theme, setTheme] = useState<Theme>(isTheme(me.preferences.theme) ? me.preferences.theme : 'system')
  const [emailAlerts, setEmailAlerts] = useState(me.preferences.email_alerts)
  const [saving, setSaving] = useState<keyof PreferencesBody | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const savingRef = useRef(false)
  const noticeCount = useRef(0)

  const [reset, setReset] = useState<ResetState>('idle')
  const resetRef = useRef(false)

  async function save(body: PreferencesBody, undo: () => void) {
    const key = Object.keys(body)[0] as keyof PreferencesBody
    savingRef.current = true
    setSaving(key)
    noticeCount.current += 1
    const n = noticeCount.current
    try {
      const updated = await putPreferences(body)
      if (updated) client.setQueryData(coreKeys.me, updated)
      void client.invalidateQueries({ queryKey: coreKeys.me })
      setNotice({ kind: 'saved', n })
    } catch {
      undo()
      setNotice({ kind: 'failed', n })
    } finally {
      savingRef.current = false
      setSaving(null)
    }
  }

  function changeTheme(next: Theme) {
    if (savingRef.current || next === theme) return
    const previous = theme
    setTheme(next)
    setPageTheme(next)
    void save({ theme: next }, () => {
      setTheme(previous)
      setPageTheme(previous)
    })
  }

  function changeEmailAlerts(next: boolean) {
    if (savingRef.current) return
    setEmailAlerts(next)
    void save({ email_alerts: next }, () => setEmailAlerts(!next))
  }

  async function sendReset() {
    if (resetRef.current) return
    resetRef.current = true
    setReset('sending')
    try {
      // 202 with an empty body: success is the status alone.
      await requestPasswordReset()
      setReset('sent')
    } catch {
      setReset('failed')
    } finally {
      resetRef.current = false
    }
  }

  const role = roleLine(me, session)

  return (
    <>
      <PageHeader title={t('profile.title')} description={t('profile.description')} />
      <div className="max-w-3xl space-y-6">
        <Card title={t('profile.account.title')}>
          <div className="mb-4 flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--brand-100,#CCE0FF)] text-base font-bold text-[var(--brand-800,#002966)]"
            >
              {initials(me.full_name)}
            </span>
            <div className="min-w-0">
              <p className="break-words font-semibold text-slate-900">{me.full_name}</p>
              {role ? <p className="break-words text-sm text-slate-600">{role}</p> : null}
            </div>
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-sm font-medium text-slate-800">{t('profile.account.name')}</dt>
              <dd className="mt-1 break-words text-sm text-slate-900">{me.full_name}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-sm font-medium text-slate-800">{t('profile.account.email')}</dt>
              <dd className="mt-1 break-words text-sm text-slate-900">{me.email}</dd>
              <dd className="text-sm text-slate-600">{t('profile.account.emailHint')}</dd>
            </div>
          </dl>
        </Card>

        <Card title={t('profile.appearance.title')}>
          <div className="space-y-5">
            <div className="max-w-xs space-y-1">
              <label htmlFor={themeId} className="block text-sm font-medium text-slate-800">
                {t('profile.theme.label')}
              </label>
              <select
                id={themeId}
                value={theme}
                autoComplete="off"
                disabled={saving !== null}
                aria-busy={saving === 'theme' || undefined}
                onChange={(e) => {
                  if (isTheme(e.target.value)) changeTheme(e.target.value)
                }}
                className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] disabled:opacity-60"
              >
                {THEMES.map((value) => (
                  <option key={value} value={value}>
                    {t(THEME_LABEL[value])}
                  </option>
                ))}
              </select>
            </div>
            <Switch label={t('profile.inApp.label')} hint={t('profile.inApp.hint')} checked disabled />
            <Switch
              label={t('profile.emailAlerts.label')}
              hint={t('profile.emailAlerts.hint')}
              checked={emailAlerts}
              disabled={saving !== null && saving !== 'email_alerts'}
              busy={saving === 'email_alerts'}
              onChange={changeEmailAlerts}
            />
            <div aria-live="polite" aria-atomic="true">
              {notice ? (
                <p
                  key={notice.n}
                  role={notice.kind === 'failed' ? 'alert' : 'status'}
                  className={cn('text-sm', notice.kind === 'failed' ? 'font-medium text-red-700' : 'text-slate-700')}
                >
                  {notice.kind === 'failed' ? t('profile.saveFailed') : t('profile.saved')}
                </p>
              ) : null}
            </div>
          </div>
        </Card>

        <Card title={t('profile.security.title')}>
          <p className="mb-4 max-w-2xl text-sm text-slate-700">{t('profile.security.body')}</p>
          <button
            type="button"
            onClick={() => void sendReset()}
            disabled={reset === 'sending'}
            aria-busy={reset === 'sending' || undefined}
            className={BUTTON}
          >
            {t('profile.password.button')}
          </button>
          <div aria-live="polite" aria-atomic="true" className="mt-3">
            {reset === 'sent' ? (
              <p role="status" className="text-sm text-slate-700">
                {t('profile.password.sent', { email: me.email })}
              </p>
            ) : reset === 'failed' ? (
              <p role="alert" className="text-sm font-medium text-red-700">
                {t('profile.password.failed')}
              </p>
            ) : null}
          </div>
        </Card>
      </div>
    </>
  )
}
