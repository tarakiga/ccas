'use client'

/** Every Insights page sits under the same tab strip: Bottlenecks, Metrics, Reports. */
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { TabStrip } from '@/components/platform/ui/TabStrip'
import { t } from '@/lib/platform/messages'

const TABS = ['bottlenecks', 'metrics', 'reports'] as const

export default function InsightsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? ''
  const active = TABS.find((id) => pathname.startsWith(`/insights/${id}`)) ?? 'bottlenecks'
  return (
    <div>
      <TabStrip
        label={t('insights.tabs.label')}
        active={active}
        tabs={TABS.map((id) => ({ id, label: t(`insights.tabs.${id}`), href: `/insights/${id}` }))}
      />
      {children}
    </div>
  )
}
