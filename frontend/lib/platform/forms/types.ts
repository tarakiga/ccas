/**
 * Form definitions. Item, step and key-date forms are built from the
 * template's field definitions as `SectionSpec`s; labels, hints and options
 * come from those definitions and option lists, never from code.
 */

export type FieldType = 'text' | 'textarea' | 'number' | 'money' | 'date' | 'select' | 'yesno' | 'email' | 'readonly'

export type FieldOption = { value: string; label: string }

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
  hint?: string
  placeholder?: string
  readOnlyText?: string
  /** The message when a required field is left blank, for labels that read badly inside "Enter the {label}." */
  missingMessage?: string
  /** The native `autocomplete` value. Defaults to `email` for email fields and `off` otherwise. */
  autoComplete?: string
}

export type SectionSpec = { id: string; title: string; fields: FieldSpec[] }

/** Form values as the inputs hold them: strings keyed by field name. */
export type FormValues = Record<string, string>

export type FormErrors = Record<string, string>

/** The values a yes or no field stores. */
export const YES = 'yes'
export const NO = 'no'
