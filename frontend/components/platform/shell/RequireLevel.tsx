'use client'

import { useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'
import type { Level } from '@/lib/platform/permissions'
import { useSession } from '@/lib/platform/session/useSession'

export const NO_ACCESS_PATH = '/no-access'

/** Renders its children for the given levels; anyone else goes to the access-denied page. */
export function RequireLevel({ allow, children }: { allow: readonly Level[]; children: ReactNode }) {
  const { level } = useSession()
  const router = useRouter()
  const allowed = allow.includes(level)

  useEffect(() => {
    if (!allowed) router.replace(NO_ACCESS_PATH)
  }, [allowed, router])

  return allowed ? <>{children}</> : null
}
