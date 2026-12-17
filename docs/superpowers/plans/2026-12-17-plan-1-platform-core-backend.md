# Plan 1: Platform core, backend — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A multi-tenant FastAPI backend in which platform staff create organisations, administrators configure branches, departments, roles, people and option lists, create workspaces from templates, edit and publish workflows, and people create items whose steps are owned, timed, escalated and audited.

**Architecture:** New code lives in a new package `app/platform/` beside the old shipment code, which stays untouched and keeps serving `/api/v1` until the owner says whether its data must be migrated. Every tenant table carries `organisation_id` and is protected by Postgres row-level security keyed on a per-transaction setting; the API is mounted at `/api/v2`. Templates are versioned YAML files copied into an organisation's own configuration when a workspace is created.

**Tech Stack:** Python 3.12, FastAPI 0.104, SQLAlchemy 2.0, Alembic, Postgres 15, Celery 5 with Redis, Auth0 (JWT validation as today; Organizations through the Management API behind an interface), pytest against a real Postgres, PyYAML.

**Spec:** `docs/superpowers/specs/2026-12-17-white-label-platform-design.md`. Behaviour and wording come from the mockup `mockups/white-label-platform-mockup.html`; where a rule below says "as the mockup", grep the mockup for it.

All paths below are relative to `app/backend/` unless they start with `app/` of the repository root (`D:\work\Tar\PROJECTS\LOGISTICS\app`), written `<repo>/`.

## Global Constraints

- Rebuild inside the existing app; keep FastAPI, SQLAlchemy 2, Alembic, Postgres, Celery, Auth0. Do not modify or delete old shipment models, tables or tests in this plan.
- Every tenant table: `organisation_id UUID NOT NULL`, RLS enabled and forced, policy `organisation_id = current_setting('app.organisation_id')::uuid`.
- The runtime database role must not own the tables and must not have `BYPASSRLS`. Migrations run as the owner role.
- Primary keys are UUIDs (`uuid4`), timestamps are `timestamptz` in UTC; all date arithmetic for targets happens in the organisation's time zone.
- Nothing customer-specific in code: no department, role, step, option value or company name literals outside template YAML files and test fixtures.
- Escalation level names, exactly: `Due`, `Late`, `With department head`, `With management`.
- Default ladder, exactly: remind at target (`Due`); `Late` at 1 working day overdue; `With department head` at 2 working days overdue or 50% over the step's target, whichever comes first; `With management` (critical) at 5 working days overdue.
- Permission levels: `1`, `2`, `3`, `admin`, `auditor`; platform staff are outside organisations.
- Removing an in-use department or role is refused; branches and option values are archived, never deleted.
- Workflow edits are drafts until published; publishing affects new items only.
- Every create, update, archive, completion, reassignment, reopen and publish writes an audit entry with actor, time, before and after.
- Never put organisation or person data in URLs sent to third parties.

## Review Focus

1. A person of organisation A requests an item, step, person or workspace id belonging to organisation B → `404`, never data and never `403` (which would confirm the id exists). Tested in Task 14.
2. A person is deactivated while owning open steps → each step moves to their successor, or down the owner chain, and is never left without an owner. Tested in Task 11.
3. A step whose target spans a weekend, a public holiday, or an item created at 23:30 local time → the target falls on the right local working day. Tested in Task 4 and Task 8.
4. Two people complete the same step at the same moment (double click, two tabs) → one succeeds, the other gets `409`, and successor steps open exactly once. Tested in Task 10.
5. An administrator publishes a workflow change while items are open → open items keep the version they started on; only new items use the new one. Tested in Task 9.

---

### Task 1: Repository, environment and a Postgres test harness

**Files:**
- Create: `<repo>/.gitignore`
- Create: `docker-compose.test.yml`
- Create: `requirements-platform.txt`
- Create: `tests/platform/__init__.py`, `tests/platform/conftest.py`
- Create: `app/platform/__init__.py`
- Modify: `app/api/v1/dashboard.py` (add authentication to every route)
- Test: `tests/platform/test_harness.py`

**Interfaces:**
- Produces: pytest fixtures `owner_engine` (session-scoped, owner role), `app_engine` (session-scoped, runtime role `platform_app`), `db` (function-scoped `Session` on `app_engine`, wrapped in a transaction rolled back after the test), `owner_db` (same on `owner_engine`); env var `TEST_DATABASE_URL` (owner) and `TEST_APP_DATABASE_URL` (runtime role).

- [ ] **Step 1: Put the project under git.** In `<repo>/..` (`D:\work\Tar\PROJECTS\LOGISTICS`) run `git init`. Write `<repo>/.gitignore` excluding at least: `*.pem`, `Test Credentials*`, `**/venv/`, `**/.venv/`, `**/node_modules/`, `**/.next/`, `*.db`, `**/htmlcov/`, `**/__pycache__/`, `.env`, `.env.*` (but not `.env.example`), `build-output.txt`, `eslint-errors.txt`. Run `git status --short | grep -i -E "pem|credential|\.env$"` and confirm it prints nothing. Commit everything else as `chore: put the project under version control`.
- [ ] **Step 2: Recreate the Python environment.** The existing `venv` points at a Python that no longer exists. Run `py -3.12 -m venv .venv`, then `.venv/Scripts/python -m pip install -r requirements.txt -r requirements-platform.txt`. `requirements-platform.txt` adds `PyYAML==6.0.2` and `cryptography` (already a transitive dependency; pin the installed version). Expected: installs without errors.
- [ ] **Step 3: Test database.** `docker-compose.test.yml` runs `postgres:15-alpine` on host port `55432` with an init script that creates roles `platform_owner` (owner, login) and `platform_app` (login, `NOBYPASSRLS`, no ownership) and database `platform_test` owned by `platform_owner`, with `GRANT USAGE ON SCHEMA public` and default privileges `SELECT, INSERT, UPDATE, DELETE ON TABLES` to `platform_app`. Run `docker compose -f docker-compose.test.yml up -d`.
- [ ] **Step 4: Write the failing test** `tests/platform/test_harness.py::test_runtime_role_cannot_bypass_rls`: using `app_engine`, `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user` returns `(False, False)`.
- [ ] **Step 5: Implement `tests/platform/conftest.py`.** Session start: run Alembic `upgrade head` against `TEST_DATABASE_URL` (owner). `db` opens a connection on `app_engine`, begins a transaction, binds a `Session` to it with `join_transaction_mode="create_savepoint"`, yields, rolls back. Old `tests/conftest.py` (SQLite) stays as is; platform tests must not import it (place `pytest_plugins` nothing; make `tests/platform/conftest.py` self-contained and set the old app's required env vars only if absent).
- [ ] **Step 6: Run** `.venv/Scripts/python -m pytest tests/platform/test_harness.py -v` with `TEST_DATABASE_URL=postgresql://platform_owner:owner@localhost:55432/platform_test` and `TEST_APP_DATABASE_URL=postgresql://platform_app:app@localhost:55432/platform_test`. Expected: PASS.
- [ ] **Step 7: Close the unauthenticated routes.** Add `current_user: User = Depends(get_current_user)` to all six routes in `app/api/v1/dashboard.py`. Add `tests/unit/test_dashboard_auth.py::test_dashboard_metrics_requires_auth` asserting `GET /api/v1/dashboard/metrics` without a token returns `401` or `403`; run it with the old harness (`.venv/Scripts/python -m pytest tests/unit/test_dashboard_auth.py -v`), expect PASS.
- [ ] **Step 8: Commit** `chore: platform test harness on Postgres; require sign-in on dashboard routes`.

### Task 2: Tenancy base and row-level security

**Files:**
- Create: `app/platform/db.py`, `app/platform/tenancy/models.py`, `app/platform/tenancy/rls.py`
- Create: `alembic/versions/005_platform_tenancy.py`
- Modify: `alembic/env.py` (import `app.platform.models` registry so autogenerate sees new tables)
- Create: `app/platform/models.py` (imports every platform model module; grows in later tasks)
- Test: `tests/platform/test_tenancy.py`

**Interfaces:**
- Produces: `PlatformBase` (separate `DeclarativeBase` with its own `metadata`, so old and new models never mix); `TenantMixin` (adds `organisation_id: Mapped[uuid.UUID]`, indexed, FK `organisation.id`); `Organisation` model (`id, name, display_name, subdomain (unique, lowercase), tagline, logo_url, colours: dict, time_zone: str, working_week: list[int] (ISO weekday numbers), created_at, status`); `set_tenant(session: Session, organisation_id: uuid.UUID) -> None` (executes `SET LOCAL app.organisation_id = :id`); `rls.enable(op, table: str) -> None` (enable and force RLS, create policy `tenant_isolation` for all commands using and with check the expression in Global Constraints).
- `organisation` itself: RLS policy `id = current_setting('app.organisation_id')::uuid`; staff reach it through the owner connection only (Task 15).

- [ ] **Step 1: Write the failing tests** in `tests/platform/test_tenancy.py`:
  - `test_rows_of_other_organisation_are_invisible`: with `owner_db` create orgs A and B and one `Branch`-like probe row each (use a throwaway tenant table `tenancy_probe` created by the migration for this purpose); in `db` call `set_tenant(db, A.id)`; `db.query(Probe).all()` returns only A's row.
  - `test_insert_for_other_organisation_is_refused`: after `set_tenant(db, A.id)`, inserting a probe row with `organisation_id=B.id` raises `sqlalchemy.exc.ProgrammingError` (policy violation) on flush.
  - `test_no_tenant_set_sees_nothing`: without `set_tenant`, selecting probes raises or returns `[]` (assert `[]`; use `current_setting('app.organisation_id', true)` in the policy so a missing setting yields NULL, not an error).
- [ ] **Step 2: Run** `pytest tests/platform/test_tenancy.py -v`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the models, `set_tenant`, `rls.enable`, and migration `005` creating `organisation` and `tenancy_probe` and enabling RLS on both. Use `current_setting('app.organisation_id', true)` in policies.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(platform): organisations and row-level tenant isolation`.

### Task 3: Organisation structure: branches, departments, roles, people, option lists

**Files:**
- Create: `app/platform/org/models.py`, `app/platform/org/service.py`, `app/platform/errors.py`
- Create: `alembic/versions/006_platform_org.py`
- Test: `tests/platform/test_org.py`

**Interfaces:**
- Produces models (all `TenantMixin`):
  - `Branch(id, name, city, kind: Literal['office','warehouse','showroom','site'], archived_at)`
  - `Department(id, name, head_person_id: UUID|None)`
  - `Role(id, department_id, name, level: Literal['1','2','3','admin','auditor'])`
  - `Person(id, auth0_sub: str|None, email (unique per organisation), full_name, role_id, branch_id: UUID|None (None = all branches), status: Literal['invited','active','deactivated'], away_from: date|None, away_until: date|None, stand_in_person_id: UUID|None, successor_person_id: UUID|None)`
  - `OptionList(id, name, system: bool, template_code: str|None)` and `OptionValue(id, list_id, label, position: int, archived_at)`
  - `Holiday(id, day: date, name)`
- Produces errors in `app/platform/errors.py`: `InUseError(Exception)` with `.uses: list[str]`, `NotFound(Exception)`, `Conflict(Exception)`, `Forbidden(Exception)`, `ValidationFailed(Exception)` with `.errors: dict[str, str]`.
- Produces service functions (each takes `session` first and writes audit via Task 5's `record` once that task exists; in this task call a no-op `audit_hook` parameter defaulting to `None`): `archive_branch(s, branch_id)`, `remove_department(s, department_id)` (raises `InUseError` if any role of it is used by a person or by any workflow step, or it heads anything), `remove_role(s, role_id)` (raises `InUseError` if held by a person or used by a step as owner or alternate), `rename_option_list(s, list_id, name)` (raises `Forbidden` when `system`), `archive_option_value(s, value_id)`, `set_department_head(s, department_id, person_id)` (the person must be in that department, else `ValidationFailed`).

- [ ] **Step 1: Write the failing tests** in `tests/platform/test_org.py`: `test_role_held_by_person_cannot_be_removed` (expect `InUseError` whose `uses` contains the person's name); `test_unused_role_is_removed`; `test_archived_branch_is_kept_and_marked` (row still present, `archived_at` set); `test_system_option_list_cannot_be_renamed`; `test_department_head_must_belong_to_department`; `test_email_is_unique_within_organisation_only` (same email allowed in org B).
- [ ] **Step 2: Run** them; expect FAIL.
- [ ] **Step 3: Implement** models, migration `006` (with `rls.enable` on every table and a unique index `(organisation_id, lower(email))` on person), and the service functions. Step-usage checks for `remove_role` and `remove_department` query the workflow tables from Task 7; until they exist, guard with a function `role_uses_in_workflows(s, role_id) -> list[str]` that Task 7 fills in (return `[]` here, with a test added in Task 7).
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): branches, departments, roles, people and option lists`.

### Task 4: Working-time calendar

**Files:**
- Create: `app/platform/calendar.py`
- Test: `tests/platform/test_calendar.py`

**Interfaces:**
- Produces: `@dataclass(frozen=True) class WorkCalendar: time_zone: str; working_week: frozenset[int]; holidays: frozenset[date]`; `calendar_for(s, organisation_id) -> WorkCalendar`; `local_date(cal, at: datetime) -> date`; `add_days(cal, start: date, days: int, mode: Literal['working','calendar']) -> date`; `days_between(cal, start: date, end: date, mode) -> int` (positive when `end` is after `start`; counts days after `start` up to and including `end`).

- [ ] **Step 1: Write the failing tests:**
  - `test_add_working_days_skips_weekend`: week Sun–Thu (`{7,1,2,3,4}`), `add_days(cal, date(2027,1,7) /*Thu*/, 1, 'working') == date(2027,1,10)` (Sun).
  - `test_add_working_days_skips_holiday`: holiday 2027-01-10 → same call returns 2027-01-11.
  - `test_calendar_mode_ignores_weekends`: `add_days(..., 1, 'calendar') == date(2027,1,8)`.
  - `test_local_date_uses_time_zone`: `Asia/Muscat`, `local_date(cal, datetime(2027,1,6,20,30,tzinfo=UTC)) == date(2027,1,7)` (00:30 local).
  - `test_days_between_counts_working_days_overdue`: target Thu 2027-01-07, today Mon 2027-01-11, week Sun–Thu → `2`.
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement** with `zoneinfo`; loop by day (targets are at most a few hundred days).
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): working-time calendar`.

### Task 5: Audit trail

**Files:**
- Create: `app/platform/audit/models.py`, `app/platform/audit/service.py`
- Create: `alembic/versions/007_platform_audit.py`
- Modify: `app/platform/org/service.py` (call `record` from every mutating function; drop the `audit_hook` parameter)
- Test: `tests/platform/test_audit.py`

**Interfaces:**
- Produces: `AuditEntry(TenantMixin; id, at, actor_person_id: UUID|None, actor_label: str, area: str, entity: str, entity_id: UUID|None, entity_label: str, action: str, changes: list[dict] /* {field, before, after} */, reason: str|None, workspace_id: UUID|None)`; `record(s, *, actor: Actor, area: str, entity: str, entity_id, entity_label: str, action: str, changes: list[tuple[str, Any, Any]] = (), reason: str|None = None, workspace_id=None) -> AuditEntry`; `@dataclass class Actor: person_id: UUID|None; label: str` (label `"Platform staff"` for staff actions, `"System"` for automatic ones).
- Audit rows are insert-only: the migration revokes `UPDATE, DELETE` on `audit_entry` from `platform_app`.

- [ ] **Step 1: Write the failing tests:** `test_archiving_a_branch_records_before_and_after` (one entry, action `"Archived"`, changes contain `("Status", "Active", "Archived")`); `test_audit_entries_cannot_be_updated_by_app_role` (an `UPDATE audit_entry` on `db` raises `ProgrammingError` permission denied).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement**; wire `record` into Task 3's functions, each taking a keyword `actor: Actor`.
- [ ] **Step 4: Run** `pytest tests/platform -v`; expect all PASS.
- [ ] **Step 5: Commit** `feat(platform): audit trail`.

### Task 6: Template schema, registry and a fixture template

**Files:**
- Create: `app/platform/templates/schema.py`, `app/platform/templates/registry.py`
- Create: `app/platform/templates/defs/starter/v1.yaml`
- Test: `tests/platform/test_templates.py`

**Interfaces:**
- Produces Pydantic models in `schema.py`: `TemplateDef(code, version: int, name, item_label, item_one, reference_prefix, modules: list[str], blurb, category, departments: list[DeptDef], option_lists: list[OptionListDef], fields: list[FieldDef], stages: list[StageDef], steps: list[StepDef], on_time: OnTimeDef, deadline: DeadlineDef|None)`; `DeptDef(key, name, roles: list[RoleDef(name, level)])`; `FieldDef(key, label, type: Literal['text','long_text','number','money','date','option','person','lines','document'], required: bool, group: str, on_create: bool, option_list: str|None, key_date: bool = False)`; `StepDef(key, stage, name, department, owner_role, alternate_role: str|None, target_days: int, after: list[str]|None /* None = previous step */, critical: bool, automatic: bool, optional: bool, completion_fields: list[FieldDef], kit: str|None)`; `OnTimeDef(mode: Literal['working','calendar'], clock: Literal['previous_step','item_created','key_date'], key_date_field: str|None, goal_percent: int, max_key_date_changes: int)`; `DeadlineDef(days_after_key_date: int, cost_per_day: Decimal)`.
- Produces `registry.get(code: str, version: int|None = None) -> TemplateDef` (latest when `None`), `registry.available() -> list[TemplateDef]`, validation on load: step keys unique; `after` references exist and form no cycle; `owner_role` and `alternate_role` exist in the named department; every `option` field names a list in `option_lists`; `key_date_field` names a `date` field with `key_date: true`. Raises `TemplateInvalid(code, problems: list[str])`.
- `starter/v1.yaml`: a small generic template for tests and early frontend work: 2 departments ("Requests" with roles "Requester" level 2 and "Requests lead" level 3; "Review" with "Reviewer" level 2 and "Review lead" level 3), 4 steps (`submitted`, `checked`, `approved` after `checked`, `closed`, the third critical, the fourth automatic), one option list, one key date field "Needed by". This is not a customer template and is never shown in the picker (`category: internal`).

- [ ] **Step 1: Write the failing tests:** `test_starter_template_loads`; `test_cycle_in_after_is_rejected` (load a YAML string with `a after b`, `b after a` → `TemplateInvalid` mentioning both keys); `test_unknown_owner_role_is_rejected`; `test_internal_templates_are_not_available` (`registry.available()` excludes `starter`).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement** with `yaml.safe_load`; add `registry.load_text(text) -> TemplateDef` for tests.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): template schema and registry`.

### Task 7: Workspaces created from templates

**Files:**
- Create: `app/platform/workspaces/models.py`, `app/platform/workspaces/service.py`
- Create: `app/platform/workflow/models.py`
- Create: `alembic/versions/008_platform_workspaces.py`
- Modify: `app/platform/org/service.py` (`role_uses_in_workflows` now queries steps)
- Test: `tests/platform/test_workspaces.py`

**Interfaces:**
- Produces models (`TenantMixin`): `Workspace(id, name, template_code, template_version, item_label, item_one, reference_prefix, next_number: int, branch_ids: list[UUID] (branches used), modules: list[str], on_time: dict (OnTimeDef), deadline: dict|None, ladder: dict|None (None = organisation default), archived_at)`; `WorkflowVersion(id, workspace_id, number: int, status: Literal['draft','published','retired'], published_at, published_by)`; `Stage(id, version_id, key, name, position)`; `Step(id, version_id, key, stage_id, name, department_id, owner_role_id, alternate_role_id, target_days, after_keys: list[str], critical, automatic, optional, kit: str|None, position)`; `FieldDefinition(id, workspace_id, version_id, key, label, type, required, group, on_create, option_list_id, key_date, position, step_id: UUID|None /* completion field when set */)`.
- Produces `create_workspace(s, *, actor, name: str, template_code: str, branch_ids: list[UUID]) -> Workspace`: copies the template's latest version into a `published` version number 1; reuses departments and roles that already exist by name (case-insensitive) and creates the rest; creates option lists that do not exist (by name) as `system=True` with `template_code`; resolves `after=None` to the previous step's key; records one audit entry "Workspace created".

- [ ] **Step 1: Write the failing tests:** `test_workspace_copies_steps_and_fields` (4 steps, published version 1, `after_keys` of `checked` is `['submitted']`); `test_second_workspace_reuses_existing_departments` (create twice from `starter` → department count stays 2); `test_role_used_by_step_cannot_be_removed` (Task 3's `remove_role` now raises `InUseError` listing the step name).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement** models, migration with RLS on every table, and the service.
- [ ] **Step 4: Run** `pytest tests/platform -v`; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): workspaces from templates`.

### Task 8: Items, step instances, owner resolution and targets

**Files:**
- Create: `app/platform/items/models.py`, `app/platform/items/owners.py`, `app/platform/items/targets.py`, `app/platform/items/create.py`, `app/platform/fields/validate.py`
- Create: `alembic/versions/009_platform_items.py`
- Test: `tests/platform/test_owners.py`, `tests/platform/test_items_create.py`, `tests/platform/test_fields.py`

**Interfaces:**
- Produces models (`TenantMixin`): `Item(id, workspace_id, version_id, reference, branch_id, values: dict (JSONB), key_date: date|None, key_date_changes: int, deadline: date|None, status: Literal['open','done','cancelled'], created_at, created_by)`; `StepInstance(id, item_id, step_id, status: Literal['pending','open','waiting_external','done','skipped'], owner_person_id: UUID|None, owner_source: Literal['role_at_branch','role_all_branches','alternate','department_head','unowned'], opened_at, target_date: date|None, completed_at, completed_by, on_behalf_reason, backdated: bool, values: dict, escalation_level: int (0..4), lock_version: int)`.
- Produces `resolve_owner(s, *, step: Step, branch_id: UUID, on: date) -> OwnerResult` with `@dataclass OwnerResult: person_id: UUID|None; source: str`. Order, exactly: active person holding `owner_role` at `branch_id` → active person holding it for all branches (`branch_id IS NULL`) → same two lookups for `alternate_role` → the department's head → `(None, 'unowned')`. A person who is away on `on` is replaced by their `stand_in_person_id` when set and active, otherwise skipped. When several people match at one level, pick the one with the fewest open steps, then by name (a shared queue in the UI comes later).
- Produces `validate_values(fields: list[FieldDefinition], values: dict, *, on_create: bool) -> dict` (returns cleaned values or raises `ValidationFailed` with one message per field key; `money` stored as string decimal with 3 places; `option` must be a non-archived value id of the field's list; `lines` validated as a list of `{product_id, quantity > 0, unit_price >= 0}` (product existence is checked by Plan 3's kit; here only shape)).
- Produces `target_for(cal, workspace, step, *, opened_on: date, item: Item, previous_done_on: date|None) -> date|None` (`None` for automatic steps; clock per `workspace.on_time.clock`: `previous_step` → from `opened_on`; `item_created` → from the item's local creation date; `key_date` → `key_date + target_days` may be negative-free: use `add_days(key_date, target_days)`).
- Produces `create_item(s, *, actor, workspace_id, branch_id, values: dict) -> Item`: reference `f"{prefix}-{n}"` using `workspace.next_number` incremented with `SELECT ... FOR UPDATE`; opens every step whose `after_keys` are empty; automatic steps open and complete immediately when their kit is `None`; records audit "Created".
- Produces `open_ready_steps(s, item: Item, *, today: date) -> list[StepInstance]` used by Task 10.

- [ ] **Step 1: Write the failing tests:**
  - `test_owners.py`: `test_owner_at_branch_beats_all_branches_holder`; `test_alternate_used_when_role_empty`; `test_head_used_when_role_and_alternate_empty`; `test_unowned_when_nobody`; `test_away_person_replaced_by_stand_in`; `test_deactivated_person_never_resolved`.
  - `test_items_create.py`: `test_reference_numbers_are_sequential_per_workspace` (`REQ-1`, `REQ-2`); `test_first_steps_open_with_targets` (`submitted` open, target = creation local date + 1 working day); `test_item_created_late_evening_uses_local_date` (Review Focus 3: created 2027-01-06T20:30Z, Muscat, target 2027-01-10 with Sun–Thu week); `test_parallel_steps_open_together` (a template string with two steps both `after: []` → two open instances).
  - `test_fields.py`: `test_required_field_missing_is_reported_by_key`; `test_archived_option_value_is_refused`; `test_money_is_normalised_to_three_places`.
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pytest tests/platform -v`; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): items, owner resolution and targets`.

### Task 9: Workflow drafts, validation and publishing

**Files:**
- Create: `app/platform/workflow/drafts.py`, `app/platform/workflow/validate.py`
- Test: `tests/platform/test_workflow.py`

**Interfaces:**
- Consumes: Task 7 models; Task 8's `resolve_owner` and `create_item`.
- Produces: `get_or_create_draft(s, *, actor, workspace_id) -> WorkflowVersion` (copies the current published version's stages, steps and fields); `update_step(s, *, actor, step_id, **changes)`, `add_step(s, *, actor, version_id, stage_key, name, department_id, owner_role_id, target_days, after_keys=None) -> Step`, `remove_step(s, *, actor, step_id)` (also removes it from others' `after_keys`), `move_step(s, *, actor, step_id, position)`; `validate(s, version_id) -> list[Problem]` with `@dataclass Problem: step_key: str|None; message: str`; `publish(s, *, actor, version_id) -> WorkflowVersion` (raises `ValidationFailed` when `validate` returns problems; marks the previous published version `retired`); `discard_draft(s, *, actor, workspace_id)`.
- Validation rules: no cycles in `after_keys`; every step's owner resolves (Task 8 `resolve_owner` returns a person, not the unowned queue) at every branch in `workspace.branch_ids`; at least one step; target days ≥ 1 for non-automatic steps.

- [ ] **Step 1: Write the failing tests:** `test_draft_edit_does_not_change_published_version`; `test_publish_blocked_when_a_step_has_no_owner` (no person holds the owner role, no alternate, no head → problem message names the step and branch); `test_publish_retires_previous_version`; `test_open_items_keep_their_version_after_publish` (Review Focus 5: create an item on v1 via Task 8's `create_item`, publish v2 with an extra step, the item's step instances still reference v1 steps and number 4; a new item has 5).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): workflow drafts and publishing`.

### Task 10: Completing steps

**Files:**
- Create: `app/platform/items/complete.py`
- Test: `tests/platform/test_complete.py`

**Interfaces:**
- Consumes: `open_ready_steps`, `resolve_owner`, `validate_values`, `record`.
- Produces `complete_step(s, *, actor_person: Person, instance_id: UUID, lock_version: int, values: dict, done_on: date|None = None, on_behalf_reason: str|None = None, skip: bool = False) -> list[StepInstance]` (returns newly opened steps). Rules: allowed for a holder of the step's owner role or alternate role, or the department head; a person at level `admin` may complete on behalf only with a non-empty `on_behalf_reason` (else `ValidationFailed`); anyone else → `Forbidden`. `skip` only when the step is `optional`. `done_on` before today sets `backdated=True`; after today → `ValidationFailed`. Stale `lock_version` or status not `open` → `Conflict`. Completion fields validated with `validate_values`. When every step is done or skipped, the item becomes `done`. Steps whose `kit` is not `None` refuse manual completion with `Forbidden("completed by <kit>")` (kits arrive in later plans).
- Concurrency: `UPDATE step_instance SET status='done', lock_version=lock_version+1 WHERE id=:id AND lock_version=:v AND status='open'`; zero rows → `Conflict`.

- [ ] **Step 1: Write the failing tests:** `test_owner_completes_and_successor_opens`; `test_admin_must_give_reason_to_complete_on_behalf`; `test_other_person_is_forbidden`; `test_stale_lock_version_conflicts`; `test_concurrent_completion_opens_successor_once` (Review Focus 4: two sessions on separate connections both complete the same instance; exactly one raises `Conflict`; the successor has exactly one instance); `test_backdated_completion_is_flagged`; `test_future_completion_date_is_refused`; `test_optional_step_can_be_skipped_but_required_cannot`; `test_item_done_when_last_step_done`.
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): step completion`.

### Task 11: Reassign, reopen, send back, waiting on external party, key-date changes, deactivation

**Files:**
- Create: `app/platform/items/manage.py`, `app/platform/org/people.py`
- Test: `tests/platform/test_manage.py`, `tests/platform/test_people.py`

**Interfaces:**
- Produces in `manage.py` (all audited, all `Forbidden` unless the actor is the step's department head or an `admin`, except `set_waiting`, which the current owner may also do): `reassign_step(s, *, actor_person, instance_id, to_person_id, reason)`; `reopen_step(s, *, actor_person, instance_id, reason)` (a done step becomes open again; successors that have not been completed go back to `pending`); `send_back(s, *, actor_person, instance_id, to_step_key, reason)` (reopens the named earlier step; the current one returns to `pending`); `set_waiting(s, *, actor_person, instance_id, waiting: bool, note)`; `change_key_date(s, *, actor_person, item_id, new_date, reason)` (increments `key_date_changes`; when it would exceed `on_time.max_key_date_changes`, raises `Forbidden` unless `actor_person` is `admin` and `reason` is given; recalculates targets of open steps when the clock is `key_date`).
- Produces in `people.py`: `deactivate_person(s, *, actor, person_id, successor_person_id: UUID|None)`: sets status; every open step they own moves to the successor if given and eligible (holds the role or alternate or is head), otherwise is re-resolved with `resolve_owner`; if they head a department the head is cleared (audit records it). `set_away(s, *, actor, person_id, from_: date, until: date, stand_in_person_id)`; `change_role(s, *, actor, person_id, role_id, branch_id)` re-resolves their open steps the same way.

- [ ] **Step 1: Write the failing tests:** `test_deactivated_owner_steps_go_to_successor`; `test_deactivated_owner_without_successor_falls_down_chain` (Review Focus 2: ends with alternate or head, never `None` when a head exists, and `unowned` only when nobody at all); `test_reopen_returns_uncompleted_successors_to_pending`; `test_key_date_change_beyond_limit_needs_admin_and_reason`; `test_waiting_external_is_audited_and_reversible`; `test_reassign_requires_head_or_admin`.
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): reassign, reopen, waiting, key dates and deactivation`.

### Task 12: Escalation and the daily digest

**Files:**
- Create: `app/platform/escalation/ladder.py`, `app/platform/escalation/models.py`, `app/platform/escalation/evaluate.py`, `app/platform/escalation/digest.py`, `app/platform/escalation/tasks.py`
- Create: `alembic/versions/010_platform_alerts.py`
- Modify: `app/celery_app.py` (beat schedule: `platform.escalation.tick` every 5 minutes; `platform.escalation.digest` hourly, sending to each person whose local time is 07:00)
- Test: `tests/platform/test_escalation.py`

**Interfaces:**
- Produces `@dataclass Ladder: late_after_days: int = 1; head_after_days: int = 2; head_after_percent: int = 50; management_after_days: int = 5`; `ladder_for(org: Organisation, workspace: Workspace) -> Ladder` (workspace `ladder` overrides organisation default stored in `organisation.settings['ladder']`).
- Produces `level_for(ladder, *, target_days: int, overdue_days: int, due_today: bool) -> int` returning `0` none, `1` Due, `2` Late, `3` With department head, `4` With management; `LEVEL_NAMES = {1:'Due', 2:'Late', 3:'With department head', 4:'With management'}`.
- Produces `Alert(TenantMixin; id, instance_id, item_id, level, recipient_person_id, created_at, acknowledged_at)`.
- Produces `evaluate(s, *, organisation_id, now: datetime) -> list[Alert]`: for every `open` instance with a target (skip `waiting_external`, skip automatic), compute overdue working days with Task 4; when the level rises, set `escalation_level` and create alerts: level 1 → owner; 2 → owner (included in the digest, not emailed); 3 → owner and department head; 4 → owner, head and every `admin`. If a level would tell nobody new, jump to level 4 (spec: "a level with nobody new to tell skips straight to With management"). Never lower a level automatically.
- Produces `digest_for(s, *, person_id, now) -> Digest` (`@dataclass Digest: due_today: list, late: list, escalated_to_me: list`) and Celery tasks `tick()` iterating organisations (owner connection, then `set_tenant` per organisation) and `send_digests()` through the existing email service.

- [ ] **Step 1: Write the failing tests:** `test_level_due_on_target_day`; `test_late_after_one_working_day`; `test_head_at_fifty_percent_over_before_two_days` (target 2 days, 1 day overdue → level 3); `test_management_after_five_days`; `test_waiting_external_pauses_escalation`; `test_level_with_nobody_new_skips_to_management` (owner is the department head → level 3 tells nobody new → level 4); `test_workspace_ladder_overrides_organisation`; `test_evaluate_is_idempotent` (two runs at the same `now` create alerts once).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement.** Email sending goes through an interface `Notifier.send(person, subject, body)` with a fake in tests.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): escalation ladder, alerts and digest`.

### Task 13: Read models: my work, items list, bottlenecks, on-time metrics

**Files:**
- Create: `app/platform/views/my_work.py`, `app/platform/views/items_list.py`, `app/platform/views/bottlenecks.py`, `app/platform/views/metrics.py`
- Test: `tests/platform/test_views.py`

**Interfaces:**
- Produces `my_work(s, *, person_id, workspace_id, today) -> list[WorkRow]` (`WorkRow: instance_id, item_reference, step_name, target_date, overdue_days, level, waiting: bool`), sorted most overdue first.
- Produces `list_items(s, *, workspace_id, branch_id=None, status=None, department_id=None, q=None, page=1, page_size=25, sort='risk') -> Page[ItemRow]`; `q` matches reference or any text value (case-insensitive).
- Produces `bottlenecks(s, *, workspace_id, branch_id=None, today) -> Bottlenecks` with `by_department: list[{department_id, name, overdue_steps, longest_queue_step, longest_queue_days_over}]` sorted by overdue steps, and `headline` = the department holding most overdue steps (the mockup's "Production is holding 4 of the 12 overdue steps").
- Produces `on_time(s, *, workspace_id, branch_id=None, since: date) -> OnTime` with `by_step` and `by_item` percentages; automatic steps excluded; a step completed on or before its target counts as on time; skipped steps excluded.

- [ ] **Step 1: Write the failing tests** with a fixture building 3 items in various states: `test_my_work_orders_by_overdue`; `test_bottleneck_headline_names_department_with_most_overdue`; `test_on_time_excludes_automatic_and_skipped_steps`; `test_items_search_matches_reference_and_values`.
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement** with SQL aggregates (no per-row Python loops over all items).
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): work, list, bottleneck and on-time views`.

### Task 14: Authentication, organisation resolution and the `/api/v2` API

**Files:**
- Create: `app/platform/auth/identity.py`, `app/platform/auth/levels.py`
- Create: `app/platform/api/__init__.py` and routers `org.py`, `people.py`, `workspaces.py`, `workflow.py`, `items.py`, `views.py`, `alerts.py`, `audit.py`
- Create: `app/platform/api/schemas.py`
- Modify: `app/main.py` (include `platform_router` at `/api/v2`; map platform errors: `NotFound`→404, `Forbidden`→403, `Conflict`→409, `ValidationFailed`→422 with `{errors: {field: message}}`, `InUseError`→409 with `{uses: [...]}`)
- Test: `tests/platform/test_api.py`

**Interfaces:**
- Produces `organisation_from_host(host: str, platform_domain: str) -> str|None` (returns the subdomain; `None` for the bare domain or `staff.` prefix). In development, header `X-Organisation: <subdomain>` is honoured only when `settings.DEBUG` is true.
- Produces dependency `current_person() -> Person`: validates the Auth0 token with the existing `Auth0TokenValidator`; finds the organisation by subdomain (owner connection, read-only lookup); calls `set_tenant`; loads the `Person` by `auth0_sub`, or by email for an `invited` person on first sign-in (then sets `auth0_sub` and `status='active'`); a deactivated or missing person → 403.
- Produces dependency factory `require(level: Literal['1','2','3','admin','auditor'])`: levels are ordered `1 < 2 < 3 < admin`; `auditor` passes only routes that ask for `auditor` (audit trail reads).
- Routes (all JSON, all under `/api/v2`, all tenant-scoped): organisation settings get/put (admin); branches, departments, roles, option lists and values CRUD (admin; reads for everyone); people list (everyone), invite/edit/deactivate/away (admin); workspaces list/create (admin); workflow draft get, step add/edit/remove/move, validate, publish, discard (admin); items list/create (create needs level 2), item get, key-date change; step complete/skip/reassign/reopen/send-back/waiting; my work; bottlenecks; on-time; alerts list/acknowledge; audit list with filters (admin, auditor).
- Every route that takes an id loads through the tenant session, so another organisation's id yields `NotFound` → 404.

- [ ] **Step 1: Write the failing tests** using `TestClient`, a token-validator override returning a chosen `sub`, and `Host: <sub>.example.test`: `test_unknown_subdomain_is_404`; `test_person_from_other_org_gets_404_for_item` (Review Focus 1: B's person requests A's item id → 404, not 403); `test_level_1_cannot_create_item` (403); `test_invited_person_is_activated_on_first_sign_in`; `test_validation_errors_are_keyed_by_field`; `test_in_use_role_returns_409_with_uses`; `test_full_flow_create_and_complete` (admin creates workspace from `starter`, level 2 creates item, owner completes `submitted`, `checked` appears in the owner's my work).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement.** Add `PLATFORM_DOMAIN` to `app/config.py` settings (default `"localhost"`).
- [ ] **Step 4: Run** `pytest tests/platform -v`; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): /api/v2 with tenant-scoped authentication`.

### Task 15: Platform staff console API

**Files:**
- Create: `app/platform/staff/service.py`, `app/platform/staff/identity_provider.py`, `app/platform/api/staff.py`
- Modify: `app/config.py` (`STAFF_EMAILS: list[str]`, `AUTH0_MGMT_CLIENT_ID`, `AUTH0_MGMT_CLIENT_SECRET`, all optional)
- Test: `tests/platform/test_staff.py`

**Interfaces:**
- Produces `class IdentityProvider(Protocol)`: `create_organisation(subdomain: str, display_name: str, logo_url: str|None, colours: dict) -> str` (provider org id), `invite(provider_org_id: str, email: str, inviter_name: str) -> None`. Implementations: `Auth0IdentityProvider` (Auth0 Management API: Organizations, invitations) and `FakeIdentityProvider` (records calls; used in tests and when management credentials are absent in development).
- Produces `create_organisation(owner_session, *, provider, name, subdomain, time_zone, working_week, admin_email, admin_name) -> Organisation`: validates the subdomain (`^[a-z][a-z0-9-]{1,30}[a-z0-9]$`, not in a reserved list: `www, api, staff, admin, app, mail`), unique; creates the organisation, an "Administration" department with an "Administrator" role at level `admin`, and the first person (`invited`); calls the provider; audit actor "Platform staff".
- Routes at `/api/v2/staff/...`, served only for host `staff.<platform domain>` and only for signed-in emails in `STAFF_EMAILS`: create organisation, list organisations (name, subdomain, people count, workspaces count, created), resend admin invitation, list templates with versions.

- [ ] **Step 1: Write the failing tests:** `test_staff_creates_organisation_and_invites_admin` (fake provider has one invite to the admin email; the organisation has one invited admin person); `test_reserved_subdomain_is_refused`; `test_duplicate_subdomain_is_refused`; `test_non_staff_email_is_forbidden`; `test_staff_routes_unavailable_on_tenant_host` (404).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pytest tests/platform -v`; expect PASS.
- [ ] **Step 5: Commit** `feat(platform): staff console API`.

### Task 16: Seed command and end-to-end check

**Files:**
- Create: `app/platform/seed.py` (command `python -m app.platform.seed --subdomain demo`)
- Create: `<repo>/docs/platform-backend.md` (how to run the test database, tests, seed and API locally)
- Test: `tests/platform/test_seed.py`

**Interfaces:**
- Produces `seed_demo(owner_session, *, subdomain: str) -> Organisation`: one organisation with 3 branches (one `warehouse`, two `showroom`), people for every role of the `starter` template, one workspace from `starter`, 10 items in mixed states including overdue ones at each escalation level. Idempotent: refuses if the subdomain exists unless `--reset`.

- [ ] **Step 1: Write the failing test** `test_seed_creates_items_at_every_level` (after seeding and `evaluate`, alerts exist for levels 1 to 4).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement** the seed and the doc.
- [ ] **Step 4: Run** the whole platform suite `pytest tests/platform -v` and the old suite `pytest tests/unit tests/integration -q`. Expected: platform all PASS; old suite unchanged from before this plan (record the before/after counts in the commit message if any old test was already failing).
- [ ] **Step 5: Commit** `feat(platform): demo seed and backend guide`.
