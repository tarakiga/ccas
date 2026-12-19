'use client'

/**
 * The item's Overview tab: a details card (its fields in form order, the key
 * date, "Finish by" when there is a deadline, the open steps and their
 * owners), a progress card, one note per open step and the last four
 * activity entries.
 */
import { Fragment, type ReactNode } from 'react'
import { capitalise, safeDate, WorkCard } from '@/components/platform/work/WorkTable'
import type { AuditEntry, ItemDetail, ItemStep, WorkflowField } from '@/lib/platform/api/endpoints/items'
import { daysBetween, todayIn } from '@/lib/platform/api/endpoints/work'
import { lower } from '@/lib/platform/forms/validate'
import { t } from '@/lib/platform/messages'
import type { Session } from '@/lib/platform/session/useSession'
import { ACTIVE, countDone, departmentName, FINISHED, valueText } from './parts'

/** Entries shown under "Recent activity". */
export const RECENT_ENTRIES = 4

function finishBy(item: ItemDetail, keyField: WorkflowField | undefined, session: Session): string | null {
  if (!item.deadline) return null
  const date = safeDate(item.deadline, session.format)
  const after = item.key_date ? daysBetween(item.key_date, item.deadline) : null
  const left = daysBetween(todayIn(session.organisation.time_zone), item.deadline)
  if (after === null || left === null || !keyField) return date
  const vars = { date, after: t('item.details.calendarDays', { count: after }), keyDate: lower(keyField.label) }
  return left >= 0
    ? t('item.details.finishByLeft', { ...vars, count: left })
    : t('item.details.finishByPast', { ...vars, count: -left })
}

/** "Clear customs is with Omar (Customs). It is 2 days overdue." */
export function openStepNote(step: ItemStep, session: Session): string {
  const department = departmentName(session, step.department_id)
  const withText = step.owner_name
    ? t('item.alert.with', { step: step.step_name, owner: step.owner_name, department })
    : t('item.alert.withNobody', { step: step.step_name, department })
  let detail: string | null = null
  if (step.status === 'waiting_external') {
    const party = step.waiting_party_label ?? t('item.workflow.waitingParty')
    detail = step.waiting_expected_on
      ? t('item.alert.waiting', { party, date: safeDate(step.waiting_expected_on, session.format) })
      : t('item.alert.waitingNoDate', { party })
  } else if (step.overdue_days > 0) {
    detail = t('item.alert.overdue', { count: step.overdue_days })
  } else if (step.target_date) {
    detail = t('item.alert.due', { date: safeDate(step.target_date, session.format) })
  }
  return detail ? t('item.alert.text', { with: withText, detail }) : withText
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line, index) => (
        <span key={`${index}-${line}`} className="block">
          {line}
        </span>
      ))}
    </>
  )
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-slate-200 px-3 py-2">
      <dt className="text-xs text-slate-600">{label}</dt>
      <dd className="text-lg font-semibold text-slate-900">{value}</dd>
    </div>
  )
}

export interface OverviewTabProps {
  item: ItemDetail
  session: Session
  /** The item's own fields, in form order. */
  fields: WorkflowField[]
  /** The item's activity, newest first; undefined while it loads. */
  activity: AuditEntry[] | undefined
}

export function OverviewTab({ item, session, fields, activity }: OverviewTabProps) {
  const workspace = session.workspaces.find((w) => w.id === item.workspace_id) ?? session.workspace
  const itemOne = workspace.item_one
  const keyField = fields.find((f) => f.key_date)
  const plain = fields.filter((f) => !f.key_date)
  const active = item.steps.filter((s) => ACTIVE.has(s.status))
  const owners = Array.from(new Set(active.map((s) => s.owner_name).filter((n): n is string => n !== null)))
  const finish = finishBy(item, keyField, session)

  const rows: { term: string; value: ReactNode }[] = [
    { term: t('item.details.reference'), value: item.reference },
    ...plain.map((f) => ({
      term: f.label,
      value: valueText(f, item.values[f.key], session) ?? <span className="text-slate-500">{t('item.value.empty')}</span>,
    })),
  ]
  if (keyField) {
    rows.push({
      term: keyField.label,
      value: item.key_date ? safeDate(item.key_date, session.format) : t('item.keyDate.notSet'),
    })
  }
  if (finish) rows.push({ term: t('item.details.finishBy'), value: finish })
  rows.push({
    term: active.length > 1 ? t('item.details.openSteps', { count: active.length }) : t('item.details.openStep'),
    value: active.length ? <Lines lines={active.map((s) => s.step_name)} /> : t('item.details.none'),
  })
  rows.push({
    term: owners.length > 1 ? t('item.details.owners') : t('item.details.owner'),
    value: owners.length ? <Lines lines={owners} /> : t('item.details.nobody'),
  })

  const total = item.steps.length
  const done = countDone(item.steps)
  const overdue = active.filter((s) => s.overdue_days > 0).length
  const pending = item.steps.filter((s) => !ACTIVE.has(s.status) && !FINISHED.has(s.status)).length
  const recent = (activity ?? []).slice(0, RECENT_ENTRIES)

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <WorkCard id="item-details" title={t('item.details.title', { item: capitalise(itemOne) })}>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-3 pb-2 sm:grid-cols-[minmax(8rem,auto)_1fr]">
            {rows.map((row, index) => (
              <Fragment key={`${index}-${row.term}`}>
                <dt className="text-sm text-slate-600">{row.term}</dt>
                <dd className="break-words text-sm font-medium text-slate-900">{row.value}</dd>
              </Fragment>
            ))}
          </dl>
        </WorkCard>
      </div>

      <div className="space-y-6">
        <WorkCard id="item-progress" title={t('item.progress.title')}>
          <div className="space-y-3 px-3 pb-2">
            <p className="text-sm font-medium text-slate-900">{t('item.progress.count', { done, total })}</p>
            <div
              role="progressbar"
              aria-label={t('item.progress.bar', { done, total })}
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
              className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
            >
              <div
                className="h-full rounded-full bg-[var(--brand,#0066FF)]"
                style={{ width: total ? `${Math.round((done / total) * 100)}%` : '0%' }}
              />
            </div>
            <dl className="grid grid-cols-2 gap-2">
              <Tile label={t('item.progress.completed')} value={done} />
              <Tile label={t('item.progress.open')} value={active.length} />
              <Tile label={t('item.progress.overdue')} value={overdue} />
              <Tile label={t('item.progress.pending')} value={pending} />
            </dl>
          </div>
        </WorkCard>

        <div className="space-y-3">
          {item.deadline ? (
            <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
              {t('item.progress.deadline', { item: itemOne.toLowerCase(), date: safeDate(item.deadline, session.format) })}
            </p>
          ) : null}
          {active.length > 1 ? (
            <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
              {t('item.progress.several', { count: active.length })}
            </p>
          ) : null}
          {active.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
              {t('item.progress.none', { item: itemOne.toLowerCase() })}
            </p>
          ) : (
            active.map((s) => (
              <p
                key={s.instance_id}
                className={
                  s.overdue_days > 0
                    ? 'rounded-xl border border-l-4 border-amber-300 border-l-amber-500 bg-amber-50 p-4 text-sm text-slate-900'
                    : 'rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800'
                }
              >
                {openStepNote(s, session)}
              </p>
            ))
          )}
        </div>

        <WorkCard id="item-recent" title={t('item.recent.title')}>
          {recent.length === 0 ? (
            <p className="px-3 pb-2 text-sm text-slate-600">{t('item.recent.none', { item: itemOne.toLowerCase() })}</p>
          ) : (
            <ul className="space-y-3 px-3 pb-2">
              {recent.map((e) => (
                <li key={e.id} className="text-sm">
                  <span className="block text-slate-900">{t('item.recent.line', { who: e.actor_label, what: e.action })}</span>
                  <span className="block text-xs text-slate-500">{safeDate(e.at, session.format)}</span>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      </div>
    </div>
  )
}
