/**
 * Helpers for the platform end-to-end tests.
 *
 * The people are the seed's: `stack.mjs` writes them to .stack/people.json
 * right after `python -m app.platform.seed`, so no test hardcodes an email.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'

export { expect, test } from '@playwright/test'

export interface SeededPerson {
  email: string
  name: string
  role: string
  level: '1' | '2' | '3' | 'admin' | 'auditor'
  department: string | null
  branch: string | null
  /** The department this person heads, if any. */
  heads: string | null
  status: string
}

interface Seeded {
  admin: string
  people: SeededPerson[]
}

let cache: Seeded | null = null

function seeded(): Seeded {
  if (!cache) {
    const file = path.join(__dirname, '.stack', 'people.json')
    cache = JSON.parse(readFileSync(file, 'utf8')) as Seeded
  }
  return cache
}

/** The one seeded person matching every given property; fails when none or several match. */
export function person(match: Partial<SeededPerson>): SeededPerson {
  const found = seeded().people.filter((p) =>
    (Object.keys(match) as (keyof SeededPerson)[]).every((k) => p[k] === match[k]),
  )
  if (found.length !== 1) {
    throw new Error(`Expected one seeded person matching ${JSON.stringify(match)}, found ${found.length}`)
  }
  return found[0]
}

/** The seeded person with this full name. */
export function personNamed(name: string): SeededPerson {
  return person({ name })
}

/** The seed's administrator. */
export function admin(): SeededPerson {
  return person({ email: seeded().admin })
}

/**
 * Signs in on the development sign-in page (no password: the API issues a
 * development token for a seeded email) and waits for the app shell.
 */
export async function signInAs(page: Page, email: string): Promise<void> {
  await page.goto('/sign-in')
  await page.getByLabel('Work email').fill(email)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/sign-in'))
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
}

/** `YYYY-MM-DD`, `days` from today (the demo organisation runs on UTC). */
export function isoDay(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** The table row whose item link reads `reference`. */
export function rowFor(page: Page, reference: string): Locator {
  return page.getByRole('row').filter({ has: page.getByRole('link', { name: reference, exact: true }) })
}

/** The rows of the "Steps to complete" table that link to an item. */
export function workRows(page: Page): Locator {
  return page
    .getByRole('region', { name: 'Steps to complete' })
    .getByRole('row')
    .filter({ has: page.getByRole('link') })
}

/** The step-action toast (or form toast) matching `pattern`, once shown. */
export function toast(page: Page, pattern: RegExp): Locator {
  return page.getByRole('status').filter({ hasText: pattern })
}

/** The item reference of a work or items row (its first link). */
export async function referenceOf(row: Locator): Promise<string> {
  return (await row.getByRole('link').first().innerText()).trim()
}
