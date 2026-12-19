import { render, screen } from '@testing-library/react'

const replace = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: jest.fn() }),
  usePathname: () => '/admin/audit',
}))

import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import type { Level } from '@/lib/platform/permissions'
import { RequireLevel } from './RequireLevel'

function renderAs(level: Level) {
  return render(
    <SessionWrapper session={makeSession({ level })}>
      <RequireLevel allow={['admin', 'auditor']}>
        <p>secret page</p>
      </RequireLevel>
    </SessionWrapper>,
  )
}

beforeEach(() => replace.mockClear())

it('redirects level 1 from admin route', () => {
  renderAs('1')
  expect(screen.queryByText('secret page')).not.toBeInTheDocument()
  expect(replace).toHaveBeenCalledWith('/no-access')
})

it('renders children for an allowed level', () => {
  renderAs('auditor')
  expect(screen.getByText('secret page')).toBeInTheDocument()
  expect(replace).not.toHaveBeenCalled()
})
