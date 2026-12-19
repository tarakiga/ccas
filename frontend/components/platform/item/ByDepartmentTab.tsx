'use client'

/**
 * The item's By department tab: pick a department, then see the steps it owns
 * on this item with what was captured at each (the step's own completion
 * fields), and the actions the person may take.
 */
import { useId, useState } from 'react'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import { safeDate, WorkCard } from '@/components/platform/work/WorkTable'
import type { ItemDetail, ItemStep, StepField } from '@/lib/platform/api/endpoints/items'
import { todayIn } from '@/lib/platform/api/endpoints/work'
import { t } from '@/lib/platform/messages'
import type { Session } from '@/lib/platform/session/useSession'
import { departmentName, departmentProgress, FINISHED, roleName, stageGroups, StepActionButtons, stepNumbers, valueText } from './parts'
import { ItemStepStatus, StepBadges } from './WorkflowTab'

const NEUTRAL = '#6B7280'
const FILE_TYPES = new Set(['file', 'document', 'attachment'])

/** What was captured for one step field: the value, "Attached", "Recorded" or "To be filled in". */
function capturedText(field: StepField, step: ItemStep, item: ItemDetail, session: Session): string {
  const value = step.values[field.key] ?? item.values[field.key]
  const empty = value === null || value === undefined || value === ''
  if (empty) return t('item.department.toFill')
  if (FILE_TYPES.has(field.type)) return t('item.department.attached')
  return valueText(field, value, session) ?? t('item.department.recorded')
}

function StepTile({ item, step, number, session, today }: { item: ItemDetail; step: ItemStep; number: string; session: Session; today: string }) {
  const vars = { owner: step.owner_name ?? t('item.workflow.nobody'), role: roleName(session, step.owner_role_id) }
  const line = step.target_date
    ? t('item.department.owner', { ...vars, date: safeDate(step.target_date, session.format) })
    : t('item.department.ownerNoTarget', vars)
  const fields = [...step.fields].sort((a, b) => a.position - b.position)
  return (
    <li className="space-y-2 rounded-lg border border-slate-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-500">{number}</span>
        <span className="font-medium text-slate-900">{step.step_name}</span>
        <StepBadges step={step} />
        <ItemStepStatus step={step} session={session} today={today} />
      </div>
      <p className="text-xs text-slate-600">{line}</p>
      {fields.length ? (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(8rem,auto)_1fr]">
          {fields.map((f) => (
            <div key={f.key} className="contents">
              <dt className="text-slate-600">{f.label}</dt>
              <dd className="break-words font-medium text-slate-900">{capturedText(f, step, item, session)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-slate-600">{t('item.department.onlyDate')}</p>
      )}
      <StepActionButtons session={session} item={item} step={step} />
    </li>
  )
}

export function ByDepartmentTab({ item, session }: { item: ItemDetail; session: Session }) {
  const selectId = useId()
  const departments = departmentProgress(item.steps)
  const [chosen, setChosen] = useState<string | null>(null)
  const workspace = session.workspaces.find((w) => w.id === item.workspace_id) ?? session.workspace
  const itemOne = workspace.item_one.toLowerCase()

  if (departments.length === 0) {
    return <p className="text-sm text-slate-600">{t('item.department.none', { item: itemOne })}</p>
  }
  const current = departments.find((d) => d.id === chosen) ?? departments[0]
  const name = departmentName(session, current.id)
  const numbers = stepNumbers(item.steps)
  const steps = stageGroups(item.steps)
    .flatMap((g) => g.steps)
    .filter((s) => s.department_id === current.id)
  const today = todayIn(session.organisation.time_zone)
  const done = steps.filter((s) => FINISHED.has(s.status)).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={selectId} className="text-sm font-medium text-slate-700">
          {t('item.department.label')}
        </label>
        <select
          id={selectId}
          value={current.id}
          onChange={(e) => setChosen(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[var(--brand,#0066FF)] focus:outline-none focus:ring-2 focus:ring-[var(--brand,#0066FF)]"
        >
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {t('item.department.option', { department: departmentName(session, d.id), done: d.done, total: d.total })}
            </option>
          ))}
        </select>
      </div>
      <WorkCard
        id="item-department"
        title={name}
        sub={t('item.department.sub', { department: name, item: itemOne })}
        badge={<OptionBadge list={undefined} label={t('item.department.done', { done, total: steps.length })} fallbackColour={NEUTRAL} />}
      >
        <ul className="space-y-3 px-3 pb-2">
          {steps.map((step) => (
            <StepTile
              key={step.instance_id}
              item={item}
              step={step}
              number={numbers.get(step.step_key) ?? ''}
              session={session}
              today={today}
            />
          ))}
        </ul>
      </WorkCard>
    </div>
  )
}
