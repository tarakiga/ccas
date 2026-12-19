'use client'

import { Check } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'
import { ApiError } from '@/lib/platform/api/client'
import { t } from '@/lib/platform/messages'
import { isFullWidth, planLayout } from '@/lib/platform/forms/plan'
import { isFieldShown, NO, YES, type FieldSpec, type FormErrors, type FormValues, type SectionSpec } from '@/lib/platform/forms/types'
import { todayIso, validateField, validateValues } from '@/lib/platform/forms/validate'
import { Dialog } from '../ui/Dialog'
import { ErrorSummary, type SummaryItem } from './ErrorSummary'
import { FieldInput } from './FieldInput'

/** How long typing must pause before a field is checked again. */
export const VALIDATE_DEBOUNCE_MS = 300

export interface FormDialogProps {
  title: string
  subtitle?: string
  /** `create` walks through steps with a review; `edit` shows the sections as free tabs. */
  mode: 'create' | 'edit'
  sections: SectionSpec[]
  initial: Record<string, unknown>
  /** The verb on the save button, such as "Create item". */
  ctaLabel: string
  footNote?: string
  /** Shown above the fields, under the error summary: notices and controls that are not fields. */
  intro?: ReactNode
  /** Saves the values. Reject with an `ApiError` to show the API's reply in place. */
  onSubmit: (values: FormValues) => Promise<void>
  onClose: () => void
  /** Today as `YYYY-MM-DD`. Defaults to the browser's date. */
  today?: string
  /** The height the form body may take before it changes layout. */
  available?: number
  /**
   * `dialog` (the default) opens the form in a modal. `page` puts the same form
   * on the page in a card, with the title as the page's heading; for forms that
   * have a route of their own.
   */
  presentation?: 'dialog' | 'page'
}

function toText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? YES : NO
  return String(value)
}

function initialValues(fields: FieldSpec[], initial: Record<string, unknown>): FormValues {
  const out: FormValues = {}
  for (const f of fields) if (f.type !== 'readonly') out[f.name] = toText(initial[f.name])
  return out
}

function displayValue(f: FieldSpec, value: string): string {
  if (f.type === 'readonly') return f.readOnlyText ?? value
  if (value.trim() === '') return t('forms.review.empty')
  if (f.type === 'select' || f.type === 'yesno') {
    const option = f.options?.find((o) => o.value === value)
    if (option) return option.label
    if (f.type === 'yesno' && value === YES) return t('forms.yes')
    if (f.type === 'yesno' && value === NO) return t('forms.no')
  }
  return value
}

type FocusRequest = { target: 'field'; name: string; n: number } | { target: 'summary' | 'heading'; n: number }

/**
 * A form in a dialog, laid out by `planLayout`: one column, two columns, or
 * steps. Create forms walk through the steps (checking each before moving on)
 * and end with a review when there are three or more; edit forms show the
 * steps as free tabs with the save button on each.
 *
 * Errors appear under their fields, a summary counts them and says nothing has
 * been saved, and focus moves to the first one. The API's 422 replies land on
 * the matching fields (jumping to their step); keys that match no field are
 * listed in the summary. While there is input or a save is in flight, Escape
 * and the backdrop are ignored so nothing is lost by accident; Cancel and the
 * close button still close.
 */
export function FormDialog({
  title,
  subtitle,
  mode,
  sections,
  initial,
  ctaLabel,
  footNote,
  intro,
  onSubmit,
  onClose,
  today: todayProp,
  available = 600,
  presentation = 'dialog',
}: FormDialogProps) {
  const formId = `form-${useId().replace(/:/g, '')}`
  const today = todayProp ?? todayIso()
  const plan = useMemo(() => planLayout(sections, available), [sections, available])
  const steps = plan.steps
  const isSteps = plan.mode === 'steps'
  const isWizard = isSteps && mode === 'create'
  const isTabs = isSteps && mode === 'edit'
  const hasReview = isWizard && steps.length >= 3
  const lastIndex = hasReview ? steps.length : steps.length - 1

  const fields = useMemo(() => steps.flatMap((s) => s.fields), [steps])
  const byName = useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields])
  const stepOf = useMemo(() => {
    const map = new Map<string, number>()
    steps.forEach((s, i) => s.fields.forEach((f) => map.set(f.name, i)))
    return map
  }, [steps])

  const [start] = useState(() => initialValues(fields, initial))
  const [values, setValues] = useState<FormValues>(start)
  const [errors, setErrors] = useState<FormErrors>({})
  const [others, setOthers] = useState<SummaryItem[]>([])
  const [failure, setFailure] = useState<string | null>(null)
  const [summaryShown, setSummaryShown] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const [done, setDone] = useState<Set<number>>(() => new Set())
  const [submitting, setSubmitting] = useState(false)
  const [focus, setFocus] = useState<FocusRequest | null>(null)

  const submittingRef = useRef(false)
  const touched = useRef(new Set<string>())
  /** For each field showing an API 422 message, the value the API refused. */
  const serverErrors = useRef(new Map<string, string>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const summaryRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusCount = useRef(0)

  const fieldId = (name: string) => `${formId}-${name}`
  const shown = (f: FieldSpec) => isFieldShown(f, values)
  const dirty = Object.keys(values).some((name) => values[name] !== start[name])
  const canDismiss = !dirty && !submitting

  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach((timer) => clearTimeout(timer))
  }, [])

  useEffect(() => {
    if (!focus) return
    if (focus.target === 'field') document.getElementById(fieldId(focus.name))?.focus()
    else if (focus.target === 'summary') summaryRef.current?.focus()
    else headingRef.current?.focus()
    // fieldId only depends on formId, which never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  function requestFocus(request: { target: 'field'; name: string } | { target: 'summary' | 'heading' }) {
    focusCount.current += 1
    setFocus({ ...request, n: focusCount.current } as FocusRequest)
  }

  function cancelTimers() {
    timers.current.forEach((timer) => clearTimeout(timer))
    timers.current.clear()
  }

  function setFieldError(name: string, message: string | null) {
    setErrors((prev) => {
      if ((prev[name] ?? null) === message) return prev
      const next = { ...prev }
      if (message) next[name] = message
      else delete next[name]
      return next
    })
  }

  /**
   * True while a field still holds the value the API refused: its message
   * stays until the value changes. Once it changes, the API's message is
   * forgotten and the client rules decide.
   */
  function keepsServerError(name: string, value: string): boolean {
    if (!serverErrors.current.has(name)) return false
    if (serverErrors.current.get(name) === value) return true
    serverErrors.current.delete(name)
    return false
  }

  function check(name: string, value: string) {
    const f = byName.get(name)
    if (!f || keepsServerError(name, value)) return
    setFieldError(name, validateField(f, value, today))
  }

  function onFieldChange(name: string, value: string) {
    setValues((prev) => ({ ...prev, [name]: value }))
    // A field this one hides takes its error (and any refused value) with it.
    for (const f of fields) {
      if (f.showWhen?.field === name && f.showWhen.value !== value) {
        serverErrors.current.delete(f.name)
        setFieldError(f.name, null)
      }
    }
    if (!touched.current.has(name) && !errors[name]) return
    const pending = timers.current.get(name)
    if (pending) clearTimeout(pending)
    timers.current.set(
      name,
      setTimeout(() => {
        timers.current.delete(name)
        check(name, value)
      }, VALIDATE_DEBOUNCE_MS),
    )
  }

  function onFieldBlur(name: string) {
    touched.current.add(name)
    const value = values[name] ?? ''
    if (value.trim() === '' && !errors[name]) return
    const pending = timers.current.get(name)
    if (pending) clearTimeout(pending)
    timers.current.delete(name)
    check(name, value)
  }

  /** The first field in form order that has an error. */
  function firstError(errs: FormErrors): string | undefined {
    return fields.find((f) => shown(f) && errs[f.name])?.name
  }

  function goToError(errs: FormErrors) {
    const name = firstError(errs)
    if (!name) return
    if (isSteps) setStepIndex(stepOf.get(name) ?? 0)
    requestFocus({ target: 'field', name })
  }

  function goToStep(index: number) {
    setStepIndex(index)
    requestFocus({ target: 'heading' })
  }

  function next() {
    const current = steps[stepIndex]
    const stepErrors = validateValues(current.fields, values, today)
    setErrors((prev) => {
      const out = { ...prev }
      for (const f of current.fields) {
        if (!keepsServerError(f.name, values[f.name] ?? '')) delete out[f.name]
      }
      return { ...out, ...stepErrors }
    })
    if (Object.keys(stepErrors).length > 0) {
      setDone((prev) => {
        const out = new Set(prev)
        out.delete(stepIndex)
        return out
      })
      goToError(stepErrors)
      return
    }
    setDone((prev) => new Set(prev).add(stepIndex))
    goToStep(stepIndex + 1)
  }

  async function submit() {
    if (submittingRef.current) return
    cancelTimers()
    serverErrors.current.clear()
    const all = validateValues(fields, values, today)
    setErrors(all)
    setOthers([])
    setFailure(null)
    if (Object.keys(all).length > 0) {
      setSummaryShown(true)
      goToError(all)
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    try {
      await onSubmit(values)
      setSummaryShown(false)
    } catch (e) {
      if (e instanceof ApiError && e.status === 422 && Object.keys(e.fieldErrors).length > 0) {
        const matched: FormErrors = {}
        const unmatched: SummaryItem[] = []
        for (const [key, message] of Object.entries(e.fieldErrors)) {
          const target = byName.get(key)
          if (target && target.type !== 'readonly' && shown(target)) {
            matched[key] = message
            serverErrors.current.set(key, values[key] ?? '')
          } else unmatched.push({ key, message })
        }
        setErrors(matched)
        setOthers(unmatched)
        setSummaryShown(true)
        if (firstError(matched)) goToError(matched)
        else requestFocus({ target: 'summary' })
      } else {
        // Never show ApiError.message: it is not written for people.
        setFailure(e instanceof ApiError && e.detail ? e.detail : t('forms.summary.failed'))
        setSummaryShown(true)
        requestFocus({ target: 'summary' })
      }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  function onFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (isWizard && stepIndex < lastIndex) next()
    else void submit()
  }

  const summaryItems: SummaryItem[] = summaryShown
    ? [
        ...fields
          .filter((f) => shown(f) && errors[f.name])
          .map((f) => ({ key: f.name, message: errors[f.name], targetId: fieldId(f.name) })),
        ...others,
      ]
    : []

  const stepNeedsAttention = (i: number) => i < steps.length && steps[i].fields.some((f) => shown(f) && errors[f.name])
  const hasRequired = fields.some((f) => f.required && f.type !== 'readonly')
  const onReview = hasReview && stepIndex === steps.length
  const isFinal = !isWizard || stepIndex === lastIndex
  const nextTitle = stepIndex + 1 < steps.length ? steps[stepIndex + 1].title : t('forms.review.title')
  const columns = plan.mode === 'two' ? 2 : 1

  function renderFields(section: SectionSpec) {
    return (
      <div className={cn('grid grid-cols-1 gap-x-4 gap-y-3', columns === 2 && 'sm:grid-cols-2')}>
        {section.fields.filter(shown).map((f) => (
          <FieldInput
            key={f.name}
            field={f}
            id={fieldId(f.name)}
            value={values[f.name] ?? ''}
            error={errors[f.name]}
            today={today}
            onChange={(v) => onFieldChange(f.name, v)}
            onBlur={() => onFieldBlur(f.name)}
            className={columns === 2 && isFullWidth(f) ? 'sm:col-span-2' : undefined}
          />
        ))}
      </div>
    )
  }

  function renderSection(section: SectionSpec, withHeadingRef: boolean) {
    return (
      <section
        key={section.id}
        aria-labelledby={section.title ? `${formId}-${section.id}-title` : undefined}
        className="space-y-3"
      >
        {section.title ? (
          <h3
            id={`${formId}-${section.id}-title`}
            ref={withHeadingRef ? headingRef : undefined}
            tabIndex={withHeadingRef ? -1 : undefined}
            className="text-base font-semibold text-slate-900 focus:outline-none"
          >
            {section.title}
          </h3>
        ) : null}
        {renderFields(section)}
      </section>
    )
  }

  function renderStepper() {
    const titles = [...steps.map((s) => s.title), ...(hasReview ? [t('forms.review.title')] : [])]
    return (
      <ol aria-label={t('forms.steps.label')} className="mb-4 flex flex-wrap gap-x-4 gap-y-2">
        {titles.map((stepTitle, i) => {
          const attention = stepNeedsAttention(i)
          const isDone = done.has(i) && !attention
          const current = i === stepIndex
          return (
            <li
              key={`${i}-${stepTitle}`}
              aria-current={current ? 'step' : undefined}
              className={cn('flex items-center gap-2 text-sm', current ? 'font-semibold text-slate-900' : 'text-slate-600')}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
                  attention
                    ? 'border-red-600 bg-red-600 text-white'
                    : isDone
                      ? 'border-[var(--brand,#0066FF)] bg-[var(--brand,#0066FF)] text-white'
                      : current
                        ? 'border-[var(--brand,#0066FF)] text-[var(--brand,#0066FF)] ring-2 ring-[var(--brand,#0066FF)]/30'
                        : 'border-slate-300 text-slate-600',
                )}
              >
                {attention ? '!' : isDone ? <Check className="h-3.5 w-3.5" /> : i + 1}
              </span>
              <span className={cn(current && 'underline underline-offset-4')}>{stepTitle}</span>
              {attention ? (
                <span className="sr-only">{t('forms.steps.attention')}</span>
              ) : isDone ? (
                <span className="sr-only">{t('forms.steps.done')}</span>
              ) : null}
            </li>
          )
        })}
      </ol>
    )
  }

  function renderReview() {
    return (
      <div className="space-y-4">
        <div>
          <h3 ref={headingRef} tabIndex={-1} className="text-base font-semibold text-slate-900 focus:outline-none">
            {t('forms.review.title')}
          </h3>
          <p className="text-sm text-slate-600">{t('forms.review.intro')}</p>
        </div>
        {steps.map((section, i) => (
          <section key={section.id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-start justify-between gap-3">
              <h4 className="text-sm font-semibold text-slate-900">{section.title}</h4>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t('forms.review.changeSection', { section: section.title })}
                onClick={() => goToStep(i)}
              >
                {t('forms.review.change')}
              </Button>
            </div>
            <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              {section.fields.filter(shown).map((f) => (
                <div key={f.name} className="contents">
                  <dt className="text-slate-600">{f.label}</dt>
                  <dd className="break-words text-slate-900">{displayValue(f, values[f.name] ?? '')}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    )
  }

  function onTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 }
    let target: number | null = null
    if (e.key in moves) target = (stepIndex + moves[e.key] + steps.length) % steps.length
    else if (e.key === 'Home') target = 0
    else if (e.key === 'End') target = steps.length - 1
    if (target === null) return
    e.preventDefault()
    setStepIndex(target)
    document.getElementById(`${formId}-tab-${target}`)?.focus()
  }

  function renderTabs() {
    return (
      <>
        <div
          role="tablist"
          aria-label={t('forms.tabs.label')}
          onKeyDown={onTabKeyDown}
          className="mb-4 flex flex-wrap gap-x-1 border-b border-slate-200"
        >
          {steps.map((section, i) => {
            const selected = i === stepIndex
            const attention = stepNeedsAttention(i)
            return (
              <button
                key={section.id}
                id={`${formId}-tab-${i}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`${formId}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setStepIndex(i)}
                className={cn(
                  '-mb-px border-b-2 px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]',
                  selected
                    ? 'border-[var(--brand,#0066FF)] font-semibold text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900',
                )}
              >
                {section.title}
                {attention ? (
                  <>
                    <span aria-hidden="true" className="ml-1 font-bold text-red-700">
                      !
                    </span>
                    <span className="sr-only">{t('forms.steps.attention')}</span>
                  </>
                ) : null}
              </button>
            )
          })}
        </div>
        <div id={`${formId}-panel`} role="tabpanel" aria-labelledby={`${formId}-tab-${stepIndex}`}>
          {renderFields(steps[stepIndex])}
        </div>
      </>
    )
  }

  let body
  if (isTabs) body = renderTabs()
  else if (isWizard)
    body = (
      <>
        {renderStepper()}
        {onReview ? renderReview() : renderSection(steps[stepIndex], true)}
      </>
    )
  else body = <div className="space-y-6">{steps.map((s) => renderSection(s, false))}</div>

  const footer = (
    <div className="flex w-full flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 space-y-0.5 text-sm text-slate-600">
        {hasRequired ? (
          <p>
            <span aria-hidden="true" className="mr-1 text-red-600">
              *
            </span>
            <span>{t('forms.required')}</span>
          </p>
        ) : null}
        {footNote ? <p>{footNote}</p> : null}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
          {t('forms.cancel')}
        </Button>
        {isWizard && stepIndex > 0 ? (
          <Button type="button" variant="outline" onClick={() => goToStep(stepIndex - 1)} disabled={submitting}>
            {t('forms.back')}
          </Button>
        ) : null}
        {isFinal ? (
          <Button
            key="save"
            type="submit"
            form={formId}
            // Not the Button's `loading`: its built-in text is not from the catalogue.
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="bg-[var(--brand,#0066FF)] hover:bg-[var(--brand,#0066FF)] focus:ring-[var(--brand,#0066FF)]"
          >
            {ctaLabel}
          </Button>
        ) : (
          <Button
            key="next"
            type="submit"
            form={formId}
            className="bg-[var(--brand,#0066FF)] hover:bg-[var(--brand,#0066FF)] focus:ring-[var(--brand,#0066FF)]"
          >
            {t('forms.next', { section: nextTitle })}
          </Button>
        )}
      </div>
    </div>
  )

  const form = (
    <form id={formId} noValidate onSubmit={onFormSubmit}>
      <ErrorSummary
        ref={summaryRef}
        items={summaryItems}
        failure={summaryShown ? failure : null}
        onSelect={(name) => goToError({ [name]: errors[name] })}
      />
      {intro ? <div className="mb-4 space-y-3">{intro}</div> : null}
      {body}
    </form>
  )

  if (presentation === 'page') {
    return (
      <section aria-labelledby={`${formId}-title`} className="rounded-xl border border-slate-200 bg-white text-slate-900">
        <div className="border-b border-slate-200 px-6 py-4">
          <h1 id={`${formId}-title`} className="break-words text-2xl font-semibold">
            {title}
          </h1>
          {subtitle ? <p className="mt-1 break-words text-sm text-slate-600">{subtitle}</p> : null}
        </div>
        <div className="px-6 py-4">{form}</div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-6 py-3">{footer}</div>
      </section>
    )
  }

  return (
    <Dialog
      open
      title={title}
      subtitle={subtitle}
      // The header X waits like Cancel does: closing mid-request would hide a refusal.
      onClose={() => {
        if (!submittingRef.current) onClose()
      }}
      footer={footer}
      size={plan.mode === 'one' ? 'md' : 'wide'}
      dismissOnBackdrop={canDismiss}
      dismissOnEscape={canDismiss}
    >
      {form}
    </Dialog>
  )
}
