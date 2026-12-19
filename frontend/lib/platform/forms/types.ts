/**
 * Form definitions. Item, step and key-date forms are built from the
 * template's field definitions as `SectionSpec`s; labels, hints and options
 * come from those definitions and option lists, never from code.
 */

export type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'money'
  | 'date'
  | 'select'
  | 'yesno'
  | 'email'
  | 'readonly'
  /** A hex colour: `options` are the swatches (value `#RRGGBB`, label the colour's name) plus a hex field. */
  | 'colour'

export type FieldOption = { value: string; label: string }

/** An extra check on a text field's trimmed value: a pattern it must match, or a test it must pass. */
export type FieldRule = { test: RegExp | ((value: string) => boolean); message: string }

export type FieldSpec = {
  name: string
  label: string
  type: FieldType
  required?: boolean
  options?: FieldOption[]
  /** Numbers: the lowest value. Dates: an ISO date, or `'today'`. */
  min?: number | string
  /** Numbers: the highest value. Dates: an ISO date, or `'today'`. */
  max?: number | string
  maxLength?: number
  /** Text and email fields: extra checks, applied in order after the built-in ones. */
  rules?: FieldRule[]
  /** Fixed text, or text built from the field's current value (for example a preview of an address). */
  hint?: string | ((value: string) => string)
  placeholder?: string
  readOnlyText?: string
  /** The message when a required field is left blank, for labels that read badly inside "Enter the {label}." */
  missingMessage?: string
  /** The native `autocomplete` value. Defaults to `email` for email fields and `off` otherwise. */
  autoComplete?: string
  /** Shown (and checked) only while another field holds the given value. */
  showWhen?: { field: string; value: string }
}

export type SectionSpec = { id: string; title: string; fields: FieldSpec[] }

/** Form values as the inputs hold them: strings keyed by field name. */
export type FormValues = Record<string, string>

export type FormErrors = Record<string, string>

/** The values a yes or no field stores. */
export const YES = 'yes'
export const NO = 'no'

/** Whether a field is shown for these values. Hidden fields are neither shown nor checked. */
export function isFieldShown(f: FieldSpec, values: Record<string, unknown>): boolean {
  if (!f.showWhen) return true
  return values[f.showWhen.field] === f.showWhen.value
}
