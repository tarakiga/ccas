"""Helpers shared by the read models."""

import uuid
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Generic, TypeVar

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, aliased

from app.platform.audit.models import AuditEntry
from app.platform.calendar import WorkCalendar, add_days, calendar_for, days_between
from app.platform.errors import NotFound
from app.platform.items.models import (
    SENT_BACK_ACTION,
    SENT_BACK_FIELD,
    STEP_REOPENED_ACTION,
    Item,
    StepInstance,
)
from app.platform.org.models import Department, Person
from app.platform.workflow.models import Stage, Step
from app.platform.workspaces.models import Workspace

T = TypeVar("T")
MAX_PAGE_SIZE = 100
# Risk of an item from the worst escalation level of its steps.
RISKS = ("low", "medium", "high", "critical")


@dataclass
class Page(Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


def like_pattern(q: str) -> str:
    """A ``%q%`` pattern with ``\\``, ``%`` and ``_`` escaped; use with ``escape="\\"``."""
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def overdue_days(cal: WorkCalendar, workspace: Workspace, target: date | None, today: date) -> int:
    """Working days past ``target`` (the escalation module's definition); never negative."""
    if target is None or target >= today:
        return 0
    return max(days_between(cal, target, today, workspace.on_time["mode"]), 0)


def overdue_cutoff(cal: WorkCalendar, workspace: Workspace, today: date) -> date:
    """The earliest target date that is not overdue on ``today``.

    A step is overdue (``overdue_days`` >= 1) exactly when its target is before the
    last counted day on or before ``today``; lets SQL filter with the same rule.
    """
    mode = workspace.on_time["mode"]
    previous = add_days(cal, today, -1, mode)
    return today if days_between(cal, previous, today, mode) == 1 else previous


def soon_limit(cal: WorkCalendar, workspace: Workspace, today: date) -> date:
    """The last target date that counts as due soon: one counted day after ``today``."""
    return add_days(cal, today, 1, workspace.on_time["mode"])


def risk_for(level: int) -> str:
    return RISKS[min(max(level, 0), len(RISKS) - 1)]


def reworked_steps(s: Session, item_ids) -> set[tuple[uuid.UUID, str]]:
    """(item id, step name) of steps that were reopened or sent back to, in one query.

    Read from the audit trail, where reopening and sending back are recorded on the item.
    """
    ids = set(item_ids)
    if not ids:
        return set()
    rows = s.execute(
        select(AuditEntry.entity_id, AuditEntry.action, AuditEntry.entity_label,
               AuditEntry.changes)
        .where(
            AuditEntry.entity_id.in_(ids),
            AuditEntry.action.in_((STEP_REOPENED_ACTION, SENT_BACK_ACTION)),
        )
    ).all()
    result: set[tuple[uuid.UUID, str]] = set()
    for item_id, action, label, changes in rows:
        if action == STEP_REOPENED_ACTION:
            # The label is "<reference>: <step name>".
            _, _, step_name = label.partition(": ")
            result.add((item_id, step_name))
        else:
            for change in changes or []:
                if change.get("field") == SENT_BACK_FIELD and change.get("after"):
                    result.add((item_id, change["after"]))
    return result


def rework_notes(s: Session, item_id: uuid.UUID) -> dict[str, tuple[str, str | None]]:
    """Step name -> (who, reason) of the latest reopen or send-back on one item.

    Read from the audit trail, like ``reworked_steps``.
    """
    rows = s.execute(
        select(AuditEntry.action, AuditEntry.entity_label, AuditEntry.changes,
               AuditEntry.actor_label, AuditEntry.reason)
        .where(
            AuditEntry.entity_id == item_id,
            AuditEntry.action.in_((STEP_REOPENED_ACTION, SENT_BACK_ACTION)),
        )
        .order_by(AuditEntry.at, AuditEntry.id)
    ).all()
    result: dict[str, tuple[str, str | None]] = {}
    for action, label, changes, actor_label, reason in rows:
        if action == STEP_REOPENED_ACTION:
            _, _, step_name = label.partition(": ")
            result[step_name] = (actor_label, reason)
        else:
            for change in changes or []:
                if change.get("field") == SENT_BACK_FIELD and change.get("after"):
                    result[change["after"]] = (actor_label, reason)
    return result


def workspace_and_calendar(
    s: Session, workspace_id: uuid.UUID
) -> tuple[Workspace, WorkCalendar]:
    workspace = s.get(Workspace, workspace_id)
    if workspace is None:
        raise NotFound("workspace not found")
    return workspace, calendar_for(s, workspace.organisation_id)


def waited_past(cal: WorkCalendar, workspace: Workspace, today: date, cap: int) -> date:
    """The latest ``waiting_since`` with more than ``cap`` counted days waited by ``today``."""
    mode = workspace.on_time["mode"]
    day = add_days(cal, today, -(cap + 1), mode)
    while days_between(cal, day, today, mode) <= cap:
        day = add_days(cal, day, -1, mode)
    while days_between(cal, day + timedelta(days=1), today, mode) > cap:
        day += timedelta(days=1)
    return day


def waiting_cap(s: Session, workspace: Workspace) -> int:
    """The ladder's waiting cap for ``workspace`` (organisation, then workspace override)."""
    # Imported here: the ladder module imports this one.
    from app.platform.escalation.ladder import ladder_for
    from app.platform.tenancy.models import Organisation

    return ladder_for(s.get(Organisation, workspace.organisation_id), workspace).waiting_cap_days


def step_overdue_days(
    cal: WorkCalendar, workspace: Workspace, inst: StepInstance, today: date, cap: int
) -> int:
    """How many days one step is overdue: the one rule every screen uses.

    An open step: days past its target (``overdue_days``). A waiting step: its clock
    is paused, so only the days waited beyond the ladder's ``cap`` count. Any other
    status: 0. Never negative.
    """
    if inst.status == "open":
        return overdue_days(cal, workspace, inst.target_date, today)
    if inst.status == "waiting_external" and inst.waiting_since is not None:
        waited = days_between(cal, inst.waiting_since, today, workspace.on_time["mode"])
        return max(waited - cap, 0)
    return 0


def overdue_condition(cutoff: date, waited_past_day: date):
    """The SQL form of ``step_overdue_days(...) >= 1`` on ``StepInstance``: an open step
    with a target before ``cutoff`` (see ``overdue_cutoff``), or a waiting step waiting
    since ``waited_past_day`` or earlier (see ``waited_past``)."""
    return or_(
        (StepInstance.status == "open") & (StepInstance.target_date < cutoff),
        (StepInstance.status == "waiting_external")
        & (StepInstance.waiting_since <= waited_past_day),
    )


def overdue_rows(s, workspace, cal, today, active, cutoff, *, waited_past, cap) -> list[dict]:
    """Open steps past their target, and waiting steps that have passed the waiting cap
    (overdue by the days waited beyond it). Most overdue first."""
    owner = aliased(Person)
    rows = s.execute(
        select(StepInstance, Item, Step, Stage.key, Department.name, owner.full_name)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .join(Stage, Stage.id == Step.stage_id)
        .join(Department, Department.id == Step.department_id)
        .outerjoin(owner, owner.id == StepInstance.owner_person_id)
        .where(*active, overdue_condition(cutoff, waited_past))
        .order_by(Item.reference, Step.position, Step.key)
    ).all()
    result = []
    for inst, item, step, stage_key, dept_name, owner_name in rows:
        capped = inst.status == "waiting_external"
        days = step_overdue_days(cal, workspace, inst, today, cap)
        result.append({
            "instance_id": inst.id, "item_id": item.id, "item_reference": item.reference,
            "item_values": item.values, "step_name": step.name,
            "department_id": step.department_id, "department_name": dept_name,
            "owner_person_id": inst.owner_person_id, "owner_name": owner_name,
            "owner_source": inst.owner_source, "branch_id": item.branch_id,
            "overdue_days": days, "level": inst.escalation_level, "waiting_cap_passed": capped,
            "step_key": step.key, "stage_key": stage_key,
        })
    # Stable: ties keep the reference and workflow order.
    result.sort(key=lambda r: -r["overdue_days"])
    return result
