"""Helpers shared by the read models."""

import uuid
from dataclasses import dataclass
from datetime import date
from typing import Generic, TypeVar

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.audit.models import AuditEntry
from app.platform.calendar import WorkCalendar, add_days, calendar_for, days_between
from app.platform.errors import NotFound
from app.platform.items.models import SENT_BACK_ACTION, SENT_BACK_FIELD, STEP_REOPENED_ACTION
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


def workspace_and_calendar(
    s: Session, workspace_id: uuid.UUID
) -> tuple[Workspace, WorkCalendar]:
    workspace = s.get(Workspace, workspace_id)
    if workspace is None:
        raise NotFound("workspace not found")
    return workspace, calendar_for(s, workspace.organisation_id)
