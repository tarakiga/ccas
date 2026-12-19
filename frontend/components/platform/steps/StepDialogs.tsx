'use client'

/**
 * Opens the step dialogs (complete, skip, waiting, send back, reassign and
 * reopen) from anywhere in the shell, and resumes a waiting step without one.
 *
 * Callers offer the openers that `stepActions` allows. Each dialog loads the
 * item (`GET /items/{id}`, usually already cached), finds the step instance
 * and checks again with `stepActions` on that instance's own step definition:
 * an item that is no longer open, or a step the person may no longer act on,
 * shows a message instead of the form (ruling R7: level 1 only completes, or
 * skips, its own steps; auditors get nothing). The API stays the authority:
 * a 422 lands on its fields, a 409 shows the API's detail and a 403 says the
 * page was refreshed; both refetch the item and keep the dialog open.
 *
 * After a success the dialog closes, a toast says what happened (completing
 * names who the next step is with) and `['ws', workspaceId]` is invalidated,
 * which refreshes My work, the item page, the bell and the sidebar together.
 */
import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { itemStepActions, stepNumbers } from '@/components/platform/item/parts'
import { ApiError, apiFetch } from '@/lib/platform/api/client'
import { itemKey, useItem, type ItemDetail } from '@/lib/platform/api/endpoints/items'
import { setWaiting } from '@/lib/platform/api/endpoints/steps'
import { t } from '@/lib/platform/messages'
import type { StepActions } from '@/lib/platform/permissions'
import { SessionContext, type Session } from '@/lib/platform/session/context'
import { CompleteDialog, type CompleteMode } from './CompleteDialog'
import { ReassignDialog } from './ReassignDialog'
import { ReopenDialog } from './ReopenDialog'
import { SendBackDialog } from './SendBackDialog'
import { departmentLabel, MessageDialog, renameFieldErrors, type StepDialogContext } from './shared'
import { WaitingDialog } from './WaitingDialog'

/** The step instance a dialog acts on, with what the dialog shows about it. */
export interface StepDialogTarget {
  workspaceId: string
  itemId: string
  itemReference: string
  /** The item's branch. */
  branchId: string
  instanceId: string
  stepId: string
  stepKey: string
  stepName: string
  departmentName: string
  ownerName: string | null
  /** The instance's own step definition (its workflow version), not the published workflow's. */
  ownerRoleId: string
  alternateRoleId: string | null
  optional: boolean
  automatic: boolean
  kit: string | null
  /** The instance's lock version when the opener was drawn. The dialogs send the item's latest. */
  lockVersion: number
}

export interface StepDialogs {
  /** Complete the step. `onBehalf` when an administrator completes it for the owner (asks for a reason). */
  openComplete(target: StepDialogTarget, options: { onBehalf: boolean }): void
  /** Skip an optional step. */
  openSkip(target: StepDialogTarget): void
  /** `waiting: true` starts waiting on an external party; `false` resumes the step. */
  openWaiting(target: StepDialogTarget, options: { waiting: boolean }): void
  /** Send the step back to the previous owner. */
  openSendBack(target: StepDialogTarget): void
  /** Give the step to someone else. */
  openReassign(target: StepDialogTarget): void
  /** Reopen a finished step. */
  openReopen(target: StepDialogTarget): void
}

const noop: StepDialogs = {
  openComplete: () => undefined,
  openSkip: () => undefined,
  openWaiting: () => undefined,
  openSendBack: () => undefined,
  openReassign: () => undefined,
  openReopen: () => undefined,
}

export const StepDialogsContext = createContext<StepDialogs>(noop)

type Kind = 'complete' | 'waiting' | 'sendBack' | 'reassign' | 'reopen'

interface Request {
  kind: Kind
  target: StepDialogTarget
  /** For `complete`: which mode the dialog opens in. */
  mode?: CompleteMode
  /** Bumped on every open, so opening the same step again starts a fresh form. */
  n: number
}

/** A message shown in a dialog when an action could not start (resume has no dialog of its own). */
interface Failure {
  title: string
  subtitle: string
  message: string
}

const TITLES: Record<Kind, string> = {
  complete: 'steps.complete.title',
  waiting: 'steps.waiting.title',
  sendBack: 'steps.sendBack.title',
  reassign: 'steps.reassign.title',
  reopen: 'steps.reopen.title',
}

const TOAST_MS = 3600

/** Whether `actions` allow the dialog `kind` on a step with `status`. */
function allowed(kind: Kind, actions: StepActions, status: string, mode?: CompleteMode): boolean {
  switch (kind) {
    case 'complete':
      return mode === 'skip' ? actions.skip : actions.complete !== null
    case 'waiting':
      return actions.waiting && status === 'open'
    case 'sendBack':
      return actions.sendBack
    case 'reassign':
      return actions.reassign
    case 'reopen':
      return actions.reopen
  }
}

function subtitleFor(kind: Kind, item: ItemDetail, instanceId: string): string {
  const step = item.steps.find((s) => s.instance_id === instanceId)
  if (!step) return item.reference
  if (kind === 'reopen') return t('steps.subtitlePlain', { ref: item.reference, step: step.step_name })
  const number = stepNumbers(item.steps).get(step.step_key) ?? ''
  return t('steps.subtitle', { ref: item.reference, number, step: step.step_name })
}

function useActionHandlers(target: StepDialogTarget, onRefused: (message: string) => void) {
  const client = useQueryClient()
  const refresh = useCallback(
    () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['ws', target.workspaceId] }),
        client.invalidateQueries({ queryKey: ['item', target.itemId] }),
      ]),
    [client, target.workspaceId, target.itemId],
  )
  const fail = useCallback(
    (error: unknown, fieldMap?: (key: string) => string): never => {
      if (error instanceof ApiError && (error.status === 403 || error.status === 409)) {
        const shown = error.status === 403 ? t('steps.error.forbidden') : (error.detail ?? t('forms.summary.failed'))
        // Kept, so the message survives if the refreshed step replaces the form.
        onRefused(shown)
        void refresh()
        if (error.status === 403) throw new ApiError(403, { detail: shown })
        throw error
      }
      if (error instanceof ApiError && error.status === 422 && fieldMap) throw renameFieldErrors(error, fieldMap)
      throw error
    },
    [refresh, onRefused],
  )
  return { refresh, fail }
}

function StepDialogHost({
  session,
  request,
  onClose,
  onDone,
}: {
  session: Session
  request: Request
  onClose: () => void
  onDone: (message: string) => void
}) {
  const { kind, target } = request
  const item = useItem(target.workspaceId, target.itemId)
  const [refused, setRefused] = useState<string | null>(null)
  const { refresh, fail } = useActionHandlers(target, setRefused)
  const title = t(TITLES[kind])

  const succeed = useCallback(
    (message: string) => {
      onDone(message)
      void refresh()
    },
    [onDone, refresh],
  )

  if (item.isPending) return <MessageDialog title={title} message={t('steps.loading')} tone="info" onClose={onClose} />
  if (item.isError || !item.data) {
    return <MessageDialog title={title} message={t('steps.loadFailed')} onClose={onClose} />
  }
  const data = item.data
  const step = data.steps.find((s) => s.instance_id === target.instanceId)
  const subtitle = subtitleFor(kind, data, target.instanceId)
  if (!step) return <MessageDialog title={title} subtitle={subtitle} message={t('steps.loadFailed')} onClose={onClose} />
  if (data.status !== 'open') {
    return (
      <MessageDialog title={title} subtitle={subtitle} detail={refused} message={t('steps.locked.itemClosed')} onClose={onClose} />
    )
  }
  const actions = itemStepActions(session, data, step)
  if (!allowed(kind, actions, step.status, request.mode)) {
    const department = departmentLabel(session, step.department_id)
    const active = step.status === 'open' || step.status === 'waiting_external'
    const finished = step.status === 'done' || step.status === 'skipped'
    const message =
      kind === 'reassign' && active
        ? t('steps.reassign.locked', { department })
        : kind === 'reopen' && finished
          ? t('steps.reopen.locked', { department })
          : t('steps.locked.generic')
    return <MessageDialog title={title} subtitle={subtitle} detail={refused} message={message} onClose={onClose} />
  }

  const ctx: StepDialogContext = { session, item: data, step, actions, title, subtitle, close: onClose, succeed, fail }
  switch (kind) {
    case 'complete':
      return <CompleteDialog ctx={ctx} initialMode={request.mode ?? 'complete'} />
    case 'waiting':
      return <WaitingDialog ctx={ctx} />
    case 'sendBack':
      return <SendBackDialog ctx={ctx} />
    case 'reassign':
      return <ReassignDialog ctx={ctx} />
    case 'reopen':
      return <ReopenDialog ctx={ctx} />
  }
}

export function StepDialogsProvider({ children }: { children: ReactNode }) {
  // The shell only renders signed in; read the context directly so the provider never throws.
  const session = useContext(SessionContext)
  const client = useQueryClient()
  const [request, setRequest] = useState<Request | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null)
  const count = useRef(0)
  const resuming = useRef(false)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  const showToast = useCallback((text: string) => {
    count.current += 1
    setToast({ text, n: count.current })
  }, [])

  const open = useCallback((kind: Kind, target: StepDialogTarget, mode?: CompleteMode) => {
    count.current += 1
    setFailure(null)
    setRequest({ kind, target, mode, n: count.current })
  }, [])

  /** Resume a waiting step: no dialog, a toast on success, a message if it cannot be done. */
  const resume = useCallback(
    async (target: StepDialogTarget) => {
      if (!session || resuming.current) return
      resuming.current = true
      const refresh = () =>
        Promise.all([
          client.invalidateQueries({ queryKey: ['ws', target.workspaceId] }),
          client.invalidateQueries({ queryKey: ['item', target.itemId] }),
        ])
      const title = t('steps.waiting.resumeFailed')
      let subtitle = target.itemReference
      try {
        const item = await client.fetchQuery({
          queryKey: itemKey(target.workspaceId, target.itemId),
          queryFn: () => apiFetch<ItemDetail>(`/items/${target.itemId}`),
        })
        subtitle = subtitleFor('waiting', item, target.instanceId)
        const step = item.steps.find((s) => s.instance_id === target.instanceId)
        const actions = step && item.status === 'open' ? itemStepActions(session, item, step) : null
        if (!step || !actions || !actions.waiting || step.status !== 'waiting_external') {
          setFailure({
            title,
            subtitle,
            message: item.status === 'open' ? t('steps.locked.generic') : t('steps.locked.itemClosed'),
          })
          return
        }
        await setWaiting(step.instance_id, { waiting: false })
        showToast(t('steps.waiting.resumed', { step: step.step_name }))
        void refresh()
      } catch (e) {
        const message =
          e instanceof ApiError && e.status === 403
            ? t('steps.error.forbidden')
            : e instanceof ApiError && e.detail
              ? e.detail
              : t('forms.summary.failed')
        setFailure({ title, subtitle, message })
        void refresh()
      } finally {
        resuming.current = false
      }
    },
    [client, session, showToast],
  )

  const value = useMemo<StepDialogs>(
    () => ({
      openComplete: (target) => open('complete', target, 'complete'),
      openSkip: (target) => open('complete', target, 'skip'),
      openWaiting: (target, { waiting }) => {
        if (waiting) open('waiting', target)
        else void resume(target)
      },
      openSendBack: (target) => open('sendBack', target),
      openReassign: (target) => open('reassign', target),
      openReopen: (target) => open('reopen', target),
    }),
    [open, resume],
  )

  const close = useCallback(() => setRequest(null), [])
  const done = useCallback(
    (message: string) => {
      setRequest(null)
      showToast(message)
    },
    [showToast],
  )

  return (
    <StepDialogsContext.Provider value={value}>
      {children}
      {session && request ? (
        <StepDialogHost key={request.n} session={session} request={request} onClose={close} onDone={done} />
      ) : null}
      {failure ? (
        <MessageDialog
          title={failure.title}
          subtitle={failure.subtitle}
          message={failure.message}
          onClose={() => setFailure(null)}
        />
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
    </StepDialogsContext.Provider>
  )
}

export function useStepDialogs(): StepDialogs {
  return useContext(StepDialogsContext)
}
