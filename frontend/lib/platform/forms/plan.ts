/**
 * Choosing a form's layout from its height.
 *
 * A form stays in one column if it fits the available height, else two
 * columns (fields in rows of two, a textarea on a row of its own) if that
 * fits. Otherwise each section becomes a step, and a section with more than
 * six fields is split into parts of even size.
 */
import { t } from '../messages'
import type { FieldSpec, SectionSpec } from './types'

export const FIELD_HEIGHT = 76
export const TEXTAREA_HEIGHT = 124
export const HEADING_HEIGHT = 32
export const MAX_FIELDS_PER_STEP = 6

export type LayoutMode = 'one' | 'two' | 'steps'
export type LayoutPlan = { mode: LayoutMode; steps: SectionSpec[] }

function fieldHeight(f: FieldSpec): number {
  return f.type === 'textarea' ? TEXTAREA_HEIGHT : FIELD_HEIGHT
}

/** A textarea takes a whole row in two columns. */
export function isFullWidth(f: FieldSpec): boolean {
  return f.type === 'textarea'
}

function oneColumnHeight(s: SectionSpec): number {
  return HEADING_HEIGHT + s.fields.reduce((sum, f) => sum + fieldHeight(f), 0)
}

function twoColumnHeight(s: SectionSpec): number {
  let height = HEADING_HEIGHT
  let pending: FieldSpec | null = null
  for (const f of s.fields) {
    if (isFullWidth(f)) {
      if (pending) height += fieldHeight(pending)
      pending = null
      height += fieldHeight(f)
    } else if (pending) {
      height += Math.max(fieldHeight(pending), fieldHeight(f))
      pending = null
    } else {
      pending = f
    }
  }
  if (pending) height += fieldHeight(pending)
  return height
}

function split(section: SectionSpec): SectionSpec[] {
  const count = section.fields.length
  if (count <= MAX_FIELDS_PER_STEP) return [section]
  const parts = Math.ceil(count / MAX_FIELDS_PER_STEP)
  const out: SectionSpec[] = []
  let start = 0
  for (let i = 0; i < parts; i++) {
    // Even parts: the earlier parts take the remainder.
    const size = Math.ceil((count - start) / (parts - i))
    out.push({
      id: `${section.id}-part-${i + 1}`,
      title: t('forms.part', { title: section.title, n: i + 1 }),
      fields: section.fields.slice(start, start + size),
    })
    start += size
  }
  return out
}

export function planLayout(sections: SectionSpec[], available = 600): LayoutPlan {
  const sum = (height: (s: SectionSpec) => number) => sections.reduce((total, s) => total + height(s), 0)
  if (sum(oneColumnHeight) <= available) return { mode: 'one', steps: sections }
  if (sum(twoColumnHeight) <= available) return { mode: 'two', steps: sections }
  return { mode: 'steps', steps: sections.flatMap(split) }
}
