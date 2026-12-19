'use client'

/**
 * "Update <key date>" (inventory §6.4), by the rule of `manage.change_key_date`:
 *
 * - Only an open item. Only an administrator, or the head of a department that
 *   owns a step of the item; anyone else sees why not.
 * - With changes left (or no limit): how many changes so far and how many are
 *   left, then "New <key date>" and "Reason for the change".
 * - At the limit, an administrator gets the same fields with a note that the
 *   change goes past the limit (the API allows it). Anyone else sees the lock
 *   text and no fields. Asking for an unlock comes with Plan 2b.
 *
 * The limit and the count come from the item (`key_date_change_limit`, the
 * on-time rule's `max_key_date_changes`, and `key_date_changes`). A 403 or
 * 409 is shown in place and refreshes the item; a 422 lands on its field.
 */
import { useMemo, useState } from 'react'
import { FormDialog } from '@/components/platform/forms/FormDialog'
import { MessageDialog, Notice } from '@/components/platform/steps/shared'
import { ApiError } from '@/lib/platform/api/client'
import { changeKeyDate, type ItemDetail } from '@/lib/platform/api/endpoints/items'
import { MAX_REASON } from '@/lib/platform/api/endpoints/steps'
import { formatDate } from '@/lib/platform/format'
import type { FormValues, SectionSpec } from '@/lib/platform/forms/types'
import { lower } from '@/lib/platform/forms/validate'
import { t } from '@/lib/platform/messages'
import type { Session } from '@/lib/platform/session/useSession'

export interface KeyDateDialogProps {
  session: Session
  item: ItemDetail
  /** The key date field's label, as configured. */
  keyDateName: string
  onClose: () => void
  /** Called with the toast after the change is saved. */
  onSaved: (message: string) => void
  /** Called after a 403 or 409, so the item is read again. */
  onRefused: () => void
}

function dateText(iso: string, session: Session): string {
  try {
    return formatDate(iso, session.format)
  } catch {
    return iso
  }
}

/** Whether the person heads a department that owns a step of the item. */
function headsHere(session: Session, item: ItemDetail): boolean {
  const owning = new Set(item.steps.map((s) => s.department_id))
  return session.departments.some((d) => d.head_person_id === session.me.id && owning.has(d.id))
}

export function KeyDateDialog({ session, item, keyDateName, onClose, onSaved, onRefused }: KeyDateDialogProps) {
  const keyDate = lower(keyDateName)
  const itemOne = session.workspace.item_one
  const title = t('itemForm.keyDate.title', { keyDate })
  const subtitle = item.key_date
    ? t('itemForm.keyDate.subtitle', { ref: item.reference, date: dateText(item.key_date, session) })
    : t('itemForm.keyDate.subtitleNotSet', { ref: item.reference })

  const isAdmin = session.level === 'admin'
  const mayChange =
    session.me.status === 'active' && (isAdmin || (session.level !== '1' && session.level !== 'auditor' && headsHere(session, item)))
  const used = item.key_date_changes
  const limit = item.key_date_change_limit
  const atLimit = limit !== null && used >= limit
  /** The API's last refusal, kept so it stays in view if the refreshed item replaces the form. */
  const [refused, setRefused] = useState<string | null>(null)

  const sections = useMemo<SectionSpec[]>(
    () => [
      {
        id: 'key-date',
        title: '',
        fields: [
          { name: 'new_date', label: t('itemForm.keyDate.newDate', { keyDate }), type: 'date', required: true },
          {
            name: 'reason',
            label: t('itemForm.keyDate.reason'),
            type: 'textarea',
            required: true,
            maxLength: MAX_REASON,
            placeholder: t('itemForm.keyDate.placeholder'),
          },
        ],
      },
    ],
    [keyDate],
  )

  if (item.status !== 'open') {
    return (
      <MessageDialog
        title={title}
        subtitle={subtitle}
        detail={refused}
        message={t('itemForm.locked.closed', { item: itemOne })}
        onClose={onClose}
      />
    )
  }
  if (!mayChange) {
    return (
      <MessageDialog
        title={title}
        subtitle={subtitle}
        detail={refused}
        message={t('itemForm.keyDate.notAllowed', { item: itemOne, keyDate })}
        onClose={onClose}
      />
    )
  }
  if (atLimit && !isAdmin) {
    return (
      <MessageDialog
        title={title}
        subtitle={subtitle}
        detail={t('itemForm.keyDate.limitReached', { count: used })}
        message={t('itemForm.keyDate.locked', { keyDate })}
        onClose={onClose}
      />
    )
  }

  async function submit(v: FormValues) {
    const newDate = (v.new_date ?? '').trim()
    try {
      const saved = await changeKeyDate(item.id, { new_date: newDate, reason: (v.reason ?? '').trim() })
      onSaved(
        t('itemForm.keyDate.done', {
          keyDate: keyDateName,
          ref: item.reference,
          date: dateText(saved.key_date ?? newDate, session),
        }),
      )
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 409)) {
        const shown = e.status === 403 ? t('itemForm.error.forbidden') : (e.detail ?? t('forms.summary.failed'))
        setRefused(shown)
        onRefused()
        if (e.status === 403) throw new ApiError(403, { detail: shown })
      }
      throw e
    }
  }

  const count =
    limit === null
      ? t('itemForm.keyDate.used', { count: used })
      : atLimit
        ? t('itemForm.keyDate.limitReached', { count: used })
        : t('itemForm.keyDate.twoParts', {
            first: t('itemForm.keyDate.used', { count: used }),
            second: t('itemForm.keyDate.left', { count: limit - used, item: itemOne }),
          })

  const intro = (
    <>
      <Notice tone="warn">{atLimit ? t('itemForm.keyDate.twoParts', { first: count, second: t('itemForm.keyDate.unlock') }) : count}</Notice>
      <Notice tone="info">{t('itemForm.keyDate.audit')}</Notice>
    </>
  )

  return (
    <FormDialog
      title={title}
      subtitle={subtitle}
      mode="create"
      sections={sections}
      initial={{ new_date: item.key_date ?? '' }}
      ctaLabel={t('itemForm.keyDate.cta')}
      intro={intro}
      onSubmit={submit}
      onClose={onClose}
    />
  )
}
