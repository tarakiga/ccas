import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const script = path.join(__dirname, 'check-platform-strings.mjs')
let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'platform-strings-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function write(name: string, source: string): void {
  const file = path.join(dir, name)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, source)
}

function run() {
  return spawnSync(process.execPath, [script, dir], { encoding: 'utf8' })
}

test('a literal text node fails with file and line', () => {
  write('Bad.tsx', "export function Bad() {\n  return <p>Hello</p>\n}\n")
  const result = run()
  expect(result.status).toBe(1)
  expect(result.stdout).toMatch(/Bad\.tsx:2/)
})

test('text through t() passes', () => {
  write('Good.tsx', "import { t } from 'x'\nexport function Good() {\n  return <p>{t('x')}</p>\n}\n")
  const result = run()
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
})

test('literal strings in labelled attributes fail', () => {
  write(
    'nested/Attrs.tsx',
    [
      'export function A() {',
      '  return (',
      '    <div>',
      '      <input placeholder="For example: 12" />',
      "      <img alt={'Logo'} src=\"/x.png\" />",
      '      <button aria-label="Close" className="p-2" title={t(\'x\')} />',
      '    </div>',
      '  )',
      '}',
      '',
    ].join('\n'),
  )
  const result = run()
  expect(result.status).toBe(1)
  expect(result.stdout).toMatch(/Attrs\.tsx:4/)
  expect(result.stdout).toMatch(/Attrs\.tsx:5/)
  expect(result.stdout).toMatch(/Attrs\.tsx:6/)
})

test('punctuation, numbers and entities without letters pass; test files are skipped', () => {
  write('Punct.tsx', 'export function P() {\n  return <p>{1} / {2} &middot; :</p>\n}\n')
  write('Skip.test.tsx', 'export function S() {\n  return <p>Hello</p>\n}\n')
  const result = run()
  expect(result.stdout).toBe('')
  expect(result.status).toBe(0)
})
