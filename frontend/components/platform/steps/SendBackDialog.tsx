'use client'

/**
 * Send back to the previous owner (inventory §6.4). The step goes back to the
 * first step in its `after_keys` (the instance's own definition), or, when it
 * names none, the step before it in workflow order. The API checks that the
 * target is an earlier, finished step this one depends on.
 */
import { useMemo } from 'react'
import { stageGroups } from '@/components/platform/item/parts'
import { FormDialog } from '@/components/platform/forms/FormDialog'
import type { ItemDetail, ItemStep } from '@/lib/platform/api/endpoints/items'
import { MAX_REASON, sendBack } from '@/lib/platform/api/endpoints/steps'
import type { FormValues, SectionSpec } from '@/lib/platform/forms/types'
import { t } from '@/lib/platform/messages'
import { departmentLabel, MessageDialog, Notice, ownerLabel, type StepDialogContext } from './shared'

/** The step this one is sent back to, or null when there is no earlier step. */
export function sendBackTarget(item: ItemDetail, step: ItemStep): ItemStep | null {
  const byKey = new Map(item.steps.map((s) => [s.step_key, s]))
  const first = step.after_keys.length > 0 ? byKey.get(step.after_keys[0]) : undefined
  if (first) return first
  const ordered = stageGroups(item.steps).flatMap((g) => g.steps)
  const index = ordered.findIndex((s) => s.instance_id === step.instance_id)
  return index > 0 ? ordered[index - 1] : null
}

const SECTIONS: () => SectionSpec[] = () => [
  {
    id: 'sendBack',
    title: '',
    fields: [
      {
        name: 'reason',
        label: t('steps.sendBack.reason'),
        type: 'textarea',
        required: true,
        maxLength: MAX_REASON,
        placeholder: t('steps.sendBack.placeholder'),
        missingMessage: t('steps.sendBack.reasonMissing'),
      },
    ],
  },
]

export function SendBackDialog({ ctx }: { ctx: StepDialogContext }) {
  const { session, item, step } = ctx
  const previous = useMemo(() => sendBackTarget(item, step), [item, step])
  const sections = useMemo(SECTIONS, [])

  if (!previous) {
    return <MessageDialog title={ctx.title} subtitle={ctx.subtitle} message={t('steps.sendBack.none')} onClose={ctx.close} />
  }
  const to = previous

  async function submit(v: FormValues) {
    try {
      await sendBack(step.instance_id, { to_step_key: to.step_key, reason: (v.reason ?? '').trim() })
      ctx.succeed(t('steps.sendBack.done', { ref: item.reference, step: to.step_name }))
    } catch (e) {
      // A refused target (`to_step_key`) is listed in the error summary.
      ctx.fail(e)
    }
  }

  return (
    <FormDialog
      title={ctx.title}
      subtitle={ctx.subtitle}
      mode="create"
      sections={sections}
      initial={{}}
      ctaLabel={t('steps.sendBack.cta')}
      intro={
        <Notice tone="warn">
          {t('steps.sendBack.warn', {
            ref: item.reference,
            step: to.step_name,
            owner: ownerLabel(session, to),
            department: departmentLabel(session, to.department_id),
          })}
        </Notice>
      }
      onSubmit={submit}
      onClose={ctx.close}
    />
  )
}
