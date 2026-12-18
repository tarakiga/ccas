'use client'

/**
 * `/sign-in/callback`: finishes the identity provider's redirect and replaces
 * the location with the page sign-in started from. Only same-origin paths are
 * followed; anything else goes to the default page.
 */
import { useEffect, useRef, useState } from 'react'
import { getAuth, safeReturnTo } from '@/lib/platform/auth'
import { useT } from '@/lib/platform/messages'
import { replaceLocation } from '@/lib/platform/navigation'
import { usePlatform } from '@/lib/platform/session/useSession'
import { StatusScreen } from '@/components/platform/session/StatusScreen'

export function SignInCallback() {
  const t = useT()
  const { publicOrg, authReady } = usePlatform()
  const [failed, setFailed] = useState(false)
  // The authorisation code can be used once: never run twice (React strict mode).
  const started = useRef(false)

  useEffect(() => {
    // Wait for configureAuth so the Auth0 client is the organisation's.
    if (!authReady || started.current) return
    started.current = true
    getAuth()
      .handleCallback()
      .then((path) => replaceLocation(safeReturnTo(path)))
      .catch(() => setFailed(true))
  }, [authReady])

  if (publicOrg.status === 'not_found') {
    return <StatusScreen title={t('signIn.notFound.title')} body={t('signIn.notFound.body')} />
  }
  if (failed || publicOrg.status === 'error') {
    return (
      <StatusScreen
        title={t('signIn.error.signin_failed')}
        action={
          <a
            href="/sign-in"
            className="font-medium text-[var(--brand-link,#0066FF)] underline underline-offset-2"
          >
            {t('signIn.callback.back')}
          </a>
        }
      />
    )
  }
  return <StatusScreen busy title={t('signIn.callback.working')} />
}
