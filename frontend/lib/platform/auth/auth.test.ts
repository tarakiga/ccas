const auth0Constructor = jest.fn()
const getTokenSilently = jest.fn()

jest.mock('@auth0/auth0-spa-js', () => ({
  Auth0Client: jest.fn().mockImplementation((options: unknown) => {
    auth0Constructor(options)
    return { getTokenSilently }
  }),
}))

type Modules = {
  auth: typeof import('./index')
  dev: typeof import('./dev')
}

async function load(mode: string | undefined): Promise<Modules> {
  jest.resetModules()
  if (mode === undefined) delete process.env.NEXT_PUBLIC_AUTH_MODE
  else process.env.NEXT_PUBLIC_AUTH_MODE = mode
  const auth = await import('./index')
  const dev = await import('./dev')
  return { auth, dev }
}

beforeEach(() => {
  jest.clearAllMocks()
  window.sessionStorage.clear()
})

afterAll(() => {
  delete process.env.NEXT_PUBLIC_AUTH_MODE
})

test('safeReturnTo only follows same-origin paths', async () => {
  const { auth } = await load(undefined)
  expect(auth.safeReturnTo('/items?q=1')).toBe('/items?q=1')
  expect(auth.safeReturnTo('//evil.example')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('https://evil.example')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo(null)).toBe(auth.DEFAULT_RETURN_TO)
})

test('safeReturnTo rejects control characters and anything off this origin', async () => {
  const { auth } = await load(undefined)
  expect(auth.safeReturnTo('/\t/evil.example')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('/\n/evil.example')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('/items\r\nX: y')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('/\u0000x')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('/\u007fx')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('//evil.example')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('/\\evil.example')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('https://evil.example')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('javascript:alert(1)')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('items')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('')).toBe(auth.DEFAULT_RETURN_TO)
  expect(auth.safeReturnTo('/items/42?q=late&branch=b1#steps')).toBe('/items/42?q=late&branch=b1#steps')
})

test('signIn refuses until configureAuth has been called', async () => {
  const { auth } = await load(undefined)
  expect(auth.isAuthConfigured()).toBe(false)
  await expect(auth.getAuth().signIn({ returnTo: '/work' })).rejects.toThrow(auth.AuthNotConfiguredError)
  expect(auth0Constructor).not.toHaveBeenCalled()

  auth.configureAuth({ organizationId: 'org_123', staff: false })
  expect(auth.isAuthConfigured()).toBe(true)
  const loginWithRedirect = jest.fn(async () => undefined)
  const { Auth0Client } = jest.requireMock('@auth0/auth0-spa-js') as { Auth0Client: jest.Mock }
  Auth0Client.mockImplementationOnce((options: unknown) => {
    auth0Constructor(options)
    return { getTokenSilently, loginWithRedirect }
  })
  await auth.getAuth().signIn({ returnTo: '/work' })
  expect(loginWithRedirect).toHaveBeenCalledWith({ appState: { returnTo: '/work' } })
  const options = auth0Constructor.mock.calls[0][0] as { authorizationParams: Record<string, unknown> }
  expect(options.authorizationParams.organization).toBe('org_123')
})

test('dev signIn also waits for configureAuth', async () => {
  const { auth } = await load('dev')
  await expect(auth.getAuth().signIn()).rejects.toThrow(auth.AuthNotConfiguredError)
})

test('dev mode keeps the token in sessionStorage and devSignIn stores it', async () => {
  const { auth, dev } = await load('dev')
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ access_token: 'dev-tok' }),
  })) as unknown as typeof fetch

  expect(await auth.getAuth().getToken()).toBeNull()
  await dev.devSignIn('ops@demo.test')
  expect(window.sessionStorage.getItem('platform.devToken')).toBe('dev-tok')
  expect(await auth.getAuth().getToken()).toBe('dev-tok')

  const [url, init] = (global.fetch as jest.Mock).mock.calls[0]
  expect(url).toBe('/api/v2/dev/token')
  expect(init.method).toBe('POST')
  expect(JSON.parse(init.body)).toEqual({ email: 'ops@demo.test' })
  expect(auth0Constructor).not.toHaveBeenCalled()
})

test('dev handleCallback returns a safe returnTo from the query', async () => {
  const { auth } = await load('dev')
  window.history.replaceState(null, '', '/sign-in?returnTo=%2Fitems%3Fq%3D1')
  expect(await auth.getAuth().handleCallback()).toBe('/items?q=1')
  window.history.replaceState(null, '', '/sign-in?returnTo=%2F%2Fevil.example')
  expect(await auth.getAuth().handleCallback()).toBe(auth.DEFAULT_RETURN_TO)
})

test('auth0 mode passes the organisation and the browser settings', async () => {
  const { auth } = await load(undefined)
  process.env.NEXT_PUBLIC_AUTH0_AUDIENCE = 'https://api.example'
  getTokenSilently.mockResolvedValue('a0-tok')
  auth.configureAuth({ organizationId: 'org_123', staff: false })
  expect(await auth.getAuth().getToken()).toBe('a0-tok')
  expect(auth0Constructor).toHaveBeenCalledWith(
    expect.objectContaining({
      useRefreshTokens: true,
      cacheLocation: 'localstorage',
      authorizationParams: {
        audience: 'https://api.example',
        organization: 'org_123',
        redirect_uri: `${window.location.origin}/sign-in/callback`,
      },
    }),
  )
})

test('auth0 staff sign-in omits the organisation and a failed silent token gives null', async () => {
  const { auth } = await load(undefined)
  getTokenSilently.mockRejectedValue(new Error('login_required'))
  auth.configureAuth({ organizationId: 'org_123', staff: true })
  expect(await auth.getAuth().getToken()).toBeNull()
  const options = auth0Constructor.mock.calls[0][0] as { authorizationParams: Record<string, unknown> }
  expect(options.authorizationParams).not.toHaveProperty('organization')
})
