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

/** `GET /me`. `level` is the role's level ('1', '2', '3', 'admin' or 'auditor'). */
export interface Me {
  id: string
  email: string
  full_name: string
  role_id: string
  branch_id: string | null
  status: string
  away_from: string | null
  away_until: string | null
  stand_in_person_id: string | null
  successor_person_id: string | null
  level: string | null
  organisation_id: string
  preferences: { theme: 'light' | 'dark' | 'system'; email_alerts: boolean }
}

export interface Branch {
  id: string
  name: string
  city: string | null
  kind: string
  archived_at: string | null
}

export interface Department {
  id: string
  name: string
  head_person_id: string | null
}

export interface Role {
  id: string
  department_id: string
  name: string
  level: string
}

export interface OptionValue {
  id: string
  label: string
  position: number
  archived_at: string | null
  colour: string | null
}

/** Option lists are found by `key` (for example `risk`, `waiting_on`), never by name. */
export interface OptionList {
  id: string
  name: string
  system: boolean
  template_code: string | null
  key: string | null
  values: OptionValue[]
}

/** A workflow step definition (`StepOut`). */
export interface Step {
  id: string
  key: string
  stage_id: string
  name: string
  department_id: string
  owner_role_id: string
  alternate_role_id: string | null
  target_days: number
  after_keys: string[]
  critical: boolean
  automatic: boolean
  optional: boolean
  /** Set when a module (for example inventory) completes the step, never a person. */
  kit: string | null
  position: number
}

export type StepStatus = 'pending' | 'open' | 'waiting_external' | 'done' | 'skipped' | (string & {})

/** One step of one item (`StepInstanceOut`). */
export interface StepInstance {
  instance_id: string
  step_id: string
  step_key: string
  step_name: string
  status: StepStatus
  owner_person_id: string | null
  owner_source: string
  opened_at: string | null
  target_date: string | null
  completed_at: string | null
  done_on: string | null
  completed_by: string | null
  on_behalf_reason: string | null
  backdated: boolean
  values: Record<string, unknown>
  escalation_level: number
  lock_version: number
  waiting_party_label: string | null
  waiting_expected_on: string | null
}
