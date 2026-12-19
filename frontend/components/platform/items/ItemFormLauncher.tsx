'use client'

/**
 * Opens the item form (create and edit, inventory §7) and the "Update <key
 * date>" dialog (§6.4) from anywhere in the shell.
 *
 * - `{ mode: 'create' }`: the Items list's "New <item>" and first run.
 * - `{ mode: 'edit', item }` and `{ mode: 'keyDate', item }`: the item page.
 *
 * Create and edit follow `can(level, 'createItem' | 'editItem')` (levels 2, 3
 * and admin, as the API's `require("2")`); anyone else sees why not. A closed
 * item cannot be edited or have its key date changed (the API answers 409).
 * The form is built from the published workflow's item fields; editing reads
 * the item again (usually cached).
 *
 * After a save the dialog closes, a toast says what happened and
 * `['ws', workspaceId]` is invalidated; creating then opens the new item's page.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FormDialog } from '@/components/platform/forms/FormDialog'
import { MessageDialog, ownerLabel } from '@/components/platform/steps/shared'
import { ApiError } from '@/lib/platform/api/client'
import {
  createItem,
  editItem,
  useItem,
  useWorkflow,
  type ItemDetail,
  type Workflow,
} from '@/lib/platform/api/endpoints/items'
import { usePeople } from '@/lib/platform/api/endpoints/steps'
import { formatDate } from '@/lib/platform/format'
import { NO, YES, type FormValues } from '@/lib/platform/forms/types'
import { lower } from '@/lib/platform/forms/validate'
import { t } from '@/lib/platform/messages'
import { can } from '@/lib/platform/permissions'
import { SessionContext, type Session } from '@/lib/platform/session/context'
import { BRANCH, branchOptions, itemFields, itemFormSections, keyOf, valueName } from './itemFormSections'
import { KeyDateDialog } from './KeyDateDialog'

/** The item to edit. The full `ItemDetail` fits too; the form reads the item again by id. */
export interface ItemFormItem {
  id: string
}

/** `keyDate` opens the "Update {key date name}" dialog. */
export type ItemFormRequest =
  | { mode: 'create' }
  | { mode: 'edit'; item: ItemFormItem }
  | { mode: 'keyDate'; item: ItemFormItem }

export interface ItemFormLauncher {
  openItemForm(request: ItemFormRequest): void
}

const noop: ItemFormLauncher = { openItemForm: () => undefined }

export const ItemFormLauncherContext = createContext<ItemFormLauncher>(noop)

const TOAST_MS = 3600

function dateText(iso: string, session: Session): string {
  try {
    return formatDate(iso, session.format)
  } catch {
    return iso
  }
}

/** A stored value as the form holds it. */
function asText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? YES : NO
  return String(value)
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The toast after creating: who the first open step is with. */
function createdMessage(session: Session, item: ItemDetail): string {
  const first = [...item.steps].filter((s) => s.status === 'open').sort((a, b) => a.position - b.position)[0]
  if (!first) return t('itemForm.createdNoStep', { ref: item.reference })
  return t('itemForm.created', { ref: item.reference, owner: ownerLabel(session, first) })
}

interface FormProps {
  session: Session
  workflow: Workflow
  onClose: () => void
  onDone: (message: string) => void
}

function ItemForm({ session, workflow, item, onClose, onDone }: FormProps & { item?: ItemDetail }) {
  const client = useQueryClient()
  const router = useRouter()
  const mode = item ? 'edit' : 'create'
  const workspace = session.workspace
  const fields = useMemo(() => itemFields(workflow.fields), [workflow.fields])
  const keyField = fields.find((f) => f.key_date)
  const needsPeople = fields.some((f) => f.type === 'person' && (mode === 'edit' || f.on_create))
  const peopleQuery = usePeople(needsPeople)
  const people = useMemo(
    () =>
      (peopleQuery.data ?? [])
        .filter((p) => p.status === 'active')
        .sort((a, b) => a.full_name.localeCompare(b.full_name))
        .map((p) => ({ value: p.id, label: p.full_name })),
    [peopleQuery.data],
  )

  const sections = useMemo(
    () =>
      itemFormSections(workflow.fields, {
        mode,
        optionLists: session.optionLists,
        branches: session.branches,
        workspace,
        keyDateName: keyField?.label ?? '',
        currency: session.format.currency,
        people,
        dateText: (iso) => dateText(iso, session),
        item: item
          ? { reference: item.reference, branch_id: item.branch_id, key_date: item.key_date, values: item.values }
          : undefined,
      }),
    [workflow.fields, mode, session, workspace, keyField, people, item],
  )
  /** The form names of the item fields that have an input (not read only). */
  const editable = useMemo(
    () =>
      sections
        .flatMap((s) => s.fields)
        .filter((f) => f.type !== 'readonly' && keyOf(f.name) !== null)
        .map((f) => f.name),
    [sections],
  )

  // The form keeps its own state once open; the first values are enough.
  const [initial] = useState(() => {
    const out: Record<string, unknown> = {}
    if (item) {
      for (const name of editable) out[name] = asText(item.values[keyOf(name) as string])
    } else {
      const choices = branchOptions(session.branches, workspace).map((o) => o.value)
      const preferred = session.branchId && choices.includes(session.branchId) ? session.branchId : null
      out[BRANCH] = preferred ?? (choices.length === 1 ? choices[0] : '')
    }
    return out
  })

  /** The API names item fields by key; the form by `values.<key>`. */
  function toFormErrors(error: ApiError): ApiError {
    const errors: Record<string, string> = {}
    for (const [key, message] of Object.entries(error.fieldErrors)) {
      errors[key === BRANCH || !fields.some((f) => f.key === key) ? key : valueName(key)] = message
    }
    return new ApiError(422, { errors })
  }

  async function submit(v: FormValues) {
    const trimmed = (name: string) => (v[name] ?? '').trim()
    try {
      if (!item) {
        const values: Record<string, unknown> = {}
        for (const name of editable) {
          const value = trimmed(name)
          if (value !== '') values[keyOf(name) as string] = value
        }
        const created = await createItem(workspace.id, { branch_id: trimmed(BRANCH), values })
        void client.invalidateQueries({ queryKey: ['ws', workspace.id] })
        onDone(createdMessage(session, created))
        router.push(`/items/${created.id}`)
        return
      }
      const changed: Record<string, unknown> = {}
      for (const name of editable) {
        const value = trimmed(name)
        if (value !== asText(item.values[keyOf(name) as string])) changed[keyOf(name) as string] = value
      }
      if (Object.keys(changed).length === 0) {
        onDone(t('itemForm.noChanges', { ref: item.reference }))
        return
      }
      const saved = await editItem(item.id, { values: changed })
      void client.invalidateQueries({ queryKey: ['ws', workspace.id] })
      // The API normalises values (money to three places), so count what it actually changed.
      const count = fields.filter((f) => !f.key_date && !same(item.values[f.key], saved.values[f.key])).length
      onDone(
        count === 0
          ? t('itemForm.noChanges', { ref: item.reference })
          : t('itemForm.saved', { ref: item.reference, count }),
      )
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 409)) {
        void client.invalidateQueries({ queryKey: ['ws', workspace.id] })
        if (e.status === 403) throw new ApiError(403, { detail: t('itemForm.error.forbidden') })
      }
      if (e instanceof ApiError && e.status === 422) throw toFormErrors(e)
      throw e
    }
  }

  const title = item ? t('itemForm.edit.title', { ref: item.reference }) : t('itemForm.create.title', { item: workspace.item_one })
  // Person fields need their choices before the form opens.
  if (needsPeople && peopleQuery.isPending) {
    return <MessageDialog title={title} message={t('itemForm.loading')} tone="info" onClose={onClose} />
  }
  if (needsPeople && peopleQuery.isError) {
    return <MessageDialog title={title} message={t('itemForm.loadFailed')} onClose={onClose} />
  }

  return (
    <FormDialog
      title={title}
      subtitle={t('itemForm.sub')}
      mode={mode}
      sections={sections}
      initial={initial}
      ctaLabel={item ? t('itemForm.edit.cta') : t('itemForm.create.cta', { item: workspace.item_one })}
      footNote={item ? t('itemForm.edit.foot') : undefined}
      onSubmit={submit}
      onClose={onClose}
    />
  )
}

interface Request {
  value: ItemFormRequest
  /** Bumped on every open, so opening again starts a fresh form. */
  n: number
}

function titleFor(session: Session, request: ItemFormRequest, workflow?: Workflow, item?: ItemDetail): string {
  const itemOne = session.workspace.item_one
  if (request.mode === 'create') return t('itemForm.create.title', { item: itemOne })
  if (request.mode === 'keyDate') {
    const name = workflow ? itemFields(workflow.fields).find((f) => f.key_date)?.label : undefined
    if (name) return t('itemForm.keyDate.title', { keyDate: lower(name) })
  }
  return item ? t('itemForm.edit.title', { ref: item.reference }) : t('itemForm.edit.titleLoading', { item: itemOne })
}

function ItemFormHost({
  session,
  request,
  onClose,
  onDone,
}: {
  session: Session
  request: ItemFormRequest
  onClose: () => void
  onDone: (message: string) => void
}) {
  const client = useQueryClient()
  const workspaceId = session.workspace.id
  const itemId = request.mode === 'create' ? '' : request.item.id
  const workflow = useWorkflow(workspaceId)
  const needsItem = request.mode !== 'create'
  const item = useItem(workspaceId, itemId, needsItem)
  const title = titleFor(session, request, workflow.data, item.data)

  const allowed = request.mode === 'create' ? can(session.level, 'createItem') : request.mode === 'edit' ? can(session.level, 'editItem') : true
  if (!allowed) {
    return (
      <MessageDialog
        title={title}
        message={t('itemForm.locked.role')}
        detail={request.mode === 'create' ? t('itemForm.locked.create') : t('itemForm.locked.edit')}
        onClose={onClose}
      />
    )
  }
  if (workflow.isPending || (needsItem && item.isPending)) {
    return <MessageDialog title={title} message={t('itemForm.loading')} tone="info" onClose={onClose} />
  }
  if (workflow.isError || !workflow.data || (needsItem && (item.isError || !item.data))) {
    return <MessageDialog title={title} message={t('itemForm.loadFailed')} onClose={onClose} />
  }
  const data = item.data
  if (needsItem && data && data.status !== 'open') {
    return (
      <MessageDialog
        title={title}
        subtitle={data.reference}
        message={t('itemForm.locked.closed', { item: session.workspace.item_one })}
        onClose={onClose}
      />
    )
  }
  if (request.mode === 'keyDate' && data) {
    const keyField = itemFields(workflow.data.fields).find((f) => f.key_date)
    if (!keyField) return <MessageDialog title={title} message={t('itemForm.keyDate.none')} onClose={onClose} />
    return (
      <KeyDateDialog
        session={session}
        item={data}
        keyDateName={keyField.label}
        onClose={onClose}
        onSaved={(message) => {
          void client.invalidateQueries({ queryKey: ['ws', workspaceId] })
          onDone(message)
        }}
        onRefused={() => void client.invalidateQueries({ queryKey: ['ws', workspaceId] })}
      />
    )
  }
  return <ItemForm session={session} workflow={workflow.data} item={needsItem ? data : undefined} onClose={onClose} onDone={onDone} />
}

export function ItemFormLauncherProvider({ children }: { children: ReactNode }) {
  // The shell only renders signed in; read the context directly so the provider never throws.
  const session = useContext(SessionContext)
  const [request, setRequest] = useState<Request | null>(null)
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null)
  const count = useRef(0)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  const value = useMemo<ItemFormLauncher>(
    () => ({
      openItemForm: (next) => {
        count.current += 1
        setRequest({ value: next, n: count.current })
      },
    }),
    [],
  )

  const close = useCallback(() => setRequest(null), [])
  const done = useCallback((text: string) => {
    setRequest(null)
    count.current += 1
    setToast({ text, n: count.current })
  }, [])

  return (
    <ItemFormLauncherContext.Provider value={value}>
      {children}
      {session && request ? (
        <ItemFormHost key={request.n} session={session} request={request.value} onClose={close} onDone={done} />
      ) : null}
      <div aria-live="polite" aria-atomic="true" className="pointer-events-none fixed bottom-6 right-6 z-[70] max-w-sm">
        {toast ? (
          <p
            key={toast.n}
            role="status"
            className="rounded-lg border border-slate-200 bg-slate-900 px-4 py-3 text-sm text-white shadow-lg"
          >
            {toast.text}
          </p>
        ) : null}
      </div>
    </ItemFormLauncherContext.Provider>
  )
}

export function useItemFormLauncher(): ItemFormLauncher {
  return useContext(ItemFormLauncherContext)
}
