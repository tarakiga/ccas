import { planLayout } from './plan'
import type { FieldSpec, SectionSpec } from './types'

function fields(n: number, prefix: string, type: FieldSpec['type'] = 'text'): FieldSpec[] {
  return Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i}`, label: `${prefix} ${i}`, type }))
}

function section(id: string, n: number, type: FieldSpec['type'] = 'text'): SectionSpec {
  return { id, title: `Section ${id}`, fields: fields(n, id, type) }
}

describe('planLayout', () => {
  it('4 fields stay one column', () => {
    const plan = planLayout([section('a', 4)])
    expect(plan.mode).toBe('one')
    expect(plan.steps).toHaveLength(1)
    expect(plan.steps[0].fields).toHaveLength(4)
  })

  it('10 short fields become two columns', () => {
    const plan = planLayout([section('a', 10)])
    expect(plan.mode).toBe('two')
    expect(plan.steps).toHaveLength(1)
    expect(plan.steps[0].fields).toHaveLength(10)
  })

  it('three sections of 6 become steps', () => {
    const plan = planLayout([section('a', 6), section('b', 6), section('c', 6)])
    expect(plan.mode).toBe('steps')
    expect(plan.steps.map((s) => s.title)).toEqual(['Section a', 'Section b', 'Section c'])
  })

  it('section of 8 splits into two parts', () => {
    const plan = planLayout([section('a', 8), section('b', 6), section('c', 6)])
    expect(plan.mode).toBe('steps')
    expect(plan.steps.map((s) => s.title)).toEqual([
      'Section a, part 1',
      'Section a, part 2',
      'Section b',
      'Section c',
    ])
    expect(plan.steps[0].fields.map((f) => f.name)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(plan.steps[1].fields.map((f) => f.name)).toEqual(['a4', 'a5', 'a6', 'a7'])
    expect(new Set(plan.steps.map((s) => s.id)).size).toBe(4)
  })

  it('counts a textarea as a full-width taller row', () => {
    // One column: 32 + 3 * 124 = 404 fits.
    expect(planLayout([section('a', 3, 'textarea')]).mode).toBe('one')
    // Five textareas: 32 + 5 * 124 = 652 in one column and the same in two, so steps.
    expect(planLayout([section('a', 5, 'textarea')]).mode).toBe('steps')
  })

  it('honours the available height', () => {
    expect(planLayout([section('a', 4)], 200).mode).toBe('two')
  })
})
