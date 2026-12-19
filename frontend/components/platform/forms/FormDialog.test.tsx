import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ApiError } from '@/lib/platform/api/client'
import type { FieldSpec, SectionSpec } from '@/lib/platform/forms/types'
import { FormDialog, type FormDialogProps } from './FormDialog'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))

const TODAY = '2026-12-19'

function optional(prefix: string, n: number): FieldSpec[] {
  return Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i}`, label: `${prefix} note ${i}`, type: 'text' }))
}

/** Three sections of six fields: too tall for one page, so they become steps. */
const THREE: SectionSpec[] = [
  {
    id: 'basics',
    title: 'Basics',
    fields: [{ name: 'ref', label: 'Reference', type: 'text', required: true }, ...optional('a', 5)],
  },
  {
    id: 'route',
    title: 'Route',
    fields: [
      {
        name: 'mode',
        label: 'Mode',
        type: 'select',
        required: true,
        options: [
          { value: 'opt-air', label: 'Air' },
          { value: 'opt-sea', label: 'Sea' },
        ],
      },
      ...optional('b', 5),
    ],
  },
  { id: 'dates', title: 'Dates', fields: [{ name: 'eta', label: 'ETA', type: 'date' }, ...optional('c', 5)] },
]

/** One short section: fits one column. */
const SHORT: SectionSpec[] = [
  {
    id: 'main',
    title: 'Details',
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true, hint: 'As on the contract.' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'qty', label: 'Quantity', type: 'number', required: true },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
  },
]

function renderForm(over: Partial<FormDialogProps> = {}) {
  const props: FormDialogProps = {
    title: 'New shipment',
    mode: 'create',
    sections: THREE,
    initial: {},
    ctaLabel: 'Create shipment',
    onSubmit: jest.fn().mockResolvedValue(undefined),
    onClose: jest.fn(),
    today: TODAY,
    ...over,
  }
  render(<FormDialog {...props} />)
  return props
}

function stepItem(name: RegExp) {
  const list = screen.getByRole('list', { name: 'Steps' })
  return within(list)
    .getAllByRole('listitem')
    .find((li) => name.test(li.textContent ?? '')) as HTMLElement
}

describe('FormDialog', () => {
  it('create stepper validates before next', async () => {
    const user = userEvent.setup()
    renderForm()

    expect(screen.getByRole('heading', { name: 'Basics' })).toBeInTheDocument()
    expect(stepItem(/Basics/)).toHaveAttribute('aria-current', 'step')
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next: Route' }))
    const ref = screen.getByLabelText(/^Reference/)
    expect(ref).toHaveAttribute('aria-invalid', 'true')
    expect(ref).toHaveAccessibleDescription('Enter the reference.')
    expect(ref).toHaveFocus()
    expect(screen.getByRole('heading', { name: 'Basics' })).toBeInTheDocument()
    expect(stepItem(/Basics/)).toHaveTextContent('Needs attention')

    await user.type(ref, 'SHP-1')
    await user.click(screen.getByRole('button', { name: 'Next: Route' }))
    expect(screen.getByRole('heading', { name: 'Route' })).toBeInTheDocument()
    expect(stepItem(/Basics/)).toHaveTextContent('Done')
    expect(stepItem(/Basics/)).not.toHaveTextContent('Needs attention')

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByLabelText(/^Reference/)).toHaveValue('SHP-1')
  })

  it('review step appears with three steps and Change returns to section', async () => {
    const user = userEvent.setup()
    const props = renderForm()

    await user.type(screen.getByLabelText(/^Reference/), 'SHP-1')
    await user.click(screen.getByRole('button', { name: 'Next: Route' }))
    await user.selectOptions(screen.getByLabelText(/^Mode/), 'opt-sea')
    await user.click(screen.getByRole('button', { name: 'Next: Dates' }))
    expect(screen.queryByRole('button', { name: 'Create shipment' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next: Review' }))

    expect(screen.getByRole('heading', { name: 'Review' })).toBeInTheDocument()
    expect(screen.getByText('SHP-1')).toBeInTheDocument()
    expect(screen.getByText('Sea')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Change Route' }))
    expect(screen.getByRole('heading', { name: 'Route' })).toBeInTheDocument()
    expect(screen.getByLabelText(/^Mode/)).toHaveValue('opt-sea')

    await user.click(screen.getByRole('button', { name: 'Next: Dates' }))
    await user.click(screen.getByRole('button', { name: 'Next: Review' }))
    await user.click(screen.getByRole('button', { name: 'Create shipment' }))
    expect(props.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ ref: 'SHP-1', mode: 'opt-sea' }))
  })

  it('edit mode shows tabs and no review', async () => {
    const user = userEvent.setup()
    renderForm({ mode: 'edit', ctaLabel: 'Save changes', initial: { ref: 'SHP-1', mode: 'opt-air' } })

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Basics', 'Route', 'Dates'])
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Steps' })).not.toBeInTheDocument()

    await user.click(tabs[2])
    expect(screen.getByRole('tabpanel', { name: 'Dates' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Next/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Review')).not.toBeInTheDocument()
  })

  it('server field errors show under fields and jump to step', async () => {
    const user = userEvent.setup()
    const onSubmit = jest
      .fn()
      .mockRejectedValue(new ApiError(422, { errors: { ref: 'That reference is already used', ghost: 'Unknown field' } }))
    renderForm({ mode: 'edit', ctaLabel: 'Save changes', initial: { ref: 'SHP-1', mode: 'opt-air' }, onSubmit })

    await user.click(screen.getByRole('tab', { name: 'Dates' }))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('tab', { name: /Basics/ })).toHaveAttribute('aria-selected', 'true')
    const ref = screen.getByLabelText(/^Reference/)
    expect(ref).toHaveAttribute('aria-invalid', 'true')
    expect(ref).toHaveAccessibleDescription('That reference is already used')
    expect(ref).toHaveFocus()

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('2 fields need attention.')
    expect(alert).toHaveTextContent('Nothing has been saved yet.')
    expect(alert).toHaveTextContent('ghost: Unknown field')
  })

  it('server field error stays when the field loses focus unchanged', async () => {
    const user = userEvent.setup()
    const onSubmit = jest
      .fn()
      .mockRejectedValue(new ApiError(422, { errors: { ref: 'That reference is already used' } }))
    renderForm({ mode: 'edit', ctaLabel: 'Save changes', initial: { ref: 'SHP-1', mode: 'opt-air' }, onSubmit })
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    const ref = screen.getByLabelText(/^Reference/)
    expect(ref).toHaveFocus()
    await user.tab()
    expect(ref).not.toHaveFocus()
    expect(ref).toHaveAttribute('aria-invalid', 'true')
    expect(ref).toHaveAccessibleDescription('That reference is already used')
    expect(screen.getByRole('tab', { name: /Basics/ })).toHaveTextContent('Needs attention')
    expect(screen.getByRole('alert')).toHaveTextContent('One field needs attention.')

    // Following the summary link and leaving again keeps it too.
    await user.click(screen.getByRole('link', { name: 'That reference is already used' }))
    expect(ref).toHaveFocus()
    await user.tab()
    expect(ref).toHaveAccessibleDescription('That reference is already used')
  })

  it('server field error clears once the value changes and passes', async () => {
    const user = userEvent.setup()
    const onSubmit = jest
      .fn()
      .mockRejectedValue(new ApiError(422, { errors: { ref: 'That reference is already used' } }))
    renderForm({ mode: 'edit', ctaLabel: 'Save changes', initial: { ref: 'SHP-1', mode: 'opt-air' }, onSubmit })
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    const ref = screen.getByLabelText(/^Reference/)
    await user.type(ref, '2')
    await user.tab()
    expect(ref).toHaveValue('SHP-12')
    expect(ref).not.toHaveAttribute('aria-invalid')
    expect(ref).toHaveAccessibleDescription('')
    expect(screen.getByRole('tab', { name: 'Basics' })).not.toHaveTextContent('Needs attention')
  })

  it('summary counts fields and focus moves to first error', async () => {
    const user = userEvent.setup()
    const props = renderForm({ sections: SHORT, ctaLabel: 'Save' })

    // One column: no stepper, no tabs.
    expect(screen.queryByRole('list', { name: 'Steps' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription('As on the contract.')
    expect(screen.getByLabelText(/^Email/)).toHaveAttribute('autocomplete', 'email')
    // Email and Notes are optional; Name and Quantity are required.
    expect(screen.getAllByText('(optional)')).toHaveLength(2)
    expect(screen.getByLabelText(/^Name/)).toHaveAttribute('aria-required', 'true')

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(props.onSubmit).not.toHaveBeenCalled()
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('2 fields need attention.')
    expect(alert).toHaveTextContent('Nothing has been saved yet.')
    expect(screen.getByLabelText(/^Name/)).toHaveFocus()
    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription('As on the contract. Enter the name.')

    await user.type(screen.getByLabelText(/^Name/), 'Acme')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('One field needs attention.')
    expect(screen.getByLabelText(/^Quantity/)).toHaveFocus()
  })

  it('submit button disabled while submitting', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => undefined
    const onSubmit = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    renderForm({ sections: SHORT, ctaLabel: 'Save', initial: { name: 'Acme', qty: '3' }, onSubmit })

    const save = screen.getByRole('button', { name: 'Save' })
    await user.click(save)
    expect(save).toBeDisabled()
    await user.click(save)
    fireEvent.submit(document.getElementById(save.getAttribute('form') as string) as HTMLFormElement)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Acme', email: '', qty: '3', notes: '' })

    await act(async () => finish())
    expect(save).not.toBeDisabled()
  })

  it('shows the required key and foot note in the footer', () => {
    renderForm({ sections: SHORT, footNote: 'You can change this later.' })
    expect(screen.getByText('Required')).toBeInTheDocument()
    expect(screen.getByText('You can change this later.')).toBeInTheDocument()
  })

  it('shows a catalogue message for a reply that is not a field error', async () => {
    const user = userEvent.setup()
    const onSubmit = jest.fn().mockRejectedValue(new ApiError(500, 'Internal Server Error'))
    renderForm({ sections: SHORT, ctaLabel: 'Save', initial: { name: 'Acme', qty: '3' }, onSubmit })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Something went wrong. Try again.')
    expect(alert).toHaveTextContent('Nothing has been saved yet.')
    expect(alert).not.toHaveTextContent('Request failed')
  })

  it('validates a touched field 300 ms after typing stops', async () => {
    jest.useFakeTimers()
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      renderForm({ sections: SHORT })
      const qty = screen.getByLabelText(/^Quantity/)
      await user.type(qty, '12a')
      await user.tab()
      expect(qty).toHaveAccessibleDescription('Enter a number.')

      await user.clear(qty)
      await user.type(qty, '12')
      expect(qty).toHaveAttribute('aria-invalid', 'true')
      act(() => {
        jest.advanceTimersByTime(300)
      })
      expect(qty).not.toHaveAttribute('aria-invalid')
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('FormDialog dismissal', () => {
  function backdrop() {
    return screen.getByRole('dialog').parentElement as HTMLElement
  }

  it('closes on Escape and backdrop while clean', async () => {
    const user = userEvent.setup()
    const props = renderForm({ sections: SHORT })
    await user.keyboard('{Escape}')
    expect(props.onClose).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(backdrop())
    expect(props.onClose).toHaveBeenCalledTimes(2)
  })

  it('ignores Escape and the backdrop once there is input', async () => {
    const user = userEvent.setup()
    const props = renderForm({ sections: SHORT })
    await user.type(screen.getByLabelText(/^Name/), 'Acme')
    await user.keyboard('{Escape}')
    fireEvent.mouseDown(backdrop())
    expect(props.onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Acme')

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('ignores Escape and the backdrop while submitting', async () => {
    const user = userEvent.setup()
    const onSubmit = jest.fn(() => new Promise<void>(() => undefined))
    const props = renderForm({ sections: SHORT, ctaLabel: 'Save', initial: { name: 'Acme', qty: '3' }, onSubmit })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.keyboard('{Escape}')
    fireEvent.mouseDown(backdrop())
    expect(props.onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  })

  it('the header close button does nothing while submitting, so a late refusal stays visible', async () => {
    const user = userEvent.setup()
    const onSubmit = jest.fn(() => new Promise<void>(() => undefined))
    const props = renderForm({ sections: SHORT, ctaLabel: 'Save', initial: { name: 'Acme', qty: '3' }, onSubmit })
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})

const ZONE: SectionSpec[] = [
  {
    id: 'zone',
    title: 'Zone',
    fields: [
      {
        name: 'zone',
        label: 'Time zone',
        type: 'select',
        required: true,
        options: [
          { value: 'utc', label: 'UTC' },
          { value: 'other', label: 'Other' },
        ],
      },
      { name: 'other', label: 'Other zone', type: 'text', required: true, showWhen: { field: 'zone', value: 'other' } },
      {
        name: 'colour',
        label: 'Colour',
        type: 'colour',
        required: true,
        options: [{ value: '#0F766E', label: 'Teal' }],
        hint: (v) => `Now ${v}`,
      },
    ],
  },
]

test('page presentation puts the form on the page with the title as heading', () => {
  renderForm({ sections: SHORT, presentation: 'page' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'New shipment' })).toBeInTheDocument()
  expect(screen.getByLabelText(/^Name/)).toBeInTheDocument()
})

test('a field shown on a condition is checked only while shown; colour swatches fill the hex field', async () => {
  const user = userEvent.setup()
  const onSubmit = jest.fn().mockResolvedValue(undefined)
  renderForm({ sections: ZONE, onSubmit, initial: { colour: '#0066FF' } })
  expect(screen.queryByLabelText(/^Other zone/)).not.toBeInTheDocument()
  expect(screen.getByText('Now #0066FF')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Teal' }))
  expect(screen.getByRole('button', { name: 'Teal' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByLabelText('Colour as a hex code')).toHaveValue('#0F766E')
  expect(screen.getByText('Now #0F766E')).toBeInTheDocument()

  await user.selectOptions(screen.getByLabelText(/^Time zone/), 'other')
  await user.click(screen.getByRole('button', { name: 'Create shipment' }))
  expect(await screen.findByText('Enter the other zone.', { selector: 'p[id$="-error"]' })).toBeInTheDocument()
  expect(onSubmit).not.toHaveBeenCalled()

  // Hiding the field takes its error away and lets the form save.
  await user.selectOptions(screen.getByLabelText(/^Time zone/), 'utc')
  expect(screen.queryByText('Enter the other zone.', { selector: 'p[id$="-error"]' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Create shipment' }))
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ zone: 'utc', colour: '#0F766E' }))
})
