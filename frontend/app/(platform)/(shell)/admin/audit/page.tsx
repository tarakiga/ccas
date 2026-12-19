'use client'

import { useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { AuditTrail } from '@/components/platform/audit/AuditTrail'

function AuditPageBody() {
  // `?q=` is read once, on load; after that the search box drives the list.
  const q = useSearchParams()?.get('q') ?? ''
  return <AuditTrail initialQuery={q} />
}

/** `/admin/audit?q=`: administrators and auditors (AuditTrail sends anyone else to /no-access). */
export default function AuditPage() {
  return (
    <Suspense fallback={null}>
      <AuditPageBody />
    </Suspense>
  )
}
