'use client'

/**
 * Reassign step (inventory §6.4): who to give the step to (active people at
 * level 2 or above, the step's department first, as "Name · Role, Dept") and
 * a reason, with a note on how lateness follows who held the step. The API
 * checks that the person can own the step and answers a 422 on the field.
 */
import { useMemo } from 'react'
import { FormDialog } from '@/components/platform/forms/FormDialog'
import { MAX_REASON, reassignStep, usePeople, type Person } from '@/lib/platform/api/endpoints/steps'
import type { FieldOption, FormValues, SectionSpec } from '@/lib/platform/forms/types'
import { t } from '@/lib/platform/messages'
import type { Session } from '@/lib/platform/session/useSession'
import { departmentLabel, Notice, type StepDialogContext } from './shared'

/** Levels that may own and complete steps. */
const WORKING_LEVELS = new Set(['2', '3', 'admin'])

const OWNER_SOURCES = new Set(['role_at_branch', 'role_all_branches', 'alternate', 'department_head', 'unowned', 'automatic'])

/** The people a step may be given to: active, level 2 or above, not its owner; its department first, then by name. */
export function reassignOptions(session: Session, people: Person[], departmentId: string, ownerId: string | null): FieldOption[] {
  const roles = new Map(session.roles.map((r) => [r.id, r]))
  return people
    .filter((p) => p.status === 'active' && p.id !== ownerId && WORKING_LEVELS.has(roles.get(p.role_id)?.level ?? ''))
    .map((p) => {
      const role = roles.get(p.role_id)!
      return { person: p, role, same: role.department_id === departmentId }
    })
    .sort((a, b) => Number(b.same) - Number(a.same) || a.person.full_name.localeCompare(b.person.full_name))
    .map(({ person, role }) => ({
      value: person.id,
      label: t('steps.reassign.person', {
        name: person.full_name,
        role: role.name,
        department: departmentLabel(session, role.department_id),
      }),
    }))
}

export function ReassignDialog({ ctx }: { ctx: StepDialogContext }) {
  const { session, item, step } = ctx
  const people = usePeople()
  const department = departmentLabel(session, step.department_id)
  const options = useMemo(
    () => reassignOptions(session, people.data ?? [], step.department_id, step.owner_person_id),
    [session, people.data, step.department_id, step.owner_person_id],
  )

  const sections = useMemo<SectionSpec[]>(
    () => [
      {
        id: 'reassign',
        title: '',
        fields: [
          {
            name: 'to_person_id',
            label: t('steps.reassign.to'),
            type: 'select',
            required: true,
            options,
            hint: t('steps.reassign.hint', { department, ref: item.reference }),
            missingMessage: t('steps.reassign.toMissing'),
          },
          {
            name: 'reason',
            label: t('steps.reassign.reason'),
            type: 'textarea',
            required: true,
            maxLength: MAX_REASON,
            placeholder: t('steps.reassign.placeholder'),
          },
        ],
      },
    ],
    [options, department, item.reference],
  )

  async function submit(v: FormValues) {
    try {
      await reassignStep(step.instance_id, { to_person_id: v.to_person_id, reason: (v.reason ?? '').trim() })
    } catch (e) {
      ctx.fail(e)
    }
    const owner = (people.data ?? []).find((p) => p.id === v.to_person_id)?.full_name ?? ''
    ctx.succeed(t('steps.reassign.done', { step: step.step_name, owner }))
  }

  let now: string
  if (!step.owner_name) now = t('steps.reassign.nobody')
  else if (OWNER_SOURCES.has(step.owner_source))
    now = t('steps.reassign.now', { owner: step.owner_name, via: t(`work.ownerSource.${step.owner_source}`) })
  else now = t('steps.reassign.nowPlain', { owner: step.owner_name })

  const lateness =
    step.owner_name && step.overdue_days > 0
      ? t('steps.reassign.lateness', { owner: step.owner_name, count: step.overdue_days })
      : t('steps.reassign.latenessNone')

  return (
    <FormDialog
      title={ctx.title}
      subtitle={ctx.subtitle}
      mode="create"
      sections={sections}
      initial={{}}
      ctaLabel={t('steps.reassign.cta')}
      intro={
        <>
          <Notice tone="info">{now}</Notice>
          {people.isError ? <Notice tone="warn">{t('steps.reassign.peopleFailed')}</Notice> : null}
        </>
      }
      footNote={lateness}
      onSubmit={submit}
      onClose={ctx.close}
    />
  )
}
