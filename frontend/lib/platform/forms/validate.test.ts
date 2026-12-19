import type { FieldSpec } from './types'
import { validateField, validateValues } from './validate'

const TODAY = '2026-12-19'

function field(over: Partial<FieldSpec> & Pick<FieldSpec, 'type'>): FieldSpec {
  return { name: 'f', label: 'Customer Name', ...over }
}

describe('validateField required messages', () => {
  it('asks to enter a missing text value, with the label lower-cased', () => {
    expect(validateField(field({ type: 'text', required: true }), '', TODAY)).toBe('Enter the customer name.')
    expect(validateField(field({ type: 'text', required: true }), '   ', TODAY)).toBe('Enter the customer name.')
  })

  it('asks to enter a missing number and money value', () => {
    expect(validateField(field({ type: 'number', label: 'Quantity', required: true }), undefined, TODAY)).toBe(
      'Enter the quantity.',
    )
    expect(validateField(field({ type: 'money', label: 'Order Value', required: true }), null, TODAY)).toBe(
      'Enter the order value.',
    )
  })

  it('asks to choose a missing select and yes or no value', () => {
    const options = [{ value: 'a', label: 'Air' }]
    expect(validateField(field({ type: 'select', label: 'Mode', required: true, options }), '', TODAY)).toBe(
      'Choose the mode.',
    )
    expect(validateField(field({ type: 'yesno', label: 'Insured', required: true }), '', TODAY)).toBe(
      'Choose the insured.',
    )
  })

  it('asks to choose a date for a missing date', () => {
    expect(validateField(field({ type: 'date', label: 'ETA', required: true }), '', TODAY)).toBe(
      'Choose a date for the ETA.',
    )
  })

  it('keeps acronyms in capitals when lower-casing the label', () => {
    expect(validateField(field({ type: 'date', label: 'ETA', required: true }), '', TODAY)).toBe(
      'Choose a date for the ETA.',
    )
    expect(validateField(field({ type: 'text', label: 'Customer VAT ID', required: true }), '', TODAY)).toBe(
      'Enter the customer VAT ID.',
    )
    expect(validateField(field({ type: 'text', label: 'A Name', required: true }), '', TODAY)).toBe(
      'Enter the a name.',
    )
  })

  it('leaves an empty optional field alone', () => {
    expect(validateField(field({ type: 'text' }), '', TODAY)).toBeNull()
    expect(validateField(field({ type: 'number', min: 1 }), '', TODAY)).toBeNull()
  })

  it('never checks a read-only field', () => {
    expect(validateField(field({ type: 'readonly', required: true }), '', TODAY)).toBeNull()
  })
})

describe('validateField value messages', () => {
  it('asks for an email address in the right form', () => {
    const f = field({ type: 'email', label: 'Email' })
    expect(validateField(f, 'not-an-email', TODAY)).toBe('Enter an email address in the form name@company.com.')
    expect(validateField(f, 'sam@company.com', TODAY)).toBeNull()
  })

  it('asks for a number', () => {
    expect(validateField(field({ type: 'number' }), '12a', TODAY)).toBe('Enter a number.')
    expect(validateField(field({ type: 'money' }), 'ten', TODAY)).toBe('Enter a number.')
    expect(validateField(field({ type: 'money' }), '1250.500', TODAY)).toBeNull()
    expect(validateField(field({ type: 'number' }), 7, TODAY)).toBeNull()
  })

  it('keeps numbers inside min and max', () => {
    const f = field({ type: 'number', min: 1, max: 10 })
    expect(validateField(f, '0', TODAY)).toBe('Enter 1 or more.')
    expect(validateField(f, '11', TODAY)).toBe('Enter 10 or less.')
    expect(validateField(f, '10', TODAY)).toBeNull()
  })

  it('keeps dates on or after today', () => {
    const f = field({ type: 'date', min: TODAY })
    expect(validateField(f, '2026-12-18', TODAY)).toBe('Choose today or a later date.')
    expect(validateField(f, TODAY, TODAY)).toBeNull()
    expect(validateField(field({ type: 'date', min: 'today' }), '2026-12-01', TODAY)).toBe(
      'Choose today or a later date.',
    )
  })

  it('keeps dates on or before today', () => {
    const f = field({ type: 'date', max: 'today' })
    expect(validateField(f, '2026-12-20', TODAY)).toBe('Choose today or an earlier date.')
    expect(validateField(f, '2026-12-19', TODAY)).toBeNull()
  })

  it('treats a value that is not a date as missing a date', () => {
    expect(validateField(field({ type: 'date', label: 'ETA' }), '2026-13-40', TODAY)).toBe(
      'Choose a date for the ETA.',
    )
  })

  it('keeps text to the maximum length', () => {
    const f = field({ type: 'textarea', maxLength: 5 })
    expect(validateField(f, 'abcdef', TODAY)).toBe('Keep this to 5 characters or fewer.')
    expect(validateField(f, 'abcde', TODAY)).toBeNull()
  })

  it('only accepts listed options', () => {
    const f = field({ type: 'select', label: 'Mode', options: [{ value: 'air', label: 'Air' }] })
    expect(validateField(f, 'sea', TODAY)).toBe('Choose the mode.')
    expect(validateField(f, 'air', TODAY)).toBeNull()
    expect(validateField(field({ type: 'yesno', label: 'Insured' }), 'maybe', TODAY)).toBe('Choose the insured.')
    expect(validateField(field({ type: 'yesno', label: 'Insured' }), 'yes', TODAY)).toBeNull()
  })
})

describe('validateValues', () => {
  it('returns one message per invalid field', () => {
    const fields: FieldSpec[] = [
      { name: 'a', label: 'A', type: 'text', required: true },
      { name: 'b', label: 'B', type: 'number' },
      { name: 'c', label: 'C', type: 'text' },
    ]
    expect(validateValues(fields, { a: '', b: 'x', c: 'ok' }, TODAY)).toEqual({ a: 'Enter the a.', b: 'Enter a number.' })
  })
})

describe('colour fields, rules and fields shown on a condition', () => {
  it('takes a hex colour only', () => {
    const f = field({ type: 'colour', label: 'Brand colour', required: true })
    expect(validateField(f, '#0f766E', TODAY)).toBeNull()
    expect(validateField(f, '', TODAY)).toBe('Enter the brand colour.')
    for (const bad of ['0F766E', '#0F766', '#0F766EE', '#GGGGGG']) {
      expect(validateField(f, bad, TODAY)).toBe('Enter a colour as # and six letters or digits, for example #0066FF.')
    }
  })

  it('applies rules in order after the built-in checks', () => {
    const f = field({
      type: 'text',
      maxLength: 5,
      rules: [
        { test: /^[a-z]*$/, message: 'Lowercase only.' },
        { test: (v) => v.length >= 3, message: 'Three or more.' },
      ],
    })
    expect(validateField(f, 'abc', TODAY)).toBeNull()
    expect(validateField(f, 'Ab', TODAY)).toBe('Lowercase only.')
    expect(validateField(f, 'ab', TODAY)).toBe('Three or more.')
    expect(validateField(f, 'abcdef', TODAY)).toBe('Keep this to 5 characters or fewer.')
    // Optional and blank: no rule applies.
    expect(validateField(f, '', TODAY)).toBeNull()
  })

  it('skips a hidden field', () => {
    const other = field({ type: 'text', name: 'other', label: 'Other zone', required: true, showWhen: { field: 'zone', value: 'other' } })
    expect(validateValues([other], { zone: 'Asia/Muscat', other: '' }, TODAY)).toEqual({})
    expect(validateValues([other], { zone: 'other', other: '' }, TODAY)).toEqual({ other: 'Enter the other zone.' })
  })
})
