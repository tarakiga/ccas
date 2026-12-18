import type { OptionList } from '@/lib/platform/api/types'
import { mixHex } from '@/lib/platform/branding'

// Used only when neither the option value nor the caller gives a colour: the
// neutral grey of the template's "cancelled" and "due" defaults.
const NEUTRAL = '#6B7280'

/** Badge colours from an option colour: a 12% tint behind, text 50% darker. */
export function badgeColours(colour: string): { background: string; text: string } {
  const base = mixHex(colour, 'white', 0) ? colour : NEUTRAL
  return {
    background: mixHex(base, 'white', 0.88) as string,
    text: mixHex(base, 'black', 0.5) as string,
  }
}

/** The option value's colour, matched by id or (case-insensitively) by label. */
function optionColour(list: OptionList | undefined, valueKey: string): string | null {
  if (!list) return null
  const wanted = valueKey.trim().toLowerCase()
  const value = list.values.find((v) => v.id === valueKey || v.label.trim().toLowerCase() === wanted)
  return value?.colour ?? null
}

export interface OptionBadgeProps {
  /** The option list, found by its `key`. Undefined when the organisation has none. */
  list: OptionList | undefined
  /** The option value to colour by: its id or label. Defaults to `label`. */
  valueKey?: string
  /** The text shown. Comes from the option list or the catalogue's template default. */
  label: string
  /** The template default colour, used when the value has none. */
  fallbackColour?: string
}

/** A badge coloured by an option value's colour. The label carries the meaning, not the colour. */
export function OptionBadge({ list, valueKey, label, fallbackColour }: OptionBadgeProps) {
  const colour = optionColour(list, valueKey ?? label) ?? fallbackColour ?? NEUTRAL
  const { background, text } = badgeColours(colour)
  return (
    <span
      className="inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-xs font-medium [overflow-wrap:anywhere]"
      style={{ backgroundColor: background, color: text }}
    >
      {label}
    </span>
  )
}
