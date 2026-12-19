import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
const push = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: jest.fn(), prefetch: jest.fn() }),
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({
  get ApiError() {
    return jest.requireActual('@/lib/platform/api/client').ApiError
  },
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}))

import { ApiError } from '@/lib/platform/api/client'
import type { StaffOrganisationSummary } from '@/lib/platform/api/endpoints/staff'
import { validateField } from '@/lib/platform/forms/validate'
import { createOrganisation } from '@/lib/platform/api/endpoints/staff'
import { NewOrganisationForm, normaliseSubdomain, subdomainField } from './NewOrganisationForm'
import { StaffOrganisations } from './StaffOrganisations'

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

function org(o: Partial<StaffOrganisationSummary> = {}): StaffOrganisationSummary {
  return {
    id: 'o1',
    name: 'Meridian Group',
    subdomain: 'meridian',
    status: 'active',
    people_count: 3,
    workspaces_count: 1,
    created_at: '2026-12-01T08:00:00Z',
    ...o,
  }
}

const TEMPLATES = [
  { code: 'starter', name: 'Starter', category: 'General', blurb: 'A simple workflow.', version: 2, versions: [1, 2] },
]

function staffApi(orgs: StaffOrganisationSummary[]) {
  return (path: string, opts?: { method?: string }) => {
    if (path === '/staff/organisations' && !opts?.method) return Promise.resolve(orgs)
    if (path === '/staff/templates') return Promise.resolve(TEMPLATES)
    return Promise.resolve(undefined)
  }
}

beforeEach(() => {
  apiFetch.mockReset()
  push.mockClear()
})

test('subdomain rules', async () => {
  const today = '2026-12-19'
  const f = subdomainField()
  expect(validateField(f, 'meridian', today)).toBeNull()
  expect(validateField(f, 'acme-2', today)).toBeNull()
  expect(validateField(f, '', today)).toBe('Enter the subdomain.')
  // Trimmed and lower-cased before the checks, as the API does.
  expect(validateField(f, ' Acme ', today)).toBeNull()
  expect(normaliseSubdomain(' Acme ')).toBe('acme')
  expect(validateField(f, 'ac me', today)).toBe('Use only lowercase letters, digits and hyphens.')
  expect(validateField(f, 'ac_me', today)).toBe('Use only lowercase letters, digits and hyphens.')
  expect(validateField(f, 'ab', today)).toBe('Use 3 to 32 characters.')
  expect(validateField(f, 'a'.repeat(31), today)).toBeNull()
  expect(validateField(f, 'a'.repeat(32), today)).toBeNull()
  expect(validateField(f, 'a'.repeat(33), today)).toBe('Use 3 to 32 characters.')
  // The API's reserved names (staff/service.RESERVED_SUBDOMAINS).
  for (const reserved of ['www', 'api', 'staff', 'admin', 'app', 'mail', 'Admin']) {
    expect(validateField(f, reserved, today)).toBe('That address is reserved. Choose another.')
  }
  expect(validateField(f, '-acme', today)).toBe('Start with a letter.')
  expect(validateField(f, '1acme', today)).toBe('Start with a letter.')
  expect(validateField(f, 'acme-', today)).toBe('Do not end with a hyphen.')

  // In the form: the error shows under the field after a pause, and the hint shows the address.
  const user = userEvent.setup()
  wrap(<NewOrganisationForm />)
  const input = screen.getByLabelText(/^Subdomain/)
  await user.type(input, 'acme-')
  await user.tab()
  expect(await screen.findByText('Do not end with a hyphen.')).toBeInTheDocument()
  expect(input).toHaveAttribute('aria-invalid', 'true')
  expect(input.getAttribute('aria-describedby')).toContain(screen.getByText('Do not end with a hyphen.').id)
  await user.type(input, 'x')
  await waitFor(() => expect(screen.queryByText('Do not end with a hyphen.')).not.toBeInTheDocument())
  expect(screen.getByText(/acme-x\.localhost/)).toBeInTheDocument()
})

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Organisation name/), 'Acme Trading')
  await user.type(screen.getByLabelText(/^Subdomain/), 'Acme')
  await user.selectOptions(screen.getByLabelText(/^Time zone/), 'Asia/Muscat')
  await user.selectOptions(screen.getByLabelText(/^Working week/), 'sun-thu')
  await user.click(screen.getByRole('button', { name: 'Teal' }))
  await user.type(screen.getByLabelText(/^Full name/), 'Layla Saleh')
  await user.type(screen.getByLabelText(/^Email/), 'layla@acme.test')
}

test('create posts the organisation and confirms the invitation', async () => {
  const user = userEvent.setup()
  apiFetch.mockResolvedValue({ id: 'o9' })
  wrap(<NewOrganisationForm />)
  expect(screen.getByRole('heading', { level: 1, name: 'New organisation' })).toBeInTheDocument()
  await fillForm(user)
  await user.click(screen.getByRole('button', { name: 'Create organisation' }))

  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith('/staff/organisations', {
      method: 'POST',
      body: {
        name: 'Acme Trading',
        subdomain: 'acme',
        time_zone: 'Asia/Muscat',
        working_week: [1, 2, 3, 4, 7],
        admin_name: 'Layla Saleh',
        admin_email: 'layla@acme.test',
        colours: { brand: '#0F766E' },
      },
    }),
  )
  expect(await screen.findByText('Organisation created. An invitation has gone to layla@acme.test.')).toBeInTheDocument()
})

test('other time zone takes a typed zone', async () => {
  const user = userEvent.setup()
  apiFetch.mockResolvedValue({ id: 'o9' })
  wrap(<NewOrganisationForm />)
  expect(screen.queryByLabelText(/^Other time zone/)).not.toBeInTheDocument()
  await fillForm(user)
  await user.selectOptions(screen.getByLabelText(/^Time zone/), 'other')
  const other = screen.getByLabelText(/^Other time zone/)
  await user.type(other, 'Not/AZone')
  await user.click(screen.getByRole('button', { name: 'Create organisation' }))
  expect(await screen.findByText('Enter a time zone name such as Africa/Cairo.', { selector: 'p[id$="-error"]' })).toBeInTheDocument()
  expect(apiFetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)

  await user.clear(other)
  await user.type(other, 'Africa/Cairo')
  await user.click(screen.getByRole('button', { name: 'Create organisation' }))
  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith(
      '/staff/organisations',
      expect.objectContaining({ body: expect.objectContaining({ time_zone: 'Africa/Cairo' }) }),
    ),
  )
})

test('server 409 shows under subdomain', async () => {
  const user = userEvent.setup()
  apiFetch.mockRejectedValue(new ApiError(409, { detail: 'This change conflicts with existing data' }))
  wrap(<NewOrganisationForm />)
  await fillForm(user)
  await user.click(screen.getByRole('button', { name: 'Create organisation' }))

  const message = await screen.findByText('That address is already taken. Choose another.', { selector: 'p[id$="-error"]' })
  const input = screen.getByLabelText(/^Subdomain/)
  expect(input).toHaveAttribute('aria-invalid', 'true')
  expect(input.getAttribute('aria-describedby')).toContain(message.id)
  expect(screen.getByText('Nothing has been saved yet.')).toBeInTheDocument()
})

test('server 422 errors land under their fields', async () => {
  const user = userEvent.setup()
  apiFetch.mockRejectedValue(new ApiError(422, { errors: { admin_email: 'Enter a valid email address' } }))
  wrap(<NewOrganisationForm />)
  await fillForm(user)
  await user.click(screen.getByRole('button', { name: 'Create organisation' }))
  const message = await screen.findByText('Enter a valid email address', { selector: 'p[id$="-error"]' })
  expect(screen.getByLabelText(/^Email/).getAttribute('aria-describedby')).toContain(message.id)
})

test('resend invitation per row', async () => {
  const user = userEvent.setup()
  apiFetch.mockImplementation(
    staffApi([org(), org({ id: 'o2', name: 'Harbour Freight', subdomain: 'harbour' }), org({ id: 'o3', name: 'Closed Co', subdomain: 'closed', status: 'suspended' })]),
  )
  wrap(<StaffOrganisations />)

  const table = await screen.findByRole('table', { name: 'Organisations' })
  expect(within(table).getByText('meridian')).toBeInTheDocument()
  expect(within(table).getByText('Harbour Freight')).toBeInTheDocument()
  // Only an active organisation can be invited again (the API's rule).
  expect(within(table).getAllByRole('button', { name: /^Resend invitation/ })).toHaveLength(2)

  await user.click(screen.getByRole('button', { name: 'Resend invitation to Harbour Freight' }))
  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith('/staff/organisations/o2/resend-invitation', { method: 'POST' }),
  )
  const row = screen.getByText('Harbour Freight').closest('tr') as HTMLElement
  expect(await within(row).findByText('Invitation sent.')).toBeInTheDocument()

  // A 409 reply is shown in place on that row.
  apiFetch.mockImplementation((path: string, opts?: { method?: string }) =>
    opts?.method === 'POST'
      ? Promise.reject(new ApiError(409, { detail: 'The first admin has already signed in' }))
      : staffApi([org()])(path, opts),
  )
  await user.click(screen.getByRole('button', { name: 'Resend invitation to Meridian Group' }))
  const first = screen.getByText('Meridian Group').closest('tr') as HTMLElement
  expect(await within(first).findByText('The first admin has already signed in')).toBeInTheDocument()

  // Templates are listed read-only.
  const templates = screen.getByRole('table', { name: 'Templates' })
  expect(within(templates).getByText('Starter')).toBeInTheDocument()
  expect(within(templates).queryByRole('button')).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'New organisation' })).toHaveAttribute('href', '/staff/organisations/new')
})

test('non staff sees refusal', async () => {
  apiFetch.mockRejectedValue(new ApiError(403, { detail: 'This is for platform staff only' }))
  wrap(<StaffOrganisations />)
  expect(await screen.findByText('This console is for platform staff.')).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'New organisation' })).not.toBeInTheDocument()
})

test('the new organisation form refuses a non staff user before any input', async () => {
  apiFetch.mockRejectedValue(new ApiError(403, { detail: 'This is for platform staff only' }))
  wrap(<NewOrganisationForm />)
  expect(await screen.findByText('This console is for platform staff.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Create organisation' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText(/^Subdomain/)).not.toBeInTheDocument()
})

test('a body the schema refuses becomes field errors, not a thrown ZodError', async () => {
  const bad = {
    name: 'Acme',
    subdomain: 'admin',
    time_zone: 'Asia/Muscat',
    working_week: [1, 1],
    admin_name: 'Layla',
    admin_email: 'not an email',
  }
  const result = createOrganisation(bad)
  await expect(result).rejects.toBeInstanceOf(ApiError)
  const error = await result.catch((e: ApiError) => e)
  expect(error.status).toBe(422)
  expect(Object.keys(error.fieldErrors).sort()).toEqual(['admin_email', 'subdomain', 'working_week'])
  expect(apiFetch).not.toHaveBeenCalled()
})

test('organisation statuses read from the catalogue', async () => {
  apiFetch.mockImplementation(
    staffApi([org(), org({ id: 'o2', name: 'Paused Co', status: 'suspended' }), org({ id: 'o3', name: 'Odd Co', status: 'frozen' })]),
  )
  wrap(<StaffOrganisations />)
  const table = await screen.findByRole('table', { name: 'Organisations' })
  expect(within(table).getByText('Active')).toBeInTheDocument()
  expect(within(table).getByText('Suspended')).toBeInTheDocument()
  expect(within(table).getByText('frozen')).toBeInTheDocument()
})
