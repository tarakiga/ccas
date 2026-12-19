/**
 * The message catalogue. Every user-visible string in the platform screens
 * comes from here through `t()`.
 *
 * Each screen area keeps its copy in its own `en/<area>.ts` file; add the file
 * to `mergeCatalogues(...)` below. Duplicate keys are an error.
 */
import audit from './en/audit'
import common from './en/common'
import forms from './en/forms'
import insights from './en/insights'
import item from './en/item'
import items from './en/items'
import itemForm from './en/item-form'
import metrics from './en/metrics'
import profile from './en/profile'
import signIn from './en/sign-in'
import staff from './en/staff'
import steps from './en/steps'
import shell from './en/shell'
import ui from './en/ui'
import work from './en/work'

export type Catalogue = Record<string, string>
export type MessageVars = Record<string, string | number>

export function mergeCatalogues(...parts: Catalogue[]): Catalogue {
  const out: Catalogue = {}
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      if (key in out) throw new Error(`Duplicate message key: ${key}`)
      out[key] = value
    }
  }
  return out
}

const catalogue: Catalogue = mergeCatalogues(common, signIn, shell, ui, forms, insights, metrics, work, items, item, steps, itemForm, profile, audit, staff)

/** Every message, merged (a copy): for checks over the whole catalogue. */
export function allMessages(): Catalogue {
  return { ...catalogue }
}

const plurals = new Intl.PluralRules('en')

function interpolate(message: string, vars?: MessageVars): string {
  if (!vars) return message
  return message.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  )
}

function lookup(messages: Catalogue, key: string, vars?: MessageVars): string | undefined {
  if (vars && typeof vars.count === 'number') {
    const form = plurals.select(vars.count) === 'one' ? 'one' : 'other'
    const chosen = messages[`${key}_${form}`] ?? messages[key] ?? messages[`${key}_other`]
    if (chosen !== undefined) return chosen
  }
  return messages[key]
}

/** `t()` against a given catalogue. Unknown keys throw under test and fall back to the key otherwise. */
export function translate(messages: Catalogue, key: string, vars?: MessageVars): string {
  const message = lookup(messages, key, vars)
  if (message === undefined) {
    if (process.env.NODE_ENV === 'test') throw new Error(`Unknown message key: ${key}`)
    return key
  }
  return interpolate(message, vars)
}

export function t(key: string, vars?: MessageVars): string {
  return translate(catalogue, key, vars)
}

/** Whether the catalogue has `key`, for copy that may or may not have a label (such as stored audit actions). */
export function hasMessage(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(catalogue, key)
}

/** The hook form of `t`, so a locale can be added later without touching components. */
export function useT(): typeof t {
  return t
}
