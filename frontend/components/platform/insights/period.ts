/**
 * Report periods as `from` and `to` dates (inclusive, `YYYY-MM-DD`), counted
 * from today in the organisation's time zone.
 */

export const METRICS_PERIODS = ['last8Weeks', 'lastQuarter', 'thisYear'] as const
export const REPORT_PERIODS = ['last30Days', 'last7Days', 'thisMonth', 'thisQuarter', 'thisYear'] as const

export type PeriodKey = (typeof METRICS_PERIODS)[number] | (typeof REPORT_PERIODS)[number]

export interface PeriodRange {
  from: string
  to: string
}

/** Today in `timeZone`, as `YYYY-MM-DD`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function parse(day: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function addDays(day: string, n: number): string {
  const date = parse(day)
  date.setUTCDate(date.getUTCDate() + n)
  return iso(date)
}

function quarterStart(year: number, quarter: number): Date {
  return new Date(Date.UTC(year, quarter * 3, 1))
}

export function periodRange(period: PeriodKey, today: string): PeriodRange {
  const now = parse(today)
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth()
  const quarter = Math.floor(month / 3)
  switch (period) {
    case 'last8Weeks':
      return { from: addDays(today, -55), to: today }
    case 'last30Days':
      return { from: addDays(today, -29), to: today }
    case 'last7Days':
      return { from: addDays(today, -6), to: today }
    case 'thisMonth':
      return { from: iso(new Date(Date.UTC(year, month, 1))), to: today }
    case 'thisQuarter':
      return { from: iso(quarterStart(year, quarter)), to: today }
    case 'thisYear':
      return { from: `${year}-01-01`, to: today }
    case 'lastQuarter': {
      const start = quarter === 0 ? quarterStart(year - 1, 3) : quarterStart(year, quarter - 1)
      const end = new Date(quarterStart(year, quarter).getTime())
      end.setUTCDate(end.getUTCDate() - 1)
      return { from: iso(start), to: iso(end) }
    }
  }
}
