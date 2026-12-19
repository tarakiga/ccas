import { dayWord, formatDate, formatMoney, formatNumber, formatTime, orgFormat, type OrgFormat } from './format'
import type { Organisation, Workspace } from './api/types'

const base: OrgFormat = {
  dateFormat: 'd MMM yyyy',
  numberFormat: '1,234.50',
  currency: null,
  currencyDecimals: 2,
  timeZone: 'Asia/Muscat',
  dayMode: 'working',
}

function org(settings: Record<string, unknown>): Organisation {
  return {
    id: 'o1',
    name: 'demo',
    display_name: 'Demo',
    subdomain: 'demo',
    tagline: null,
    logo_url: null,
    colours: {},
    time_zone: 'Asia/Muscat',
    working_week: [0, 1, 2, 3, 6],
    settings,
  }
}

test('dates in each format', () => {
  expect(formatDate('2026-12-06', base)).toBe('6 Dec 2026')
  expect(formatDate('2026-12-06', { ...base, dateFormat: 'dd/MM/yyyy' })).toBe('06/12/2026')
  expect(formatDate('2026-12-06', { ...base, dateFormat: 'MM/dd/yyyy' })).toBe('12/06/2026')
  expect(formatDate('2026-12-06', { ...base, dateFormat: 'yyyy-MM-dd' })).toBe('2026-12-06')
})

test('timestamps use the organisation time zone', () => {
  // 22:30 UTC on 5 Dec is 02:30 on 6 Dec in Muscat (UTC+4).
  expect(formatDate('2026-12-05T22:30:00Z', base)).toBe('6 Dec 2026')
  expect(formatDate(new Date('2026-12-05T22:30:00Z'), { ...base, timeZone: 'UTC' })).toBe('5 Dec 2026')
})

test('numbers in each format', () => {
  expect(formatNumber(1234.5, base)).toBe('1,234.50')
  expect(formatNumber(1234.5, { ...base, numberFormat: '1.234,50' })).toBe('1.234,50')
  expect(formatNumber(1234.5, { ...base, numberFormat: '1 234,50' })).toBe('1 234,50')
  expect(formatNumber(1234567, base, 0)).toBe('1,234,567')
  expect(formatNumber(-1234.5, base, 1)).toBe('-1,234.5')
})

test('money with currency and decimals', () => {
  expect(formatMoney(1234.5, { ...base, currency: 'OMR', currencyDecimals: 3 })).toBe('OMR 1,234.500')
  expect(formatMoney(1234.5, base)).toBe('1,234.50')
})

test('day words', () => {
  expect(dayWord(2, base)).toBe('2 working days')
  expect(dayWord(1, base)).toBe('1 working day')
  expect(dayWord(2, { ...base, dayMode: 'calendar' })).toBe('2 calendar days')
})

test('orgFormat reads organisation settings and the workspace day mode', () => {
  const workspace = { on_time: { mode: 'calendar' } } as Workspace
  expect(
    orgFormat(
      org({ date_format: 'dd/MM/yyyy', number_format: '1.234,50', currency: 'OMR', currency_decimals: 3 }),
      workspace,
    ),
  ).toEqual({
    dateFormat: 'dd/MM/yyyy',
    numberFormat: '1.234,50',
    currency: 'OMR',
    currencyDecimals: 3,
    timeZone: 'Asia/Muscat',
    dayMode: 'calendar',
  })
})

test('orgFormat defaults', () => {
  expect(orgFormat(org({}))).toEqual({
    dateFormat: 'd MMM yyyy',
    numberFormat: '1,234.50',
    currency: null,
    currencyDecimals: 2,
    timeZone: 'Asia/Muscat',
    dayMode: 'working',
  })
  expect(orgFormat(org({ date_format: 'nonsense', number_format: 7, currency_decimals: 5, currency: '' }))).toMatchObject({
    dateFormat: 'd MMM yyyy',
    numberFormat: '1,234.50',
    currency: null,
    currencyDecimals: 2,
  })
})

test('formatTime shows the 24-hour time in the organisation time zone', () => {
  const f = orgFormat({ ...org({}), time_zone: 'Asia/Muscat' })
  expect(formatTime('2026-12-18T09:05:00Z', f)).toBe('13:05')
  expect(formatTime('2026-12-18T21:30:00Z', { ...f, timeZone: 'UTC' })).toBe('21:30')
  expect(() => formatTime('not a time', f)).toThrow(RangeError)
})
