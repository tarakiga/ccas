import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { AuthClient } from '@/lib/platform/auth'

const auth: jest.Mocked<AuthClient> = {
  signIn: jest.fn(async () => undefined),
  handleCallback: jest.fn(async () => '/items'),
  signOut: jest.fn(async () => undefined),
  getToken: jest.fn(async () => null),
}
const configureAuth = jest.fn()

// The real Auth0 client is never built here (and its crypto needs a browser).
jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))

jest.mock('@/lib/platform/auth', () => {
  const actual = jest.requireActual('@/lib/platform/auth')
  return { ...actual, getAuth: () => auth, configureAuth: (...args: unknown[]) => configureAuth(...args) }
})

const devSignIn = jest.fn(async (_email: string) => undefined)
jest.mock('@/lib/platform/auth/dev', () => ({ devSignIn: (email: string) => devSignIn(email) }))

const replaceLocation = jest.fn()
const assignLocation = jest.fn()
jest.mock('@/lib/platform/navigation', () => ({
  replaceLocation: (url: string) => replaceLocation(url),
  assignLocation: (url: string) => assignLocation(url),
}))

import { SessionProvider } from '@/lib/platform/session/SessionProvider'
import { SignInPanel } from './SignInPanel'
import { SignInCallback } from './SignInCallback'

type FakeResponse = { ok: boolean; status: number; text: () => Promise<string> }
function reply(status: number, body?: unknown): FakeResponse {
  const text = body === undefined ? '' : JSON.stringify(body)
  return { ok: status >= 200 && status < 300, status, text: async () => text }
}

const MERIDIAN = {
  kind: 'organisation',
  name: 'Meridian Group LLC',
  display_name: 'Meridian',
  tagline: 'Freight and customs',
  logo_url: null,
  colours: { brand: '#0F766E' },
  identity_org_id: 'org_meridian',
}

let fetchMock: jest.Mock

function wrap(host: string, children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <SessionProvider host={host}>{children}</SessionProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  delete process.env.NEXT_PUBLIC_AUTH_MODE
  fetchMock = jest.fn(async (url: string) => {
    if (url === '/api/v2/public/organisation') return reply(200, MERIDIAN)
    return reply(404, { detail: 'Not found' })
  })
  global.fetch = fetchMock as unknown as typeof fetch
  window.history.replaceState(null, '', '/sign-in')
})

afterAll(() => {
  delete process.env.NEXT_PUBLIC_AUTH_MODE
})

test('sign-in shows organisation branding', async () => {
  render(wrap('meridian.localhost:3000', <SignInPanel returnTo="/items?q=late" error={null} />))

  expect(await screen.findByRole('heading', { name: 'Meridian' })).toBeInTheDocument()
  expect(screen.getByText('Freight and customs')).toBeInTheDocument()
  expect(screen.getByText('See where work is waiting, and who owns the next move.')).toBeInTheDocument()
  expect(screen.getByText('Powered by Throughline')).toBeInTheDocument()
  expect(screen.getByText('ME')).toBeInTheDocument() // initials when there is no logo
  expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument()

  // Auth is configured with the organisation before sign-in can start.
  expect(configureAuth).toHaveBeenCalledWith({ organizationId: 'org_meridian', staff: false })
  expect(document.documentElement.style.getPropertyValue('--brand')).toBe('#0F766E')

  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(auth.signIn).toHaveBeenCalledWith({ returnTo: '/items?q=late' })
})

test('sign-in falls back to the default page for an unsafe returnTo', async () => {
  render(wrap('meridian.localhost', <SignInPanel returnTo="//evil.example" error={null} />))
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
  expect(auth.signIn).toHaveBeenCalledWith({ returnTo: '/insights/bottlenecks' })
})

test('sign-in shows not-found state for unknown host', async () => {
  // The bare platform domain names no organisation: the API is not asked.
  const { unmount } = render(wrap('localhost:3000', <SignInPanel returnTo={null} error={null} />))
  expect(await screen.findByText('We could not find this organisation')).toBeInTheDocument()
  expect(screen.getByText('Check the address, or ask your administrator for the link.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()
  expect(fetchMock).not.toHaveBeenCalled()
  unmount()

  // A subdomain the API does not know answers 404.
  fetchMock.mockImplementation(async () => reply(404, { detail: 'Unknown organisation' }))
  render(wrap('nobody.localhost:3000', <SignInPanel returnTo={null} error={null} />))
  expect(await screen.findByText('We could not find this organisation')).toBeInTheDocument()
  expect(screen.queryByText('Unknown organisation')).not.toBeInTheDocument()
  expect(configureAuth).not.toHaveBeenCalled()
})

test('dev mode shows email field', async () => {
  process.env.NEXT_PUBLIC_AUTH_MODE = 'dev'
  render(wrap('meridian.localhost', <SignInPanel returnTo="/work" error={null} />))

  const email = await screen.findByLabelText('Work email')
  expect(email).toHaveAttribute('type', 'email')
  expect(email).toHaveAttribute('autocomplete', 'email')

  // Empty email: an error under the field, nothing sent.
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(email).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByText('Enter your work email.')).toBeInTheDocument()
  expect(devSignIn).not.toHaveBeenCalled()

  await userEvent.type(email, 'ops@meridian.test')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  await waitFor(() => expect(assignLocation).toHaveBeenCalledWith('/work'))
  expect(devSignIn).toHaveBeenCalledWith('ops@meridian.test')
  expect(auth.signIn).not.toHaveBeenCalled()
})

test('dev sign-in failure shows a catalogue message, not the API text', async () => {
  process.env.NEXT_PUBLIC_AUTH_MODE = 'dev'
  const { ApiError } = jest.requireActual('@/lib/platform/api/client')
  devSignIn.mockRejectedValueOnce(new ApiError(404, { detail: 'Not Found' }))
  render(wrap('meridian.localhost', <SignInPanel returnTo={null} error={null} />))
  await userEvent.type(await screen.findByLabelText('Work email'), 'nobody@meridian.test')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(await screen.findByText('We could not sign you in with that email.')).toBeInTheDocument()
  expect(screen.queryByText('Not Found')).not.toBeInTheDocument()
  expect(assignLocation).not.toHaveBeenCalled()
})

test('sign-in shows the repeated sign-in error from the loop guard', async () => {
  render(wrap('meridian.localhost', <SignInPanel returnTo={null} error="signin_failed" />))
  expect(
    await screen.findByText('We could not sign you in. Try again, or ask your administrator to check your access.'),
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
})

test('callback rejects external returnTo', async () => {
  auth.handleCallback.mockResolvedValueOnce('//evil.example/steal')
  render(wrap('meridian.localhost', <SignInCallback />))
  await waitFor(() => expect(replaceLocation).toHaveBeenCalledWith('/insights/bottlenecks'))
  // The organisation is configured before the redirect is finished.
  expect(configureAuth.mock.invocationCallOrder[0]).toBeLessThan(auth.handleCallback.mock.invocationCallOrder[0])
})

test('callback follows a same-origin path', async () => {
  auth.handleCallback.mockResolvedValueOnce('/items?q=late')
  render(wrap('meridian.localhost', <SignInCallback />))
  await waitFor(() => expect(replaceLocation).toHaveBeenCalledWith('/items?q=late'))
})

test('callback shows an error with a way back when the redirect fails', async () => {
  auth.handleCallback.mockRejectedValueOnce(new Error('Invalid state'))
  render(wrap('meridian.localhost', <SignInCallback />))
  expect(
    await screen.findByText('We could not sign you in. Try again, or ask your administrator to check your access.'),
  ).toBeInTheDocument()
  expect(screen.queryByText('Invalid state')).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/sign-in')
  expect(replaceLocation).not.toHaveBeenCalled()
})
