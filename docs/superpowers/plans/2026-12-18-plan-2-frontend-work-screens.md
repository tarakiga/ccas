# Plan 2: frontend foundation and work screens

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People in an organisation can sign in at their subdomain and use the day-to-day screens on the new `/api/v2`: Insights (Bottlenecks, Metrics, Reports), My work and Alerts, the items list, the item page with every step action, creating and editing an item, Profile and the Audit trail. Platform staff get their console.

**Architecture:** A small set of backend additions (Tasks 1 to 6) gives the screens the data and actions they need. The frontend is a new route group `app/(platform)` in the existing Next.js 14 app, with its own code under `lib/platform` and `components/platform`. The browser calls `/api/v2` on its own origin with an Auth0 access token from `@auth0/auth0-spa-js`, using the organisation's Auth0 Organization. In development, a debug-only sign-in replaces Auth0, and a Next.js rewrite sends `/api/v2` to FastAPI. The legacy CCAS screens stay where they are, untouched.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic, pytest (backend). Next.js 14 app router, React 18, TypeScript, Tailwind, TanStack Query 5, `@auth0/auth0-spa-js` (new), Jest with Testing Library, and Playwright (frontend).

**Spec:** `docs/superpowers/specs/2026-12-17-white-label-platform-design.md`. The screens follow the mockup `mockups/white-label-platform-mockup.html`. `docs/superpowers/plans/2026-12-18-mockup-core-inventory.md` lists every screen with its exact wording and mockup line references. Where this plan says "copy from inventory §N", that section has the exact strings.

**Scope split (a call for the owner to check):** The roadmap's Plan 2 row is too big for one plan, so it splits in two:
- **This plan (2)** covers sign-in, the shell, Insights, My work and Alerts, items, the item page, step actions, the item form, Profile, Audit trail, the staff console, the form framework and the message catalogue.
- **Plan 2b** covers the onboarding wizard and template picker, the Admin sections, the workflow editor with item and step fields, holidays, workspace settings, key-date roles and unlock requests, and the Documents tab with file storage.

Until Plan 2b lands, organisations are configured through the seed, the API or the staff console. The first-run screen links to Admin pages that Plan 2b builds.

## Global Constraints

- New frontend code lives only in `frontend/app/(platform)/`, `frontend/lib/platform/`, `frontend/components/platform/`, `frontend/e2e/platform/` and `frontend/scripts/`. Do not edit or delete the legacy screens (`app/(dashboard)`, `app/dashboard`, `app/api`, `components/features`, `lib/api`, `lib/mocks`). The only shared files you may change are `app/layout.tsx` (metadata), `middleware.ts`, `next.config.mjs`, `package.json`, `tailwind.config.ts` (content globs) and `jest.config.ts`.
- New routes must not reuse a legacy path. Use only: `/sign-in`, `/sign-in/callback`, `/insights/bottlenecks`, `/insights/metrics`, `/insights/reports`, `/work`, `/items`, `/items/[id]`, `/profile`, `/admin/audit`, `/no-access`, `/staff`, `/staff/organisations/new`.
- No user-visible string literal in `app/(platform)` or `components/platform`. Every string goes through `t()` from `lib/platform/messages`. `npm run lint:strings` enforces this (Task 7).
- Copy style: British English ("organisation", "colour") and sentence case. No emojis and no em dashes in copy. Buttons are verbs. Placeholders start "For example: ". Item words come from the workspace (`item_one`, `item_label`).
- Never hardcode a customer, template or option value. Labels for statuses, risk, escalation levels and urgency come from option lists, found by their `key` (Task 2). The fallback labels are the template defaults in the message catalogue.
- Layout rules from the mockup:
  - The sidebar has at most five items and never scrolls.
  - Tables and tab strips never scroll sideways at 1024px and wider. Secondary values sit under the primary value and text wraps.
  - Dialogs keep the header and footer in view and scroll inside.
  - The sidebar folds to icons below 1100px.
  - A branch filter shows buttons for up to 5 branches and a select for more.
  - A selected state never relies on colour alone.
- Forms validate in three places: the client (zod schemas), the API (pydantic, field-keyed 422) and the database (constraints). Text inputs that trigger requests or validation debounce for 300 ms. Labels use `<label for>` and hints and errors are linked with `aria-describedby`. Inputs carry native `autocomplete` values. Form submits are disabled while in flight so a double click never posts twice. Passwords are never entered in this app: sign-in and password changes happen on the identity provider's page.
- Errors appear under the field (with `aria-invalid`). A summary alert counts the fields that need attention and says "Nothing has been saved yet.", and focus moves to the first error. Toasts are only for success.
- Level 1 users and auditors see no action that changes data. The API remains the authority: the frontend hides actions using the same rules the API uses, and it shows the API's 403, 409 and 422 replies in place.
- Tenant safety:
  - The organisation comes only from the host.
  - The `X-Platform-Host` header is sent only when `NEXT_PUBLIC_AUTH_MODE=dev`, and the backend honours it only when `DEBUG` is on.
  - Never put organisation or personal data in a URL query string. The search text and filters of the current user are allowed.
- Auth0 browser settings: `useRefreshTokens: true`, `cacheLocation: 'localstorage'`, `authorizationParams: { audience: NEXT_PUBLIC_AUTH0_AUDIENCE, organization: <identity_org_id>, redirect_uri: origin + '/sign-in/callback' }`. Staff sign-in omits `organization`.
- Environment variables (frontend): `NEXT_PUBLIC_PLATFORM_DOMAIN` (default `localhost`), `NEXT_PUBLIC_AUTH_MODE` (`auth0` | `dev`, default `auth0`), `NEXT_PUBLIC_AUTH0_DOMAIN`, `NEXT_PUBLIC_AUTH0_CLIENT_ID`, `NEXT_PUBLIC_AUTH0_AUDIENCE`, and `PLATFORM_API_ORIGIN` (dev rewrite target, default `http://127.0.0.1:8000`). Backend additions: `DEV_AUTH_SECRET` (default unset).
- Backend conventions from Plan 1 still apply:
  - Use `PlatformRoute` routers from `platform_api_router()` and `require(level)`.
  - Every change writes an audit entry.
  - New tenant tables or columns get RLS through the existing helpers.
  - Migrations continue from 014 (this plan adds 015 and 016).
  - Error shapes are 422 `{"errors": {field: message}}`, 409 `{"detail": ...}` and 404/403/401 as usual.
- Test commands:
  - Backend (from `backend/`): `.venv/Scripts/python -m pytest tests/platform -q` against the Docker Postgres on port 55432.
  - Frontend (from `frontend/`): `npm run test:platform`, `npm run type-check:platform`, `npm run lint:strings`. End to end: `npm run e2e:platform`.

## Review Focus

1. **Wrong or unknown host.** An unknown subdomain, the bare platform domain, or a suspended organisation must show "We could not find this organisation" on the sign-in page. It must never show another organisation's branding or call the API with a guessed organisation. Covered by tests in Task 1 (`test_public_organisation_unknown_host_404`, `test_public_organisation_suspended_404`) and Task 8 (`sign-in shows not-found state for unknown host`).
2. **Token expiry mid-session.** A 401 from any call starts sign-in once and returns to the same page and query afterwards. There must be no redirect loop, even when the callback itself gets a 401. Tests are in Task 7 (`apiFetch on 401 calls signIn once with returnTo`, `apiFetch does not call signIn twice for concurrent 401s`).
3. **Two people acting on the same step.** A 409 from complete, skip or any step action keeps the dialog open with the API's message, then refreshes the item and My work. A second click never posts twice. Test in Task 17 (`complete dialog shows conflict and refetches on 409`).
4. **Long text and many records at 1024px.** Long item values, long department names and 6 or more branches must not cause sideways scroll. Branch filters switch to a select. Test in Task 10 (`BranchFilter renders a select past five branches`) and a Playwright check in Task 20 (`no horizontal scroll at 1024px on items and bottlenecks`).
5. **A brand colour too light for white text.** The palette switches to dark text and a darker link shade, so the sign-in page and buttons stay readable. Test in Task 8 (`brandPalette uses dark text when contrast is below 4.5`).

---

## Task 1: Public organisation lookup and development sign-in (backend)

**Files:**
- Create: `backend/app/platform/api/public.py`, `backend/app/platform/api/dev.py`
- Modify: `backend/app/platform/auth/identity.py`, `backend/app/platform/api/__init__.py`, `backend/app/platform/api/schemas.py`, `backend/app/core/config.py` (or wherever `Settings` lives; add `DEV_AUTH_SECRET: str | None = None`), `docs/platform-backend.md` (a "Development sign-in" section)
- Test: `backend/tests/platform/test_public_and_dev_auth.py`

**Interfaces:**
- Consumes:
  - `organisation_from_host(host, platform_domain)`, `is_staff_host(host, platform_domain)`, `owner_sessions()` and `token_claims` from `auth/identity.py`
  - the `Organisation` model fields `name, display_name, tagline, logo_url, colours, status, identity_org_id`
- Produces:
  - `GET /api/v2/public/organisation`. No auth. Returns `PublicOrganisationOut {kind: "organisation"|"staff", name, display_name, tagline, logo_url, colours, identity_org_id}`. For `kind: "staff"` every other field is null.
  - `POST /api/v2/dev/token {email}` returns `{access_token}`. It is mounted only when `DEBUG and DEV_AUTH_SECRET`.
  - `request_host(request) -> str`. It returns `X-Platform-Host` when `DEBUG` is on and the header is present, otherwise `Host`. All host-based lookups use it: organisation, staff and public.

- [ ] **Step 1: Write the failing tests** in `test_public_and_dev_auth.py`:
  - `test_public_organisation_by_host`: Host `demo.localhost` returns 200 with `kind == "organisation"`, the seeded `display_name`, and `identity_org_id`.
  - `test_public_organisation_unknown_host_404`: Host `nope.localhost` returns 404 `{"detail": "Unknown organisation"}`. The bare host `localhost` also returns 404.
  - `test_public_organisation_suspended_404`: an organisation with status other than `active` returns 404.
  - `test_public_organisation_staff_host`: Host `staff.localhost` returns 200 `{"kind": "staff", "display_name": None, ...}`.
  - `test_dev_token_route_absent_without_debug`: with `DEBUG=False`, `POST /api/v2/dev/token` returns 404.
  - `test_dev_token_rejected_without_debug`: an HS256 token signed with `DEV_AUTH_SECRET`, sent while `DEBUG=False`, returns 401 on `/api/v2/me`.
  - `test_dev_token_signs_in_seeded_person`: with `DEBUG=True` and the secret set, the token from `/dev/token` for a seeded email on Host `demo.localhost` makes `/api/v2/me` return 200 with that email.
  - `test_platform_host_header_ignored_without_debug`: `X-Platform-Host: demo.localhost` with Host `localhost` and `DEBUG=False` makes `/public/organisation` return 404.
- [ ] **Step 2: Run them to make sure they fail.** Run: `.venv/Scripts/python -m pytest tests/platform/test_public_and_dev_auth.py -q`. Expected: FAIL, routes not found.
- [ ] **Step 3: Implement.**
  - Dev tokens are HS256 JWTs with `iss: "platform-dev"`, `sub: "dev|" + email`, `email`, `email_verified: true`, and `exp` 12 hours ahead.
  - `token_claims` checks the unverified header first. When `alg == "HS256"` it accepts the token only if `DEBUG and DEV_AUTH_SECRET`; otherwise it answers 401 "Invalid token". All other tokens go to the existing Auth0 validator unchanged.
  - The public route reads with a short owner session, the same way `organisation_id` does.
- [ ] **Step 4: Run the platform suite.** Run: `.venv/Scripts/python -m pytest tests/platform -q`. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform): public organisation lookup and debug-only dev sign-in"`

## Task 2: Option keys and colours, waiting party, completion reason, workflow fields (backend)

**Files:**
- Create: `backend/alembic/versions/015_screen_data.py`
- Modify:
  - `backend/app/platform/org/models.py` (`OptionList.key`, `OptionValue.colour`)
  - `backend/app/platform/items/models.py` (`StepInstance.waiting_party_value_id`, `StepInstance.waiting_expected_on`)
  - `backend/app/platform/items/manage.py` (waiting)
  - `backend/app/platform/items/complete.py` (delay reason, note)
  - `backend/app/platform/templates/schema.py` and `backend/app/platform/templates/defs/starter/v1.yaml` (option list `key`, value `colour`, and lists `waiting_on` and `delay_reason`)
  - `backend/app/platform/api/schemas.py`, `backend/app/platform/api/org.py`, `backend/app/platform/api/items.py`, `backend/app/platform/api/workflow.py`
- Test: `backend/tests/platform/test_screen_data.py`

**Interfaces:**
- Produces:
  - `OptionListOut.key: str | None`. Well-known keys: `item_status`, `risk_level`, `escalation_level`, `urgency`, `waiting_on`, `delay_reason`, `currency`. A key is unique per organisation (partial unique index where the key is not null).
  - `OptionValueOut.colour: str | None` and `OptionValueIn.colour: str | None`, validated against `^#[0-9A-Fa-f]{6}$`. A bad value gives 422 `{"errors": {"colour": "Enter a colour such as #0066FF."}}`.
  - `WaitingIn {waiting: bool, note?: str, party_value_id?: UUID, expected_on?: date}`. When `waiting` is true, both `party_value_id` and `expected_on` are required:
    - A missing value gives 422 `{"errors": {"party_value_id": "Choose who you are waiting on."}}` or `{"expected_on": "Choose a date for when you expect it."}`.
    - A date before today in the organisation's time zone gives `{"expected_on": "Choose today or a later date."}`.
    - When `waiting` becomes false, both columns are cleared.
  - `CompleteIn` gains `delay_reason_value_id: UUID | None` and `note: str | None`. Both are recorded in the completion audit entry: delay reason as a change row `("Delay reason", None, <label>)`, and note as the entry `reason`.
  - `StepInstanceOut` gains `waiting_party_label: str | None` and `waiting_expected_on: date | None`.
  - `FieldOut {id, key, label, type, required, group, on_create, option_list_id, key_date, position, step_id}`. `WorkflowOut.fields: list[FieldOut]` lists every field of that version: item fields have `step_id` null, step fields have the step's id.
  - Starter template data:
    - `waiting_on` values: Supplier, Bank, Client, Regulator, Other.
    - `delay_reason` values: Waiting on information, Workload, Waiting on approval, Other.
    - System lists get keys and colours. The colours are the mockup defaults (blue in progress, amber at risk, red delayed, green completed, grey cancelled; escalation Due grey, Late amber, With department head orange, With management red).

- [ ] **Step 1: Write the failing tests:**
  - `test_option_value_colour_round_trip`: setting `#0F766E` on a value via `PUT /option-values/{id}` comes back in `GET /option-lists`.
  - `test_option_value_colour_rejects_bad_hex`: `"teal"` gives 422 with the colour message.
  - `test_option_list_key_unique_per_org`: a second list with key `waiting_on` in the same organisation fails. The same key in another organisation is fine.
  - `test_waiting_requires_party_and_date`: missing fields give 422 with both messages.
  - `test_waiting_rejects_past_date`
  - `test_waiting_stores_party_and_clears_on_resume`: the item shows `waiting_party_label == "Supplier"`, and after `waiting: false` both are null.
  - `test_complete_records_delay_reason_and_note`: the audit entry has the change row and `reason == note`.
  - `test_workflow_out_includes_item_and_step_fields`: the starter workspace's published workflow has at least one field with `step_id` null.
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.** Migration `015_screen_data` adds the four columns and the partial unique index, inside the RLS helpers' conventions. The template loader copies `key` and `colour`. Existing organisations get no backfill. The frontend falls back to catalogue labels when a key is missing.
- [ ] **Step 4: Run the platform suite.** Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform): option keys and colours, waiting party, completion reason, workflow fields"`

## Task 3: Read shapes for My work, items, alerts, and the profile preferences (backend)

**Files:**
- Create: `backend/alembic/versions/016_person_preferences.py`
- Modify:
  - `backend/app/platform/org/models.py` (`Person.preferences` JSONB, default `{}`)
  - `backend/app/platform/views/*.py` (my work, unowned)
  - `backend/app/platform/api/views.py`, `backend/app/platform/api/items.py`, `backend/app/platform/api/alerts.py`, `backend/app/platform/api/people.py`, `backend/app/platform/api/schemas.py`
  - `backend/app/platform/escalation/notify.py` (respect `email_alerts`)
- Test: `backend/tests/platform/test_read_shapes.py`

**Interfaces:**
- Produces:
  - `WorkRowOut {instance_id, item_id, item_reference, item_values, branch_id, step_id, step_name, department_id, department_name, owner_person_id, owner_name, owner_source, target_date, overdue_days, level, waiting, waiting_party_label, waiting_expected_on, status}`. `status` is one of `open`, `waiting` or `rework`.
  - `GET /workspaces/{id}/my-work?scope=mine|department|all&department_id=&branch_id=`. `scope` defaults to `mine`.
    - `department` means the steps of my role's department.
    - `all` is limited to level 3 and above, admin and auditor. Others get 403.
    - Sort: `overdue_days` descending, then `target_date` ascending.
  - `GET /workspaces/{id}/unowned` returns `list[WorkRowOut]`. It is admin only; others get 403.
  - `ItemRowOut` gains:
    - `values: dict`
    - `days_late: int` (the maximum overdue days over open steps; 0 if none)
    - `risk: str` (`low|medium|high|critical` from the worst escalation level: 0 → low, 1 → medium, 2 → high, 3 or more → critical)
    - `open_steps: list[{instance_id, step_name, department_name, owner_name, overdue_days, level, waiting}]`
  - `GET /workspaces/{id}/items` gains `due=soon|overdue` and `branch_id`, and `q` matches reference, text values, open step names and owner names, case-insensitively. Page size stays at the default from Plan 1. The frontend asks for `page_size=10`.
  - `AlertOut` gains `item_reference, step_name, department_name, owner_name, overdue_days, branch_id, acknowledged_by_me: bool`.
  - `GET /alerts` gains `workspace_id`, `level`, `branch_id` and `unread_only`.
  - `MeOut.preferences {theme: "light"|"dark"|"system", email_alerts: bool}`. The defaults are `system` and `true`.
  - `PUT /me/preferences` validates and audits the change. 422 is keyed by field.
  - The notifier sends no email to a person with `email_alerts` false. In-app alerts are unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `test_my_work_rows_carry_owner_and_department`
  - `test_my_work_department_scope`
  - `test_my_work_all_scope_forbidden_for_level_2`
  - `test_unowned_lists_steps_without_owner_admin_only`
  - `test_items_filter_overdue_and_soon`: soon means due within 1 working day and not overdue.
  - `test_items_search_matches_owner_name_and_step`
  - `test_item_row_risk_from_level`
  - `test_alerts_carry_item_and_step`
  - `test_alerts_unread_only_for_me`
  - `test_preferences_round_trip_and_audit`
  - `test_preferences_reject_bad_theme`
  - `test_notify_skips_email_when_email_alerts_off`: uses the fake email sender from Plan 1.
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.** Build the rows with joined queries, not one query per row. Use one query per list for owners, departments and values.
- [ ] **Step 4: Run the platform suite.** Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform): read shapes for my work, items and alerts; profile preferences"`

## Task 4: Insights read model (backend)

**Files:**
- Create: `backend/app/platform/views/insights.py`
- Modify: `backend/app/platform/api/views.py`, `backend/app/platform/api/schemas.py`
- Test: `backend/tests/platform/test_insights.py`

**Interfaces:**
- Produces `GET /workspaces/{id}/insights?branch_id=`, open to every level, returning `InsightsOut`:
  - `stats {on_time_by_step: float|None, on_time_by_item: float|None, goal_percent: int, avg_delay_days: float|None, overdue_steps: int, overdue_items: int, with_management: int, open_steps: int, open_items: int, due_within_2_days: int, waiting_external_steps: int, waiting_external_days: int}`
  - `stages: [{key, name, waiting: int, overdue: int, department_names: [str]}]`, in workflow order
  - `departments: [{id, name, open: int, overdue: int, on_time_percent: float|None, avg_delay_days: float|None}]`
  - `slowest_steps: [{step_id, key, name, critical, department_name, role_name, target_days, avg_overrun_days: float, waiting: int, overdue: int}]`, the top 6 by `avg_overrun_days`
  - `overdue: [{instance_id, item_id, item_reference, item_values, step_name, department_id, department_name, owner_person_id, owner_name, owner_source, branch_id, overdue_days, level, waiting_cap_passed: bool}]`, sorted by `overdue_days` descending
  - `branches: [{branch_id, open_items, overdue_steps, on_time_percent, avg_delay_days, biggest_hold_up: {step_name, department_name, count}|None}]`, filled only when `branch_id` is absent and the workspace uses 2 or more branches
- Rules:
  - On-time counts only completed steps, excluding automatic and skipped steps. It uses the same function as the existing `/on-time` view.
  - Average delay is over late open steps only, in the workspace's day mode.
  - "Due within 2 days" counts in working days when the rule is working days.
  - `waiting_cap_passed` is true when the waiting days exceed the ladder's waiting cap.

- [ ] **Step 1: Write the failing tests:**
  - `test_insights_empty_workspace_zeroes`: no items gives all counts 0, all percentages None, and empty lists.
  - `test_insights_counts_overdue_and_stage_waiting`
  - `test_insights_slowest_steps_top_six`
  - `test_insights_branch_filter`
  - `test_insights_branch_comparison_only_without_filter`
  - `test_insights_tenant_isolation`: a second organisation's items never count.
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement** with aggregate SQL per section. Do not load every item into Python.
- [ ] **Step 4: Run the platform suite.**
- [ ] **Step 5: Commit.** `git commit -m "feat(platform): insights read model"`

## Task 5: Metrics and period summary (backend)

**Files:**
- Create: `backend/app/platform/views/metrics.py`
- Modify: `backend/app/platform/api/views.py`, `backend/app/platform/api/schemas.py`
- Test: `backend/tests/platform/test_metrics.py`

**Interfaces:**
- Produces `GET /workspaces/{id}/metrics?from=YYYY-MM-DD&to=YYYY-MM-DD&branch_id=`, open to every level.
  - Defaults are the last 56 days, ending today in the organisation's time zone. `from > to` gives 422 `{"errors": {"from": "Choose a start date on or before the end date."}}`.
  - It returns `MetricsOut`:
    - `on_time {by_step: float|None, by_item: float|None, steps_on_time: int, steps_measured: int, items_measured: int, automatic_steps: int, skipped: int, goal_percent: int}`
    - `deadline {days: int, cost_per_day: float|None, open_past: int, open_total: int, days_past_total: int, cost_so_far: float|None, reaching_in_3_days: int}|None`. It is null when the workspace has no deadline rule.
    - `key_date_changes {by_department: [{department_name, count}], total: int, unlocked: int, items_at_limit: int}`
    - `waiting {by_reason: [{label, days}], open_waiting_steps: int, waiting_days_total: int, passed_cap: int}`
    - `rework {sent_back_or_reopened: int, reassigned: int, on_behalf: int, backdated: int}`
    - `weekly: [{week_start: date, avg_cycle_days: float|None, on_time_by_step: float|None}]`, exactly 8 entries with the oldest first
    - `status_counts {in_progress, at_risk, delayed, completed}`
    - `avg_delay_by_department: [{department_name, days}]`
    - `summary {completed_items: int, avg_cycle_days: float|None, est_cost_of_delay: float|None, late_days: int, cost_per_day_late: float|None}`
- Rules:
  - Cycle time is the days from item creation to its last step completion, for items completed in the period.
  - Waiting by reason uses `waiting_party_label`, or `Other` when it is null.
  - Rework, reassignment, on-behalf and backdated counts come from audit entries in the period with those actions.
  - Cost per day late is `workspace.on_time.cost_per_day_late` when set. Deadline cost is `workspace.deadline.cost_per_day`.

- [ ] **Step 1: Write the failing tests:**
  - `test_metrics_defaults_to_last_56_days`
  - `test_metrics_rejects_reversed_period`
  - `test_metrics_on_time_excludes_automatic_and_skipped`
  - `test_metrics_weekly_has_eight_points`
  - `test_metrics_waiting_by_reason`
  - `test_metrics_rework_counts_from_audit`
  - `test_metrics_no_deadline_rule_gives_null`
  - `test_metrics_summary_cost_of_delay`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the platform suite.**
- [ ] **Step 5: Commit.** `git commit -m "feat(platform): metrics and period summary"`

## Task 6: Item edit, item activity, audit filters, password reset (backend)

**Files:**
- Modify:
  - `backend/app/platform/items/manage.py`
  - `backend/app/platform/api/items.py`, `backend/app/platform/api/audit.py`, `backend/app/platform/audit/query.py`, `backend/app/platform/api/people.py`
  - `backend/app/platform/staff/identity_provider.py` (`send_password_reset(email)` on the provider interface, the Auth0 provider and the fake provider)
  - `backend/app/platform/api/schemas.py`
- Test: `backend/tests/platform/test_item_edit_and_activity.py`

**Interfaces:**
- Produces:
  - `PUT /items/{id}` with body `{values: dict}` requires level 2 or above and returns `ItemOut`.
    - Values are validated with `fields/validate.py` against item fields only, so step fields, the key date and the branch are refused. A field-keyed 422 comes from the validator.
    - One audit entry `Updated` lists only the changed fields, as `[label, before, after]`.
    - When nothing changed, the response is 200 and no audit entry is written.
    - A completed or cancelled item gives 409 `{"detail": "This item is no longer open."}`.
  - `GET /items/{id}/activity?limit=50` is open to every level. It returns `list[AuditEntryOut]` for the item and its step instances, newest first.
  - `GET /audit` gains `action` (exact match) and `q`, a case-insensitive match on actor label, entity label or entity id text.
  - `POST /me/password-reset` returns 202. It calls `send_password_reset(me.email)` and writes an audit entry `Requested` on entity `Password`. An identity provider failure gives 502 `{"detail": "Identity provider unavailable"}`.

- [ ] **Step 1: Write the failing tests:**
  - `test_edit_item_records_only_changed_fields`
  - `test_edit_item_no_change_writes_no_audit`
  - `test_edit_item_rejects_step_field_and_key_date`
  - `test_edit_item_level_1_forbidden`
  - `test_edit_closed_item_409`
  - `test_activity_lists_item_and_step_entries_newest_first`
  - `test_activity_open_to_level_1`
  - `test_audit_filter_action_and_q`
  - `test_password_reset_calls_provider_and_audits`
  - `test_password_reset_provider_down_502`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the platform suite.**
- [ ] **Step 5: Commit.** `git commit -m "feat(platform): item edit, item activity, audit filters, password reset"`

## Task 7: Frontend foundation: API client, auth clients, host, messages, formats

**Files:**
- Modify: `frontend/package.json`, `frontend/next.config.mjs`, `frontend/jest.config.ts`, `frontend/app/layout.tsx`
  - `package.json`: add the dependency `@auth0/auth0-spa-js` and the scripts `test:platform`, `type-check:platform`, `lint:strings` and `e2e:platform`.
  - `next.config.mjs`: in development only, rewrite `/api/v2/:path*` to `${PLATFORM_API_ORIGIN}/api/v2/:path*`.
  - `app/layout.tsx`: change the metadata title and description to the neutral catalogue values `app.title` and `app.description`, read with `t()` at build time.
- Create:
  - `frontend/tsconfig.platform.json`
  - `frontend/lib/platform/api/client.ts`, `frontend/lib/platform/api/types.ts`
  - `frontend/lib/platform/auth/index.ts`, `frontend/lib/platform/auth/auth0.ts`, `frontend/lib/platform/auth/dev.ts`
  - `frontend/lib/platform/host.ts`
  - `frontend/lib/platform/messages/index.ts`, `frontend/lib/platform/messages/en/common.ts`
  - `frontend/lib/platform/format.ts`
  - `frontend/scripts/check-platform-strings.mjs`
- Test: `frontend/lib/platform/api/client.test.ts`, `frontend/lib/platform/host.test.ts`, `frontend/lib/platform/messages/messages.test.ts`, `frontend/lib/platform/format.test.ts`, `frontend/scripts/check-platform-strings.test.ts`

**Interfaces:**
- Produces:
  - `class ApiError extends Error { status: number; detail: string | null; fieldErrors: Record<string, string>; body: unknown }`
  - `apiFetch<T>(path: string, opts?: { method?: 'GET'|'POST'|'PUT'|'DELETE'; body?: unknown; query?: Record<string, string | number | boolean | null | undefined> }): Promise<T>`
    - `path` is relative to `/api/v2`. Empty query values are dropped. A 204 resolves to `undefined`.
    - On 401 it calls `getAuth().signIn({ returnTo: location.pathname + location.search })` once per page load, then rejects.
  - `interface AuthClient { signIn(o?: { returnTo?: string }): Promise<void>; handleCallback(): Promise<string>; signOut(): Promise<void>; getToken(): Promise<string | null> }`
  - `configureAuth(o: { organizationId: string | null; staff: boolean }): void` and `getAuth(): AuthClient`. The dev client is chosen by `NEXT_PUBLIC_AUTH_MODE`. It keeps its token in `sessionStorage['platform.devToken']`, and its `signIn` navigates to `/sign-in?returnTo=…`.
  - `devSignIn(email: string): Promise<void>`, exported from `auth/dev.ts`, calls `POST /dev/token` and stores the token.
  - `type HostKind = { kind: 'organisation'; subdomain: string } | { kind: 'staff' } | { kind: 'none' }` and `parseHost(host: string, platformDomain: string): HostKind`. Same rules as the backend's `organisation_from_host`: port and case are ignored, nested subdomains give `none`, and `staff.<domain>` gives `staff`.
  - `t(key: string, vars?: Record<string, string | number>): string` and `useT()`.
    - `{name}` placeholders are interpolated.
    - When `vars.count` is given and the keys `<key>_one`/`<key>_other` exist, the right one is chosen.
    - An unknown key throws in tests and returns the key otherwise.
    - The catalogue is merged from `messages/en/*.ts`. Each later task adds its own file.
  - `type OrgFormat = { dateFormat: 'd MMM yyyy'|'dd/MM/yyyy'|'MM/dd/yyyy'|'yyyy-MM-dd'; numberFormat: '1,234.50'|'1.234,50'|'1 234,50'; currency: string | null; currencyDecimals: 0|2|3; timeZone: string; dayMode: 'working'|'calendar' }`
  - `orgFormat(org: Organisation, workspace?: Workspace): OrgFormat` reads `settings.date_format`, `settings.number_format`, `settings.currency` and `settings.currency_decimals`. The defaults are `d MMM yyyy`, `1,234.50`, null and 2. `dayMode` comes from `workspace.on_time.mode`.
  - Format helpers: `formatDate(value: string | Date, f: OrgFormat): string`, `formatNumber(n: number, f: OrgFormat, decimals?: number): string`, `formatMoney(n: number, f: OrgFormat): string` (`OMR 1,234.500` style) and `dayWord(count: number, f: OrgFormat): string` (the `days.working`/`days.calendar` keys).
  - `scripts/check-platform-strings.mjs` uses the TypeScript compiler API. It exits 1 and prints `file:line` for any `JsxText` containing a letter, and for any string literal in the attributes `title`, `placeholder`, `aria-label`, `alt` or `label` containing a letter. It scans `.tsx` files under `app/(platform)` and `components/platform`, skipping `*.test.tsx`.

- [ ] **Step 1: Write the failing tests:**
  - `client.test.ts`:
    - `apiFetch adds bearer token and drops empty query values`
    - `apiFetch sends X-Platform-Host only in dev mode`
    - `apiFetch maps 422 errors to fieldErrors`
    - `apiFetch maps 409 detail`
    - `apiFetch on 401 calls signIn once with returnTo`
    - `apiFetch does not call signIn twice for concurrent 401s`
    - `apiFetch resolves undefined on 204`
  - `host.test.ts`: `demo.localhost:3000` → organisation `demo`; `staff.localhost` → staff; `localhost` → none; `a.b.localhost` → none; `DEMO.Example.com` with domain `example.com` → `demo`.
  - `messages.test.ts`: interpolation; `_one` and `_other` choice; unknown key throws under test.
  - `format.test.ts`:
    - `2026-12-06` formats as `6 Dec 2026`, `06/12/2026`, `12/06/2026` and `2026-12-06`.
    - `1234.5` formats as `1,234.50`, `1.234,50` and `1 234,50`.
    - Money with OMR and 3 decimals gives `OMR 1,234.500`.
    - `dayWord(2)` gives "2 working days".
  - `check-platform-strings.test.ts`: on a temporary fixture, `<p>Hello</p>` fails and `<p>{t('x')}</p>` passes.
- [ ] **Step 2: Install and run the tests to see them fail.** Run: `npm ci && npm run test:platform`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.** Use the `fetch` API, not the legacy axios client. Dates use `date-fns` (already installed) and `date-fns-tz` only if a time zone conversion is needed. Add `date-fns-tz` to dependencies in that case.
- [ ] **Step 4: Run the checks.** Run: `npm run test:platform && npm run type-check:platform && npm run lint:strings`. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): api client, auth clients, host parsing, message catalogue, formats"`

## Task 8: Branding, session and sign-in

**Files:**
- Create:
  - `frontend/lib/platform/branding.ts`
  - `frontend/lib/platform/session/SessionProvider.tsx`, `frontend/lib/platform/session/useSession.ts`
  - `frontend/lib/platform/permissions.ts`
  - `frontend/lib/platform/api/endpoints/core.ts`, `frontend/lib/platform/messages/en/sign-in.ts`
  - `frontend/app/(platform)/layout.tsx`, `frontend/app/(platform)/sign-in/page.tsx`, `frontend/app/(platform)/sign-in/callback/page.tsx`
  - `frontend/components/platform/sign-in/SignInPanel.tsx`
- Test: `frontend/lib/platform/branding.test.ts`, `frontend/lib/platform/permissions.test.ts`, `frontend/components/platform/sign-in/SignInPanel.test.tsx`

**Interfaces:**
- Consumes: from Task 7, `apiFetch`, `configureAuth`, `getAuth`, `devSignIn`, `parseHost` and `t`. From Tasks 1 and 3, the routes `/public/organisation`, `/me`, `/organisation`, `/workspaces`, `/branches`, `/departments`, `/roles` and `/option-lists`.
- Produces:
  - `brandPalette(hex: string, sidebar: 'dark'|'tinted'): { vars: Record<string, string>; onBrand: '#FFFFFF'|'#0F172A'; link: string; sidebar: string; contrast: number }`.
    - `vars` holds `--brand-50` to `--brand-900` and `--brand`.
    - The 50 to 400 steps mix toward white by 90/80/60/40/20%. 600 and 700 mix toward black by 20/40%.
    - `onBrand` is white when the contrast against white is at least 4.5, otherwise `#0F172A`.
    - `link` is the first of brand, then 20/40/60/80% toward black, that has contrast at least 4.5 on white.
    - `sidebar` is `#0F172A` for dark, or the brand mixed 84% toward black for tinted.
  - `contrastRatio(a: string, b: string): number`.
  - `brandColour(org)` returns `org.colours.brand ?? org.colours.primary ?? '#0066FF'`. `sidebarStyle(org)` returns `org.colours.sidebar === 'tinted' ? 'tinted' : 'dark'`.
  - `<SessionProvider>`:
    - It loads the public organisation and configures auth.
    - When signed in, it loads `me`, the organisation, workspaces, branches, departments, roles and option lists with TanStack Query.
    - It applies the brand variables to `document.documentElement`.
  - `useSession(): { me: Me; organisation: Organisation; format: OrgFormat; workspaces: Workspace[]; workspace: Workspace; setWorkspaceId(id: string): void; branchId: string | null; setBranchId(id: string | null): void; branches: Branch[]; departments: Department[]; roles: Role[]; optionLists: OptionList[]; optionByKey(key: string): OptionList | undefined; level: Level }`.
    - The workspace id is kept in `localStorage['platform.workspace.' + subdomain]`. It defaults to the first workspace that is not archived.
    - The branch id is kept per workspace under the key `platform.branch.<workspaceId>`.
  - `type Level = '1'|'2'|'3'|'admin'|'auditor'`.
  - `can(level: Level, action: 'createItem'|'editItem'|'acknowledge'|'remind'|'admin'|'audit'|'allWork'): boolean`:

    | Action | Levels allowed |
    |---|---|
    | createItem, editItem, acknowledge, remind | 2, 3, admin |
    | admin | admin |
    | audit | admin, auditor |
    | allWork | 3, admin, auditor |

  - `stepActions(ctx: { me: Me; level: Level; instance: StepInstance; step: Step; departments: Department[] }): { complete: 'own'|'on_behalf'|null; skip: boolean; waiting: boolean; sendBack: boolean; reassign: boolean; reopen: boolean }`. It mirrors `backend/app/platform/items/complete.py` and `manage.py`:
    - `own` when the person holds the step's owner or alternate role, or heads its department.
    - `on_behalf` when the person is admin and none of those.
    - Reassign and reopen are for the department head or an admin.
    - Waiting and send back follow `complete !== null`.
    - Skip is allowed only when the step is optional.
    - Where the backend and the mockup differ, the backend wins.
  - The sign-in page:
    - It shows the logo or initials, the display name, the tagline, the headline (inventory §1.1) and "Powered by" plus the product name (`app.productName`).
    - It has one "Sign in" button, which calls `getAuth().signIn({ returnTo })` from the `returnTo` query value, defaulting to `/insights/bottlenecks`.
    - Unknown host: the not-found state "We could not find this organisation" and "Check the address, or ask your administrator for the link."
    - Dev mode: an email field and "Sign in" button instead, calling `devSignIn`.
    - The callback page calls `handleCallback()` and replaces the location with the returned path. It accepts only paths starting with `/` and not `//`; anything else falls back to `/insights/bottlenecks`.

- [ ] **Step 1: Write the failing tests:**
  - `branding.test.ts`:
    - `#0066FF` gives white `onBrand`.
    - `brandPalette uses dark text when contrast is below 4.5`, tested with `#FDE68A`.
    - The link for `#FDE68A` has contrast at least 4.5.
    - The tinted sidebar differs from dark.
    - `contrastRatio('#FFFFFF', '#000000') === 21`.
  - `permissions.test.ts`:
    - The `can` table rows above.
    - `stepActions` for an owner-role holder, an alternate holder, the department head, an admin who is none of those (gets `on_behalf`), level 1 (all null or false), and an optional step (skip true).
  - `SignInPanel.test.tsx`:
    - `sign-in shows organisation branding`
    - `sign-in shows not-found state for unknown host`
    - `dev mode shows email field`
    - `callback rejects external returnTo`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test:platform && npm run type-check:platform && npm run lint:strings`.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): branding palette, session, permissions, sign-in"`

## Task 9: App shell

**Files:**
- Create:
  - `frontend/app/(platform)/(shell)/layout.tsx`, `frontend/app/(platform)/(shell)/no-access/page.tsx`
  - `frontend/components/platform/shell/Sidebar.tsx`, `frontend/components/platform/shell/WorkspaceSwitcher.tsx`, `frontend/components/platform/shell/Header.tsx`, `frontend/components/platform/shell/GlobalSearch.tsx`, `frontend/components/platform/shell/BranchSwitcher.tsx`, `frontend/components/platform/shell/NotificationBell.tsx`, `frontend/components/platform/shell/AccountMenu.tsx`, `frontend/components/platform/shell/HowToDialog.tsx`, `frontend/components/platform/shell/RequireLevel.tsx`
  - `frontend/lib/platform/api/endpoints/items.ts` (only `searchItems` here; Task 15 adds the rest), `frontend/lib/platform/messages/en/shell.ts`
- Modify: `frontend/middleware.ts`
- Test: `frontend/components/platform/shell/Sidebar.test.tsx`, `frontend/components/platform/shell/GlobalSearch.test.tsx`, `frontend/components/platform/shell/RequireLevel.test.tsx`, `frontend/lib/platform/middleware.test.ts`

**Interfaces:**
- Consumes: `useSession`, `can`, `t` and `apiFetch`.
- Produces:
  - `<Sidebar>` items, at most five. The label and route of each:

    | Item | Route | Who sees it |
    |---|---|---|
    | Insights | `/insights/bottlenecks` | everyone |
    | My work | `/work` | everyone |
    | `workspace.item_label` | `/items` | everyone; red badge with `stats.overdue_steps` from `GET /workspaces/{id}/insights`, fetched with query key `['ws', id, 'insights', branchId]` (Task 12's hook reuses this key) |
    | Admin | `/admin/audit` until Plan 2b adds the Admin home | admin |
    | Audit trail | `/admin/audit` | auditor |

    - The "Operations" item does not exist yet: no workspace module needs it in this plan.
    - The brand block is the workspace switcher button. With more than one workspace it shows the workspace name instead of the tagline.
    - The footer has a "How to" button and a user card showing "Admin access" or "Level N access".
  - `<Header>`: global search, then branch switcher (only when the workspace uses more than one branch), notification bell and account menu. The account menu has Profile and preferences, Admin (admin only) and Sign out.
  - `<GlobalSearch>`:
    - It debounces for 300 ms and shows up to 6 results from `GET /workspaces/{id}/items?q=&page_size=6`.
    - It shows "N results. Press Enter to open the first." and "See all N in the list" (to `/items?q=`).
    - The empty state follows inventory §3.2. Ctrl+K focuses the search.
  - `<NotificationBell>` shows the count from `GET /alerts?workspace_id&unread_only=true` and up to 4 rows. "View all alerts" goes to `/work?tab=alerts`.
  - `<RequireLevel allow={Level[]}>` renders its children or redirects to `/no-access`. The no-access copy is from inventory §3.3.
  - `<HowToDialog>` holds the guides from inventory §11, filtered by level. Links to Admin pages that do not exist yet are left out.
  - `middleware.ts`:
    - It keeps the existing Auth0 branch for the legacy matcher.
    - It adds a `/` handler: an organisation host redirects to `/insights/bottlenecks`, the staff host to `/staff`, and any other host passes through.
    - `/staff/*` on a non-staff host gives 404, and so do platform routes on the staff host.
    - The host logic is exported as `routeForHost(host: string, path: string, platformDomain: string): { redirect?: string; notFound?: boolean }` and tested on its own.

- [ ] **Step 1: Write the failing tests:**
  - `Sidebar.test.tsx`:
    - `admin sees four items with Admin`
    - `auditor sees Audit trail and no Admin`
    - `level 2 sees three items`
    - `items entry uses workspace label`
    - `shows workspace name when more than one workspace`
  - `GlobalSearch.test.tsx`:
    - `shows result count and first six`
    - `Enter opens the first result`
    - `empty state names the query`
  - `RequireLevel.test.tsx`: `redirects level 1 from admin route`.
  - `middleware.test.ts`:
    - `/` on an organisation host redirects to bottlenecks.
    - `/` on the staff host redirects to `/staff`.
    - `/staff` on an organisation host gives notFound.
    - `/items` on the staff host gives notFound.
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.** The sidebar is 288px and full height with no scroll, and folds to icons below 1100px. The header is 64px.
- [ ] **Step 4: Run** `npm run test:platform && npm run type-check:platform && npm run lint:strings`.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): app shell, search, branch switcher, bell, how-to"`

## Task 10: Platform UI pieces

**Files:**
- Create in `frontend/components/platform/ui/`: `Dialog.tsx`, `SegmentedControl.tsx`, `OptionBadge.tsx`, `DataTable.tsx`, `EmptyState.tsx`, `BranchFilter.tsx`, `TwoClickButton.tsx`, `PageHeader.tsx`, `TabStrip.tsx`
- Create: `frontend/lib/platform/messages/en/ui.ts`
- Test: `frontend/components/platform/ui/ui.test.tsx`

**Interfaces:**
- Produces:
  - `<Dialog open title subtitle? onClose footer children size?='md'|'wide'>`: a portal with the header and footer pinned and the body scrolling. Escape closes it. Focus is trapped and returns to the opener.
  - `<SegmentedControl value options={[{value, label, count?}]} onChange>` uses `aria-pressed`, and the selected option shows a tick as well as colour.
  - `<OptionBadge list={OptionList|undefined} valueKey? label fallbackColour?>`: the background is a 12% tint of the option colour and the text is 50% darker.
  - `<DataTable columns={[{key, header, render(row), width?}]} rows rowKey initialCount? emptyState>`. Cells wrap, the table never scrolls sideways, and "Show all N" and "Show fewer" appear when `initialCount` is set.
  - `<BranchFilter branches value onChange>`: up to 5 branches render as a segmented control with "All branches"; more than 5 render as a select "All N branches".
  - `<TwoClickButton label confirmLabel onConfirm>`.
  - `<PageHeader title description actions?>`.
  - `<TabStrip tabs={[{id, label, href}]} active>`.
  - Reuse `components/ui/Button`, `Input`, `Select`, `Card`, `StatCard`, `Avatar`, `Toast` and `Tooltip` where they fit. Do not change them.

- [ ] **Step 1: Write the failing tests:**
  - `Dialog closes on Escape and returns focus`
  - `SegmentedControl marks selection with aria-pressed`
  - `OptionBadge uses option colour`
  - `DataTable shows all after Show all`
  - `BranchFilter renders a select past five branches`
  - `TwoClickButton needs a second click`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): platform ui pieces"`

## Task 11: Form framework

**Files:**
- Create:
  - `frontend/lib/platform/forms/types.ts`, `frontend/lib/platform/forms/validate.ts`, `frontend/lib/platform/forms/plan.ts`
  - `frontend/components/platform/forms/FieldInput.tsx`, `frontend/components/platform/forms/FormDialog.tsx`, `frontend/components/platform/forms/ErrorSummary.tsx`
  - `frontend/lib/platform/messages/en/forms.ts`
- Test: `frontend/lib/platform/forms/validate.test.ts`, `frontend/lib/platform/forms/plan.test.ts`, `frontend/components/platform/forms/FormDialog.test.tsx`

**Interfaces:**
- Produces:
  - `type FieldSpec = { name: string; label: string; type: 'text'|'textarea'|'number'|'money'|'date'|'select'|'yesno'|'email'|'readonly'; required?: boolean; options?: { value: string; label: string }[]; min?: number | string; max?: number | string; maxLength?: number; hint?: string; placeholder?: string; readOnlyText?: string }`
  - `type SectionSpec = { id: string; title: string; fields: FieldSpec[] }`
  - `validateField(f: FieldSpec, value: unknown, today: string): string | null`. Messages, keyed in `forms.ts` and copied from inventory §7 and §12.1:
    - "Enter the {label}." for text, number and money
    - "Choose the {label}." for select and yesno
    - "Choose a date for the {label}."
    - "Enter an email address in the form name@company.com."
    - "Enter a number."
    - "Enter {n} or more." and "Enter {n} or less."
    - "Choose today or a later date." and "Choose today or an earlier date." (date min or max equal to `today`)
    - "Keep this to {n} characters or fewer."
    - Labels are lower-cased inside messages.
  - `planLayout(sections: SectionSpec[], available = 600): { mode: 'one'|'two'|'steps'; steps: SectionSpec[] }`.
    - Heights: field 76px, textarea 124px, section heading 32px.
    - The form stays in one column if it fits, else two columns if that fits (rows of two). Otherwise it becomes steps, one section each.
    - A section with more than 6 fields splits into parts titled with `t('forms.part', {title, n})`, which reads "{title}, part {n}".
  - `<FormDialog title subtitle? mode: 'create'|'edit' sections initial ctaLabel footNote? onSubmit(values): Promise<void> onClose>`:
    - `create` with steps: a stepper (number, a tick when done, "!" when a step needs attention). It has Back and "Next: {section}", validates each step before moving on, and adds a Review step when there are 3 or more steps.
    - `edit` with steps: the sections become free tabs, with the CTA on every tab.
    - Required fields have a red asterisk and the footer shows "* Required". Optional fields say "(optional)".
    - Submit sets `ApiError.fieldErrors` under the matching fields. An error on a field in an earlier step jumps to that step.
    - The summary reads "One field needs attention." or "{n} fields need attention.", then "Nothing has been saved yet.".
    - Focus moves to the first invalid field. The CTA is disabled while submitting.

- [ ] **Step 1: Write the failing tests:**
  - `validate.test.ts`: one case per message above.
  - `plan.test.ts`:
    - `4 fields stay one column`
    - `10 short fields become two columns`
    - `three sections of 6 become steps`
    - `section of 8 splits into two parts`
  - `FormDialog.test.tsx`:
    - `create stepper validates before next`
    - `review step appears with three steps and Change returns to section`
    - `edit mode shows tabs and no review`
    - `server field errors show under fields and jump to step`
    - `summary counts fields and focus moves to first error`
    - `submit button disabled while submitting`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.** The form state is plain React state. `validateField` builds each field's check as a zod schema (add `zod` to dependencies); add no form-state library.
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): form framework with step layout and inline errors"`

## Task 12: Insights: Bottlenecks and first run

**Files:**
- Create:
  - `frontend/app/(platform)/(shell)/insights/layout.tsx` (tab strip: Bottlenecks, Metrics, Reports)
  - `frontend/app/(platform)/(shell)/insights/bottlenecks/page.tsx`
  - `frontend/components/platform/insights/Bottlenecks.tsx`, `frontend/components/platform/insights/StageColumns.tsx`, `frontend/components/platform/insights/FirstRun.tsx`
  - `frontend/lib/platform/api/endpoints/insights.ts`, `frontend/lib/platform/messages/en/insights.ts`
- Test: `frontend/components/platform/insights/Bottlenecks.test.tsx`, `frontend/components/platform/insights/FirstRun.test.tsx`

**Interfaces:**
- Consumes:
  - `GET /workspaces/{id}/insights` (Task 4)
  - UI pieces from Task 10
  - `useSession`, `orgFormat` and `formatDate`
- Produces:
  - `useInsights(workspaceId, branchId)`, with query key `['ws', id, 'insights', branchId]`.
  - The Bottlenecks page follows inventory §4.1:
    - finding banner
    - 4 stat cards
    - waiting-external info alert
    - stage columns
    - "By department" table (selecting a department filters the two tables below; "Clear filter")
    - "Slowest steps" (admin link "Edit targets" left out until Plan 2b)
    - "Overdue steps and who owns them" (8 rows, then "Show all N")
    - "Branch comparison"
  - On-time badges: "on track" when the rate is at least goal minus 5, "slipping" when at least goal minus 20, "behind" otherwise.
  - The Period select and Export are left out. This plan has no placeholder buttons.
  - The "Send reminder" action is left out until a reminder endpoint exists. It is recorded as a follow-up in the handoff.
  - First run: when `stats.open_items == 0` and the items list total is 0, show `<FirstRun>` instead (inventory §2.7):
    - The checklist items are Workspace set up, Invite your team (admin: "Done in Admin" until Plan 2b), Check the workflow, and Create your first {item_one}.
    - The last item has a "New {item_one}" button for people who `can(createItem)`. It opens the Task 18 form through `openItemForm()`, from `components/platform/items/ItemFormLauncher.tsx` (created here as a context with a no-op, and wired up in Task 18).

- [ ] **Step 1: Write the failing tests:**
  - `Bottlenecks.test.tsx`:
    - `shows finding banner naming the department with most overdue`
    - `nothing overdue message when none`
    - `department filter narrows overdue and slowest tables`
    - `on-time badge thresholds`
    - `branch comparison only when all branches and more than one`
  - `FirstRun.test.tsx`:
    - `first run shows when no items`
    - `create button only for creators`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): bottlenecks and first run"`

## Task 13: Insights: Metrics and Reports

**Files:**
- Create:
  - `frontend/app/(platform)/(shell)/insights/metrics/page.tsx`, `frontend/app/(platform)/(shell)/insights/reports/page.tsx`
  - `frontend/components/platform/insights/Metrics.tsx`, `frontend/components/platform/insights/Reports.tsx`
  - `frontend/components/platform/charts/BarList.tsx`, `frontend/components/platform/charts/LineChart.tsx`, `frontend/components/platform/charts/Donut.tsx`
  - `frontend/lib/platform/messages/en/metrics.ts`
- Modify: `frontend/lib/platform/api/endpoints/insights.ts` (add `useMetrics`)
- Test: `frontend/components/platform/insights/Metrics.test.tsx`, `frontend/components/platform/charts/charts.test.tsx`

**Interfaces:**
- Consumes: `GET /workspaces/{id}/metrics` (Task 5).
- Produces:
  - `useMetrics(workspaceId, { from, to, branchId })`.
  - The Metrics page follows inventory §4.2: on-time measured two ways, the deadline card or the no-deadline text, key-date changes, waiting on external parties, rework and friends, four charts, and average delay by department.
  - The period select offers Last 8 weeks (default), Last quarter and This year. It sets `from` and `to`.
  - The Reports page follows inventory §4.3 for the 4 stat cards and the performance trend. Its period select offers Last 30 days (default), Last 7 days, This month, This quarter and This year.
  - "Export as CSV" downloads the visible summary, built in the browser. PDF and Excel export, the cost breakdown per currency field, and "Recent reports" are left out (recorded as follow-ups).
  - The charts are plain SVG. They follow the `dataviz` skill (load it before writing chart code). Each has an accessible table fallback (`<table class="sr-only">`), and the colours come from brand variables and option colours.

- [ ] **Step 1: Write the failing tests:**
  - `Metrics.test.tsx`:
    - `on-time by item never above by step in copy`, which checks the explanatory text renders both numbers
    - `no deadline shows admin hint`
    - `waiting empty state`
    - `period change refetches with new from and to`
  - `charts.test.tsx`:
    - `LineChart renders eight points and sr table`
    - `Donut segments sum to total`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): metrics and reports"`

## Task 14: My work and Alerts

**Files:**
- Create:
  - `frontend/app/(platform)/(shell)/work/page.tsx`
  - `frontend/components/platform/work/MyWork.tsx`, `frontend/components/platform/work/WorkTable.tsx`, `frontend/components/platform/work/UnownedCard.tsx`, `frontend/components/platform/work/AlertsTab.tsx`, `frontend/components/platform/work/StepStatusBadge.tsx`
  - `frontend/lib/platform/api/endpoints/work.ts`, `frontend/lib/platform/messages/en/work.ts`
- Test: `frontend/components/platform/work/MyWork.test.tsx`, `frontend/components/platform/work/AlertsTab.test.tsx`

**Interfaces:**
- Consumes: from Task 3, `GET /my-work`, `GET /unowned`, `GET /alerts` and `POST /alerts/{id}/acknowledge`. From Task 8, `stepActions`. From Task 17, the dialog launcher `useStepDialogs()` (created here as a context with no-op openers, and wired up in Task 17).
- Produces:
  - `/work?tab=steps|alerts` with the tabs "Steps to complete" and "Alerts ({n})".
  - Steps to complete follows inventory §5.1:
    - Scope: segmented "Assigned to me" / "My department" for people in a department, and a department select for admins and auditors.
    - The branch filter and 4 stats.
    - The table: 12 rows, then "Show all N". The status badges are "N days overdue" (coloured by level), "Due tomorrow", "On track", "Waiting on {party}" and "Rework".
    - Row actions from `stepActions`: Complete step or Complete on behalf (primary), and a menu with the waiting toggle, send back and reassign.
    - The empty state "You are all caught up".
    - The admin-only Unowned card, with a Reassign action.
    - "Recent activity" is left out. The audit list is admin-only, and the item Activity tab covers it.
    - The "Requests to unlock" card moves to Plan 2b.
  - The Alerts tab follows inventory §5.2:
    - A level filter with a count per level, using labels from the `escalation_level` list.
    - Its columns are Level, Alert, Raised and Seen. "Sent to" is left out: the API has no recipient data. Recorded as a follow-up.
    - "Acknowledge" for `can(acknowledge)`, and "Mark all read".
    - The footer line from §5.2.

- [ ] **Step 1: Write the failing tests:**
  - `MyWork.test.tsx`:
    - `assigned to me is default for team member`
    - `department scope refetches with scope department`
    - `admin sees department select and unowned card`
    - `level 1 sees read-only badge and no actions`
    - `rows sorted as returned and show 12 then show all`
    - `waiting row shows party badge`
  - `AlertsTab.test.tsx`:
    - `acknowledge marks row and decrements count`
    - `mark all read acknowledges every unread`
    - `level filter counts`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.** Successful step actions and acknowledgements invalidate `['ws', id]`.
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): my work and alerts"`

## Task 15: Items list

**Files:**
- Create:
  - `frontend/app/(platform)/(shell)/items/page.tsx`
  - `frontend/components/platform/items/ItemsList.tsx`, `frontend/components/platform/items/ColumnsMenu.tsx`
  - `frontend/lib/platform/messages/en/items.ts`
- Modify: `frontend/lib/platform/api/endpoints/items.ts` (`useItems`, `useItem`, `useItemActivity`, `useWorkflow`)
- Test: `frontend/components/platform/items/ItemsList.test.tsx`

**Interfaces:**
- Consumes: `GET /workspaces/{id}/items` (Task 3) and `useWorkflow(workspaceId)` from `endpoints/items.ts` (`GET /workspaces/{id}/workflow`, which returns fields from Task 2).
- Produces:
  - `/items?q=&status=&page=` follows inventory §6.1:
    - Header actions: "New {item_one}" for `can(createItem)` only (opens the Task 18 form). Import and Export are left out.
    - The branch filter and the status segmented control: All open, At risk (`due=soon`) and Delayed (`due=overdue`). Labels come from the `item_status` option list, falling back to the catalogue.
    - Search, debounced 300 ms.
    - The Columns menu is saved per person in `localStorage['platform.columns.' + workspaceId]`.
    - The table: Reference (link plus the first item field value), the key date, Waiting at (step, department, "Owner: X", plus "Also open" rows), Status (with days late and the risk badge folded under it), and the fields marked as list columns.
    - Item fields with `group` containing "List column" are not modelled. Ruling: the first three item fields are the default list columns, and the rest can be switched on in the Columns menu.
    - 10 per page with Previous, "Page x of y" and Next.
    - Empty states: "No {item_label} yet" and "No {item_label} match".
    - Row selection, bulk actions, Duplicate, Archive and Delete are left out (the mockup has placeholders only).

- [ ] **Step 1: Write the failing tests:**
  - `search updates query and resets page`
  - `status segment maps to due parameter`
  - `columns menu persists per workspace`
  - `parallel open steps show also open rows`
  - `new button hidden for level 1`
  - `empty and no-match states`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): items list"`

## Task 16: Item page

**Files:**
- Create:
  - `frontend/app/(platform)/(shell)/items/[id]/page.tsx`
  - `frontend/components/platform/item/ItemPage.tsx`, `frontend/components/platform/item/OverviewTab.tsx`, `frontend/components/platform/item/WorkflowTab.tsx`, `frontend/components/platform/item/ByDepartmentTab.tsx`, `frontend/components/platform/item/ActivityTab.tsx`
  - `frontend/lib/platform/messages/en/item.ts`
- Test: `frontend/components/platform/item/ItemPage.test.tsx`

**Interfaces:**
- Consumes: `GET /items/{id}`, `GET /items/{id}/activity` (Task 6), `useWorkflow`, `stepActions` and `useStepDialogs`.
- Produces `/items/{id}?tab=overview|workflow|department|activity`, following inventory §6.2:
  - The heading is "{Item_one} {reference}" with the status and risk badges, then the key-date line "{key date name} {date} · N changes to the date, M left | limit reached".
  - Actions: "Edit" and "Update {key date name}" for `can(editItem)`. Others see the "Read-only access" badge.
  - Overview: a details card (item fields in order, the key date, "Finish by" when a deadline exists, open step(s), owner(s)), a progress card, one alert per open step, and recent activity (the last 4 activity rows).
  - Workflow: steps grouped by stage, with badges, owner, target, waiting and rework notes, status and actions (Reopen on completed steps). The side column shows progress by department.
  - By department: a department select and the step tiles, with the step field values from `item.values` keyed by field `key`.
  - Activity: a table of When, Who and What changed, with the "Show changes" toggle. Admins and auditors also get a link "Open full audit trail" to `/admin/audit?q={reference}`.
  - The Financial summary card and the Documents tab are left out until Plan 2b (documents) and Plan 3 (calculated money fields).
  - A closed item shows "This item is no longer open." and "Back to {item_label}".
  - A 404 shows the not-found state.

- [ ] **Step 1: Write the failing tests:**
  - `overview lists fields in order and key date line`
  - `workflow groups by stage and shows reopen only for head or admin`
  - `by department tab lists steps of chosen department`
  - `activity shows changes on toggle`
  - `closed item shows no longer open`
  - `read-only badge for level 1`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): item page"`

## Task 17: Step action dialogs

**Files:**
- Create:
  - `frontend/components/platform/steps/StepDialogs.tsx` (provider plus `useStepDialogs`; replaces the Task 14 stub)
  - `frontend/components/platform/steps/CompleteDialog.tsx`, `frontend/components/platform/steps/WaitingDialog.tsx`, `frontend/components/platform/steps/SendBackDialog.tsx`, `frontend/components/platform/steps/ReassignDialog.tsx`, `frontend/components/platform/steps/ReopenDialog.tsx`
  - `frontend/lib/platform/api/endpoints/steps.ts`, `frontend/lib/platform/messages/en/steps.ts`
- Test: `frontend/components/platform/steps/steps.test.tsx`

**Interfaces:**
- Consumes:
  - `POST /steps/{id}/complete|skip|waiting|send-back|reassign|reopen` (Plan 1, with Task 2's additions)
  - `GET /people` for reassign
  - `FormDialog`, `FieldInput`, `validateField`, `stepActions` and `useSession`
- Produces:
  - `useStepDialogs(): { complete(ctx: StepCtx): void; waiting(ctx): void; resume(ctx): void; sendBack(ctx): void; reassign(ctx): void; reopen(ctx): void }`, where `StepCtx = { itemId: string; itemReference: string; instance: StepInstance; step: Step }`.
  - Complete (inventory §6.4):
    - The fields are the step's fields from the workflow (`fields` with `step_id == step.id`), mapped to `FieldSpec`. Document upload fields are left out until Plan 2b.
    - "Date completed" defaults to today, is required and has max today, with the backdate hint.
    - "Reason for the delay" uses the `delay_reason` list and appears only when the step is overdue.
    - "Reason for completing on behalf" is required when the action is `on_behalf`.
    - "Notes (optional)".
    - The banners for overdue and on behalf.
    - An optional step adds the segmented "Complete it" / "Skip with a reason".
    - It sends `lock_version` from the instance.
    - The toast names the next owner from the `opened` response.
  - Waiting: "Who are you waiting on?" (the `waiting_on` list), "When do you expect it?" (default today + 3 days) and "Note (optional)". Resume posts `waiting: false` without a dialog and shows a toast.
  - Send back: the warning text and "What needs to be put right?". It sends `to_step_key`, which is the first predecessor in `step.after_keys`, or the previous step by position.
  - Reassign: "Give this step to" (active people, same department first, shown as "Name · Role, Dept") and "Reason", plus the lateness note.
  - Reopen: "Reason for reopening".
  - Every dialog maps a 422 to its fields. On a 409 it shows the API detail, refetches `['ws', id]` and `['item', itemId]`, and keeps the dialog open. On a 403 it shows "You can no longer do this. The page has been refreshed." and refetches.

- [ ] **Step 1: Write the failing tests:**
  - `complete requires on-behalf reason for admin acting on behalf`
  - `delay reason shown only when overdue`
  - `date completed cannot be in the future`
  - `skip requires reason and posts skip`
  - `complete dialog shows conflict and refetches on 409`
  - `waiting requires party and date`
  - `send back targets first predecessor`
  - `reassign lists same department first`
  - `toast names next owner`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): step action dialogs"`

## Task 18: Item form and key-date dialog

**Files:**
- Create:
  - `frontend/components/platform/items/ItemFormLauncher.tsx` (replaces the Task 12 stub)
  - `frontend/components/platform/items/itemFormSections.ts`, `frontend/components/platform/items/KeyDateDialog.tsx`
  - `frontend/lib/platform/messages/en/item-form.ts`
- Test: `frontend/components/platform/items/itemFormSections.test.ts`, `frontend/components/platform/items/ItemForm.test.tsx`

**Interfaces:**
- Consumes: `POST /workspaces/{id}/items`, `PUT /items/{id}` (Task 6), `PUT /items/{id}/key-date`, `FormDialog`, `useWorkflow` and `useSession`.
- Produces:
  - `itemFormSections(fields: FieldDef[], ctx: { mode: 'create'|'edit'; optionLists: OptionList[]; branches: Branch[]; workspace: Workspace; keyDateName: string }): SectionSpec[]`:
    - Sections come from field `group`, in field order. An empty group goes into a section titled `item_label`'s singular details (`t('itemForm.details', {one})`).
    - Reference is read-only: "Assigned when you save" on create, or the reference on edit.
    - Create shows only the `on_create` fields. Edit shows every item field.
    - The branch select comes from the workspace branches; it is read-only on edit with the §7 hint.
    - The key date is required on create. On edit it is read-only with the hint that it changes through "Update {key date name}".
    - Type mapping: text → text (max 80), number → number (min 0), money → money (min 0, label "{label} ({currency})"), date → date, option → select from its list (archived values hidden), yes/no → yesno, person → select of active people.
    - An option list with no values gets the §7 empty hint.
  - The create toast is "{reference} created. It is at the top of the list, and its first step is with {owner}." Edit shows "No changes to {reference}." or "{reference} saved. {n} changes recorded in the audit trail."
  - `openItemForm({ mode: 'create' } | { mode: 'edit'; item: Item })`, from `ItemFormLauncher`.
  - `<KeyDateDialog item>` (inventory §6.4, "Update"):
    - With changes left, "New {key date name}" and "Reason for the change".
    - At the limit, an admin gets the same fields plus the unlock note: the backend allows an admin past the limit.
    - At the limit, a non-admin sees the lock text and no request button (request and unlock move to Plan 2b).
    - "{n} changes left" comes from `workspace.on_time.max_key_date_changes` minus `item.key_date_changes`.

- [ ] **Step 1: Write the failing tests:**
  - `create uses on_create fields only and reference placeholder`
  - `edit shows all fields with branch and key date read only`
  - `money label carries currency`
  - `archived option values hidden`
  - `empty option list shows hint`
  - `create posts values and shows toast with owner`
  - `edit with no changes shows no changes toast`
  - `key date at limit shows lock for non admin`
  - `admin at limit can still change with reason`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): item form and key-date dialog"`

## Task 19: Profile, Audit trail and staff console

**Files:**
- Create:
  - `frontend/app/(platform)/(shell)/profile/page.tsx`, `frontend/app/(platform)/(shell)/admin/audit/page.tsx`
  - `frontend/app/(platform)/staff/layout.tsx`, `frontend/app/(platform)/staff/page.tsx`, `frontend/app/(platform)/staff/organisations/new/page.tsx`
  - `frontend/components/platform/profile/Profile.tsx`, `frontend/components/platform/audit/AuditTrail.tsx`
  - `frontend/components/platform/staff/StaffOrganisations.tsx`, `frontend/components/platform/staff/NewOrganisationForm.tsx`
  - `frontend/lib/platform/api/endpoints/admin.ts`, `frontend/lib/platform/api/endpoints/staff.ts`
  - `frontend/lib/platform/messages/en/profile.ts`, `frontend/lib/platform/messages/en/audit.ts`, `frontend/lib/platform/messages/en/staff.ts`
- Test: `frontend/components/platform/profile/Profile.test.tsx`, `frontend/components/platform/audit/AuditTrail.test.tsx`, `frontend/components/platform/staff/staff.test.tsx`

**Interfaces:**
- Consumes:
  - `PUT /me/preferences` and `POST /me/password-reset` (Tasks 3 and 6)
  - `GET /audit` with `action` and `q` (Task 6)
  - `/staff/organisations`, `/staff/organisations/{id}/resend-invitation` and `/staff/templates` (Plan 1)
- Produces:
  - Profile (inventory §9):
    - Account information: name and role (read-only in this plan; name editing moves to Plan 2b with People), and the email with "Managed by your administrator."
    - Theme select: Light, Dark or Match my device. It applies the `dark` class on `<html>` straight away.
    - "In-app alerts", always on and disabled, and the "Email alerts" toggle, saved through `PUT /me/preferences`.
    - Security: "Change password" posts the reset request and shows "We have sent a link to {email} to set a new password." The SSO note is from §9.
    - "Daily summary email" and "Sign out of other devices" are left out.
  - Audit trail (inventory §10), wrapped in `<RequireLevel allow={['admin','auditor']}>`:
    - The search box is `q`, debounced. The action select comes from the §10 list plus Acknowledged, Requested, Unlocked, Added and Discarded.
    - Columns: When, Who, "Action and record" (action badge, "Backdated" badge), and "Show changes".
    - Pages of 50 with Previous and Next.
    - The `?q=` query is read on load. Export is left out.
  - Staff console on the staff host, signed in without `organization`:
    - The organisations table: name, subdomain, status, created, and "Resend invitation" per row.
    - "New organisation" uses `FormDialog` page mode, with these fields:
      - Organisation name
      - Subdomain: lowercase letters, digits and hyphens, 3 to 30 characters, ending in neither hyphen. Its hint shows `{subdomain}.{NEXT_PUBLIC_PLATFORM_DOMAIN}`.
      - Time zone: a select of the six §8.1 zones plus "Other" with a text field.
      - Working week: the four presets.
      - Brand colour: the six swatches plus a hex field.
      - First administrator's name and email.
    - API 409 and 422 errors show under the fields. Success shows "Organisation created. An invitation has gone to {email}."
    - The templates list is read-only.
    - A 403 (not on `STAFF_EMAILS`) shows "This console is for platform staff."

- [ ] **Step 1: Write the failing tests:**
  - `Profile.test.tsx`:
    - `theme change applies dark class and saves`
    - `email alerts toggle saves`
    - `change password posts and confirms`
  - `AuditTrail.test.tsx`:
    - `filters send action and q`
    - `show changes reveals before and after`
    - `backdated badge`
    - `level 2 redirected`
  - `staff.test.tsx`:
    - `subdomain rules`
    - `server 409 shows under subdomain`
    - `resend invitation per row`
    - `non staff sees refusal`
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three checks.
- [ ] **Step 5: Commit.** `git commit -m "feat(platform-web): profile, audit trail, staff console"`

## Task 20: End-to-end tests on the real API

**Files:**
- Create:
  - `frontend/playwright.platform.config.ts`
  - `frontend/e2e/platform/stack.mjs`, `frontend/e2e/platform/fixtures.ts`
  - `frontend/e2e/platform/work.spec.ts`, `frontend/e2e/platform/layout.spec.ts`, `frontend/e2e/platform/access.spec.ts`
- Modify: `frontend/package.json` (`e2e:platform`), `docs/platform-backend.md` (add "Running the web app locally")

**Interfaces:**
- Consumes: everything above, the seed `python -m app.platform.seed --subdomain demo --reset --force`, and `POST /dev/token`.
- Produces:
  - `stack.mjs` is the Playwright global setup. It:
    - checks that Postgres on port 55432 answers, and fails with a clear message if not;
    - runs the migrations and the seed;
    - starts `uvicorn app.main:app --port 8000` with `DEBUG=true`, `DEV_AUTH_SECRET=e2e-only`, `PLATFORM_DOMAIN=localhost` and the test database URLs;
    - starts `next dev -p 3100` with `NEXT_PUBLIC_AUTH_MODE=dev` and `NEXT_PUBLIC_PLATFORM_DOMAIN=localhost`.
  - The base URL is `http://demo.localhost:3100`.
  - The fixture `signInAs(page, email)` uses the dev sign-in page with seeded emails, read from the seed module's people. No emails are hardcoded beyond what the seed defines.

- [ ] **Step 1: Write the specs:**
  - `work.spec.ts`:
    - `level 2 person creates an item, completes its first step, and the next owner sees it in My work`: two people, the second signs in afterwards.
    - `admin completes on behalf with a reason and the audit trail shows it`
    - `waiting on an external party shows the waiting badge`
  - `layout.spec.ts`:
    - `no horizontal scroll at 1024px on items and bottlenecks`, where `document.documentElement.scrollWidth <= 1024`
    - `sidebar never scrolls at 1024x700`
  - `access.spec.ts`:
    - `level 1 sees no complete buttons and admin route shows no access`
    - `unknown subdomain shows organisation not found`, using `http://nope.localhost:3100/sign-in`
- [ ] **Step 2: Run them to make sure they fail** before any missing wiring is fixed. Run: `npm run e2e:platform`.
- [ ] **Step 3: Fix only wiring gaps** the specs reveal, inside files from earlier tasks. Name every fix in the report.
- [ ] **Step 4: Run** `npm run e2e:platform`, `npm run test:platform` and the backend platform suite. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "test(platform-web): end-to-end tests on the real API"`

---

## Left out of this plan on purpose (each is recorded for Plan 2b or later)

- Onboarding wizard, template picker, all Admin sections, workflow editor, item and step field editing, holidays, workspace names and settings, key-date and create-role lists, key-date unlock requests, shared-queue claim, the Documents tab and file storage: **Plan 2b**.
- Manual "Send reminder", alert recipients ("Sent to"), period select on Bottlenecks, PDF and Excel export, saved reports, the cost breakdown per currency field, the Financial summary with calculated fields, the daily summary email, and "Sign out of other devices": follow-ups to raise with the owner.
- Removing the legacy CCAS screens: with the data migration decision (spec §8, open item 2).
