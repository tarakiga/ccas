'use client'

/** Reopen a completed step (inventory §6.4): a warning and the reason for reopening. */
import { useMemo } from 'react'
import { FormDialog } from '@/components/platform/forms/FormDialog'
import { MAX_REASON, reopenStep } from '@/lib/platform/api/endpoints/steps'
import type { FormValues, SectionSpec } from '@/lib/platform/forms/types'
import { t } from '@/lib/platform/messages'
import { Notice, type StepDialogContext } from './shared'

export function ReopenDialog({ ctx }: { ctx: StepDialogContext }) {
  const { step } = ctx
  const sections = useMemo<SectionSpec[]>(
    () => [
      {
        id: 'reopen',
        title: '',
        fields: [
          {
            name: 'reason',
            label: t('steps.reopen.reason'),
            type: 'textarea',
            required: true,
            maxLength: MAX_REASON,
            placeholder: t('steps.reopen.placeholder'),
          },
        ],
      },
    ],
    [],
  )

  async function submit(v: FormValues) {
    try {
      await reopenStep(step.instance_id, { reason: (v.reason ?? '').trim() })
      ctx.succeed(t('steps.reopen.done', { step: step.step_name }))
    } catch (e) {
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
      ctaLabel={t('steps.reopen.cta')}
      intro={<Notice tone="warn">{t('steps.reopen.warn')}</Notice>}
      onSubmit={submit}
      onClose={ctx.close}
    />
  )
}
