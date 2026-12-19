#!/usr/bin/env node
/**
 * Fails when a platform screen has user-visible text that does not go through t().
 *
 * Reports `file:line` for:
 *   - JSX text containing a letter, and
 *   - string literals containing a letter in the attributes title, placeholder,
 *     aria-label, alt and label.
 *
 * Scans `.tsx` files (not `*.test.tsx`) under the directories given as
 * arguments, or by default `app/(platform)` and `components/platform`.
 * Exits 1 when anything is found.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DIRS = [path.join(root, 'app', '(platform)'), path.join(root, 'components', 'platform')]
const ATTRIBUTES = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label'])
const LETTER = /\p{L}/u
const ENTITY = /&(#\d+|#x[0-9a-f]+|[a-z]+);/gi

function hasLetter(text) {
  return LETTER.test(text.replace(ENTITY, ''))
}

function tsxFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules') out.push(...tsxFiles(full))
    } else if (name.endsWith('.tsx') && !name.endsWith('.test.tsx')) {
      out.push(full)
    }
  }
  return out
}

function literalOf(initializer) {
  if (!initializer) return null
  if (ts.isStringLiteral(initializer)) return initializer
  if (ts.isJsxExpression(initializer) && initializer.expression) {
    const e = initializer.expression
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e
  }
  return null
}

function check(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const problems = []
  const report = (pos) => problems.push(source.getLineAndCharacterOfPosition(pos).line + 1)

  function visit(node) {
    if (node.kind === ts.SyntaxKind.JsxText) {
      if (hasLetter(node.text)) {
        const offset = node.text.search(/\S/)
        report(node.getStart(source) + Math.max(offset, 0))
      }
    } else if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(source)
      const literal = ATTRIBUTES.has(name) ? literalOf(node.initializer) : null
      if (literal && hasLetter(literal.text)) report(literal.getStart(source))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return problems
}

const dirs = process.argv.length > 2 ? process.argv.slice(2).map((d) => path.resolve(d)) : DEFAULT_DIRS
let failed = false
for (const dir of dirs) {
  for (const file of tsxFiles(dir)) {
    const shown = path.relative(process.cwd(), file).split(path.sep).join('/')
    for (const line of check(file)) {
      console.log(`${shown}:${line} user-visible text must come from t()`)
      failed = true
    }
  }
}
process.exit(failed ? 1 : 0)
