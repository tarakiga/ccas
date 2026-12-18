import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { Branch, OptionList } from '@/lib/platform/api/types'
import { makeBranch } from '@/lib/platform/session/testing'
import { BranchFilter } from './BranchFilter'
import { DataTable } from './DataTable'
import { Dialog } from './Dialog'
import { EmptyState } from './EmptyState'
import { OptionBadge, badgeColours } from './OptionBadge'
import { PageHeader } from './PageHeader'
import { SegmentedControl } from './SegmentedControl'
import { TabStrip } from './TabStrip'
import { TwoClickButton } from './TwoClickButton'

jest.mock('next/link', () => {
  return function Link({ href, children, ...rest }: { href: string; children: React.ReactNode }) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    )
  }
})

function DialogHarness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open it
      </button>
      <Dialog
        open={open}
        title="Edit details"
        subtitle="Nothing is saved until you choose Save."
        onClose={() => {
          onClose?.()
          setOpen(false)
        }}
        footer={<button type="button">Save</button>}
      >
        <label htmlFor="f">Name</label>
        <input id="f" />
      </Dialog>
    </>
  )
}

describe('Dialog', () => {
  it('Dialog closes on Escape and returns focus', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    render(<DialogHarness onClose={onClose} />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)

    const dialog = screen.getByRole('dialog', { name: 'Edit details' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription('Nothing is saved until you choose Save.')
    // In a portal on <body>, with the focus inside it and the page behind locked.
    expect(dialog.parentElement?.parentElement).toBe(document.body)
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    expect(document.body.style.overflow).toBe('hidden')

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
    expect(document.body.style.overflow).toBe('')
  })

  it('keeps Tab inside the dialog', async () => {
    const user = userEvent.setup()
    render(<DialogHarness />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    const dialog = screen.getByRole('dialog')
    for (let i = 0; i < 6; i++) {
      await user.tab()
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
    }
    await user.tab({ shift: true })
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
  })

  it('pins the header and footer and scrolls the body', async () => {
    const user = userEvent.setup()
    render(<DialogHarness />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    const body = screen.getByLabelText('Name').parentElement as HTMLElement
    expect(body.className).toMatch(/overflow-y-auto/)
    expect(body.className).toMatch(/min-h-0/)
  })

  it('closes on a backdrop click by default', () => {
    const onClose = jest.fn()
    render(
      <Dialog open title="Edit details" onClose={onClose}>
        <input aria-label="x" />
      </Dialog>,
    )
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps open on a backdrop click or Escape when dismissal is turned off', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    render(
      <Dialog open title="Edit details" onClose={onClose} dismissOnBackdrop={false} dismissOnEscape={false}>
        <input aria-label="x" />
      </Dialog>,
    )
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement)
    await user.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('SegmentedControl', () => {
  it('SegmentedControl marks selection with aria-pressed', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()
    render(
      <SegmentedControl
        label="Status"
        value="risk"
        onChange={onChange}
        options={[
          { value: 'open', label: 'All open', count: 12 },
          { value: 'risk', label: 'At risk', count: 3 },
        ]}
      />,
    )
    const group = screen.getByRole('group', { name: 'Status' })
    const selected = within(group).getByRole('button', { name: /At risk/ })
    const other = within(group).getByRole('button', { name: /All open/ })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    expect(other).toHaveAttribute('aria-pressed', 'false')
    // Selection is not shown by colour alone: the selected option has a tick.
    expect(selected.querySelector('[data-tick]')).not.toBeNull()
    expect(other.querySelector('[data-tick]')).toBeNull()
    expect(other).toHaveTextContent('12')

    await user.click(other)
    expect(onChange).toHaveBeenCalledWith('open')
  })
})

describe('OptionBadge', () => {
  const list: OptionList = {
    id: 'l1',
    name: 'Risk',
    system: true,
    template_code: 'starter',
    key: 'risk',
    values: [
      { id: 'v1', label: 'Low', position: 0, archived_at: null, colour: '#10B981' },
      { id: 'v2', label: 'High', position: 1, archived_at: null, colour: '#0066FF' },
    ],
  }

  it('OptionBadge uses option colour', () => {
    render(<OptionBadge list={list} valueKey="high" label="High" fallbackColour="#6B7280" />)
    const badge = screen.getByText('High')
    const expected = badgeColours('#0066FF')
    // A 12% tint behind, text 50% darker.
    expect(expected).toEqual({ background: '#E0EDFF', text: '#003380' })
    expect(badge).toHaveStyle({ backgroundColor: 'rgb(224, 237, 255)', color: 'rgb(0, 51, 128)' })
  })

  it('falls back when the list or the value has no colour', () => {
    render(<OptionBadge list={undefined} label="Delayed" fallbackColour="#EF4444" />)
    const { background, text } = badgeColours('#EF4444')
    expect(screen.getByText('Delayed')).toHaveStyle({ backgroundColor: hexToRgb(background), color: hexToRgb(text) })
  })

  it('matches a value by id as well as label', () => {
    render(<OptionBadge list={list} valueKey="v1" label="Low" />)
    expect(screen.getByText('Low')).toHaveStyle({ color: hexToRgb(badgeColours('#10B981').text) })
  })
})

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}

describe('DataTable', () => {
  type Row = { id: string; name: string }
  const rows: Row[] = Array.from({ length: 15 }, (_, i) => ({ id: `r${i}`, name: `Row ${i + 1}` }))
  const columns = [{ key: 'name', header: 'Name', render: (r: Row) => r.name }]

  it('DataTable shows all after Show all', async () => {
    const user = userEvent.setup()
    render(
      <DataTable
        caption="Steps"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        initialCount={12}
        emptyState={<p>No rows</p>}
      />,
    )
    const table = screen.getByRole('table', { name: 'Steps' })
    expect(within(table).getAllByRole('row')).toHaveLength(13) // header + 12
    expect(table.className).toMatch(/table-fixed/)
    expect(table.parentElement?.className ?? '').not.toMatch(/overflow-x/)

    await user.click(screen.getByRole('button', { name: 'Show all 15' }))
    expect(within(table).getAllByRole('row')).toHaveLength(16)

    await user.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(within(table).getAllByRole('row')).toHaveLength(13)
  })

  it('shows every row and no toggle without initialCount', () => {
    render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} emptyState={<p>No rows</p>} />)
    expect(screen.getAllByRole('row')).toHaveLength(16)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows the empty state when there are no rows', () => {
    render(<DataTable columns={columns} rows={[]} rowKey={(r: Row) => r.id} emptyState={<p>No rows</p>} />)
    expect(screen.getByText('No rows')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})

describe('BranchFilter', () => {
  const branches = (n: number): Branch[] =>
    Array.from({ length: n }, (_, i) => makeBranch({ id: `b${i}`, name: `Branch ${i + 1}` }))

  it('renders a segmented control for up to five branches', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()
    render(<BranchFilter branches={branches(5)} value={null} onChange={onChange} />)
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /All branches/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: /Branch 2/ }))
    expect(onChange).toHaveBeenCalledWith('b1')
  })

  it('BranchFilter renders a select past five branches', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()
    render(<BranchFilter branches={branches(6)} value={null} onChange={onChange} />)
    const select = screen.getByRole('combobox', { name: 'Branch' })
    expect(within(select).getByRole('option', { name: 'All 6 branches' })).toBeInTheDocument()
    expect(within(select).getAllByRole('option')).toHaveLength(7)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()

    await user.selectOptions(select, 'b3')
    expect(onChange).toHaveBeenLastCalledWith('b3')
    await user.selectOptions(select, '')
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
})

describe('TwoClickButton', () => {
  it('TwoClickButton needs a second click', async () => {
    const user = userEvent.setup()
    const onConfirm = jest.fn()
    render(<TwoClickButton label="Remove" confirmLabel="Select again to remove" onConfirm={onConfirm} />)
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onConfirm).not.toHaveBeenCalled()
    const armed = screen.getByRole('button', { name: 'Select again to remove' })
    await user.click(armed)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })

  it('Escape cancels the armed state', async () => {
    const user = userEvent.setup()
    const onConfirm = jest.fn()
    render(<TwoClickButton label="Remove" confirmLabel="Select again to remove" onConfirm={onConfirm} />)
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
  })
})

describe('PageHeader, TabStrip and EmptyState', () => {
  it('PageHeader shows a heading, description and actions', () => {
    render(<PageHeader title="Bottlenecks" description="Where work waits" actions={<button type="button">Export</button>} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Bottlenecks' })).toBeInTheDocument()
    expect(screen.getByText('Where work waits')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument()
  })

  it('TabStrip marks the active tab with aria-current, wraps and never scrolls', () => {
    render(
      <TabStrip
        label="Insights"
        active="metrics"
        tabs={[
          { id: 'bottlenecks', label: 'Bottlenecks', href: '/insights/bottlenecks' },
          { id: 'metrics', label: 'Metrics', href: '/insights/metrics' },
        ]}
      />,
    )
    const nav = screen.getByRole('navigation', { name: 'Insights' })
    expect(within(nav).getByRole('link', { name: 'Metrics' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: 'Bottlenecks' })).not.toHaveAttribute('aria-current')
    const list = nav.querySelector('ul') as HTMLElement
    expect(list.className).toMatch(/flex-wrap/)
    expect(list.className).not.toMatch(/overflow-x/)
  })

  it('EmptyState shows its title, body and action', () => {
    render(<EmptyState title="Nothing here" description="Try another filter" action={<button type="button">Clear</button>} />)
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
    expect(screen.getByText('Try another filter')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
  })
})
