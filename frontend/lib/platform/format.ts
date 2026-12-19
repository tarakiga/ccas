/**
 * Organisation formats for dates, numbers, money and day counts, read from the
 * organisation settings and the workspace's on-time rule.
 */
import { format as formatWithPattern, parseISO } from 'date-fns'
import type { DayMode, Organisation, Workspace } from './api/types'
import { t } from './messages'

export const DATE_FORMATS = ['d MMM yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd'] as const
export const NUMBER_FORMATS = ['1,234.50', '1.234,50', '1 234,50'] as const
export const CURRENCY_DECIMALS = [0, 2, 3] as const

export type OrgFormat = {
  dateFormat: (typeof DATE_FORMATS)[number]
  numberFormat: (typeof NUMBER_FORMATS)[number]
  currency: string | null
  currencyDecimals: (typeof CURRENCY_DECIMALS)[number]
  timeZone: string
  dayMode: DayMode
}

function oneOf<T>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

export function orgFormat(org: Organisation, workspace?: Workspace): OrgFormat {
  const s = org.settings ?? {}
  const currency = typeof s.currency === 'string' && s.currency.trim() ? s.currency.trim() : null
  const mode = workspace?.on_time?.mode
  return {
    dateFormat: oneOf(DATE_FORMATS, s.date_format, 'd MMM yyyy'),
    numberFormat: oneOf(NUMBER_FORMATS, s.number_format, '1,234.50'),
    currency,
    currencyDecimals: oneOf(CURRENCY_DECIMALS, s.currency_decimals, 2),
    timeZone: org.time_zone || 'UTC',
    dayMode: mode === 'calendar' ? 'calendar' : 'working',
  }
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** The calendar day of `instant` in `timeZone`, as a local Date at midnight. */
function dayInZone(instant: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(instant)
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return new Date(part('year'), part('month') - 1, part('day'))
}

/** Date-only strings are shown as they are; timestamps as the day in the organisation's time zone. */
export function formatDate(value: string | Date, f: OrgFormat): string {
  const day =
    typeof value === 'string' && DATE_ONLY.test(value)
      ? parseISO(value)
      : dayInZone(typeof value === 'string' ? new Date(value) : value, f.timeZone)
  return formatWithPattern(day, f.dateFormat)
}

/** The 24-hour time of a timestamp in the organisation's time zone. Throws a RangeError for an invalid time. */
export function formatTime(value: string | Date, f: OrgFormat): string {
  const instant = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(instant.getTime())) throw new RangeError('Invalid time value')
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: f.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant)
}

const SEPARATORS: Record<OrgFormat['numberFormat'], { group: string; decimal: string }> = {
  '1,234.50': { group: ',', decimal: '.' },
  '1.234,50': { group: '.', decimal: ',' },
  '1 234,50': { group: ' ', decimal: ',' },
}

export function formatNumber(n: number, f: OrgFormat, decimals = 2): string {
  const plain = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: true,
  }).format(n)
  const { group, decimal } = SEPARATORS[f.numberFormat]
  return plain.replace(/[,.]/g, (c) => (c === ',' ? group : decimal))
}

/** `OMR 1,234.500` style; just the number when the organisation has no currency. */
export function formatMoney(n: number, f: OrgFormat): string {
  const amount = formatNumber(n, f, f.currencyDecimals)
  return f.currency ? `${f.currency} ${amount}` : amount
}

/** "2 working days" or "2 calendar days", by the workspace's on-time rule. */
export function dayWord(count: number, f: OrgFormat): string {
  return t(`days.${f.dayMode}`, { count })
}
