/**
 * The platform staff console, `/staff/...` on the staff host only.
 *
 * The create body is checked against a zod schema that mirrors the API's
 * request model (`StaffOrganisationIn` in backend/app/platform/api/schemas.py)
 * and the service's rules (`staff/service._validate`): a name and an
 * administrator name of up to 200 characters; a subdomain, trimmed and
 * lower-cased first, of 3 to 32 lowercase letters, digits and hyphens that
 * starts with a letter, does not end with a hyphen and is not reserved
 * (`SUBDOMAIN` and `RESERVED_SUBDOMAINS` there); working days from 1 (Monday)
 * to 7 (Sunday) with no repeats; and a valid administrator email of up to 320
 * characters. A body the schema refuses never reaches the API: it becomes a
 * field-keyed 422 `ApiError`, the same shape the API would send.
 */
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { t } from '../../messages'
import { ApiError, apiFetch } from '../client'

/** `StaffOrganisationSummary`. */
export interface StaffOrganisationSummary {
  id: string
  name: string
  subdomain: string
  status: string
  people_count: number
  workspaces_count: number
  created_at: string
}

/** `StaffOrganisationOut`. */
export interface StaffOrganisation {
  id: string
  name: string
  display_name: string
  subdomain: string
  logo_url: string | null
  colours: Record<string, string>
  time_zone: string
  working_week: number[]
  status: string
  identity_org_id: string | null
  created_at: string
}

/** `StaffTemplateOut`. */
export interface StaffTemplate {
  code: string
  name: string
  category: string
  blurb: string
  version: number
  versions: number[]
}

export const SUBDOMAIN_MIN = 3
export const SUBDOMAIN_MAX = 32
export const NAME_MAX = 200
export const EMAIL_MAX = 320

/** Lowercase letters, digits and hyphens, starting with a letter and not ending with a hyphen. */
export const SUBDOMAIN = new RegExp(`^[a-z][a-z0-9-]{${SUBDOMAIN_MIN - 2},${SUBDOMAIN_MAX - 2}}[a-z0-9]$`)

/** Mirrors `RESERVED_SUBDOMAINS` in backend/app/platform/staff/service.py. */
export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set(['www', 'api', 'staff', 'admin', 'app', 'mail'])

/** The subdomain as the API reads it: trimmed and lower-cased. */
export function normaliseSubdomain(value: string): string {
  return value.trim().toLowerCase()
}

const text = (max: number) => z.string().trim().min(1).max(max)

export const createOrganisationBody = z.strictObject({
  name: text(NAME_MAX),
  subdomain: z
    .string()
    .transform(normaliseSubdomain)
    .pipe(z.string().regex(SUBDOMAIN).refine((v) => !RESERVED_SUBDOMAINS.has(v))),
  time_zone: z.string().trim().min(1),
  working_week: z
    .array(z.number().int().min(1).max(7))
    .min(1)
    .refine((days) => new Set(days).size === days.length),
  admin_name: text(NAME_MAX),
  admin_email: z.email().max(EMAIL_MAX),
  colours: z.record(z.string(), z.string()).optional(),
})

export type CreateOrganisationBody = z.input<typeof createOrganisationBody>

export const staffKeys = {
  organisations: ['staff', 'organisations'] as const,
  templates: ['staff', 'templates'] as const,
}

export function useStaffOrganisations() {
  return useQuery({
    queryKey: staffKeys.organisations,
    queryFn: () => apiFetch<StaffOrganisationSummary[]>('/staff/organisations'),
  })
}

export function useStaffTemplates(enabled = true) {
  return useQuery({
    queryKey: staffKeys.templates,
    queryFn: () => apiFetch<StaffTemplate[]>('/staff/templates'),
    enabled,
    staleTime: 5 * 60_000,
  })
}

export async function createOrganisation(body: CreateOrganisationBody): Promise<StaffOrganisation> {
  const parsed = createOrganisationBody.safeParse(body)
  if (!parsed.success) {
    const errors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? 'request')
      errors[field] ??= t('staff.new.invalid')
    }
    throw new ApiError(422, { errors })
  }
  return apiFetch<StaffOrganisation>('/staff/organisations', { method: 'POST', body: parsed.data })
}

/** Invites the organisation's first administrator again (204). The API answers 409 once they have signed in. */
export const resendInvitation = (organisationId: string) =>
  apiFetch<void>(`/staff/organisations/${encodeURIComponent(organisationId)}/resend-invitation`, { method: 'POST' })
