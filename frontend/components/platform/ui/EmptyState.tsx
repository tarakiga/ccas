import type { ReactNode } from 'react'
import { Empty } from '@/components/ui/Empty'

export interface EmptyStateProps {
  title: string
  description?: string
  icon?: ReactNode
  action?: ReactNode
}

/** What a list or table shows when it has nothing to show. Wraps the design system's `Empty`. */
export function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  return <Empty title={title} description={description} icon={icon} action={action} />
}
