'use client'

/**
 * /staff/organisations/new: create an organisation and invite its first
 * administrator. A FormDialog laid out on the page.
 *
 * The fields are checked as the API checks them (`staff/service._validate`);
 * the API's 422 replies land under the matching fields, and a 409 (another
 * organisation took the address at the same moment) lands under Subdomain.
 */
import { useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { FormDialog } from '@/components/platform/forms/FormDialog'
import { ApiError } from '@/lib/platform/api/client'
import {
  createOrganisation,
  EMAIL_MAX,
  NAME_MAX,
  normaliseSubdomain,
  RESERVED_SUBDOMAINS,
  staffKeys,
  SUBDOMAIN_MAX,
  SUBDOMAIN_MIN,
  useStaffOrganisations,
} from '@/lib/platform/api/endpoints/staff'
import type { FieldSpec, FormValues, SectionSpec } from '@/lib/platform/forms/types'
import { platformDomain } from '@/lib/platform/host'
import { t } from '@/lib/platform/messages'
import { StaffRefusal } from './StaffOrganisations'
import { STAFF_HOME } from '@/lib/platform/middleware'

/** The time zones offered first (inventory §8.1); "Other" takes any zone by name. */
export const TIME_ZONES: readonly { value: string; label: string }[] = [
  { value: 'Asia/Muscat', label: 'staff.new.timeZone.muscat' },
  { value: 'Asia/Dubai', label: 'staff.new.timeZone.dubai' },
  { value: 'Asia/Riyadh', label: 'staff.new.timeZone.riyadh' },
  { value: 'Europe/London', label: 'staff.new.timeZone.london' },
  { value: 'Asia/Kolkata', label: 'staff.new.timeZone.kolkata' },
  { value: 'Asia/Singapore', label: 'staff.new.timeZone.singapore' },
]
export const OTHER_ZONE = 'other'

/** The working week presets, as the API's working days (1 is Monday, 7 is Sunday). */
export const WORKING_WEEKS: readonly { value: string; label: string; days: readonly number[] }[] = [
  { value: 'sun-thu', label: 'staff.new.workingWeek.sunThu', days: [1, 2, 3, 4, 7] },
  { value: 'mon-fri', label: 'staff.new.workingWeek.monFri', days: [1, 2, 3, 4, 5] },
  { value: 'sat-thu', label: 'staff.new.workingWeek.satThu', days: [1, 2, 3, 4, 6, 7] },
  { value: 'every', label: 'staff.new.workingWeek.every', days: [1, 2, 3, 4, 5, 6, 7] },
]

/** The brand colour swatches (inventory §8.1). */
export const SWATCHES: readonly { value: string; label: string }[] = [
  { value: '#0066FF', label: 'staff.new.colour.blue' },
  { value: '#0F766E', label: 'staff.new.colour.teal' },
  { value: '#B45309', label: 'staff.new.colour.amber' },
  { value: '#7C3AED', label: 'staff.new.colour.violet' },
  { value: '#BE123C', label: 'staff.new.colour.crimson' },
  { value: '#374151', label: 'staff.new.colour.graphite' },
]

/** Whether this browser knows the time zone (the API checks it against the IANA database). */
export function knownTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export { normaliseSubdomain }

/** The API's subdomain rules (`staff/service._validate`), checked on the trimmed, lower-cased value. */
export function subdomainField(): FieldSpec {
  const on = (test: (v: string) => boolean) => (value: string) => test(normaliseSubdomain(value))
  return {
    name: 'subdomain',
    label: t('staff.new.subdomain'),
    type: 'text',
    required: true,
    autoComplete: 'off',
    placeholder: t('staff.new.subdomain.placeholder'),
    hint: (value) => {
      const subdomain = normaliseSubdomain(value)
      return subdomain
        ? t('staff.new.subdomain.hintAddress', { subdomain, domain: platformDomain() })
        : t('staff.new.subdomain.hint')
    },
    rules: [
      { test: on((v) => /^[a-z0-9-]*$/.test(v)), message: t('staff.new.subdomain.chars') },
      {
        test: on((v) => v.length >= SUBDOMAIN_MIN && v.length <= SUBDOMAIN_MAX),
        message: t('staff.new.subdomain.length'),
      },
      { test: on((v) => /^[a-z]/.test(v)), message: t('staff.new.subdomain.start') },
      { test: on((v) => !v.endsWith('-')), message: t('staff.new.subdomain.end') },
      { test: on((v) => !RESERVED_SUBDOMAINS.has(v)), message: t('staff.new.subdomain.reserved') },
    ],
  }
}

function sections(): SectionSpec[] {
  return [
    {
      id: 'organisation',
      title: t('staff.new.section.organisation'),
      fields: [
        {
          name: 'name',
          label: t('staff.new.name'),
          type: 'text',
          required: true,
          maxLength: NAME_MAX,
          autoComplete: 'organization',
          placeholder: t('staff.new.name.placeholder'),
        },
        subdomainField(),
        {
          name: 'time_zone',
          label: t('staff.new.timeZone'),
          type: 'select',
          required: true,
          hint: t('staff.new.timeZone.hint'),
          options: [
            ...TIME_ZONES.map((z) => ({ value: z.value, label: t(z.label) })),
            { value: OTHER_ZONE, label: t('staff.new.timeZone.other') },
          ],
        },
        {
          name: 'time_zone_other',
          label: t('staff.new.timeZoneOther'),
          type: 'text',
          required: true,
          autoComplete: 'off',
          placeholder: t('staff.new.timeZoneOther.placeholder'),
          showWhen: { field: 'time_zone', value: OTHER_ZONE },
          rules: [{ test: knownTimeZone, message: t('staff.new.timeZoneOther.unknown') }],
        },
        {
          name: 'working_week',
          label: t('staff.new.workingWeek'),
          type: 'select',
          required: true,
          options: WORKING_WEEKS.map((w) => ({ value: w.value, label: t(w.label) })),
        },
        {
          name: 'colour',
          label: t('staff.new.colour'),
          type: 'colour',
          required: true,
          hint: t('staff.new.colour.hint'),
          options: SWATCHES.map((s) => ({ value: s.value, label: t(s.label) })),
        },
      ],
    },
    {
      id: 'admin',
      title: t('staff.new.section.admin'),
      fields: [
        {
          name: 'admin_name',
          label: t('staff.new.adminName'),
          type: 'text',
          required: true,
          maxLength: NAME_MAX,
          autoComplete: 'name',
          placeholder: t('staff.new.adminName.placeholder'),
        },
        {
          name: 'admin_email',
          label: t('staff.new.adminEmail'),
          type: 'email',
          required: true,
          maxLength: EMAIL_MAX,
          autoComplete: 'email',
          hint: t('staff.new.adminEmail.hint'),
          placeholder: t('staff.new.adminEmail.placeholder'),
        },
      ],
    },
  ]
}

/**
 * The API's refusal in terms of this form's fields: a 409 is the address
 * taken in a race, `time_zone` is the typed zone when "Other" was chosen, and
 * `colours` is the brand colour.
 */
function inFormTerms(e: unknown, values: FormValues): unknown {
  if (!(e instanceof ApiError)) return e
  if (e.status === 409) return new ApiError(422, { errors: { subdomain: t('staff.new.subdomain.taken') } })
  if (e.status !== 422) return e
  const errors: Record<string, string> = {}
  for (const [key, message] of Object.entries(e.fieldErrors)) {
    if (key === 'time_zone' && values.time_zone === OTHER_ZONE) errors.time_zone_other = message
    else if (key === 'colours') errors.colour = message
    else errors[key] = message
  }
  return new ApiError(422, { errors })
}

export function NewOrganisationForm() {
  const router = useRouter()
  const client = useQueryClient()
  const [created, setCreated] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const [formSections] = useState(sections)
  // Staff access is known from the list read: a 403 shows the refusal before any input.
  const access = useStaffOrganisations()
  const accessError = access.error instanceof ApiError ? access.error.status : null

  async function submit(values: FormValues) {
    const week = WORKING_WEEKS.find((w) => w.value === values.working_week)
    const zone = values.time_zone === OTHER_ZONE ? values.time_zone_other : values.time_zone
    const email = values.admin_email.trim()
    try {
      await createOrganisation({
        name: values.name.trim(),
        subdomain: normaliseSubdomain(values.subdomain),
        time_zone: (zone ?? '').trim(),
        working_week: [...(week?.days ?? [])],
        admin_name: values.admin_name.trim(),
        admin_email: email,
        colours: { brand: values.colour.trim().toUpperCase() },
      })
    } catch (e) {
      throw inFormTerms(e, values)
    }
    void client.invalidateQueries({ queryKey: staffKeys.organisations })
    setCreated(email)
  }

  if (accessError === 403) return <StaffRefusal />
  if (accessError === 401) {
    // apiFetch has started sign-in.
    return (
      <p role="status" className="text-sm text-slate-600">
        {t('session.signingIn')}
      </p>
    )
  }

  if (created !== null) {
    return (
      <section aria-labelledby="staff-new-done" className="rounded-xl border border-slate-200 bg-white p-6">
        <h1 id="staff-new-done" className="text-2xl font-semibold text-slate-900">
          {t('staff.new.title')}
        </h1>
        <p role="status" className="mt-3 text-sm text-slate-800">
          {t('staff.new.created', { email: created })}
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Link
            href={STAFF_HOME}
            className="inline-flex items-center rounded-lg bg-[var(--brand,#0066FF)] px-3 py-2 text-sm font-medium text-[var(--brand-on,#FFFFFF)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2"
          >
            {t('staff.new.back')}
          </Link>
          <button
            type="button"
            onClick={() => {
              setCreated(null)
              setRound((n) => n + 1)
            }}
            className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2"
          >
            {t('staff.new.another')}
          </button>
        </div>
      </section>
    )
  }

  return (
    <FormDialog
      key={round}
      presentation="page"
      title={t('staff.new.title')}
      subtitle={t('staff.new.subtitle')}
      mode="create"
      sections={formSections}
      initial={{ colour: SWATCHES[0].value }}
      ctaLabel={t('staff.new.cta')}
      onSubmit={submit}
      onClose={() => router.push(STAFF_HOME)}
      available={1200}
    />
  )
}
