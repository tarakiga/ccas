'use client'

import { useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { isWorkTab, WorkScreen } from '@/components/platform/work/MyWork'

function WorkPageBody() {
  const tab = useSearchParams()?.get('tab')
  return <WorkScreen tab={isWorkTab(tab) ? tab : 'steps'} />
}

/** `/work?tab=steps|alerts`. */
export default function WorkPage() {
  return (
    <Suspense fallback={null}>
      <WorkPageBody />
    </Suspense>
  )
}
