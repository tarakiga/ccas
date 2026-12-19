/**
 * Brand colours: a palette from one brand colour, with text and link colours
 * that keep WCAG AA contrast (4.5:1) however light or dark the brand is.
 */

export type SidebarStyle = 'dark' | 'tinted'

export interface BrandPalette {
  /** `--brand-50` to `--brand-900` and `--brand`. */
  vars: Record<string, string>
  /** Text on a brand-coloured surface. */
  onBrand: '#FFFFFF' | '#0F172A'
  /** A shade of the brand readable as link text on white. */
  link: string
  /** The sidebar background. */
  sidebar: string
  /** Contrast of `onBrand` against the brand colour. */
  contrast: number
}

export const DEFAULT_BRAND = '#0066FF'
const WHITE = '#FFFFFF'
const DARK_TEXT = '#0F172A'
const DARK_SIDEBAR = '#0F172A'
const AA = 4.5

type Rgb = [number, number, number]

function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex || '').trim())
  if (!m) return null
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1]
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
}

function toHex(rgb: Rgb): string {
  return '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('').toUpperCase()
}

/** `from` moved `amount` (0 to 1) of the way toward `to`. */
function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  return from.map((c, i) => c + (to[i] - c) * amount) as Rgb
}

/**
 * `hex` moved `amount` (0 to 1) of the way toward white or black, as `#RRGGBB`.
 * Returns null for a value that is not a hex colour.
 */
export function mixHex(hex: string, toward: 'white' | 'black', amount: number): string | null {
  const rgb = parseHex(hex)
  if (!rgb) return null
  return toHex(mix(rgb, toward === 'white' ? [255, 255, 255] : [0, 0, 0], amount))
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two hex colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(parseHex(a) ?? [0, 0, 0])
  const lb = luminance(parseHex(b) ?? [0, 0, 0])
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  // Rounded only to drop floating-point noise (21.000000000000004).
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 1e6) / 1e6
}

const TOWARD_WHITE: Array<[string, number]> = [
  ['50', 0.9],
  ['100', 0.8],
  ['200', 0.6],
  ['300', 0.4],
  ['400', 0.2],
]
// 600 and 700 are set by the brief; 800 and 900 continue the same steps.
const TOWARD_BLACK: Array<[string, number]> = [
  ['600', 0.2],
  ['700', 0.4],
  ['800', 0.6],
  ['900', 0.8],
]

export function brandPalette(hex: string, sidebar: SidebarStyle): BrandPalette {
  const brand = parseHex(hex) ?? (parseHex(DEFAULT_BRAND) as Rgb)
  const white: Rgb = [255, 255, 255]
  const black: Rgb = [0, 0, 0]
  const brandHex = toHex(brand)

  const vars: Record<string, string> = { '--brand': brandHex }
  for (const [step, amount] of TOWARD_WHITE) vars[`--brand-${step}`] = toHex(mix(brand, white, amount))
  vars['--brand-500'] = brandHex
  for (const [step, amount] of TOWARD_BLACK) vars[`--brand-${step}`] = toHex(mix(brand, black, amount))

  const onBrand = contrastRatio(brandHex, WHITE) >= AA ? WHITE : DARK_TEXT
  const linkCandidates = [0, 0.2, 0.4, 0.6, 0.8].map((amount) => toHex(mix(brand, black, amount)))
  const link = linkCandidates.find((c) => contrastRatio(c, WHITE) >= AA) ?? linkCandidates[linkCandidates.length - 1]

  return {
    vars,
    onBrand,
    link,
    sidebar: sidebar === 'tinted' ? toHex(mix(brand, black, 0.84)) : DARK_SIDEBAR,
    contrast: contrastRatio(brandHex, onBrand),
  }
}

type WithColours = { colours: Record<string, string> | null | undefined }

export function brandColour(org: WithColours): string {
  return org.colours?.brand ?? org.colours?.primary ?? DEFAULT_BRAND
}

export function sidebarStyle(org: WithColours): SidebarStyle {
  return org.colours?.sidebar === 'tinted' ? 'tinted' : 'dark'
}

/** Puts the palette on `<html>` as CSS variables, plus `--brand-on`, `--brand-link` and `--sidebar-bg`. */
export function applyPalette(palette: BrandPalette, el: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(palette.vars)) el.style.setProperty(name, value)
  el.style.setProperty('--brand-on', palette.onBrand)
  el.style.setProperty('--brand-link', palette.link)
  el.style.setProperty('--sidebar-bg', palette.sidebar)
}
