'use client'

/**
 * The item's Workflow tab: its steps grouped by stage, each with its badges,
 * department, owner and role, target, waiting and rework notes, status and
 * actions (as on My work for a step in progress; "Reopen" for a finished one,
 * for the department head or an administrator). Beside it, progress by
 * department.
 */
import { safeDate, WorkCard } from '@/components/platform/work/WorkTable'
import { StepStatusBadge } from '@/components/platform/work/StepStatusBadge'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import type { ItemDetail, ItemStep } from '@/lib/platform/api/endpoints/items'
import { daysBetween, todayIn } from '@/lib/platform/api/endpoints/work'
import { t } from '@/lib/platform/messages'
import type { Session } from '@/lib/platform/session/useSession'
import {
  ACTIVE,
  countDone,
  departmentName,
  departmentProgress,
  FINISHED,
  roleName,
  stageGroups,
  StepActionButtons,
  stepNumbers,
} from './parts'

const FLAG_COLOUR = '#6B7280'
const CRITICAL_COLOUR = '#DC2626'
const DONE_COLOUR = '#10B981'

const LIST = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' })

/** The status of a step: the shared step badge while it is in progress, a word otherwise. */
export function ItemStepStatus({ step, session, today }: { step: ItemStep; session: Session; today: string }) {
  if (ACTIVE.has(step.status)) {
    const row = {
      status: step.status === 'waiting_external' ? 'waiting' : step.rework_by ? 'rework' : 'open',
      overdue_days: step.overdue_days,
      target_date: step.target_date,
      level: step.escalation_level,
      waiting_party_label: step.waiting_party_label,
    } as const
    return <StepStatusBadge row={row} today={today} optionByKey={session.optionByKey} />
  }
  if (step.status === 'done') return <OptionBadge list={undefined} label={t('item.workflow.status.done')} fallbackColour={DONE_COLOUR} />
  if (step.status === 'skipped') return <OptionBadge list={undefined} label={t('item.workflow.status.skipped')} fallbackColour={FLAG_COLOUR} />
  return <OptionBadge list={undefined} label={t('item.workflow.status.pending')} fallbackColour={FLAG_COLOUR} />
}

/** The step's waiting and rework notes. */
export function stepNotes(step: ItemStep, session: Session, today: string): string[] {
  const notes: string[] = []
  if (step.status === 'waiting_external') {
    const party = step.waiting_party_label ?? t('item.workflow.waitingParty')
    const waited = step.waiting_since ? Math.max(0, daysBetween(step.waiting_since, today) ?? 0) : 0
    const days = t('item.details.calendarDays', { count: waited })
    notes.push(
      step.waiting_expected_on
        ? t('item.workflow.waiting', { party, date: safeDate(step.waiting_expected_on, session.format), days })
        : t('item.workflow.waitingNoDate', { party, days }),
    )
  }
  if (step.rework_by) {
    notes.push(
      step.rework_reason
        ? t('item.workflow.rework', { name: step.rework_by, reason: step.rework_reason })
        : t('item.workflow.reworkNoReason', { name: step.rework_by }),
    )
  }
  return notes
}

/** "Customs · Omar, Customs clerk · target 18 Dec 2026". */
export function stepLine(step: ItemStep, session: Session): string {
  const vars = {
    department: departmentName(session, step.department_id),
    owner: step.owner_name ?? t('item.workflow.nobody'),
    role: roleName(session, step.owner_role_id),
  }
  return step.target_date
    ? t('item.workflow.line', { ...vars, date: safeDate(step.target_date, session.format) })
    : t('item.workflow.lineNoTarget', vars)
}

export function StepBadges({ step }: { step: ItemStep }) {
  return (
    <>
      {step.critical ? <OptionBadge list={undefined} label={t('item.workflow.critical')} fallbackColour={CRITICAL_COLOUR} /> : null}
      {step.optional ? <OptionBadge list={undefined} label={t('item.workflow.optional')} fallbackColour={FLAG_COLOUR} /> : null}
      {step.automatic ? <OptionBadge list={undefined} label={t('item.workflow.automatic')} fallbackColour={FLAG_COLOUR} /> : null}
    </>
  )
}

function StepRow({
  item,
  step,
  number,
  after,
  session,
  today,
}: {
  item: ItemDetail
  step: ItemStep
  number: string
  after: string | null
  session: Session
  today: string
}) {
  const notes = stepNotes(step, session, today)
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 py-3 last:border-b-0">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-500">{number}</span>
          <span className="font-medium text-slate-900">{step.step_name}</span>
          <StepBadges step={step} />
        </div>
        <p className="text-xs text-slate-600">{stepLine(step, session)}</p>
        {after ? <p className="text-xs text-slate-600">{after}</p> : null}
        {notes.map((note) => (
          <p key={note} className="text-xs text-slate-800">
            {note}
          </p>
        ))}
      </div>
      <div className="flex flex-col items-end gap-2">
        <ItemStepStatus step={step} session={session} today={today} />
        <StepActionButtons session={session} item={item} step={step} />
      </div>
    </li>
  )
}

export function WorkflowTab({ item, session }: { item: ItemDetail; session: Session }) {
  const today = todayIn(session.organisation.time_zone)
  const groups = stageGroups(item.steps)
  const numbers = stepNumbers(item.steps)
  const done = countDone(item.steps)
  const open = item.steps.filter((s) => ACTIVE.has(s.status)).length
  const pending = item.steps.filter((s) => !ACTIVE.has(s.status) && !FINISHED.has(s.status)).length
  const departments = departmentProgress(item.steps)

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <WorkCard id="item-workflow" title={t('item.workflow.title')} sub={t('item.workflow.sub', { count: item.steps.length })}>
          <dl aria-label={t('item.workflow.legend')} className="mb-4 flex flex-wrap gap-x-6 gap-y-1 px-3 text-sm">
            <div className="flex gap-1">
              <dt className="text-slate-600">{t('item.progress.completed')}</dt>
              <dd className="font-semibold">{done}</dd>
            </div>
            <div className="flex gap-1">
              <dt className="text-slate-600">{t('item.progress.open')}</dt>
              <dd className="font-semibold">{open}</dd>
            </div>
            <div className="flex gap-1">
              <dt className="text-slate-600">{t('item.progress.pending')}</dt>
              <dd className="font-semibold">{pending}</dd>
            </div>
          </dl>
          <div className="space-y-5 px-3 pb-2">
            {groups.map((group) => {
              const headingId = `item-stage-${group.key}`
              return (
                <section key={group.key} aria-labelledby={headingId}>
                  <h3 id={headingId} className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                    {group.name}
                  </h3>
                  <ul>
                    {group.steps.map((step) => {
                      const before = step.after_keys.map((k) => numbers.get(k)).filter((n): n is string => !!n)
                      return (
                        <StepRow
                          key={step.instance_id}
                          item={item}
                          step={step}
                          number={numbers.get(step.step_key) ?? ''}
                          after={before.length ? t('item.workflow.after', { steps: LIST.format(before) }) : null}
                          session={session}
                          today={today}
                        />
                      )
                    })}
                  </ul>
                </section>
              )
            })}
          </div>
        </WorkCard>
      </div>
      <div>
        <WorkCard id="item-departments" title={t('item.workflow.byDepartment')}>
          <ul className="space-y-3 px-3 pb-2">
            {departments.map((d) => {
              const name = departmentName(session, d.id)
              return (
                <li key={d.id} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{name}</span>
                    <span className="text-slate-600">{t('item.workflow.deptCount', { done: d.done, total: d.total })}</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={t('item.workflow.deptBar', { department: name, done: d.done, total: d.total })}
                    aria-valuemin={0}
                    aria-valuemax={d.total}
                    aria-valuenow={d.done}
                    className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--brand,#0066FF)]"
                      style={{ width: d.total ? `${Math.round((d.done / d.total) * 100)}%` : '0%' }}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </WorkCard>
      </div>
    </div>
  )
}
