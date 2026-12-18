import { brandColour, brandPalette, contrastRatio, sidebarStyle } from './branding'
import type { Organisation } from './api/types'

function org(colours: Record<string, string>): Organisation {
  return {
    id: 'o1',
    name: 'Example',
    display_name: 'Example',
    subdomain: 'example',
    tagline: null,
    logo_url: null,
    colours,
    time_zone: 'UTC',
    working_week: [1, 2, 3, 4, 5],
    settings: {},
  }
}

test('contrastRatio of white and black is 21', () => {
  expect(contrastRatio('#FFFFFF', '#000000')).toBe(21)
  expect(contrastRatio('#000000', '#FFFFFF')).toBe(21)
  expect(contrastRatio('#0066FF', '#0066FF')).toBe(1)
})

test('#0066FF gives white onBrand', () => {
  const p = brandPalette('#0066FF', 'dark')
  expect(p.onBrand).toBe('#FFFFFF')
  expect(p.vars['--brand']).toBe('#0066FF')
  expect(p.contrast).toBeGreaterThanOrEqual(4.5)
  expect(p.link).toBe('#0066FF')
  expect(p.sidebar).toBe('#0F172A')
})

test('brandPalette uses dark text when contrast is below 4.5', () => {
  const p = brandPalette('#FDE68A', 'dark')
  expect(contrastRatio('#FDE68A', '#FFFFFF')).toBeLessThan(4.5)
  expect(p.onBrand).toBe('#0F172A')
  expect(p.contrast).toBeCloseTo(contrastRatio('#FDE68A', '#0F172A'), 5)
})

test('the link for #FDE68A has contrast at least 4.5 on white', () => {
  const p = brandPalette('#FDE68A', 'dark')
  expect(p.link).not.toBe('#FDE68A')
  expect(contrastRatio(p.link, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
})

test('the tinted sidebar differs from dark', () => {
  const dark = brandPalette('#0F766E', 'dark')
  const tinted = brandPalette('#0F766E', 'tinted')
  expect(tinted.sidebar).not.toBe(dark.sidebar)
  // 84% toward black
  expect(tinted.sidebar).toBe('#021312')
})

test('the scale mixes toward white and black by the given amounts', () => {
  const { vars } = brandPalette('#0066FF', 'dark')
  expect(Object.keys(vars).sort()).toEqual(
    [
      '--brand',
      '--brand-50',
      '--brand-100',
      '--brand-200',
      '--brand-300',
      '--brand-400',
      '--brand-500',
      '--brand-600',
      '--brand-700',
      '--brand-800',
      '--brand-900',
    ].sort(),
  )
  expect(vars['--brand-50']).toBe('#E6F0FF') // 90% toward white
  expect(vars['--brand-400']).toBe('#3385FF') // 20% toward white
  expect(vars['--brand-500']).toBe('#0066FF')
  expect(vars['--brand-600']).toBe('#0052CC') // 20% toward black
  expect(vars['--brand-700']).toBe('#003D99') // 40% toward black
})

test('brandPalette accepts short hex and falls back for bad input', () => {
  expect(brandPalette('#fff', 'dark').vars['--brand']).toBe('#FFFFFF')
  expect(brandPalette('not a colour', 'dark').vars['--brand']).toBe('#0066FF')
})

test('brandColour and sidebarStyle read the organisation colours', () => {
  expect(brandColour(org({ brand: '#123456', primary: '#654321' }))).toBe('#123456')
  expect(brandColour(org({ primary: '#654321' }))).toBe('#654321')
  expect(brandColour(org({}))).toBe('#0066FF')
  expect(sidebarStyle(org({ sidebar: 'tinted' }))).toBe('tinted')
  expect(sidebarStyle(org({ sidebar: 'anything' }))).toBe('dark')
  expect(sidebarStyle(org({}))).toBe('dark')
})
