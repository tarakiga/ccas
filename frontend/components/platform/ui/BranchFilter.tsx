'use client'

import { useId } from 'react'
import { Select } from '@/components/ui/Select'
import type { Branch } from '@/lib/platform/api/types'
import { t } from '@/lib/platform/messages'
import { SegmentedControl } from './SegmentedControl'

/** Up to this many branches show as buttons; more show as a select. */
export const BRANCH_BUTTON_LIMIT = 5

// The "all branches" choice. Branch ids are UUIDs, so this never collides.
const ALL = ''

export interface BranchFilterProps {
  branches: Branch[]
  /** The chosen branch id, or null for all branches. */
  value: string | null
  onChange: (branchId: string | null) => void
}

/** Filters by branch: buttons for up to five branches, a select for more, so it never scrolls sideways. */
export function BranchFilter({ branches, value, onChange }: BranchFilterProps) {
  const selectId = useId()
  const current = value ?? ALL
  const choose = (v: string) => onChange(v === ALL ? null : v)

  if (branches.length <= BRANCH_BUTTON_LIMIT) {
    return (
      <SegmentedControl
        label={t('ui.branch.label')}
        value={current}
        onChange={choose}
        options={[{ value: ALL, label: t('ui.branch.all') }, ...branches.map((b) => ({ value: b.id, label: b.name }))]}
      />
    )
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      <label htmlFor={selectId} className="text-sm font-medium text-slate-700">
        {t('ui.branch.label')}
      </label>
      <Select
        id={selectId}
        value={current}
        onChange={(e) => choose(e.target.value)}
        className="max-w-xs focus:ring-[var(--brand,#0066FF)]"
        options={[
          { value: ALL, label: t('ui.branch.allCount', { count: branches.length }) },
          ...branches.map((b) => ({ value: b.id, label: b.name })),
        ]}
      />
    </div>
  )
}
