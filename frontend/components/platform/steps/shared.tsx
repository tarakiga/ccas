'use client'

/**
 * What the step dialogs share: the context each one gets (the item and the
 * step instance as the API last returned them, and what the signed-in person
 * may do), notices, the dialog shown when the action is not allowed, and the
 * handling of the API's 403, 409 and 422 replies.
 */
import { AlertTriangle, Info, Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/platform/ui/Dialog'
import { ApiError } from '@/lib/platform/api/client'
import type { ItemDetail, ItemStep } from '@/lib/platform/api/endpoints/items'
import { formatDate } from '@/lib/platform/format'
import { t } from '@/lib/platform/messages'
import type { StepActions } from '@/lib/platform/permissions'
import type { Session } from '@/lib/platform/session/useSession'
import { cn } from '@/lib/utils'

/** Everything a step dialog needs. Built by the provider once the item has loaded. */
export interface StepDialogContext {
  session: Session
  item: ItemDetail
  /** The step instance, from the item as last read (its own step definition and lock version). */
  step: ItemStep
  actions: StepActions
  title: string
  subtitle: string
  close(): void
  /** Close the dialog, show `message` as a toast and refresh the workspace's data. */
  succeed(message: string): void
  /**
   * Turn an action's failure into what the form shows: a 403 becomes "You can
   * no longer do this" and a 409 keeps the API's detail; both refresh the item
   * first. `fieldMap` renames 422 keys to the form's field names.
   */
  fail(error: unknown, fieldMap?: (key: string) => string): never
}

export function Notice({ tone, children }: { tone: 'info' | 'warn' | 'lock'; children: ReactNode }) {
  const Icon = tone === 'info' ? Info : tone === 'warn' ? AlertTriangle : Lock
  return (
    <div
      className={cn(
        'flex gap-2 rounded-lg border px-3 py-2 text-sm',
        tone === 'info' && 'border-blue-200 bg-blue-50 text-blue-950',
        tone === 'warn' && 'border-amber-300 bg-amber-50 text-amber-950',
        tone === 'lock' && 'border-slate-300 bg-slate-50 text-slate-900',
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <p>{children}</p>
    </div>
  )
}

/** A dialog with a message and a Close button, for an action that cannot be done (or could not load). */
export function MessageDialog({
  title,
  subtitle,
  message,
  detail,
  tone = 'lock',
  onClose,
}: {
  title: string
  subtitle?: string
  message: string
  /** The API's last refusal (403 or 409) that led here, shown first. */
  detail?: string | null
  tone?: 'info' | 'lock'
  onClose: () => void
}) {
  return (
    <Dialog
      open
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <div className="flex w-full justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('steps.close')}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {detail ? (
          <div role="alert">
            <Notice tone="warn">{detail}</Notice>
          </div>
        ) : null}
        {tone === 'info' ? (
          <p role="status" className="text-sm text-slate-700">
            {message}
          </p>
        ) : (
          <Notice tone="lock">{message}</Notice>
        )}
      </div>
    </Dialog>
  )
}

/** A 422 with its field keys renamed by `fieldMap`, so FormDialog puts each message under its field. */
export function renameFieldErrors(error: ApiError, fieldMap: (key: string) => string): ApiError {
  const errors: Record<string, string> = {}
  for (const [key, message] of Object.entries(error.fieldErrors)) errors[fieldMap(key)] = message
  return new ApiError(422, { errors })
}

/** The step's owner, or its role's queue when nobody owns it. */
export function ownerLabel(session: Session, step: Pick<ItemStep, 'owner_name' | 'owner_role_id'>): string {
  if (step.owner_name) return step.owner_name
  return t('steps.queue', { role: roleLabel(session, step.owner_role_id) })
}

export function roleLabel(session: Session, roleId: string | null): string {
  return session.roles.find((r) => r.id === roleId)?.name ?? t('item.role.unknown')
}

export function departmentLabel(session: Session, departmentId: string): string {
  return session.departments.find((d) => d.id === departmentId)?.name ?? t('item.department.unknown')
}

export function dateText(value: string, session: Session): string {
  try {
    return formatDate(value, session.format)
  } catch {
    return value
  }
}

/** `iso` plus `days` calendar days, as `YYYY-MM-DD`. */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + days))
  return date.toISOString().slice(0, 10)
}

/** Active values of the option list with `key`, in position order, as select options. */
export function listOptions(session: Session, key: string) {
  const list = session.optionByKey(key)
  if (!list) return []
  return [...list.values]
    .filter((v) => v.archived_at === null)
    .sort((a, b) => a.position - b.position)
    .map((v) => ({ value: v.id, label: v.label }))
}
