'use client'

/**
 * Complete step (inventory §6.4): the step's own completion fields, then the
 * date completed, the reason for a delay (only when the step is overdue), the
 * reason for completing on behalf (only then) and a note. An optional step
 * adds "Complete it" / "Skip with a reason"; skipping asks for a reason.
 *
 * The fields come from the step instance's own step definition (its workflow
 * version), so an item started on an older version is completed with that
 * version's fields. Document upload fields wait for Plan 2b; `lines` fields
 * have no input yet and are left out too.
 */
import { useMemo, useState } from 'react'
import { FormDialog } from '@/components/platform/forms/FormDialog'
import { SegmentedControl } from '@/components/platform/ui/SegmentedControl'
import type { ItemStep, StepField } from '@/lib/platform/api/endpoints/items'
import { completeStep, MAX_REASON, skipStep, usePeople, type CompleteBody, type Opened, type SkipBody } from '@/lib/platform/api/endpoints/steps'
import { todayIn } from '@/lib/platform/api/endpoints/work'
import { LONG_TEXT_MAX, NUMBER_MIN, TEXT_MAX } from '@/lib/platform/forms/limits'
import type { FieldSpec, FormValues, SectionSpec } from '@/lib/platform/forms/types'
import { t } from '@/lib/platform/messages'
import type { Session } from '@/lib/platform/session/useSession'
import {
  dateText,
  departmentLabel,
  listOptions,
  Notice,
  ownerLabel,
  roleLabel,
  type StepDialogContext,
} from './shared'

export type CompleteMode = 'complete' | 'skip'

const FINISHED = new Set(['done', 'skipped'])
const PREFIX = 'values.'

/** The form field name for a completion field's key. */
const valueName = (key: string) => `${PREFIX}${key}`

const CONFIRM_FIELDS = new Set(['done_on', 'delay_reason_value_id', 'on_behalf_reason', 'note'])

type PersonOption = { value: string; label: string }

/**
 * A completion field as a form field, or null when this dialog has no input for
 * its type. The limits are the item form's (the API checks the same ones).
 */
function fieldSpec(field: StepField, session: Session, people: PersonOption[]): FieldSpec | null {
  const base = { name: valueName(field.key), label: field.label, required: field.required ?? false }
  switch (field.type) {
    case 'text':
      return { ...base, type: 'text', maxLength: TEXT_MAX }
    case 'long_text':
      return { ...base, type: 'textarea', maxLength: LONG_TEXT_MAX }
    case 'number':
      return { ...base, type: 'number', min: NUMBER_MIN }
    case 'money':
      return { ...base, type: 'money', min: NUMBER_MIN }
    case 'date':
      return { ...base, type: 'date' }
    case 'option': {
      const list = session.optionLists.find((l) => l.id === field.option_list_id)
      const options = list
        ? [...list.values]
            .filter((v) => v.archived_at === null)
            .sort((a, b) => a.position - b.position)
            .map((v) => ({ value: v.id, label: v.label }))
        : []
      return { ...base, type: 'select', options }
    }
    case 'person':
      return { ...base, type: 'select', options: people }
    default:
      // `document` (Plan 2b) and `lines`.
      return null
  }
}

/** The toast after completing or skipping: who the next step is with, or that the item is finished. */
export function nextStepMessage(session: Session, ctx: Pick<StepDialogContext, 'item' | 'step'>, result: Opened, skipped: boolean): string {
  const opened = result.opened ?? []
  if (opened.length === 1) {
    return t('steps.toast.next', { step: opened[0].step_name, owner: ownerLabel(session, opened[0]) })
  }
  if (opened.length > 1) {
    return t('steps.toast.nextMore', { step: opened[0].step_name, count: opened.length - 1 })
  }
  const waiting = ctx.item.steps.filter(
    (s) => s.instance_id !== ctx.step.instance_id && !FINISHED.has(s.status) && !s.automatic,
  )
  if (waiting.length === 0) return t('steps.toast.finished', { ref: ctx.item.reference })
  return t(skipped ? 'steps.toast.skippedWaits' : 'steps.toast.waitsForOthers', { step: ctx.step.step_name })
}

function onBehalfText(session: Session, step: ItemStep): string {
  const vars = {
    owner: ownerLabel(session, step),
    role: roleLabel(session, step.owner_role_id),
    department: departmentLabel(session, step.department_id),
  }
  return step.alternate_role_id
    ? t('steps.complete.onBehalfAlternate', { ...vars, alternate: roleLabel(session, step.alternate_role_id) })
    : t('steps.complete.onBehalf', vars)
}

function onBehalfField(): FieldSpec {
  return {
    name: 'on_behalf_reason',
    label: t('steps.complete.onBehalfReason'),
    type: 'textarea',
    required: true,
    maxLength: MAX_REASON,
    placeholder: t('steps.complete.onBehalfPlaceholder'),
  }
}

export function CompleteDialog({ ctx, initialMode }: { ctx: StepDialogContext; initialMode: CompleteMode }) {
  const { session, step, actions } = ctx
  const canSkip = actions.skip && step.optional
  const [mode, setMode] = useState<CompleteMode>(initialMode === 'skip' && canSkip ? 'skip' : 'complete')
  const onBehalf = actions.complete === 'on_behalf'
  // Ruling R7: level 1 completes as of today, never backdated and never on behalf
  // (the API refuses any other date from level 1), so the date field is hidden.
  const showDate = session.level !== '1'
  const overdue = step.overdue_days > 0
  // The API checks dates against today in the organisation's time zone, not the browser's.
  const today = todayIn(session.format.timeZone)

  const needsPeople = step.fields.some((f) => f.type === 'person')
  const peopleQuery = usePeople(needsPeople && mode === 'complete')
  const people = useMemo<PersonOption[]>(
    () =>
      (peopleQuery.data ?? [])
        .filter((p) => p.status === 'active')
        .sort((a, b) => a.full_name.localeCompare(b.full_name))
        .map((p) => ({ value: p.id, label: p.full_name })),
    [peopleQuery.data],
  )

  const stepFields = useMemo(
    () =>
      [...step.fields]
        .sort((a, b) => a.position - b.position)
        .map((f) => fieldSpec(f, session, people))
        .filter((f): f is FieldSpec => f !== null),
    [step.fields, session, people],
  )

  const sections = useMemo<SectionSpec[]>(() => {
    if (mode === 'skip') {
      const fields: FieldSpec[] = [
        {
          name: 'reason',
          label: t('steps.skip.reason'),
          type: 'textarea',
          required: true,
          maxLength: MAX_REASON,
          placeholder: t('steps.skip.placeholder'),
        },
      ]
      if (onBehalf) fields.push(onBehalfField())
      return [{ id: 'skip', title: '', fields }]
    }
    const confirm: FieldSpec[] = []
    if (showDate) {
      confirm.push({
        name: 'done_on',
        label: t('steps.complete.doneOn'),
        type: 'date',
        required: true,
        max: 'today',
        hint: t('steps.complete.doneOnHint'),
      })
    }
    if (overdue) {
      confirm.push({
        name: 'delay_reason_value_id',
        label: t('steps.complete.delayReason'),
        type: 'select',
        options: listOptions(session, 'delay_reason'),
      })
    }
    if (onBehalf) confirm.push(onBehalfField())
    confirm.push({
      name: 'note',
      label: t('steps.complete.note'),
      type: 'textarea',
      maxLength: MAX_REASON,
      placeholder: t('steps.complete.notePlaceholder'),
    })
    const out: SectionSpec[] = []
    if (stepFields.length > 0) out.push({ id: 'fields', title: t('steps.complete.section.fields'), fields: stepFields })
    out.push({ id: 'confirm', title: stepFields.length > 0 ? t('steps.complete.section.confirm') : '', fields: confirm })
    return out
  }, [mode, onBehalf, showDate, overdue, session, stepFields])

  const fieldMap = (key: string) => {
    if (mode === 'skip') return key === 'note' ? 'reason' : key
    return CONFIRM_FIELDS.has(key) || !step.fields.some((f) => f.key === key) ? key : valueName(key)
  }

  async function submit(v: FormValues) {
    const trimmed = (name: string) => (v[name] ?? '').trim()
    try {
      if (mode === 'skip') {
        const body: SkipBody = { lock_version: step.lock_version, reason: trimmed('reason') }
        if (onBehalf) body.on_behalf_reason = trimmed('on_behalf_reason')
        const result = await skipStep(step.instance_id, body)
        ctx.succeed(nextStepMessage(session, ctx, result, true))
        return
      }
      const values: Record<string, unknown> = {}
      for (const f of stepFields) {
        const value = trimmed(f.name)
        if (value !== '') values[f.name.slice(PREFIX.length)] = value
      }
      const body: CompleteBody = { lock_version: step.lock_version, values }
      if (showDate) body.done_on = trimmed('done_on')
      if (overdue && trimmed('delay_reason_value_id')) body.delay_reason_value_id = trimmed('delay_reason_value_id')
      if (onBehalf) body.on_behalf_reason = trimmed('on_behalf_reason')
      if (trimmed('note')) body.note = trimmed('note')
      const result = await completeStep(step.instance_id, body)
      ctx.succeed(nextStepMessage(session, ctx, result, false))
    } catch (e) {
      ctx.fail(e, fieldMap)
    }
  }

  const intro = (
    <>
      {canSkip ? (
        <SegmentedControl<CompleteMode>
          label={t('steps.complete.modeLabel')}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'complete', label: t('steps.complete.modeComplete') },
            { value: 'skip', label: t('steps.complete.modeSkip') },
          ]}
        />
      ) : null}
      {mode === 'skip' ? <Notice tone="info">{t('steps.skip.info', { ref: ctx.item.reference })}</Notice> : null}
      {mode === 'complete' && overdue ? (
        <Notice tone="warn">
          {step.target_date
            ? t('steps.complete.overdue', { count: step.overdue_days, date: dateText(step.target_date, session) })
            : t('steps.complete.overdueNoDate', { count: step.overdue_days })}
        </Notice>
      ) : null}
      {onBehalf ? <Notice tone="warn">{onBehalfText(session, step)}</Notice> : null}
    </>
  )

  return (
    <FormDialog
      // A new form for each mode: the fields differ.
      key={mode}
      title={ctx.title}
      subtitle={ctx.subtitle}
      mode="create"
      sections={sections}
      initial={{ done_on: today }}
      today={today}
      ctaLabel={mode === 'skip' ? t('steps.skip.cta') : t('steps.complete.cta')}
      intro={intro}
      onSubmit={submit}
      onClose={ctx.close}
    />
  )
}
