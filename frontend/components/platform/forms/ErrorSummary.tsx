'use client'

import { forwardRef } from 'react'
import { t } from '@/lib/platform/messages'

export type SummaryItem = {
  key: string
  message: string
  /** The id of the input to move to, when the error belongs to a field on the form. */
  targetId?: string
}

export interface ErrorSummaryProps {
  items: SummaryItem[]
  /** A message for a failure that is not about a field (already from the catalogue or the API's `detail`). */
  failure?: string | null
  /** Called before moving focus to a field, so the form can show the step or tab it is on. */
  onSelect?: (key: string) => void
}

/**
 * The alert at the top of a form after a save is refused: how many fields need
 * attention, a link to each, and that nothing has been saved yet.
 */
export const ErrorSummary = forwardRef<HTMLDivElement, ErrorSummaryProps>(function ErrorSummary(
  { items, failure, onSelect },
  ref,
) {
  if (items.length === 0 && !failure) return null
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
    >
      {items.length > 0 ? <p className="font-semibold">{t('forms.summary.count', { count: items.length })}</p> : null}
      {failure ? <p className="font-semibold">{failure}</p> : null}
      {items.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {items.map((item) => (
            <li key={item.key}>
              {item.targetId ? (
                <a
                  href={`#${item.targetId}`}
                  className="underline"
                  onClick={(e) => {
                    e.preventDefault()
                    onSelect?.(item.key)
                  }}
                >
                  {item.message}
                </a>
              ) : (
                t('forms.summary.otherField', { field: item.key, message: item.message })
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-1">{t('forms.summary.notSaved')}</p>
    </div>
  )
})
