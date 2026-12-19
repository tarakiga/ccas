/**
 * The item form's sections, built from the workspace's item fields
 * (inventory §7). Labels come from the field definitions, options from the
 * option lists and branches, and the rest of the copy from the catalogue.
 *
 * - Sections follow the fields' `group`, in field order; fields with no group
 *   go into "<Item> details". The reference and the branch open the first
 *   section.
 * - Create asks only for the `on_create` fields (the API refuses the others);
 *   edit shows every item field.
 * - The key date is required on create. On edit it is read only: it changes
 *   with "Update <key date>", so every change is counted and has a reason.
 * - The branch is chosen on create and read only on edit.
 *
 * Limits mirror `fields/validate.py`: numbers and money are plain decimals,
 * dates ISO dates, options active values of the field's list, people active
 * people. The inventory's limits (`lib/platform/forms/limits.ts`: text up to
 * 80 characters, long text up to 2000, numbers and money 0 or more) are
 * checked here and by the API (`fields/validate.py`), on changed values only.
 * On edit, a stored value that already breaks one of these limits drops that
 * limit for its field, so older data never blocks saving another field.
 */
import type { WorkflowField } from '@/lib/platform/api/endpoints/items'
import type { Branch, OptionList, Workspace } from '@/lib/platform/api/types'
import { LONG_TEXT_MAX, NUMBER_MIN, TEXT_MAX } from '@/lib/platform/forms/limits'
import type { FieldOption, FieldSpec, SectionSpec } from '@/lib/platform/forms/types'
import { lower } from '@/lib/platform/forms/validate'
import { t } from '@/lib/platform/messages'

const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** The read-only reference's form name. */
export const REFERENCE = 'reference'
/** The branch's form name, as the API names it (`ItemCreate.branch_id`). */
export const BRANCH = 'branch_id'
const PREFIX = 'values.'

/** The form name for an item field's key. Kept apart from `reference` and `branch_id`. */
export const valueName = (key: string) => `${PREFIX}${key}`

/** The item field key for a form name, or null for the reference and the branch. */
export const keyOf = (name: string) => (name.startsWith(PREFIX) ? name.slice(PREFIX.length) : null)


export interface ItemFormContext {
  mode: 'create' | 'edit'
  optionLists: OptionList[]
  branches: Branch[]
  workspace: Workspace
  /** The key date field's label. */
  keyDateName: string
  /** The organisation's currency, for money labels. */
  currency: string | null
  /** Active people, for person fields. */
  people: FieldOption[]
  /** A date as the organisation writes it. */
  dateText: (iso: string) => string
  /** On edit: the item. */
  item?: { reference: string; branch_id: string; key_date: string | null; values?: Record<string, unknown> }
}

/** The item fields of the workflow (not step fields), in position order. */
export function itemFields(fields: WorkflowField[]): WorkflowField[] {
  return fields.filter((f) => f.step_id === null).sort((a, b) => a.position - b.position)
}

/** Active values of the list, in position order. Archived values are never offered. */
function listOptions(lists: OptionList[], listId: string | null): FieldOption[] {
  const list = lists.find((l) => l.id === listId)
  if (!list) return []
  return [...list.values]
    .filter((v) => v.archived_at === null)
    .sort((a, b) => a.position - b.position)
    .map((v) => ({ value: v.id, label: v.label }))
}

/** The workspace's open branches, as choices. */
export function branchOptions(branches: Branch[], workspace: Workspace): FieldOption[] {
  return branches
    .filter((b) => b.archived_at === null && workspace.branch_ids.includes(b.id))
    .map((b) => ({ value: b.id, label: b.name }))
}

/** An item field as a form field, or null when the form has no input for its type (line items, documents). */
/** On edit: the stored text is longer than `max`. */
function storedTooLong(f: WorkflowField, ctx: ItemFormContext, max: number): boolean {
  const stored = ctx.mode === 'edit' ? ctx.item?.values?.[f.key] : undefined
  return typeof stored === 'string' && stored.length > max
}

/** On edit: the stored number is below the form's minimum of 0. */
function storedNegative(f: WorkflowField, ctx: ItemFormContext): boolean {
  const stored = ctx.mode === 'edit' ? ctx.item?.values?.[f.key] : undefined
  if (stored === null || stored === undefined || String(stored).trim() === '') return false
  const n = Number(stored)
  return Number.isFinite(n) && n < 0
}

function fieldSpec(f: WorkflowField, ctx: ItemFormContext): FieldSpec | null {
  const base = { name: valueName(f.key), label: f.label, required: f.required }
  if (f.key_date) {
    if (ctx.mode === 'edit') {
      const date = ctx.item?.key_date
      return {
        ...base,
        type: 'readonly',
        readOnlyText: date ? ctx.dateText(date) : t('itemForm.keyDate.notSet'),
        hint: t('itemForm.keyDate.editHint', { keyDate: lower(ctx.keyDateName) }),
      }
    }
    return { ...base, type: 'date', required: true, hint: t('itemForm.keyDate.createHint') }
  }
  switch (f.type) {
    case 'text':
      return { ...base, type: 'text', maxLength: storedTooLong(f, ctx, TEXT_MAX) ? undefined : TEXT_MAX }
    case 'long_text':
      return { ...base, type: 'textarea', maxLength: storedTooLong(f, ctx, LONG_TEXT_MAX) ? undefined : LONG_TEXT_MAX }
    case 'number':
      return { ...base, type: 'number', min: storedNegative(f, ctx) ? undefined : NUMBER_MIN }
    case 'money':
      return {
        ...base,
        type: 'money',
        min: storedNegative(f, ctx) ? undefined : NUMBER_MIN,
        label: ctx.currency ? t('itemForm.money', { label: f.label, currency: ctx.currency }) : f.label,
      }
    case 'date':
      return { ...base, type: 'date' }
    case 'option': {
      const options = listOptions(ctx.optionLists, f.option_list_id)
      return { ...base, type: 'select', options, hint: options.length === 0 ? t('itemForm.emptyList') : undefined }
    }
    case 'yes_no':
      return { ...base, type: 'yesno' }
    case 'person':
      return { ...base, type: 'select', options: ctx.people }
    default:
      return null
  }
}

function builtIns(ctx: ItemFormContext): FieldSpec[] {
  const item = ctx.workspace.item_one
  if (ctx.mode === 'edit') {
    const branch = ctx.branches.find((b) => b.id === ctx.item?.branch_id)
    return [
      { name: REFERENCE, label: t('itemForm.reference'), type: 'readonly', readOnlyText: ctx.item?.reference ?? '' },
      {
        name: BRANCH,
        label: t('itemForm.branch'),
        type: 'readonly',
        readOnlyText: branch?.name ?? '',
        hint: t('itemForm.branch.editHint', { item }),
      },
    ]
  }
  return [
    { name: REFERENCE, label: t('itemForm.reference'), type: 'readonly', readOnlyText: t('itemForm.reference.assigned') },
    {
      name: BRANCH,
      label: t('itemForm.branch'),
      type: 'select',
      required: true,
      options: branchOptions(ctx.branches, ctx.workspace),
    },
  ]
}

export function itemFormSections(fields: WorkflowField[], ctx: ItemFormContext): SectionSpec[] {
  const shown = itemFields(fields).filter((f) => ctx.mode === 'edit' || f.on_create)
  const details = t('itemForm.details', { one: capitalise(ctx.workspace.item_one) })
  const sections: SectionSpec[] = []
  const byGroup = new Map<string, SectionSpec>()
  for (const f of shown) {
    const spec = fieldSpec(f, ctx)
    if (!spec) continue
    const group = (f.group ?? '').trim()
    let section = byGroup.get(group)
    if (!section) {
      section = { id: `section-${sections.length + 1}`, title: group || details, fields: [] }
      byGroup.set(group, section)
      sections.push(section)
    }
    section.fields.push(spec)
  }
  if (sections.length === 0) sections.push({ id: 'section-1', title: details, fields: [] })
  sections[0].fields.unshift(...builtIns(ctx))
  return sections
}
