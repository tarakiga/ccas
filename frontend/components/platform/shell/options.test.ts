import type { OptionList } from '@/lib/platform/api/types'
import { escalationLabel, itemStatusLabel, riskLabel } from './options'

const none = () => undefined

const list: OptionList = {
  id: 'l1',
  name: 'Escalation level',
  system: true,
  template_code: 'starter',
  key: 'escalation_level',
  values: [
    { id: 'v3', label: 'Board', position: 3, archived_at: null, colour: '#DC2626' },
    { id: 'v0', label: 'Due soon', position: 0, archived_at: null, colour: '#6B7280' },
    { id: 'v1', label: 'Running late', position: 1, archived_at: null, colour: '#F59E0B' },
    { id: 'v2', label: 'Head of department', position: 2, archived_at: null, colour: '#F97316' },
  ],
}
const withList = (key: string) => (key === 'escalation_level' ? list : undefined)

it('maps backend ladder levels 1 to 4 onto list positions 0 to 3', () => {
  expect(escalationLabel(none, 0).label).toBe('Due')
  expect(escalationLabel(none, 1).label).toBe('Due')
  expect(escalationLabel(none, 2).label).toBe('Late')
  expect(escalationLabel(none, 3).label).toBe('With department head')
  expect(escalationLabel(none, 4).label).toBe('With management')
  expect(escalationLabel(none, 9).label).toBe('With management')
})

it('reads the option list by position', () => {
  expect(escalationLabel(withList, 1)).toEqual({ label: 'Due soon', colour: '#6B7280' })
  expect(escalationLabel(withList, 3)).toEqual({ label: 'Head of department', colour: '#F97316' })
  expect(escalationLabel(withList, 4)).toEqual({ label: 'Board', colour: '#DC2626' })
})

it('reads risk labels from the risk_level list, falling back to the template defaults', () => {
  expect(riskLabel(none, 'high')).toEqual({ label: 'High', colour: '#F97316' })
  const risk: OptionList = {
    ...list,
    key: 'risk_level',
    values: [
      { id: 'r0', label: 'Calm', position: 0, archived_at: null, colour: null },
      { id: 'r3', label: 'Severe', position: 3, archived_at: null, colour: '#000000' },
    ],
  }
  expect(riskLabel((key) => (key === 'risk_level' ? risk : undefined), 'low').label).toBe('Calm')
})

it('labels an item by the display_status the API worked out, never by risk', () => {
  const label = (display_status: 'open' | 'at_risk' | 'overdue' | 'closed', status = 'open') =>
    itemStatusLabel(none, { status, display_status }).label
  expect(label('open')).toBe('In progress')
  expect(label('at_risk')).toBe('At risk')
  expect(label('overdue')).toBe('Delayed')
  expect(label('closed', 'done')).toBe('Completed')
  expect(label('closed', 'cancelled')).toBe('Cancelled')
})
