'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { SignInPanel } from '@/components/platform/sign-in/SignInPanel'

function SignInFromQuery() {
  const params = useSearchParams()
  return <SignInPanel returnTo={params.get('returnTo')} error={params.get('error')} />
}

export default function SignInPage() {
  return (
    <Suspense fallback={null}>
      <SignInFromQuery />
    </Suspense>
  )
}
