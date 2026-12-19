'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { ItemsList, itemsHref, parseItemsQuery } from '@/components/platform/items/ItemsList'

function ItemsPageBody() {
  const router = useRouter()
  const query = parseItemsQuery(useSearchParams())
  return <ItemsList query={query} onQueryChange={(next) => router.replace(itemsHref(next), { scroll: false })} />
}

/** `/items?q=&status=open|soon|overdue&page=`. */
export default function ItemsPage() {
  return (
    <Suspense fallback={null}>
      <ItemsPageBody />
    </Suspense>
  )
}
