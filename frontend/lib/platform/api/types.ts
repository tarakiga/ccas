/**
 * Shapes returned by the platform API (`/api/v2`). Field names follow the API.
 * Later tasks add the endpoint-specific types next to their endpoint modules.
 */

/** 422 replies: `{"errors": {field: message}}`. */
export type FieldErrors = Record<string, string>

export type DayMode = 'working' | 'calendar'

export interface Organisation {
  id: string
  name: string
  display_name: string
  subdomain: string
  tagline: string | null
  logo_url: string | null
  colours: Record<string, string>
  time_zone: string
  working_week: number[]
  settings: Record<string, unknown>
}

export interface Workspace {
  id: string
  name: string
  template_code: string
  template_version: number
  item_label: string
  item_one: string
  reference_prefix: string
  branch_ids: string[]
  modules: string[]
  archived_at: string | null
  /** The on-time rule, when the API includes it. */
  on_time?: { mode: DayMode } | null
}

/** `GET /public/organisation`: sign-in branding. For `kind: 'staff'` every other field is null. */
export interface PublicOrganisation {
  kind: 'organisation' | 'staff'
  name: string | null
  display_name: string | null
  tagline: string | null
  logo_url: string | null
  colours: Record<string, string> | null
  identity_org_id: string | null
}

/** `POST /dev/token` (development sign-in only). */
export interface DevTokenOut {
  access_token: string
}
