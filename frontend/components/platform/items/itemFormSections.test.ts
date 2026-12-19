import type { WorkflowField } from '@/lib/platform/api/endpoints/items'
import type { Branch, OptionList } from '@/lib/platform/api/types'
import { makeWorkspace } from '@/lib/platform/session/testing'
import { BRANCH, REFERENCE, itemFormSections, valueName, type ItemFormContext } from './itemFormSections'

function field(key: string, label: string, position: number, o: Partial<WorkflowField> = {}): WorkflowField {
  return {
    id: `f-${key}`,
    key,
    label,
    type: 'text',
    required: false,
    group: 'Order',
    on_create: true,
    option_list_id: null,
    key_date: false,
    position,
    step_id: null,
    ...o,
  }
}

const LISTS: OptionList[] = [
  {
    id: 'l-port',
    name: 'Port of entry',
    system: false,
    template_code: null,
    key: null,
    values: [
      { id: 'v-sohar', label: 'Sohar', position: 1, archived_at: null, colour: null },
      { id: 'v-old', label: 'Old port', position: 0, archived_at: '2026-01-01T00:00:00Z', colour: null },
      { id: 'v-duqm', label: 'Duqm', position: 2, archived_at: null, colour: null },
    ],
  },
  { id: 'l-empty', name: 'Incoterm', system: false, template_code: null, key: null, values: [] },
]

const BRANCHES: Branch[] = [
  { id: 'b1', name: 'Muscat', city: 'Muscat', kind: 'branch', archived_at: null },
  { id: 'b2', name: 'Sohar', city: 'Sohar', kind: 'branch', archived_at: null },
  { id: 'b3', name: 'Closed', city: null, kind: 'branch', archived_at: '2026-01-01T00:00:00Z' },
]

const FIELDS: WorkflowField[] = [
  field('supplier', 'Supplier', 0, { required: true }),
  field('eta', 'Arrival date', 1, { type: 'date', key_date: true, group: 'Dates' }),
  field('notes', 'Notes', 2, { on_create: false, group: '' }),
  field('value', 'Invoice value', 3, { type: 'money', group: 'Money' }),
  field('port', 'Port', 4, { type: 'option', option_list_id: 'l-port' }),
  field('step_only', 'Step field', 5, { step_id: 's1' }),
]

function ctx(o: Partial<ItemFormContext> = {}): ItemFormContext {
  return {
    mode: 'create',
    optionLists: LISTS,
    branches: BRANCHES,
    workspace: makeWorkspace({ branch_ids: ['b1', 'b2', 'b3'] }),
    keyDateName: 'Arrival date',
    currency: 'OMR',
    people: [],
    dateText: (iso) => `on ${iso}`,
    ...o,
  }
}

const all = (sections: ReturnType<typeof itemFormSections>) => sections.flatMap((s) => s.fields)
const byName = (sections: ReturnType<typeof itemFormSections>, name: string) => all(sections).find((f) => f.name === name)

test('create uses on_create fields only and reference placeholder', () => {
  const sections = itemFormSections(FIELDS, ctx())
  const names = all(sections).map((f) => f.name)
  expect(names).toEqual([REFERENCE, BRANCH, valueName('supplier'), valueName('port'), valueName('eta'), valueName('value')])
  expect(sections.map((s) => s.title)).toEqual(['Order', 'Dates', 'Money'])

  const reference = byName(sections, REFERENCE)!
  expect(reference.type).toBe('readonly')
  expect(reference.readOnlyText).toBe('Assigned when you save')

  const branch = byName(sections, BRANCH)!
  expect(branch.type).toBe('select')
  expect(branch.required).toBe(true)
  expect(branch.options).toEqual([
    { value: 'b1', label: 'Muscat' },
    { value: 'b2', label: 'Sohar' },
  ])

  const keyDate = byName(sections, valueName('eta'))!
  expect(keyDate.type).toBe('date')
  expect(keyDate.required).toBe(true)
  expect(keyDate.hint).toBe('Step targets can be counted from this date. Later changes are limited and audited.')

  const supplier = byName(sections, valueName('supplier'))!
  expect(supplier).toMatchObject({ type: 'text', required: true, maxLength: 80 })
})

test('edit shows all fields with branch and key date read only', () => {
  const sections = itemFormSections(
    FIELDS,
    ctx({ mode: 'edit', item: { reference: 'SHP-7', branch_id: 'b2', key_date: '2026-12-20' } }),
  )
  const names = all(sections).map((f) => f.name)
  expect(names).toEqual([
    REFERENCE,
    BRANCH,
    valueName('supplier'),
    valueName('port'),
    valueName('eta'),
    valueName('notes'),
    valueName('value'),
  ])
  // An empty group goes into "<Item> details".
  expect(sections.map((s) => s.title)).toEqual(['Order', 'Dates', 'Shipment details', 'Money'])

  expect(byName(sections, REFERENCE)).toMatchObject({ type: 'readonly', readOnlyText: 'SHP-7' })
  expect(byName(sections, BRANCH)).toMatchObject({
    type: 'readonly',
    readOnlyText: 'Sohar',
    hint: 'Set when the shipment is created. Moving it to another branch changes who owns its open steps, so it is not part of this form.',
  })
  expect(byName(sections, valueName('eta'))).toMatchObject({
    type: 'readonly',
    readOnlyText: 'on 2026-12-20',
    hint: 'Changed with "Update arrival date", so that every change is counted and has a reason.',
  })
})

test('money label carries currency', () => {
  const sections = itemFormSections(FIELDS, ctx())
  expect(byName(sections, valueName('value'))).toMatchObject({ type: 'money', label: 'Invoice value (OMR)', min: 0 })
  const plain = itemFormSections(FIELDS, ctx({ currency: null }))
  expect(byName(plain, valueName('value'))?.label).toBe('Invoice value')
})

test('archived option values hidden', () => {
  const sections = itemFormSections(FIELDS, ctx())
  expect(byName(sections, valueName('port'))?.options).toEqual([
    { value: 'v-sohar', label: 'Sohar' },
    { value: 'v-duqm', label: 'Duqm' },
  ])
})

test('empty option list shows hint', () => {
  const fields = [field('incoterm', 'Incoterm', 0, { type: 'option', option_list_id: 'l-empty' })]
  const sections = itemFormSections(fields, ctx())
  expect(byName(sections, valueName('incoterm'))).toMatchObject({
    type: 'select',
    options: [],
    hint: 'This list has no options yet. Add them in Admin, Option lists.',
  })
})

test('numbers, people, yes or no and long text map to their inputs', () => {
  const fields = [
    field('count', 'Packages', 0, { type: 'number' }),
    field('agent', 'Agent', 1, { type: 'person' }),
    field('insured', 'Insured', 2, { type: 'yes_no' }),
    field('remarks', 'Remarks', 3, { type: 'long_text' }),
    field('lines', 'Lines', 4, { type: 'lines' }),
  ]
  const sections = itemFormSections(fields, ctx({ people: [{ value: 'p1', label: 'Amy' }] }))
  expect(byName(sections, valueName('count'))).toMatchObject({ type: 'number', min: 0 })
  expect(byName(sections, valueName('agent'))).toMatchObject({ type: 'select', options: [{ value: 'p1', label: 'Amy' }] })
  expect(byName(sections, valueName('insured'))?.type).toBe('yesno')
  expect(byName(sections, valueName('remarks'))).toMatchObject({ type: 'textarea', maxLength: 2000 })
  // Line items have no input on this form yet.
  expect(byName(sections, valueName('lines'))).toBeUndefined()
})

test('edit keeps stored values that break the form limits', () => {
  const fields = [
    field('supplier', 'Supplier', 0),
    field('count', 'Packages', 1, { type: 'number' }),
    field('ok', 'Other', 2),
    field('remarks', 'Remarks', 3, { type: 'long_text' }),
  ]
  const item = {
    reference: 'SHP-7',
    branch_id: 'b1',
    key_date: null,
    values: { supplier: 'x'.repeat(81), count: '-2', ok: 'fine', remarks: 'y'.repeat(2001) },
  }
  const edit = itemFormSections(fields, ctx({ mode: 'edit', item }))
  expect(byName(edit, valueName('supplier'))?.maxLength).toBeUndefined()
  expect(byName(edit, valueName('remarks'))?.maxLength).toBeUndefined()
  expect(byName(edit, valueName('count'))?.min).toBeUndefined()
  // Values within the limits keep them, so a new value is still checked.
  expect(byName(edit, valueName('ok'))?.maxLength).toBe(80)
  const create = itemFormSections(fields, ctx())
  expect(byName(create, valueName('supplier'))?.maxLength).toBe(80)
  expect(byName(create, valueName('count'))?.min).toBe(0)
})
