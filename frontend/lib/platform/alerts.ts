/**
 * How an alert reads, shared by the Alerts tab and the notification bell so the
 * two always agree. The state comes from the alert's step: closed once the step
 * is neither open nor waiting; overdue when the API counts overdue days; else
 * waiting on an external party, or due today (a due alert on an open step).
 */
import type { AlertRow } from './api/endpoints/work'
import { t } from './messages'

export type AlertState = 'overdue' | 'due' | 'waiting' | 'closed'

type AlertFacts = Pick<AlertRow, 'step_status' | 'overdue_days'>

const ACTIVE_STEP = new Set(['open', 'waiting_external'])

export function alertState(a: AlertFacts): AlertState {
  if (!ACTIVE_STEP.has(a.step_status)) return 'closed'
  if (a.overdue_days > 0) return 'overdue'
  if (a.step_status === 'waiting_external') return 'waiting'
  return 'due'
}

/** The Alerts tab's line: "<step> is N days overdue", "is due today", "is waiting...", "is no longer open". */
export function alertText(a: AlertFacts & Pick<AlertRow, 'step_name'>): string {
  const step = a.step_name
  switch (alertState(a)) {
    case 'closed':
      return t('alerts.rowClosed', { step })
    case 'overdue':
      return t('alerts.row', { step, count: a.overdue_days })
    case 'waiting':
      return t('alerts.rowWaiting', { step })
    default:
      return t('alerts.rowDue', { step })
  }
}

/** The bell's sub line: the same cases, each followed by the owner or "no owner". */
export function alertSubText(a: AlertFacts & Pick<AlertRow, 'owner_name'>): string {
  const owner = a.owner_name
  const count = a.overdue_days
  switch (alertState(a)) {
    case 'closed':
      return owner ? t('shell.bell.closed', { owner }) : t('shell.bell.closedNoOwner')
    case 'overdue':
      return owner ? t('shell.bell.sub', { count, owner }) : t('shell.bell.subNoOwner', { count })
    case 'waiting':
      return owner ? t('shell.bell.waiting', { owner }) : t('shell.bell.waitingNoOwner')
    default:
      return owner ? t('shell.bell.due', { owner }) : t('shell.bell.dueNoOwner')
  }
}
