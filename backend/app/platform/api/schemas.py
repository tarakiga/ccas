"""Request and response shapes for /api/v2. UUIDs serialise as strings, dates as ISO."""

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app.platform.items.models import BACKDATED_FIELD


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --- organisation -----------------------------------------------------------------------------


class OrganisationOut(_Out):
    id: uuid.UUID
    name: str
    display_name: str
    subdomain: str
    tagline: str | None
    logo_url: str | None
    colours: dict
    time_zone: str
    working_week: list[int]
    settings: dict


class OrganisationUpdate(_In):
    display_name: str | None = None
    tagline: str | None = None
    logo_url: str | None = None
    colours: dict | None = None
    time_zone: str | None = None
    working_week: list[int] | None = None
    settings: dict | None = None


class BranchOut(_Out):
    id: uuid.UUID
    name: str
    city: str | None
    kind: str
    archived_at: datetime | None


class BranchIn(_In):
    name: str
    kind: str
    city: str | None = None


class DepartmentOut(_Out):
    id: uuid.UUID
    name: str
    head_person_id: uuid.UUID | None


class DepartmentIn(_In):
    name: str


class DepartmentHeadIn(_In):
    person_id: uuid.UUID


class RoleOut(_Out):
    id: uuid.UUID
    department_id: uuid.UUID
    name: str
    level: str


class RoleIn(_In):
    department_id: uuid.UUID
    name: str
    level: str


class OptionValueOut(_Out):
    id: uuid.UUID
    label: str
    position: int
    archived_at: datetime | None
    colour: str | None


class OptionListOut(_Out):
    id: uuid.UUID
    name: str
    system: bool
    template_code: str | None
    key: str | None
    values: list[OptionValueOut] = []


class OptionListIn(_In):
    name: str
    values: list[str] = []


class OptionListRename(_In):
    name: str


class OptionValueIn(_In):
    label: str
    # "#RRGGBB"; checked by the service so the error carries the platform message.
    colour: str | None = None


class OptionValueUpdate(_In):
    label: str
    position: int
    # Omitted keeps the current colour; null clears it.
    colour: str | None = None


# --- people -----------------------------------------------------------------------------------


class PersonOut(_Out):
    id: uuid.UUID
    email: str
    full_name: str
    role_id: uuid.UUID
    branch_id: uuid.UUID | None
    status: str
    away_from: date | None
    away_until: date | None
    stand_in_person_id: uuid.UUID | None
    successor_person_id: uuid.UUID | None


class PreferencesOut(BaseModel):
    theme: Literal["light", "dark", "system"]
    email_alerts: bool


class MeOut(PersonOut):
    level: str | None
    organisation_id: uuid.UUID
    preferences: PreferencesOut


class PreferencesIn(_In):
    # Omitted fields keep their value. The theme is checked by the service so the
    # error carries the platform message.
    theme: str | None = None
    email_alerts: bool | None = None


class PersonInvite(_In):
    email: str
    full_name: str
    role_id: uuid.UUID
    branch_id: uuid.UUID | None = None


class PersonEdit(_In):
    email: str
    full_name: str
    role_id: uuid.UUID
    branch_id: uuid.UUID | None = None


class DeactivateIn(_In):
    successor_person_id: uuid.UUID | None = None


class AwayIn(_In):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    from_: date = Field(alias="from")
    until: date
    stand_in_person_id: uuid.UUID | None = None


# --- workspaces and workflow ------------------------------------------------------------------


class WorkspaceOut(_Out):
    id: uuid.UUID
    name: str
    template_code: str
    template_version: int
    item_label: str
    item_one: str
    reference_prefix: str
    branch_ids: list[uuid.UUID]
    modules: list[str]
    archived_at: datetime | None


class WorkspaceIn(_In):
    name: str
    template_code: str
    branch_ids: list[uuid.UUID]


class StageOut(_Out):
    id: uuid.UUID
    key: str
    name: str
    position: int


class StepOut(_Out):
    id: uuid.UUID
    key: str
    stage_id: uuid.UUID
    name: str
    department_id: uuid.UUID
    owner_role_id: uuid.UUID
    alternate_role_id: uuid.UUID | None
    target_days: int
    after_keys: list[str]
    critical: bool
    automatic: bool
    optional: bool
    kit: str | None
    position: int


class FieldOut(_Out):
    id: uuid.UUID
    key: str
    label: str
    type: str
    required: bool
    group: str
    on_create: bool
    option_list_id: uuid.UUID | None
    key_date: bool
    position: int
    # Null for an item field; the step's id for a completion field of a step.
    step_id: uuid.UUID | None


class WorkflowOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    number: int
    status: str
    published_at: datetime | None
    stages: list[StageOut]
    steps: list[StepOut]
    fields: list[FieldOut]


class StepAdd(_In):
    stage_key: str
    name: str
    department_id: uuid.UUID
    owner_role_id: uuid.UUID
    target_days: int
    after_keys: list[str] | None = None


class StepEdit(_In):
    name: str | None = None
    department_id: uuid.UUID | None = None
    owner_role_id: uuid.UUID | None = None
    alternate_role_id: uuid.UUID | None = None
    target_days: int | None = None
    after_keys: list[str] | None = None
    critical: bool | None = None
    optional: bool | None = None
    stage_key: str | None = None


class StepMove(_In):
    position: int


class ProblemOut(BaseModel):
    step_key: str | None
    message: str


# --- items and steps --------------------------------------------------------------------------


class ItemCreate(_In):
    branch_id: uuid.UUID
    values: dict[str, Any] = {}


class ItemEdit(_In):
    """Item values to change; keys left out keep their value."""

    values: dict[str, Any]


class StepInstanceOut(BaseModel):
    instance_id: uuid.UUID
    step_id: uuid.UUID
    step_key: str
    step_name: str
    status: str
    owner_person_id: uuid.UUID | None
    owner_source: str
    opened_at: datetime | None
    target_date: date | None
    completed_at: datetime | None
    done_on: date | None
    completed_by: uuid.UUID | None
    on_behalf_reason: str | None
    backdated: bool
    values: dict
    escalation_level: int
    lock_version: int
    waiting_party_label: str | None
    waiting_expected_on: date | None
    waiting_since: date | None
    # The instance's own step (its workflow version), so the item page works out
    # actions and groups steps even after the workflow is republished with new ids.
    owner_role_id: uuid.UUID
    alternate_role_id: uuid.UUID | None
    optional: bool
    automatic: bool
    critical: bool
    kit: str | None
    department_id: uuid.UUID
    position: int
    after_keys: list[str]
    stage_key: str
    stage_name: str
    stage_position: int
    fields: list["StepFieldOut"]
    owner_name: str | None
    # Working (or calendar) days past the target, by the workspace's on-time rule.
    overdue_days: int
    # Set while the step is in progress after being reopened or sent back to.
    rework_by: str | None
    rework_reason: str | None


class StepFieldOut(BaseModel):
    """A completion field of the instance's own step."""

    key: str
    label: str
    type: str
    option_list_id: uuid.UUID | None
    position: int
    required: bool = False


StepInstanceOut.model_rebuild()


# The item's status for badges, by the same rule as the list's ``due`` filter.
DisplayStatus = Literal["open", "at_risk", "overdue", "closed"]


class ItemOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    version_id: uuid.UUID
    reference: str
    branch_id: uuid.UUID
    values: dict
    key_date: date | None
    key_date_changes: int
    deadline: date | None
    status: str
    created_at: datetime
    created_by: uuid.UUID | None
    steps: list[StepInstanceOut]
    display_status: DisplayStatus
    # As on the list: from the worst escalation level and the most overdue open step.
    risk: Literal["low", "medium", "high", "critical"]
    days_late: int
    # The on-time rule's limit on key date changes (admins may go past it); None when unlimited.
    key_date_change_limit: int | None


class OpenStepOut(_Out):
    instance_id: uuid.UUID
    step_name: str
    department_name: str
    owner_name: str | None
    overdue_days: int
    level: int
    waiting: bool


class ItemRowOut(_Out):
    id: uuid.UUID
    reference: str
    branch_id: uuid.UUID
    status: str
    current_steps: list[str]
    worst_level: int
    key_date: date | None
    deadline: date | None
    values: dict
    days_late: int
    risk: Literal["low", "medium", "high", "critical"]
    open_steps: list[OpenStepOut]
    display_status: DisplayStatus


class ItemPage(BaseModel):
    items: list[ItemRowOut]
    total: int
    page: int
    page_size: int


class KeyDateIn(_In):
    new_date: date
    reason: str


class CompleteIn(_In):
    lock_version: int
    values: dict[str, Any] = {}
    done_on: date | None = None
    on_behalf_reason: str | None = None
    # A value of the ``delay_reason`` list, and a free note; both go in the audit entry.
    delay_reason_value_id: uuid.UUID | None = None
    note: str | None = None


class SkipIn(_In):
    lock_version: int
    on_behalf_reason: str | None = None
    # Why the optional step is skipped (required, checked by the route); kept in the audit entry.
    reason: str | None = None


class ReasonIn(_In):
    reason: str


class ReassignIn(_In):
    to_person_id: uuid.UUID
    reason: str


class SendBackIn(_In):
    to_step_key: str
    reason: str


class WaitingIn(_In):
    waiting: bool
    note: str | None = None
    # Required when ``waiting`` is true (checked by the service): a value of the
    # ``waiting_on`` list and a date no earlier than today in the organisation's time zone.
    party_value_id: uuid.UUID | None = None
    expected_on: date | None = None


class OpenedOut(BaseModel):
    opened: list[StepInstanceOut]


# --- views ------------------------------------------------------------------------------------


class WorkRowOut(_Out):
    instance_id: uuid.UUID
    item_id: uuid.UUID
    item_reference: str
    item_values: dict
    branch_id: uuid.UUID
    step_id: uuid.UUID
    step_name: str
    department_id: uuid.UUID
    department_name: str
    owner_person_id: uuid.UUID | None
    owner_name: str | None
    owner_source: str
    target_date: date | None
    overdue_days: int
    level: int
    waiting: bool
    waiting_party_label: str | None
    waiting_expected_on: date | None
    status: Literal["open", "waiting", "rework"]
    # The instance's own step definition (not the published workflow's).
    step_key: str
    owner_role_id: uuid.UUID
    alternate_role_id: uuid.UUID | None
    optional: bool
    automatic: bool
    kit: str | None
    lock_version: int


class DepartmentLoadOut(BaseModel):
    department_id: uuid.UUID
    name: str
    overdue_steps: int
    longest_queue_step: str | None
    longest_queue_days_over: int


class HeadlineOut(BaseModel):
    department_id: uuid.UUID
    name: str
    overdue_steps: int
    total_overdue: int


class BottlenecksOut(_Out):
    by_department: list[DepartmentLoadOut]
    headline: HeadlineOut | None


class StepOnTimeOut(BaseModel):
    step_key: str
    step_name: str
    completed: int
    on_time: int
    percent: float | None


class OnTimeOut(_Out):
    by_step: list[StepOnTimeOut]
    by_item: float | None


class InsightsStatsOut(BaseModel):
    on_time_by_step: float | None
    on_time_by_item: float | None
    goal_percent: int
    avg_delay_days: float | None
    overdue_steps: int
    overdue_items: int
    with_management: int
    open_steps: int
    open_items: int
    due_within_2_days: int
    waiting_external_steps: int
    waiting_external_days: int


class StageLoadOut(BaseModel):
    key: str
    name: str
    waiting: int
    overdue: int
    department_names: list[str]


class DepartmentInsightOut(BaseModel):
    id: uuid.UUID
    name: str
    open: int
    overdue: int
    on_time_percent: float | None
    avg_delay_days: float | None


class SlowStepOut(BaseModel):
    step_id: uuid.UUID
    key: str
    name: str
    critical: bool
    department_name: str
    role_name: str
    target_days: int
    avg_overrun_days: float
    waiting: int
    overdue: int


class OverdueStepOut(BaseModel):
    instance_id: uuid.UUID
    item_id: uuid.UUID
    item_reference: str
    item_values: dict
    step_name: str
    department_id: uuid.UUID
    department_name: str
    owner_person_id: uuid.UUID | None
    owner_name: str | None
    owner_source: str
    branch_id: uuid.UUID
    overdue_days: int
    level: int
    waiting_cap_passed: bool


class HoldUpOut(BaseModel):
    step_name: str
    department_name: str
    count: int


class BranchInsightOut(BaseModel):
    branch_id: uuid.UUID
    open_items: int
    overdue_steps: int
    on_time_percent: float | None
    avg_delay_days: float | None
    biggest_hold_up: HoldUpOut | None


class InsightsOut(_Out):
    stats: InsightsStatsOut
    stages: list[StageLoadOut]
    departments: list[DepartmentInsightOut]
    slowest_steps: list[SlowStepOut]
    overdue: list[OverdueStepOut]
    branches: list[BranchInsightOut]


class MetricsOnTimeOut(BaseModel):
    by_step: float | None
    by_item: float | None
    steps_on_time: int
    steps_measured: int
    items_measured: int
    automatic_steps: int
    skipped: int
    goal_percent: int


class MetricsDeadlineOut(BaseModel):
    days: int
    cost_per_day: float | None
    open_past: int
    open_total: int
    days_past_total: int
    cost_so_far: float | None
    reaching_in_3_days: int


class DepartmentCountOut(BaseModel):
    department_name: str
    count: int


class KeyDateChangesOut(BaseModel):
    by_department: list[DepartmentCountOut]
    total: int
    unlocked: int
    items_at_limit: int


class WaitingReasonOut(BaseModel):
    label: str
    days: int


class MetricsWaitingOut(BaseModel):
    by_reason: list[WaitingReasonOut]
    open_waiting_steps: int
    waiting_days_total: int
    passed_cap: int


class ReworkOut(BaseModel):
    sent_back_or_reopened: int
    reassigned: int
    on_behalf: int
    backdated: int


class WeekPointOut(BaseModel):
    week_start: date
    avg_cycle_days: float | None
    on_time_by_step: float | None


class StatusCountsOut(BaseModel):
    in_progress: int
    at_risk: int
    delayed: int
    completed: int


class DepartmentDelayOut(BaseModel):
    department_name: str
    days: float


class PeriodSummaryOut(BaseModel):
    completed_items: int
    avg_cycle_days: float | None
    est_cost_of_delay: float | None
    late_days: int
    cost_per_day_late: float | None


class MetricsOut(_Out):
    on_time: MetricsOnTimeOut
    deadline: MetricsDeadlineOut | None
    key_date_changes: KeyDateChangesOut
    waiting: MetricsWaitingOut
    rework: ReworkOut
    weekly: list[WeekPointOut]
    status_counts: StatusCountsOut
    avg_delay_by_department: list[DepartmentDelayOut]
    summary: PeriodSummaryOut


class AlertOut(_Out):
    id: uuid.UUID
    instance_id: uuid.UUID
    item_id: uuid.UUID
    level: int
    opened_at: datetime
    created_at: datetime
    acknowledged_at: datetime | None
    item_reference: str
    step_name: str
    department_name: str
    owner_name: str | None
    overdue_days: int
    branch_id: uuid.UUID
    acknowledged_by_me: bool
    # The step instance's status: pending, open, waiting_external, done or skipped.
    step_status: str


# --- audit ------------------------------------------------------------------------------------


class AuditEntryOut(_Out):
    id: uuid.UUID
    at: datetime
    actor_person_id: uuid.UUID | None
    actor_label: str
    area: str
    entity: str
    entity_id: uuid.UUID | None
    entity_label: str
    action: str
    changes: list[dict]
    reason: str | None
    workspace_id: uuid.UUID | None

    @computed_field
    @property
    def backdated(self) -> bool:
        """A completion entered with a date before the day it was recorded."""
        return any(isinstance(c, dict) and c.get("field") == BACKDATED_FIELD for c in self.changes)


class AuditPage(BaseModel):
    items: list[AuditEntryOut]
    total: int
    page: int
    page_size: int


# --- public (before sign-in) and development sign-in -------------------------------------------


class PublicOrganisationOut(BaseModel):
    """Branding for the sign-in page. For ``kind == "staff"`` every other field is null."""

    kind: Literal["organisation", "staff"]
    name: str | None = None
    display_name: str | None = None
    tagline: str | None = None
    logo_url: str | None = None
    colours: dict | None = None
    identity_org_id: str | None = None


class DevTokenIn(_In):
    email: str


class DevTokenOut(BaseModel):
    access_token: str


# --- platform staff ---------------------------------------------------------------------------


class StaffOrganisationIn(_In):
    name: str
    subdomain: str
    time_zone: str
    working_week: list[int]
    admin_email: str
    admin_name: str
    logo_url: str | None = None
    colours: dict | None = None


class StaffOrganisationOut(_Out):
    id: uuid.UUID
    name: str
    display_name: str
    subdomain: str
    logo_url: str | None
    colours: dict
    time_zone: str
    working_week: list[int]
    status: str
    identity_org_id: str | None
    created_at: datetime


class StaffOrganisationSummary(_Out):
    id: uuid.UUID
    name: str
    subdomain: str
    status: str
    people_count: int
    workspaces_count: int
    created_at: datetime


class StaffTemplateOut(BaseModel):
    code: str
    name: str
    category: str
    blurb: str
    version: int
    versions: list[int]
