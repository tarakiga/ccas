import { escalationLabel } from '@/components/platform/shell/options'
import { OptionBadge } from '@/components/platform/ui/OptionBadge'
import { daysBetween, type WorkRow } from '@/lib/platform/api/endpoints/work'
import type { OptionList } from '@/lib/platform/api/types'
import { t } from '@/lib/platform/messages'

// Template defaults, used when no option list gives a colour. The words carry
// the meaning; the colours only repeat it.
const WAITING_COLOUR = '#3B82F6'
const REWORK_COLOUR = '#7C3AED'
const DUE_COLOUR = '#F59E0B'
const ON_TRACK_COLOUR = '#10B981'

export type StepState = 'waiting' | 'overdue' | 'rework' | 'dueTomorrow' | 'onTrack'

/** The one state a step's badge shows: waiting first, then overdue, rework, due tomorrow, on track. */
export function stepState(row: Pick<WorkRow, 'status' | 'overdue_days' | 'target_date'>, today: string): StepState {
  if (row.status === 'waiting') return 'waiting'
  if (row.overdue_days > 0) return 'overdue'
  if (row.status === 'rework') return 'rework'
  if (row.target_date && daysBetween(today, row.target_date) === 1) return 'dueTomorrow'
  return 'onTrack'
}

export interface StepStatusBadgeProps {
  row: Pick<WorkRow, 'status' | 'overdue_days' | 'target_date' | 'level' | 'waiting_party_label'>
  /** Today in the organisation's time zone (`YYYY-MM-DD`). */
  today: string
  optionByKey: (key: string) => OptionList | undefined
}

/**
 * "N days overdue" (coloured by escalation level), "Due tomorrow", "On track",
 * "Waiting on <party>" or "Rework". A step sent back that is also overdue shows
 * both the overdue and the rework badge.
 */
export function StepStatusBadge({ row, today, optionByKey }: StepStatusBadgeProps) {
  const state = stepState(row, today)
  const rework =
    state === 'overdue' && row.status === 'rework' ? (
      <OptionBadge list={undefined} label={t('work.status.rework')} fallbackColour={REWORK_COLOUR} />
    ) : null

  let badge
  switch (state) {
    case 'waiting': {
      const party = row.waiting_party_label
      badge = (
        <OptionBadge
          list={party ? optionByKey('waiting_on') : undefined}
          valueKey={party ?? undefined}
          label={party ? t('work.status.waiting', { party }) : t('work.status.waitingNoParty')}
          fallbackColour={WAITING_COLOUR}
        />
      )
      break
    }
    case 'overdue': {
      const level = escalationLabel(optionByKey, row.level)
      badge = (
        <OptionBadge
          list={undefined}
          label={t('work.status.overdue', { count: row.overdue_days })}
          fallbackColour={level.colour ?? undefined}
        />
      )
      break
    }
    case 'rework':
      badge = <OptionBadge list={undefined} label={t('work.status.rework')} fallbackColour={REWORK_COLOUR} />
      break
    case 'dueTomorrow':
      badge = <OptionBadge list={undefined} label={t('work.status.dueTomorrow')} fallbackColour={DUE_COLOUR} />
      break
    default:
      badge = <OptionBadge list={undefined} label={t('work.status.onTrack')} fallbackColour={ON_TRACK_COLOUR} />
  }

  return (
    <span className="flex flex-wrap gap-1">
      {badge}
      {rework}
    </span>
  )
}
