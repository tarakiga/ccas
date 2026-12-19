import type { AuthClient } from '../auth'

type FakeResponse = { ok: boolean; status: number; text: () => Promise<string> }

function reply(status: number, body?: unknown): FakeResponse {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
  return { ok: status >= 200 && status < 300, status, text: async () => text }
}

const auth: jest.Mocked<AuthClient> = {
  signIn: jest.fn(async () => undefined),
  handleCallback: jest.fn(async () => '/'),
  signOut: jest.fn(async () => undefined),
  getToken: jest.fn(async () => 'tok-123'),
}

let configured = true
jest.mock('../auth', () => ({ getAuth: () => auth, isAuthConfigured: () => configured }))

const assignLocation = jest.fn()
jest.mock('../navigation', () => ({
  assignLocation: (url: string) => assignLocation(url),
  replaceLocation: jest.fn(),
}))

let fetchMock: jest.Mock
let client: typeof import('./client')

beforeEach(async () => {
  jest.resetModules()
  jest.clearAllMocks()
  auth.getToken.mockImplementation(async () => 'tok-123')
  configured = true
  window.sessionStorage.clear()
  delete process.env.NEXT_PUBLIC_AUTH_MODE
  fetchMock = jest.fn()
  global.fetch = fetchMock as unknown as typeof fetch
  window.history.replaceState(null, '', '/items?q=late')
  client = await import('./client')
})

function lastCall(): { url: string; init: RequestInit & { headers: Record<string, string> } } {
  const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]
  return { url, init }
}

test('apiFetch adds bearer token and drops empty query values', async () => {
  fetchMock.mockResolvedValue(reply(200, { ok: 1 }))
  const result = await client.apiFetch<{ ok: number }>('/items', {
    query: { q: 'abc', branch: null, page: 2, open: false, empty: '', missing: undefined },
  })
  expect(result).toEqual({ ok: 1 })
  const { url, init } = lastCall()
  expect(url).toBe('/api/v2/items?q=abc&page=2&open=false')
  expect(init.headers.Authorization).toBe('Bearer tok-123')
  expect(init.method).toBe('GET')
})

test('apiFetch omits Authorization when there is no token and sends JSON bodies', async () => {
  auth.getToken.mockImplementation(async () => null)
  fetchMock.mockResolvedValue(reply(201, { id: 'x' }))
  await client.apiFetch('/items', { method: 'POST', body: { name: 'A' } })
  const { init } = lastCall()
  expect(init.headers.Authorization).toBeUndefined()
  expect(init.headers['Content-Type']).toBe('application/json')
  expect(init.body).toBe('{"name":"A"}')
})

test('apiFetch sends X-Platform-Host only in dev mode', async () => {
  fetchMock.mockResolvedValue(reply(200, {}))
  await client.apiFetch('/me')
  expect(lastCall().init.headers['X-Platform-Host']).toBeUndefined()

  process.env.NEXT_PUBLIC_AUTH_MODE = 'auth0'
  await client.apiFetch('/me')
  expect(lastCall().init.headers['X-Platform-Host']).toBeUndefined()

  process.env.NEXT_PUBLIC_AUTH_MODE = 'dev'
  await client.apiFetch('/me')
  expect(lastCall().init.headers['X-Platform-Host']).toBe(window.location.host)
})

test('apiFetch maps 422 errors to fieldErrors', async () => {
  fetchMock.mockResolvedValue(reply(422, { errors: { name: 'Enter a name', email: 'Enter a valid email address' } }))
  const err = await client.apiFetch('/items', { method: 'POST', body: {} }).catch((e) => e)
  expect(err).toBeInstanceOf(client.ApiError)
  expect(err.status).toBe(422)
  expect(err.fieldErrors).toEqual({ name: 'Enter a name', email: 'Enter a valid email address' })
  expect(err.detail).toBeNull()
})

test('apiFetch maps FastAPI default 422 detail lists to fieldErrors', async () => {
  fetchMock.mockResolvedValue(
    reply(422, { detail: [{ loc: ['query', 'page'], msg: 'Input should be a valid integer' }] }),
  )
  const err = await client.apiFetch('/items').catch((e) => e)
  expect(err.fieldErrors).toEqual({ page: 'Input should be a valid integer' })
  expect(err.detail).toBeNull()
})

test('apiFetch maps 409 detail', async () => {
  fetchMock.mockResolvedValue(reply(409, { detail: 'This step is already complete' }))
  const err = await client.apiFetch('/steps/1/complete', { method: 'POST' }).catch((e) => e)
  expect(err).toBeInstanceOf(client.ApiError)
  expect(err.status).toBe(409)
  expect(err.detail).toBe('This step is already complete')
  expect(err.message).toBe('This step is already complete')
  expect(err.fieldErrors).toEqual({})
  expect(err.body).toEqual({ detail: 'This step is already complete' })
})

test('apiFetch keeps a non-JSON error body', async () => {
  fetchMock.mockResolvedValue(reply(502, 'Bad gateway'))
  const err = await client.apiFetch('/me').catch((e) => e)
  expect(err.status).toBe(502)
  expect(err.detail).toBeNull()
  expect(err.body).toBe('Bad gateway')
})

test('apiFetch on 401 calls signIn once with returnTo', async () => {
  fetchMock.mockResolvedValue(reply(401, { detail: 'Invalid token' }))
  const err = await client.apiFetch('/me').catch((e) => e)
  expect(err).toBeInstanceOf(client.ApiError)
  expect(err.status).toBe(401)
  expect(auth.signIn).toHaveBeenCalledTimes(1)
  expect(auth.signIn).toHaveBeenCalledWith({ returnTo: '/items?q=late' })

  await client.apiFetch('/me').catch(() => undefined)
  expect(auth.signIn).toHaveBeenCalledTimes(1)
})

test('apiFetch does not call signIn twice for concurrent 401s', async () => {
  fetchMock.mockResolvedValue(reply(401, { detail: 'Invalid token' }))
  const results = await Promise.allSettled([
    client.apiFetch('/me'),
    client.apiFetch('/organisation'),
    client.apiFetch('/workspaces'),
  ])
  expect(results.every((r) => r.status === 'rejected')).toBe(true)
  expect(auth.signIn).toHaveBeenCalledTimes(1)
})

test('apiFetch does not start sign-in from the sign-in pages', async () => {
  window.history.replaceState(null, '', '/sign-in/callback?code=abc')
  fetchMock.mockResolvedValue(reply(401, { detail: 'Invalid token' }))
  await client.apiFetch('/me').catch(() => undefined)
  expect(auth.signIn).not.toHaveBeenCalled()
})

test('apiFetch resolves undefined on 204', async () => {
  fetchMock.mockResolvedValue(reply(204))
  await expect(client.apiFetch('/items/1', { method: 'DELETE' })).resolves.toBeUndefined()
})

test('apiFetch resolves undefined on 202 with an empty body', async () => {
  fetchMock.mockResolvedValue(reply(202))
  await expect(client.apiFetch('/me/password-reset', { method: 'POST' })).resolves.toBeUndefined()
})

const ATTEMPT_KEY = 'platform.signInAttempt'

test('a 401 records when sign-in was started', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
  fetchMock.mockResolvedValue(reply(401, { detail: 'Invalid token' }))
  await client.apiFetch('/me').catch(() => undefined)
  expect(auth.signIn).toHaveBeenCalledTimes(1)
  expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBe('1000000')
  jest.restoreAllMocks()
})

test('a 401 within 60 seconds of the last sign-in goes to the sign-in error, not round again', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
  window.sessionStorage.setItem(ATTEMPT_KEY, String(1_000_000 - 59_000))
  fetchMock.mockResolvedValue(reply(401, { detail: 'Invalid token' }))
  const err = await client.apiFetch('/me').catch((e) => e)
  expect(err.status).toBe(401)
  expect(auth.signIn).not.toHaveBeenCalled()
  expect(assignLocation).toHaveBeenCalledWith('/sign-in?error=signin_failed')

  // Only once per page load.
  await client.apiFetch('/me').catch(() => undefined)
  expect(assignLocation).toHaveBeenCalledTimes(1)
  jest.restoreAllMocks()
})

test('a 401 more than 60 seconds after the last sign-in starts sign-in again', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
  window.sessionStorage.setItem(ATTEMPT_KEY, String(1_000_000 - 61_000))
  fetchMock.mockResolvedValue(reply(401, { detail: 'Invalid token' }))
  await client.apiFetch('/me').catch(() => undefined)
  expect(auth.signIn).toHaveBeenCalledTimes(1)
  expect(assignLocation).not.toHaveBeenCalled()
  jest.restoreAllMocks()
})

test('a successful signed-in call clears the sign-in marker', async () => {
  window.sessionStorage.setItem(ATTEMPT_KEY, '123')
  auth.getToken.mockImplementation(async () => null)
  fetchMock.mockResolvedValue(reply(200, {}))
  await client.apiFetch('/public/organisation')
  expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBe('123')

  auth.getToken.mockImplementation(async () => 'tok-123')
  await client.apiFetch('/me')
  expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull()
})

test('a 401 before auth is configured does not start sign-in', async () => {
  configured = false
  fetchMock.mockResolvedValue(reply(401, { detail: 'Invalid token' }))
  await client.apiFetch('/me').catch(() => undefined)
  expect(auth.signIn).not.toHaveBeenCalled()
  expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull()

  // Once configured, the next 401 still starts it.
  configured = true
  await client.apiFetch('/me').catch(() => undefined)
  expect(auth.signIn).toHaveBeenCalledTimes(1)
})
