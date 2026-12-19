import { render, screen, within } from '@testing-library/react'
import { BarList } from './BarList'
import { Donut } from './Donut'
import { LineChart } from './LineChart'

const weeks = ['1 Nov', '8 Nov', '15 Nov', '22 Nov', '29 Nov', '6 Dec', '13 Dec', '20 Dec']

it('LineChart renders eight points and sr table', () => {
  const values = [12, 11.5, null, 10, 9.5, 9, 8.5, 8]
  const { container } = render(
    <LineChart
      title="Average cycle time"
      description="Days from creation to the last step."
      categoryHeader="Week"
      valueHeader="Days"
      noValue="No data"
      formatValue={(n) => `${n} d`}
      points={weeks.map((label, i) => ({ label, value: values[i] }))}
      reference={{ label: 'Goal 10 d', value: 10 }}
    />,
  )
  // One marker for every week that has a value; the empty week leaves a gap, not a zero.
  expect(container.querySelectorAll('[data-point]')).toHaveLength(7)
  expect(container.querySelectorAll('[data-week]')).toHaveLength(8)
  const svg = screen.getByRole('img', { name: 'Average cycle time' })
  expect(svg).toHaveAccessibleDescription('Days from creation to the last step.')

  const table = container.querySelector('table.sr-only') as HTMLTableElement
  expect(table).not.toBeNull()
  const rows = within(table).getAllByRole('row')
  expect(rows).toHaveLength(9) // header + eight weeks
  expect(within(table).getByRole('row', { name: '15 Nov No data' })).toBeInTheDocument()
  expect(within(table).getByRole('row', { name: '20 Dec 8 d' })).toBeInTheDocument()
  // The reference line is named with its value, on the chart and in the table caption.
  expect(within(svg as unknown as HTMLElement).getByText('Goal 10 d')).toBeInTheDocument()
  expect(within(table).getByText('Goal 10 d')).toBeInTheDocument()
})

it('Donut segments sum to total', () => {
  const segments = [
    { key: 'open', label: 'In progress', value: 12, colour: '#3B82F6' },
    { key: 'risk', label: 'At risk', value: 3, colour: '#F59E0B' },
    { key: 'late', label: 'Delayed', value: 5, colour: '#EF4444' },
    { key: 'zero', label: 'Cancelled', value: 0, colour: '#6B7280' },
    { key: 'done', label: 'Completed', value: 20, colour: '#10B981' },
  ]
  const { container } = render(
    <Donut
      title="Status distribution"
      description="Open items now, and items completed in the period."
      categoryHeader="Status"
      valueHeader="Count"
      totalLabel="Total"
      segments={segments}
    />,
  )
  const drawn = Array.from(container.querySelectorAll('[data-segment]'))
  // A part at zero draws nothing.
  expect(drawn).toHaveLength(4)
  const sum = drawn.reduce((acc, el) => acc + Number(el.getAttribute('data-value')), 0)
  expect(sum).toBe(40)
  const arcs = drawn.reduce((acc, el) => acc + Number(el.getAttribute('data-share')), 0)
  expect(arcs).toBeCloseTo(1, 6)
  const svg = screen.getByRole('img', { name: 'Status distribution' })
  expect(within(svg as unknown as HTMLElement).getByText('40')).toBeInTheDocument()
  // The legend names every part with its count, so colour is never the only signal.
  const legend = screen.getByRole('list', { name: 'Status distribution' })
  expect(within(legend).getByText('Delayed')).toBeInTheDocument()
  const table = container.querySelector('table.sr-only') as HTMLTableElement
  expect(within(table).getByRole('row', { name: 'Total 40' })).toBeInTheDocument()
})

it('BarList writes every value beside its bar and in an sr table', () => {
  const { container } = render(
    <BarList
      title="Waiting on external parties"
      description="Waiting days by reason."
      categoryHeader="Reason"
      valueHeader="Days"
      formatValue={(n) => `${n} days`}
      rows={[
        { key: 'a', label: 'Customer', value: 12 },
        { key: 'b', label: 'Supplier', value: 4 },
      ]}
    />,
  )
  expect(container.querySelectorAll('[data-bar]')).toHaveLength(2)
  const table = container.querySelector('table.sr-only') as HTMLTableElement
  expect(within(table).getByRole('row', { name: 'Customer 12 days' })).toBeInTheDocument()
})
