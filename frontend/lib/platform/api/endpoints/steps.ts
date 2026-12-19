/**
 * Step actions, `POST /steps/{instance_id}/...`, and the people a step can be
 * given to.
 *
 * Each request body is checked against a zod schema that mirrors the API's
 * request model (backend/app/platform/api/schemas.py: `CompleteIn`, `SkipIn`,
 * `WaitingIn`, `SendBackIn`, `ReassignIn`, `ReasonIn`) and the services'
 * limits (reasons and notes up to 1000 characters). The dialogs validate the
 * fields first; this is the last check before the request goes out.
 */
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { apiFetch } from '../client'
import type { ItemStep } from './items'

/** `audit_entry.reason` is String(1000); every reason and note is held to it. */
export const MAX_REASON = 1000

const id = z.string().min(1)
const reason = z.string().trim().min(1).max(MAX_REASON)
const note = z.string().trim().max(MAX_REASON)

export const completeBody = z.strictObject({
  lock_version: z.number().int(),
  values: z.record(z.string(), z.unknown()),
  done_on: z.iso.date().optional(),
  on_behalf_reason: reason.optional(),
  delay_reason_value_id: id.optional(),
  note: note.optional(),
})

export const skipBody = z.strictObject({
  lock_version: z.number().int(),
  reason,
  on_behalf_reason: reason.optional(),
})

export const waitingBody = z.discriminatedUnion('waiting', [
  z.strictObject({
    waiting: z.literal(true),
    party_value_id: id,
    expected_on: z.iso.date(),
    note: note.optional(),
  }),
  z.strictObject({ waiting: z.literal(false), note: note.optional() }),
])

export const sendBackBody = z.strictObject({ to_step_key: id, reason })
export const reassignBody = z.strictObject({ to_person_id: id, reason })
export const reopenBody = z.strictObject({ reason })

export type CompleteBody = z.infer<typeof completeBody>
export type SkipBody = z.infer<typeof skipBody>
export type WaitingBody = z.infer<typeof waitingBody>
export type SendBackBody = z.infer<typeof sendBackBody>
export type ReassignBody = z.infer<typeof reassignBody>
export type ReopenBody = z.infer<typeof reopenBody>

/** `OpenedOut`: the steps a completion (or skip) opened. Empty when none could start. */
export interface Opened {
  opened: ItemStep[]
}

const post = <T>(instanceId: string, action: string, body: unknown) =>
  apiFetch<T>(`/steps/${instanceId}/${action}`, { method: 'POST', body })

export const completeStep = (instanceId: string, body: CompleteBody) =>
  post<Opened>(instanceId, 'complete', completeBody.parse(body))

export const skipStep = (instanceId: string, body: SkipBody) => post<Opened>(instanceId, 'skip', skipBody.parse(body))

export const setWaiting = (instanceId: string, body: WaitingBody) =>
  post<ItemStep>(instanceId, 'waiting', waitingBody.parse(body))

/** Reopens the earlier step `to_step_key`; replies with that step. */
export const sendBack = (instanceId: string, body: SendBackBody) =>
  post<ItemStep>(instanceId, 'send-back', sendBackBody.parse(body))

export const reassignStep = (instanceId: string, body: ReassignBody) =>
  post<ItemStep>(instanceId, 'reassign', reassignBody.parse(body))

export const reopenStep = (instanceId: string, body: ReopenBody) =>
  post<ItemStep>(instanceId, 'reopen', reopenBody.parse(body))

/** `PersonOut`: one person in the organisation. */
export interface Person {
  id: string
  email: string
  full_name: string
  role_id: string
  branch_id: string | null
  status: string
  away_from: string | null
  away_until: string | null
  stand_in_person_id: string | null
  successor_person_id: string | null
}

export const peopleKey = ['people'] as const

/** Active people in the organisation (`GET /people`). */
export function usePeople(enabled = true) {
  return useQuery({
    queryKey: peopleKey,
    queryFn: () => apiFetch<Person[]>('/people'),
    enabled,
    staleTime: 60_000,
  })
}
