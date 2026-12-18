'use client'

/**
 * The sign-in page. Organisation branding on the left; on the right one "Sign
 * in" button that goes to the identity provider (passwords are never entered
 * here). In development (`NEXT_PUBLIC_AUTH_MODE=dev`) an email field signs in
 * with a development token instead.
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { DEFAULT_RETURN_TO, getAuth, safeReturnTo } from '@/lib/platform/auth'
import { recordSignInAttempt } from '@/lib/platform/auth/attempt'
import { devSignIn } from '@/lib/platform/auth/dev'
import { useT } from '@/lib/platform/messages'
import { assignLocation } from '@/lib/platform/navigation'
import { usePlatform } from '@/lib/platform/session/useSession'
import { StatusScreen } from '@/components/platform/session/StatusScreen'

/** Error codes the sign-in page understands (`?error=`). Anything else is ignored. */
const KNOWN_ERRORS = new Set(['signin_failed'])

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ''
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}

const buttonClass =
  'inline-flex w-full items-center justify-center rounded-lg bg-[var(--brand,#0066FF)] px-4 py-2.5 text-sm font-semibold text-[var(--brand-on,#FFFFFF)] transition hover:bg-[var(--brand-600,#0052CC)] disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2'

export function SignInPanel({ returnTo, error }: { returnTo: string | null; error: string | null }) {
  const t = useT()
  const { publicOrg } = usePlatform()
  const target = safeReturnTo(returnTo ?? DEFAULT_RETURN_TO)
  const devMode = process.env.NEXT_PUBLIC_AUTH_MODE === 'dev'

  if (publicOrg.status === 'loading') return <StatusScreen busy title={t('signIn.loading')} />
  if (publicOrg.status === 'not_found') {
    return <StatusScreen title={t('signIn.notFound.title')} body={t('signIn.notFound.body')} />
  }
  if (publicOrg.status === 'error') {
    return (
      <StatusScreen
        title={t('signIn.loadError')}
        action={
          <button type="button" className={buttonClass} onClick={publicOrg.retry}>
            {t('signIn.retry')}
          </button>
        }
      />
    )
  }

  const org = publicOrg.status === 'organisation' ? publicOrg.organisation : null
  const name = org ? org.display_name || org.name || '' : t('app.productName')
  const tagline = org ? org.tagline : t('signIn.staff.tagline')
  const logoUrl = org?.logo_url ?? null
  const shownError = error && KNOWN_ERRORS.has(error) ? t(`signIn.error.${error}`) : null

  return (
    <main className="grid min-h-screen bg-slate-50 md:grid-cols-2">
      <section className="flex flex-col justify-between gap-10 bg-[var(--sidebar-bg,#0F172A)] px-8 py-10 text-white md:px-12">
        <div className="flex items-center gap-3">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- the logo is on the organisation's own host
            <img src={logoUrl} alt={t('signIn.logoAlt', { name })} className="h-11 w-11 rounded-lg bg-white object-contain" />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-11 w-11 items-center justify-center rounded-lg bg-[var(--brand,#0066FF)] text-base font-semibold text-[var(--brand-on,#FFFFFF)]"
            >
              {initials(name)}
            </span>
          )}
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold">{name}</h2>
            {tagline ? <p className="break-words text-sm text-white/70">{tagline}</p> : null}
          </div>
        </div>
        <p className="max-w-md text-2xl font-semibold leading-snug md:text-3xl">{t('signIn.headline')}</p>
        <p className="text-sm text-white/60">{t('signIn.poweredBy', { product: t('app.productName') })}</p>
      </section>

      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-semibold text-slate-900">{t('signIn.title')}</h1>
          {shownError ? (
            <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {shownError}
            </p>
          ) : null}
          {devMode ? <DevSignInForm target={target} /> : <IdentityProviderSignIn target={target} />}
          <p className="mt-6 text-sm text-slate-500">{t('signIn.trouble')}</p>
        </div>
      </section>
    </main>
  )
}

function IdentityProviderSignIn({ target }: { target: string }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  function start() {
    if (busy) return
    setBusy(true)
    setFailed(false)
    recordSignInAttempt()
    getAuth()
      .signIn({ returnTo: target })
      .catch(() => {
        setBusy(false)
        setFailed(true)
      })
  }

  return (
    <div className="mt-4">
      <p className="text-sm text-slate-600">{t('signIn.subtitle')}</p>
      {failed ? (
        <p role="alert" className="mt-4 text-sm text-red-700">
          {t('signIn.error.start')}
        </p>
      ) : null}
      <button type="button" className={`${buttonClass} mt-6`} onClick={start} disabled={busy} aria-busy={busy}>
        {t('signIn.button')}
      </button>
    </div>
  )
}

function DevSignInForm({ target }: { target: string }) {
  const t = useT()
  const id = useId()
  const inputId = `${id}-email`
  const errorId = `${id}-email-error`
  const noticeId = `${id}-notice`
  const input = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const value = email.trim()
    if (!value || !value.includes('@')) {
      setFieldError(t('signIn.dev.emailRequired'))
      input.current?.focus()
      return
    }
    setFieldError(null)
    setFailed(false)
    setBusy(true)
    try {
      await devSignIn(value)
      assignLocation(target)
    } catch {
      // The API's own text is not shown; the catalogue message is.
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <form className="mt-4" noValidate onSubmit={submit}>
      <p id={noticeId} className="text-sm text-slate-600">
        {t('signIn.dev.notice')}
      </p>
      {failed ? (
        <p role="alert" className="mt-4 text-sm text-red-700">
          {t('signIn.dev.failed')}
        </p>
      ) : null}
      <label htmlFor={inputId} className="mt-6 block text-sm font-medium text-slate-800">
        {t('signIn.dev.email')}
      </label>
      <input
        ref={input}
        id={inputId}
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        placeholder={t('signIn.dev.emailPlaceholder')}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        aria-invalid={fieldError ? true : undefined}
        aria-describedby={fieldError ? `${noticeId} ${errorId}` : noticeId}
        className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[var(--brand,#0066FF)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-200,#99C2FF)] aria-[invalid=true]:border-red-500"
      />
      {fieldError ? (
        <p id={errorId} className="mt-1 text-sm text-red-700">
          {fieldError}
        </p>
      ) : null}
      <button type="submit" className={`${buttonClass} mt-6`} disabled={busy} aria-busy={busy}>
        {t('signIn.button')}
      </button>
    </form>
  )
}
