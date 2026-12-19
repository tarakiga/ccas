/**
 * Labels and colours for system option lists in the shell. A list is found by
 * its `key`; its values are read in position order. When the organisation has
 * no such list (or no value at that position), the catalogue's template
 * default is used.
 */
import type { ItemRow } from '@/lib/platform/api/endpoints/items'
import type { OptionList } from '@/lib/platform/api/types'
import { t } from '@/lib/platform/messages'

export interface OptionLabel {
  label: string
  colour: string | null
}

type Lookup = (key: string) => OptionList | undefined

function valueAt(optionByKey: Lookup, key: string, index: number) {
  const list = optionByKey(key)
  if (!list) return undefined
  return [...list.values].sort((a, b) => a.position - b.position)[index]
}

const ESCALATION_DEFAULT_COLOURS = ['#6B7280', '#F59E0B', '#F97316', '#DC2626']

/**
 * The label for a step's `escalation_level`. The backend ladder runs from 0
 * (not escalated) through 1 due, 2 late, 3 with department head, to 4 with
 * management; the `escalation_level` list holds those four names at positions
 * 0 to 3. Level 0 reads as due.
 */
export function escalationLabel(optionByKey: Lookup, level: number): OptionLabel {
  const index = Math.max(0, Math.min(3, level - 1))
  const value = valueAt(optionByKey, 'escalation_level', index)
  return value
    ? { label: value.label, colour: value.colour }
    : { label: t(`shell.escalation.${index}`), colour: ESCALATION_DEFAULT_COLOURS[index] }
}

// Positions in the `item_status` list (template order): in progress, at risk,
// delayed, completed, cancelled.
const STATUS_INDEX = { open: 0, atRisk: 1, delayed: 2, done: 3, cancelled: 4 } as const
const STATUS_DEFAULT_COLOURS = ['#3B82F6', '#F59E0B', '#EF4444', '#10B981', '#6B7280']
export type StatusKey = keyof typeof STATUS_INDEX

/**
 * Which `item_status` entry an item shows. The API works out `display_status`
 * with the same rule as the list's `due` filter; no status is derived here
 * from risk or days late. A closed item reads as completed or cancelled.
 */
function statusKey(row: Pick<ItemRow, 'status' | 'display_status'>): StatusKey {
  switch (row.display_status) {
    case 'overdue':
      return 'delayed'
    case 'at_risk':
      return 'atRisk'
    case 'closed':
      return row.status === 'cancelled' ? 'cancelled' : 'done'
    default:
      return 'open'
  }
}

/** The label and colour of one item status, from the `item_status` list. */
export function statusOption(optionByKey: Lookup, key: StatusKey): OptionLabel {
  const index = STATUS_INDEX[key]
  const value = valueAt(optionByKey, 'item_status', index)
  return value
    ? { label: value.label, colour: value.colour }
    : { label: t(`shell.status.${key}`), colour: STATUS_DEFAULT_COLOURS[index] }
}

// Positions in the `risk_level` list (template order).
const RISK_INDEX = { low: 0, medium: 1, high: 2, critical: 3 } as const
const RISK_DEFAULT_COLOURS = ['#10B981', '#F59E0B', '#F97316', '#DC2626']

/** The label and colour of an item's risk, from the `risk_level` list. */
export function riskLabel(optionByKey: Lookup, risk: ItemRow['risk']): OptionLabel {
  const index = RISK_INDEX[risk] ?? 0
  const value = valueAt(optionByKey, 'risk_level', index)
  return value
    ? { label: value.label, colour: value.colour }
    : { label: t(`shell.risk.${index}`), colour: RISK_DEFAULT_COLOURS[index] }
}

/** The item's status badge, from the `item_status` list. */
export function itemStatusLabel(optionByKey: Lookup, row: Pick<ItemRow, 'status' | 'display_status'>): OptionLabel {
  const key = statusKey(row)
  const index = STATUS_INDEX[key]
  const value = valueAt(optionByKey, 'item_status', index)
  return value
    ? { label: value.label, colour: value.colour }
    : { label: t(`shell.status.${key}`), colour: STATUS_DEFAULT_COLOURS[index] }
}
