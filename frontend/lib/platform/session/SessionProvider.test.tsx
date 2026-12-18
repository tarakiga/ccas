import { act, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AuthClient } from '../auth'

const auth: jest.Mocked<AuthClient> = {
  signIn: jest.fn(async () => undefined),
  handleCallback: jest.fn(async () => '/'),
  signOut: jest.fn(async () => undefined),
  getToken: jest.fn(async () => 'tok'),
}
const configureAuth = jest.fn()

// The real Auth0 client is never built here (and its crypto needs a browser).
jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))

jest.mock('../auth', () => {
  const actual = jest.requireActual('../auth')
  return { ...actual, getAuth: () => auth, configureAuth: (...args: unknown[]) => configureAuth(...args) }
})

import { SessionProvider } from './SessionProvider'
import { useSession } from './useSession'

type FakeResponse = { ok: boolean; status: number; text: () => Promise<string> }
function reply(status: number, body?: unknown): FakeResponse {
  const text = body === undefined ? '' : JSON.stringify(body)
  return { ok: status >= 200 && status < 300, status, text: async () => text }
}

const ROUTES: Record<string, unknown> = {
  '/api/v2/public/organisation': {
    kind: 'organisation',
    name: 'Meridian Group',
    display_name: 'Meridian',
    tagline: null,
    logo_url: null,
    colours: { brand: '#FDE68A' },
    identity_org_id: 'org_m',
  },
  '/api/v2/me': {
    id: 'p1',
    email: 'ops@m.test',
    full_name: 'Ops Person',
    role_id: 'r1',
    branch_id: null,
    status: 'active',
    away_from: null,
    away_until: null,
    stand_in_person_id: null,
    successor_person_id: null,
    level: '3',
    organisation_id: 'o1',
    preferences: { theme: 'system', email_alerts: true },
  },
  '/api/v2/organisation': {
    id: 'o1',
    name: 'Meridian Group',
    display_name: 'Meridian',
    subdomain: 'meridian',
    tagline: null,
    logo_url: null,
    colours: { brand: '#0066FF', sidebar: 'tinted' },
    time_zone: 'Asia/Muscat',
    working_week: [0, 1, 2, 3, 4],
    settings: { date_format: 'yyyy-MM-dd' },
  },
  '/api/v2/workspaces': [
    { id: 'w0', name: 'Old', archived_at: '2026-01-01T00:00:00Z', branch_ids: [] },
    { id: 'w1', name: 'Shipments', archived_at: null, branch_ids: ['b1', 'b2'] },
    { id: 'w2', name: 'Contracts', archived_at: null, branch_ids: ['b1'] },
  ].map((w) => ({
    template_code: 'x',
    template_version: 1,
    item_label: 'Items',
    item_one: 'item',
    reference_prefix: 'X',
    modules: [],
    ...w,
  })),
  '/api/v2/branches': [
    { id: 'b1', name: 'Muscat', city: null, kind: 'office', archived_at: null },
    { id: 'b2', name: 'Sohar', city: null, kind: 'office', archived_at: null },
  ],
  '/api/v2/departments': [{ id: 'd1', name: 'Clearance', head_person_id: null }],
  '/api/v2/roles': [{ id: 'r1', department_id: 'd1', name: 'Clerk', level: '3' }],
  '/api/v2/option-lists': [
    { id: 'l1', name: 'Risk', system: true, template_code: null, key: 'risk', values: [] },
  ],
}

let fetchMock: jest.Mock
let captured: ReturnType<typeof useSession> | null = null

function Probe() {
  const s = useSession()
  captured = s
  return (
    <div>
      <span>workspace:{s.workspace.name}</span>
      <span>branch:{s.branchId ?? 'all'}</span>
      <span>level:{s.level}</span>
    </div>
  )
}

function renderProvider() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionProvider host="meridian.localhost:3000">
        <Probe />
      </SessionProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  captured = null
  window.localStorage.clear()
  window.history.replaceState(null, '', '/work')
  fetchMock = jest.fn(async (url: string) => (url in ROUTES ? reply(200, ROUTES[url]) : reply(404, {})))
  global.fetch = fetchMock as unknown as typeof fetch
})

test('configures auth with the organisation before any signed-in call', async () => {
  renderProvider()
  await screen.findByText('workspace:Shipments')
  expect(configureAuth).toHaveBeenCalledWith({ organizationId: 'org_m', staff: false })
  const urls = fetchMock.mock.calls.map((c) => c[0])
  expect(urls[0]).toBe('/api/v2/public/organisation')
  const meCall = fetchMock.mock.invocationCallOrder[urls.indexOf('/api/v2/me')]
  expect(configureAuth.mock.invocationCallOrder[0]).toBeLessThan(meCall)
})

test('session exposes organisation data, format, level and option lists', async () => {
  renderProvider()
  await screen.findByText('workspace:Shipments')
  expect(screen.getByText('level:3')).toBeInTheDocument()
  expect(captured!.me.full_name).toBe('Ops Person')
  expect(captured!.organisation.subdomain).toBe('meridian')
  expect(captured!.format.dateFormat).toBe('yyyy-MM-dd')
  expect(captured!.workspaces.map((w) => w.id)).toEqual(['w0', 'w1', 'w2'])
  expect(captured!.branches).toHaveLength(2)
  expect(captured!.departments).toHaveLength(1)
  expect(captured!.roles).toHaveLength(1)
  expect(captured!.optionByKey('risk')?.name).toBe('Risk')
  expect(captured!.optionByKey('nothing')).toBeUndefined()
  // The signed-in organisation's colours win over the public ones.
  expect(document.documentElement.style.getPropertyValue('--brand')).toBe('#0066FF')
})

test('workspace defaults to the first one not archived and is kept per subdomain', async () => {
  renderProvider()
  await screen.findByText('workspace:Shipments')
  act(() => captured!.setWorkspaceId('w2'))
  await screen.findByText('workspace:Contracts')
  expect(window.localStorage.getItem('platform.workspace.meridian')).toBe('w2')
})

test('a stored workspace is used, and an unknown or archived one is ignored', async () => {
  window.localStorage.setItem('platform.workspace.meridian', 'w2')
  const first = renderProvider()
  await screen.findByText('workspace:Contracts')
  first.unmount()

  window.localStorage.setItem('platform.workspace.meridian', 'w0')
  renderProvider()
  await screen.findByText('workspace:Shipments')
})

test('branch is kept per workspace', async () => {
  renderProvider()
  await screen.findByText('branch:all')
  act(() => captured!.setBranchId('b2'))
  await screen.findByText('branch:b2')
  expect(window.localStorage.getItem('platform.branch.w1')).toBe('b2')

  act(() => captured!.setWorkspaceId('w2'))
  await screen.findByText('workspace:Contracts')
  expect(screen.getByText('branch:all')).toBeInTheDocument()

  act(() => captured!.setWorkspaceId('w1'))
  await screen.findByText('branch:b2')

  act(() => captured!.setBranchId(null))
  await screen.findByText('branch:all')
  expect(window.localStorage.getItem('platform.branch.w1')).toBeNull()
})

test('a stored branch outside the workspace is ignored', async () => {
  window.localStorage.setItem('platform.workspace.meridian', 'w2')
  window.localStorage.setItem('platform.branch.w2', 'b2')
  renderProvider()
  await screen.findByText('workspace:Contracts')
  expect(screen.getByText('branch:all')).toBeInTheDocument()
})

test('signed-in data is not loaded on the sign-in pages', async () => {
  window.history.replaceState(null, '', '/sign-in')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SessionProvider host="meridian.localhost">
        <p>page</p>
      </SessionProvider>
    </QueryClientProvider>,
  )
  await screen.findByText('page')
  await waitFor(() => expect(configureAuth).toHaveBeenCalled())
  expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/api/v2/public/organisation'])
})

test('useSession outside a signed-in provider throws', () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
  expect(() => render(<Probe />)).toThrow()
  spy.mockRestore()
})
