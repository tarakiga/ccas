import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({
  get ApiError() {
    return jest.requireActual('@/lib/platform/api/client').ApiError
  },
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}))

import { ApiError } from '@/lib/platform/api/client'
import type { Me } from '@/lib/platform/api/types'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { Profile } from './Profile'

function renderProfile(me: Partial<Me> = {}) {
  const session = makeSession({
    me,
    session: {
      roles: [{ id: 'r1', department_id: 'd1', name: 'Clearance officer', level: '2' }],
      departments: [{ id: 'd1', name: 'Customs', head_person_id: null }],
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={session}>
        <Profile />
      </SessionWrapper>
    </QueryClientProvider>,
  )
}

function meWith(preferences: Me['preferences']): Me {
  return { ...makeSession().me, preferences }
}

beforeEach(() => {
  apiFetch.mockReset()
  document.documentElement.classList.remove('dark')
})

test('shows the account read-only with the role and department', () => {
  renderProfile()
  expect(screen.getByRole('heading', { level: 1, name: 'Profile and preferences' })).toBeInTheDocument()
  expect(screen.getAllByText('Sam Rivera')).toHaveLength(2)
  expect(screen.getByText('Clearance officer · Customs')).toBeInTheDocument()
  expect(screen.getByText('sam@m.test')).toBeInTheDocument()
  expect(screen.getByText('Managed by your administrator.')).toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument()
  expect(document.querySelector('input[type="password"]')).toBeNull()
})

test('theme change applies dark class and saves', async () => {
  const user = userEvent.setup()
  apiFetch.mockResolvedValue(meWith({ theme: 'dark', email_alerts: true }))
  renderProfile({ preferences: { theme: 'light', email_alerts: true } })

  await user.selectOptions(screen.getByLabelText('Theme'), 'dark')

  expect(document.documentElement.classList.contains('dark')).toBe(true)
  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith('/me/preferences', { method: 'PUT', body: { theme: 'dark' } }),
  )
  expect(await screen.findByText('Preferences saved.')).toBeInTheDocument()
})

test('a theme the API refuses is put back', async () => {
  const user = userEvent.setup()
  apiFetch.mockRejectedValue(new ApiError(502, { detail: 'Unavailable' }))
  renderProfile({ preferences: { theme: 'light', email_alerts: true } })

  await user.selectOptions(screen.getByLabelText('Theme'), 'dark')

  expect(await screen.findByText('Your preference was not saved. Try again.')).toBeInTheDocument()
  expect(document.documentElement.classList.contains('dark')).toBe(false)
  expect(screen.getByLabelText('Theme')).toHaveValue('light')
})

test('email alerts toggle saves', async () => {
  const user = userEvent.setup()
  apiFetch.mockResolvedValue(meWith({ theme: 'system', email_alerts: false }))
  renderProfile()

  const inApp = screen.getByRole('switch', { name: 'In-app alerts' })
  expect(inApp).toBeDisabled()
  expect(inApp).toHaveAttribute('aria-checked', 'true')

  const email = screen.getByRole('switch', { name: 'Email alerts' })
  expect(email).toHaveAttribute('aria-checked', 'true')
  await user.click(email)

  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith('/me/preferences', { method: 'PUT', body: { email_alerts: false } }),
  )
  await waitFor(() => expect(email).toHaveAttribute('aria-checked', 'false'))
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

test('change password posts and confirms', async () => {
  const user = userEvent.setup()
  let resolve: (v: unknown) => void = () => undefined
  apiFetch.mockReturnValue(new Promise((r) => (resolve = r)))
  renderProfile()

  const button = screen.getByRole('button', { name: 'Change password' })
  await user.click(button)
  expect(button).toBeDisabled()
  await user.click(button)
  expect(apiFetch).toHaveBeenCalledTimes(1)
  expect(apiFetch).toHaveBeenCalledWith('/me/password-reset', { method: 'POST' })

  // 202 with an empty body.
  resolve(undefined)
  expect(await screen.findByText('We have sent a link to sam@m.test to set a new password.')).toBeInTheDocument()
})

test('a failed reset request says so', async () => {
  const user = userEvent.setup()
  apiFetch.mockRejectedValue(new ApiError(502, { detail: 'Identity provider unavailable' }))
  renderProfile()
  await user.click(screen.getByRole('button', { name: 'Change password' }))
  expect(await screen.findByText('We could not send the link. Try again in a few minutes.')).toBeInTheDocument()
})
