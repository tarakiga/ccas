'use client'

import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/platform/messages'
import { NO, YES, type FieldSpec } from '@/lib/platform/forms/types'

export interface FieldInputProps {
  field: FieldSpec
  /** The input's id. Hints and errors use `${id}-hint` and `${id}-error`. */
  id: string
  value: string
  error?: string | null
  /** Today as `YYYY-MM-DD`, for date fields bounded by `'today'`. */
  today: string
  onChange: (value: string) => void
  onBlur?: () => void
  className?: string
}

const CONTROL =
  'block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]'

function controlClass(error?: string | null): string {
  return cn(CONTROL, error ? 'border-red-600' : 'border-slate-300')
}

function dateBound(bound: number | string | undefined, today: string): string | undefined {
  if (typeof bound !== 'string' || bound === '') return undefined
  return bound === 'today' ? today : bound
}

function LabelSuffix({ field }: { field: FieldSpec }) {
  if (field.type === 'readonly') return null
  return field.required ? (
    <span aria-hidden="true" className="ml-0.5 text-red-600">
      *
    </span>
  ) : (
    <span className="ml-1 font-normal text-slate-500">{t('forms.optional')}</span>
  )
}

/**
 * One form field from its definition: a `<label for>`, the control, then the
 * hint and the error, both linked with `aria-describedby`. The error sets
 * `aria-invalid`. Required fields show a red asterisk, optional ones say so.
 */
export function FieldInput({ field, id, value, error, today, onChange, onBlur, className }: FieldInputProps) {
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const labelId = `${id}-label`
  const hint = typeof field.hint === 'function' ? field.hint(value) : field.hint
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined
  const common = {
    'aria-describedby': describedBy,
    'aria-invalid': error ? true : undefined,
    'aria-required': field.required ? true : undefined,
    onBlur,
  }
  const autoComplete = field.autoComplete ?? (field.type === 'email' ? 'email' : 'off')
  const labelClass = 'block text-sm font-medium text-slate-800'

  let control: ReactNode
  let label: ReactNode = (
    <label id={labelId} htmlFor={id} className={labelClass}>
      {field.label}
      <LabelSuffix field={field} />
    </label>
  )

  switch (field.type) {
    case 'textarea':
      control = (
        <textarea
          id={id}
          name={field.name}
          rows={3}
          value={value}
          placeholder={field.placeholder}
          autoComplete={autoComplete}
          className={controlClass(error)}
          onChange={(e) => onChange(e.target.value)}
          {...common}
        />
      )
      break
    case 'number':
    case 'money':
      control = (
        <input
          id={id}
          name={field.name}
          type="text"
          inputMode="decimal"
          value={value}
          placeholder={field.placeholder}
          autoComplete={autoComplete}
          className={controlClass(error)}
          onChange={(e) => onChange(e.target.value)}
          {...common}
        />
      )
      break
    case 'date':
      control = (
        <input
          id={id}
          name={field.name}
          type="date"
          value={value}
          min={dateBound(field.min, today)}
          max={dateBound(field.max, today)}
          autoComplete={autoComplete}
          className={controlClass(error)}
          onChange={(e) => onChange(e.target.value)}
          {...common}
        />
      )
      break
    case 'select':
      control = (
        <select
          id={id}
          name={field.name}
          value={value}
          autoComplete={autoComplete}
          className={controlClass(error)}
          onChange={(e) => onChange(e.target.value)}
          {...common}
        >
          <option value="">{t('forms.select.placeholder')}</option>
          {(field.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )
      break
    case 'yesno': {
      const options = field.options?.length
        ? field.options
        : [
            { value: YES, label: t('forms.yes') },
            { value: NO, label: t('forms.no') },
          ]
      label = null
      control = (
        <fieldset
          role="radiogroup"
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          aria-required={field.required ? true : undefined}
        >
          <legend id={labelId} className={labelClass}>
            {field.label}
            <LabelSuffix field={field} />
          </legend>
          <div className="mt-1 flex flex-wrap gap-4">
            {options.map((o, i) => {
              const optionId = i === 0 ? id : `${id}-${i}`
              return (
                <label key={o.value} htmlFor={optionId} className="inline-flex items-center gap-2 text-sm text-slate-900">
                  <input
                    id={optionId}
                    type="radio"
                    name={field.name}
                    value={o.value}
                    checked={value === o.value}
                    onChange={() => onChange(o.value)}
                    onBlur={onBlur}
                    className="h-4 w-4 accent-[var(--brand,#0066FF)]"
                  />
                  {o.label}
                </label>
              )
            })}
          </div>
        </fieldset>
      )
      break
    }
    case 'colour': {
      // The swatches pick a colour; the hex field (which carries the id, so the
      // label and error focus land on it) takes any other.
      const current = value.trim().toUpperCase()
      label = null
      control = (
        <fieldset aria-describedby={describedBy}>
          <legend id={labelId} className={labelClass}>
            {field.label}
            <LabelSuffix field={field} />
          </legend>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {(field.options ?? []).map((o) => {
              const chosen = current === o.value.toUpperCase()
              return (
                <button
                  key={o.value}
                  type="button"
                  aria-label={o.label}
                  title={o.label}
                  aria-pressed={chosen}
                  onClick={() => onChange(o.value)}
                  style={{ backgroundColor: o.value }}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full border-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)] focus-visible:ring-offset-2',
                    chosen ? 'border-slate-900 ring-2 ring-slate-900 ring-offset-2' : 'border-white',
                  )}
                >
                  {chosen ? <Check aria-hidden="true" className="h-4 w-4 text-white drop-shadow" /> : null}
                </button>
              )
            })}
            <label htmlFor={id} className="sr-only">
              {t('forms.colour.hex', { label: field.label })}
            </label>
            <input
              id={id}
              name={field.name}
              type="text"
              value={value}
              maxLength={7}
              spellCheck={false}
              placeholder={field.placeholder}
              autoComplete={autoComplete}
              className={cn(controlClass(error), 'w-32 font-mono')}
              onChange={(e) => onChange(e.target.value)}
              {...common}
            />
          </div>
        </fieldset>
      )
      break
    }
    case 'readonly':
      label = (
        <p id={labelId} className={labelClass}>
          {field.label}
        </p>
      )
      control = (
        <p id={id} aria-labelledby={labelId} className="py-2 text-sm text-slate-900">
          {field.readOnlyText ?? value}
        </p>
      )
      break
    default:
      control = (
        <input
          id={id}
          name={field.name}
          type={field.type === 'email' ? 'email' : 'text'}
          value={value}
          placeholder={field.placeholder}
          autoComplete={autoComplete}
          className={controlClass(error)}
          onChange={(e) => onChange(e.target.value)}
          {...common}
        />
      )
  }

  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      {label}
      {control}
      {hint ? (
        <p id={hintId} className="text-sm text-slate-600">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  )
}
