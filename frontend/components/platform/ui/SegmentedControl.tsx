'use client'

import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface SegmentOption<V extends string = string> {
  value: V
  label: string
  count?: number
}

export interface SegmentedControlProps<V extends string = string> {
  /** The group's accessible name, for example the filter it sets. */
  label: string
  value: V
  options: SegmentOption<V>[]
  onChange: (value: V) => void
}

/**
 * A row of toggle buttons where one is selected. The selected button has
 * `aria-pressed`, a tick and a heavier weight, so selection never relies on
 * colour alone. The row wraps rather than scrolling sideways.
 */
export function SegmentedControl<V extends string = string>({ label, value, options, onChange }: SegmentedControlProps<V>) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex min-h-[2rem] items-center gap-1.5 rounded-md px-3 py-1 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]',
              selected
                ? 'bg-white font-semibold text-[var(--brand-link,#0052CC)] shadow-sm ring-1 ring-[var(--brand,#0066FF)]'
                : 'text-slate-700 hover:bg-white',
            )}
          >
            {selected ? <Check data-tick="" aria-hidden="true" className="h-4 w-4 shrink-0" /> : null}
            <span className="break-words">{option.label}</span>
            {option.count !== undefined ? (
              <span
                className={cn(
                  'rounded-full px-1.5 text-xs tabular-nums',
                  selected ? 'bg-[var(--brand-50,#E6F0FF)] text-[var(--brand-link,#0052CC)]' : 'bg-slate-200 text-slate-700',
                )}
              >
                {option.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
