'use client'

/**
 * Waiting on an external party (inventory §6.4): who the step waits on (the
 * `waiting_on` list), when it is expected (today or later, three days ahead
 * by default) and a note. Resuming has no dialog (see StepDialogs).
 */
import { useMemo } from 'react'
import { FormDialog } from '@/components/platform/forms/FormDialog'
import { MAX_REASON, setWaiting, type WaitingBody } from '@/lib/platform/api/endpoints/steps'
import { todayIn } from '@/lib/platform/api/endpoints/work'
import type { FieldSpec, FormValues, SectionSpec } from '@/lib/platform/forms/types'
import { t } from '@/lib/platform/messages'
import { addDays, listOptions, Notice, type StepDialogContext } from './shared'

export const EXPECTED_DAYS = 3

export function WaitingDialog({ ctx }: { ctx: StepDialogContext }) {
  const { session, step } = ctx
  // The API checks dates against today in the organisation's time zone, not the browser's.
  const today = todayIn(session.format.timeZone)
  const options = useMemo(() => listOptions(session, 'waiting_on'), [session])

  const sections = useMemo<SectionSpec[]>(() => {
    const fields: FieldSpec[] = [
      {
        name: 'party_value_id',
        label: t('steps.waiting.party'),
        type: 'select',
        required: true,
        options,
        missingMessage: t('steps.waiting.partyMissing'),
      },
      {
        name: 'expected_on',
        label: t('steps.waiting.expected'),
        type: 'date',
        required: true,
        min: 'today',
        missingMessage: t('steps.waiting.expectedMissing'),
      },
      {
        name: 'note',
        label: t('steps.waiting.note'),
        type: 'textarea',
        maxLength: MAX_REASON,
        placeholder: t('steps.waiting.notePlaceholder'),
      },
    ]
    return [{ id: 'waiting', title: '', fields }]
  }, [options])

  async function submit(v: FormValues) {
    const body: WaitingBody = {
      waiting: true,
      party_value_id: v.party_value_id,
      expected_on: v.expected_on,
    }
    const note = (v.note ?? '').trim()
    if (note) body.note = note
    try {
      await setWaiting(step.instance_id, body)
      const party = options.find((o) => o.value === v.party_value_id)?.label ?? ''
      ctx.succeed(t('steps.waiting.done', { step: step.step_name, party }))
    } catch (e) {
      // The API checks the note as `reason` (manage.set_waiting uses _reason).
      ctx.fail(e, (key) => (key === 'reason' ? 'note' : key))
    }
  }

  return (
    <FormDialog
      title={ctx.title}
      subtitle={ctx.subtitle}
      mode="create"
      sections={sections}
      initial={{ expected_on: addDays(today, EXPECTED_DAYS) }}
      today={today}
      ctaLabel={t('steps.waiting.cta')}
      intro={<Notice tone="info">{t('steps.waiting.info')}</Notice>}
      onSubmit={submit}
      onClose={ctx.close}
    />
  )
}
