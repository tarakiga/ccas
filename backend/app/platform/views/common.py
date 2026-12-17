"""Helpers shared by the read models."""

import uuid
from dataclasses import dataclass
from datetime import date
from typing import Generic, TypeVar

from sqlalchemy.orm import Session

from app.platform.calendar import WorkCalendar, calendar_for, days_between
from app.platform.errors import NotFound
from app.platform.workspaces.models import Workspace

T = TypeVar("T")
MAX_PAGE_SIZE = 100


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


def workspace_and_calendar(
    s: Session, workspace_id: uuid.UUID
) -> tuple[Workspace, WorkCalendar]:
    workspace = s.get(Workspace, workspace_id)
    if workspace is None:
        raise NotFound("workspace not found")
    return workspace, calendar_for(s, workspace.organisation_id)
