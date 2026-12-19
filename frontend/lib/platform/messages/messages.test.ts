import { renderHook } from '@testing-library/react'
import { allMessages, mergeCatalogues, t, translate, useT } from './index'

const catalogue = mergeCatalogues(
  {
    'greeting': 'Hello {name}, you have {count} items',
    'files_one': '{count} file',
    'files_other': '{count} files',
  },
  { 'only.other_other': '{count} things' },
)

test('interpolates placeholders', () => {
  expect(translate(catalogue, 'greeting', { name: 'Sara', count: 3 })).toBe('Hello Sara, you have 3 items')
})

test('leaves unknown placeholders as they are', () => {
  expect(translate(catalogue, 'greeting', { count: 3 })).toBe('Hello {name}, you have 3 items')
})

test('chooses _one and _other by count', () => {
  expect(translate(catalogue, 'files', { count: 1 })).toBe('1 file')
  expect(translate(catalogue, 'files', { count: 0 })).toBe('0 files')
  expect(translate(catalogue, 'files', { count: 2 })).toBe('2 files')
  expect(translate(catalogue, 'only.other', { count: 1 })).toBe('1 things')
})

test('unknown key throws under test', () => {
  expect(() => translate(catalogue, 'no.such.key')).toThrow(/no\.such\.key/)
  expect(() => t('no.such.key')).toThrow(/no\.such\.key/)
})

test('unknown key returns the key outside tests', () => {
  const env = process.env as Record<string, string | undefined>
  const previous = env.NODE_ENV
  env.NODE_ENV = 'production'
  try {
    expect(translate(catalogue, 'no.such.key')).toBe('no.such.key')
  } finally {
    env.NODE_ENV = previous
  }
})

test('duplicate keys across catalogue files are rejected', () => {
  expect(() => mergeCatalogues({ a: 'x' }, { a: 'y' })).toThrow(/a/)
})

test('t reads the app catalogue', () => {
  expect(t('days.working', { count: 1 })).toBe('1 working day')
  expect(t('days.calendar', { count: 3 })).toBe('3 calendar days')
  expect(t('app.title')).toEqual(expect.any(String))
})

test('useT returns t', () => {
  const { result } = renderHook(() => useT())
  expect(result.current('days.working', { count: 2 })).toBe('2 working days')
})

test('no message contains an em dash (project rule: rewrite the sentence)', () => {
  const entries = Object.entries(allMessages())
  expect(entries.length).toBeGreaterThan(100)
  expect(entries.filter(([, value]) => value.includes('\u2014')).map(([key]) => key)).toEqual([])
})
