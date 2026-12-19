import { applyTheme, isTheme, setPageTheme } from './theme'

function mockMedia(matches: boolean) {
  const listeners = new Set<() => void>()
  const media = {
    matches,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }
  window.matchMedia = jest.fn().mockReturnValue(media) as unknown as typeof window.matchMedia
  return { media, listeners }
}

afterEach(() => {
  document.documentElement.classList.remove('dark')
})

test('light and dark set the class straight away', () => {
  const root = document.createElement('html')
  applyTheme('dark', root)
  expect(root.classList.contains('dark')).toBe(true)
  applyTheme('light', root)
  expect(root.classList.contains('dark')).toBe(false)
})

test('system follows the device until stopped', () => {
  const { media, listeners } = mockMedia(true)
  const root = document.createElement('html')
  const stop = applyTheme('system', root)
  expect(root.classList.contains('dark')).toBe(true)
  media.matches = false
  listeners.forEach((fn) => fn())
  expect(root.classList.contains('dark')).toBe(false)
  stop()
  expect(listeners.size).toBe(0)
})

test('setPageTheme replaces the previous theme on <html>', () => {
  const { listeners } = mockMedia(false)
  setPageTheme('system')
  expect(listeners.size).toBe(1)
  setPageTheme('dark')
  expect(listeners.size).toBe(0)
  expect(document.documentElement.classList.contains('dark')).toBe(true)
})

test('isTheme', () => {
  expect(isTheme('system')).toBe(true)
  expect(isTheme('blue')).toBe(false)
})
