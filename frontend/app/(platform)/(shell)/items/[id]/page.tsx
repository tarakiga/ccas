'use client'

import { useParams, useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { isItemTab, ItemPage } from '@/components/platform/item/ItemPage'

function ItemPageBody() {
  const params = useParams<{ id: string }>()
  const tab = useSearchParams()?.get('tab')
  const id = params?.id ?? ''
  return <ItemPage key={id} itemId={id} tab={isItemTab(tab) ? tab : 'overview'} />
}

/** `/items/{id}?tab=overview|workflow|department|activity`. */
export default function ItemRoute() {
  return (
    <Suspense fallback={null}>
      <ItemPageBody />
    </Suspense>
  )
}
