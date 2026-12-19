import { render, screen } from '@testing-library/react'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import type { Level } from '@/lib/platform/permissions'
import { guidesFor, HowToDialog } from './HowToDialog'

function titles(level: Level) {
  return guidesFor(level, 'shipment', 'Shipments').map((g) => g.title)
}

it('level 1 sees the Complete a step guide (ruling R7) and Follow an item', () => {
  expect(titles('1')).toEqual([
    'See where work is waiting',
    'Find the steps waiting for you',
    'Complete a step',
    'Follow an item',
  ])
})

it('auditor follows items and never completes steps', () => {
  expect(titles('auditor')).toContain('Follow an item')
  expect(titles('auditor')).not.toContain('Complete a step')
  expect(titles('auditor')).not.toContain('Create a new shipment')
})

it('level 2 completes and creates', () => {
  expect(titles('2')).toEqual([
    'See where work is waiting',
    'Find the steps waiting for you',
    'Complete a step',
    'Create a new shipment',
  ])
})

it('renders in a portal on document.body', () => {
  const { container } = render(
    <SessionWrapper session={makeSession({ level: '1' })}>
      <div data-testid="host">
        <HowToDialog open onClose={() => undefined} />
      </div>
    </SessionWrapper>,
  )
  const dialog = screen.getByRole('dialog', { name: 'How to' })
  expect(container.contains(dialog)).toBe(false)
  expect(screen.getByRole('heading', { name: 'Complete a step' })).toBeInTheDocument()
})
