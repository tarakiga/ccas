/**
 * The platform API client. Every call goes to `/api/v2` on the same origin (in
 * development `next.config.mjs` rewrites it to the API server).
 */
import { getAuth, isAuthConfigured } from '../auth'
import { clearSignInAttempt, recentSignInAttempt, recordSignInAttempt, SIGN_IN_FAILED_PATH } from '../auth/attempt'
import { assignLocation } from '../navigation'
import type { FieldErrors } from './types'

const API_BASE = '/api/v2'

export type QueryValue = string | number | boolean | null | undefined

export interface ApiFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  query?: Record<string, QueryValue>
}

export class ApiError extends Error {
  status: number
  /** The API's `detail` message (401, 403, 404, 409, 502), when it is a string. */
  detail: string | null
  /** Field-keyed messages from a 422 reply. */
  fieldErrors: Record<string, string>
  /** The parsed reply body (JSON when it parses, otherwise text). */
  body: unknown

  constructor(status: number, body: unknown) {
    const detail = detailOf(body)
    super(detail ?? `Request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
    this.fieldErrors = status === 422 ? fieldErrorsOf(body) : {}
    this.body = body
  }
}

function detailOf(body: unknown): string | null {
  if (body && typeof body === 'object' && typeof (body as { detail?: unknown }).detail === 'string') {
    return (body as { detail: string }).detail
  }
  return null
}

function fieldErrorsOf(body: unknown): FieldErrors {
  if (!body || typeof body !== 'object') return {}
  const out: FieldErrors = {}
  const errors = (body as { errors?: unknown }).errors
  if (errors && typeof errors === 'object' && !Array.isArray(errors)) {
    for (const [field, message] of Object.entries(errors as Record<string, unknown>)) {
      if (typeof message === 'string') out[field] = message
    }
    return out
  }
  // FastAPI's own validation format: {"detail": [{"loc": [...], "msg": "..."}]}
  const detail = (body as { detail?: unknown }).detail
  if (Array.isArray(detail)) {
    for (const entry of detail) {
      const loc = (entry as { loc?: unknown })?.loc
      const msg = (entry as { msg?: unknown })?.msg
      if (Array.isArray(loc) && loc.length > 0 && typeof msg === 'string') {
        const field = String(loc[loc.length - 1])
        if (!(field in out)) out[field] = msg
      }
    }
  }
  return out
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = API_BASE + (path.startsWith('/') ? path : `/${path}`)
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined || value === '') continue
    params.append(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${url}?${qs}` : url
}

function isDevMode(): boolean {
  return process.env.NEXT_PUBLIC_AUTH_MODE === 'dev'
}

/** Read the body without assuming JSON: 202 and 204 replies may be empty. */
async function readBody(res: Response): Promise<unknown> {
  const text = await res.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

let signInStarted = false

/**
 * Start sign-in once per page load, never from the sign-in pages themselves,
 * and never before auth knows the organisation. If a sign-in was started less
 * than a minute ago and the API still answers 401, going round again would
 * loop: show the sign-in page with an error instead.
 */
function startSignIn(): void {
  if (signInStarted || typeof window === 'undefined') return
  const { pathname, search } = window.location
  if (pathname === '/sign-in' || pathname.startsWith('/sign-in/')) return
  if (!isAuthConfigured()) return
  signInStarted = true
  if (recentSignInAttempt()) {
    assignLocation(SIGN_IN_FAILED_PATH)
    return
  }
  recordSignInAttempt()
  getAuth()
    .signIn({ returnTo: pathname + search })
    .catch(() => undefined)
}

export async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = await getAuth().getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  if (isDevMode() && typeof window !== 'undefined') headers['X-Platform-Host'] = window.location.host

  let body: string | undefined
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }

  const res = await fetch(buildUrl(path, opts.query), {
    method: opts.method ?? 'GET',
    headers,
    body,
    credentials: 'same-origin',
  })
  const data = await readBody(res)
  if (res.ok) {
    if (token) clearSignInAttempt()
    return data as T
  }
  if (res.status === 401) startSignIn()
  throw new ApiError(res.status, data)
}
