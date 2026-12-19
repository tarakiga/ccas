import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/insights/reports',
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import type { Metrics as MetricsData } from '@/lib/platform/api/endpoints/insights'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { periodRange, todayIn } from './period'
import { csvCell, Reports, summaryCsv } from './Reports'

function makeMetrics(summary: Partial<MetricsData['summary']> = {}): MetricsData {
  return {
    on_time: {
      by_step: 82, by_item: 64, steps_on_time: 41, steps_measured: 50, items_measured: 12,
      automatic_steps: 2, skipped: 3, goal_percent: 90,
    },
    deadline: null,
    key_date_changes: { by_department: [], total: 0, unlocked: 0, items_at_limit: 0 },
    waiting: { by_reason: [], open_waiting_steps: 0, waiting_days_total: 0, passed_cap: 0 },
    rework: { sent_back_or_reopened: 0, reassigned: 0, on_behalf: 0, backdated: 0 },
    weekly: Array.from({ length: 8 }, (_, i) => ({
      week_start: `2026-11-${String(2 + i * 3).padStart(2, '0')}`,
      avg_cycle_days: i === 0 ? 14.2 : 12,
      on_time_by_step: 80,
    })),
    status_counts: { in_progress: 1, at_risk: 0, delayed: 0, completed: 4 },
    avg_delay_by_department: [],
    summary: { completed_items: 4, avg_cycle_days: 12.1, est_cost_of_delay: null, late_days: 6, cost_per_day_late: null, ...summary },
  }
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={makeSession()}>
        <Reports />
      </SessionWrapper>
    </QueryClientProvider>,
  )
}

beforeEach(() => apiFetch.mockReset())

it('asks for the last 30 days and shows the four stat cards', async () => {
  apiFetch.mockResolvedValue(makeMetrics())
  renderPage()
  const stats = await screen.findByLabelText('Period summary')
  const range = periodRange('last30Days', todayIn('UTC'))
  expect(apiFetch).toHaveBeenCalledWith('/workspaces/w1/metrics', { query: { ...range, branch_id: null } })
  expect(within(stats).getByText('12.1 days')).toBeInTheDocument()
  expect(within(stats).getByText('Down from 14.2 days in the week of 2 Nov 2026.')).toBeInTheDocument()
  // No cost per day late: an honest empty state, never zero.
  expect(within(stats).getByText('Not set')).toBeInTheDocument()
  expect(within(stats).getByText('Set a cost per day late in Admin.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Export as CSV' })).toBeEnabled()
})

it('csv holds the visible summary with the cost when one is set', () => {
  const session = makeSession()
  const csv = summaryCsv(
    makeMetrics({ est_cost_of_delay: 1500, cost_per_day_late: 250 }),
    session,
    'last30Days',
    { from: '2026-11-20', to: '2026-12-19' },
  )
  const lines = csv.trim().split('\r\n')
  expect(lines[0]).toBe('"Measure","Value"')
  expect(lines).toContain('"Period","Last 30 days"')
  expect(lines).toContain('"From","2026-11-20"')
  expect(lines).toContain('"Branch","All branches"')
  expect(lines).toContain('"Average cycle time","12.1 days"')
  expect(lines).toContain('"Estimated cost of delay","1,500.00"')
})

it('export waits while a new period loads, so old numbers never get new labels', async () => {
  // The first period answers; the next one stays pending.
  apiFetch.mockResolvedValueOnce(makeMetrics()).mockImplementation(() => new Promise(() => undefined))
  const createObjectURL = jest.fn(() => 'blob:x')
  Object.assign(URL, { createObjectURL, revokeObjectURL: jest.fn() })
  renderPage()
  const button = await screen.findByRole('button', { name: 'Export as CSV' })
  await screen.findByLabelText('Period summary')
  expect(button).toBeEnabled()

  const user = userEvent.setup()
  await user.selectOptions(screen.getByLabelText('Period'), 'thisYear')
  // The old period's numbers stay on screen, but cannot be exported under the new period.
  expect(screen.getByLabelText('Period summary')).toBeInTheDocument()
  expect(button).toBeDisabled()
  await user.click(button)
  expect(createObjectURL).not.toHaveBeenCalled()
})

it('the exported file starts with a UTF-8 byte order mark, so Excel reads non-Latin names', async () => {
  apiFetch.mockResolvedValue(makeMetrics())
  const blobs: Blob[] = []
  const createObjectURL = jest.fn((blob: Blob) => {
    blobs.push(blob)
    return 'blob:x'
  })
  Object.assign(URL, { createObjectURL, revokeObjectURL: jest.fn() })
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  renderPage()
  await screen.findByLabelText('Period summary')
  await userEvent.click(screen.getByRole('button', { name: 'Export as CSV' }))
  expect(blobs).toHaveLength(1)
  const buffer = await new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.readAsArrayBuffer(blobs[0])
  })
  const bytes = new Uint8Array(buffer)
  expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
  click.mockRestore()
})

describe('csvCell', () => {
  it('neutralises text that would run as a formula', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`)
    expect(csvCell('@cmd')).toBe(`"'@cmd"`)
    expect(csvCell('+1')).toBe(`"'+1"`)
    expect(csvCell('-2+3')).toBe(`"'-2+3"`)
    expect(csvCell('\tTab')).toBe(`"'\tTab"`)
    expect(csvCell('\rReturn')).toBe(`"'\rReturn"`)
  })

  it('quotes every text cell, so a ; or tab split cannot start a formula cell', () => {
    expect(csvCell('North;=1+1')).toBe('"North;=1+1"')
    expect(csvCell('North\t=1+1')).toBe('"North\t=1+1"')
    expect(csvCell('Completed')).toBe('"Completed"')
    expect(csvCell(12)).toBe('12')
  })

  it('still quotes commas and quotes, after neutralising', () => {
    expect(csvCell('Muscat, "North"')).toBe('"Muscat, ""North"""')
    expect(csvCell('=A1,B1')).toBe(`"'=A1,B1"`)
  })

  it('changes nothing in a plain label but the quotes, and leaves numbers bare', () => {
    expect(csvCell('Average cycle time')).toBe('"Average cycle time"')
    expect(csvCell(-4)).toBe('-4')
    expect(csvCell(6)).toBe('6')
  })

  it('neutralises an organisation-configured branch name in the export', () => {
    const session = makeSession({
      session: {
        branchId: 'bx',
        branches: [{ id: 'bx', name: '=HYPERLINK("x")', city: null, kind: 'office', archived_at: null }],
      },
    })
    const lines = summaryCsv(makeMetrics(), session, 'last7Days', { from: '2026-12-13', to: '2026-12-19' }).split('\r\n')
    expect(lines).toContain(`"Branch","'=HYPERLINK(""x"")"`)
    expect(lines).toContain('"Late days",6')
  })
})
