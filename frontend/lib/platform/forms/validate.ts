/**
 * Client-side field checks, one zod schema per field.
 *
 * These mirror the API's `validate_values` (backend/app/platform/fields/validate.py)
 * so the browser and the server agree: blank counts as missing, numbers and
 * money are decimal strings, dates are ISO dates, choices must be one of the
 * field's options. The API stays the authority; its 422 messages are shown in
 * place by FormDialog.
 */
import { z } from 'zod'
import { t } from '../messages'
import { isFieldShown, NO, YES, type FieldSpec, type FormErrors } from './types'

/** A plain decimal, as Python's Decimal reads it (no exponent, no thousands separators). */
const DECIMAL = /^[-+]?(\d+\.?\d*|\.\d+)$/

/** A colour as the API stores it: `#` and six hex digits. */
export const HEX_COLOUR = /^#[0-9A-Fa-f]{6}$/

/** Today's date in the browser's time zone as `YYYY-MM-DD`. */
export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Blank (null, undefined, empty or spaces only) becomes undefined; anything else a trimmed string. */
function normalise(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'boolean') return value ? YES : NO
  const text = String(value).trim()
  return text === '' ? undefined : text
}

/** Two or more capitals and no small letters: an acronym such as ETA, ID or VAT. */
const ACRONYM = /^[^a-z]*[A-Z][^a-z]*[A-Z][^a-z]*$/

/** The label lower-cased for use inside a sentence, keeping acronyms as written. */
export function lower(label: string): string {
  return label
    .split(/(\s+)/)
    .map((word) => (ACRONYM.test(word) ? word : word.toLocaleLowerCase('en-GB')))
    .join('')
}

function missingMessage(f: FieldSpec): string {
  if (f.missingMessage) return f.missingMessage
  const label = lower(f.label)
  switch (f.type) {
    case 'select':
    case 'yesno':
      return t('forms.error.choose', { label })
    case 'date':
      return t('forms.error.chooseDate', { label })
    default:
      return t('forms.error.enter', { label })
  }
}

function numberBound(bound: number | string | undefined): number | undefined {
  if (bound === undefined || bound === '') return undefined
  const n = typeof bound === 'number' ? bound : Number(bound)
  return Number.isFinite(n) ? n : undefined
}

function dateBound(bound: number | string | undefined, today: string): string | undefined {
  if (bound === undefined || bound === '' || typeof bound === 'number') return undefined
  return bound === 'today' ? today : bound
}

/** The values a choice field accepts. A yes or no field without options takes `yes` and `no`. */
export function optionValues(f: FieldSpec): string[] {
  if (f.options && f.options.length > 0) return f.options.map((o) => o.value)
  return f.type === 'yesno' ? [YES, NO] : []
}

function valueSchema(f: FieldSpec, today: string): z.ZodType {
  const missing = missingMessage(f)
  const text = z.string({ error: missing })
  const tooLong = (n: number) => z.maxLength(n, { error: t('forms.error.maxLength', { n }) })

  switch (f.type) {
    case 'number':
    case 'money': {
      let n = z.number()
      const min = numberBound(f.min)
      const max = numberBound(f.max)
      if (min !== undefined) n = n.min(min, { error: t('forms.error.min', { n: min }) })
      if (max !== undefined) n = n.max(max, { error: t('forms.error.max', { n: max }) })
      return text
        .regex(DECIMAL, { error: t('forms.error.number') })
        .transform(Number)
        .pipe(n)
    }
    case 'date': {
      let d: z.ZodType<string> = z.iso.date({ error: missing })
      const min = dateBound(f.min, today)
      const max = dateBound(f.max, today)
      if (min !== undefined) {
        const error = min === today ? t('forms.error.dateMinToday') : t('forms.error.dateMin', { date: min })
        d = d.refine((v) => v >= min, { error })
      }
      if (max !== undefined) {
        const error = max === today ? t('forms.error.dateMaxToday') : t('forms.error.dateMax', { date: max })
        d = d.refine((v) => v <= max, { error })
      }
      return d
    }
    case 'select':
    case 'yesno': {
      const allowed = optionValues(f)
      return text.refine((v) => allowed.includes(v), { error: missing })
    }
    case 'colour':
      return text.regex(HEX_COLOUR, { error: t('forms.error.colour') })
    case 'email': {
      const email = z.email({
        error: (issue) => (issue.input === undefined ? missing : t('forms.error.email')),
      })
      return withRules(f.maxLength ? email.check(tooLong(f.maxLength)) : email, f)
    }
    default:
      return withRules(f.maxLength ? text.check(tooLong(f.maxLength)) : text, f)
  }
}

/** The field's own rules, after the built-in checks; the first one that fails gives the message. */
function withRules(schema: z.ZodType<string>, f: FieldSpec): z.ZodType<string> {
  let out = schema
  for (const { test, message } of f.rules ?? []) {
    out = out.refine((v) => (typeof test === 'function' ? test(v) : test.test(v)), { error: message })
  }
  return out
}

/** The zod schema for one field: blank is missing, and missing is an error only when the field is required. */
export function fieldSchema(f: FieldSpec, today: string): z.ZodType {
  const value = valueSchema(f, today)
  return z.preprocess(normalise, f.required ? value : value.optional())
}

/** The message for the first problem with `value`, or null when it is fine. Read-only fields are never checked. */
export function validateField(f: FieldSpec, value: unknown, today: string): string | null {
  if (f.type === 'readonly') return null
  const result = fieldSchema(f, today).safeParse(value)
  if (result.success) return null
  return result.error.issues[0]?.message ?? missingMessage(f)
}

/** One message per field that fails. Fields hidden by `showWhen` are not checked. */
export function validateValues(fields: FieldSpec[], values: Record<string, unknown>, today: string): FormErrors {
  const errors: FormErrors = {}
  for (const f of fields) {
    if (!isFieldShown(f, values)) continue
    const message = validateField(f, values[f.name], today)
    if (message) errors[f.name] = message
  }
  return errors
}
