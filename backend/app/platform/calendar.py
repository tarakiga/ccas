"""Working-time calendar: an organisation's time zone, working week and holidays.

Everything except ``calendar_for`` is pure (no database access).
"""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.errors import NotFound
from app.platform.org.models import Holiday
from app.platform.tenancy.models import Organisation

Mode = Literal["working", "calendar"]


@dataclass(frozen=True)
class WorkCalendar:
    time_zone: str
    working_week: frozenset[int]  # ISO weekday numbers, Mon=1 .. Sun=7
    holidays: frozenset[date]


def calendar_for(s: Session, organisation_id: uuid.UUID) -> WorkCalendar:
    """Load the calendar through ``s``; the tenant must already be set."""
    org = s.get(Organisation, organisation_id)
    if org is None:
        raise NotFound("organisation not found")
    days = s.scalars(select(Holiday.day).where(Holiday.organisation_id == organisation_id))
    return WorkCalendar(org.time_zone, frozenset(org.working_week), frozenset(days))


def local_date(cal: WorkCalendar, at: datetime) -> date:
    """The calendar date of ``at`` in the organisation's time zone."""
    return at.astimezone(ZoneInfo(cal.time_zone)).date()


def _is_working(cal: WorkCalendar, day: date) -> bool:
    return day.isoweekday() in cal.working_week and day not in cal.holidays


def _counts(cal: WorkCalendar, day: date, mode: Mode) -> bool:
    return True if mode == "calendar" else _is_working(cal, day)


def add_days(cal: WorkCalendar, start: date, days: int, mode: Mode) -> date:
    """``start`` moved by ``days`` counted days (negative moves backwards).

    ``days == 0`` returns ``start``. In 'working' mode ``start`` itself is never
    counted, so a non-working ``start`` counts the next working day as day 1.
    """
    step = timedelta(days=1 if days >= 0 else -1)
    remaining = abs(days)
    current = start
    while remaining:
        current += step
        if _counts(cal, current, mode):
            remaining -= 1
    return current


def days_between(cal: WorkCalendar, start: date, end: date, mode: Mode) -> int:
    """Counted days after ``start`` up to and including ``end``.

    Positive when ``end`` is after ``start``, negative when before, 0 when equal.
    """
    if end < start:
        return -days_between(cal, end, start, mode)
    count = 0
    current = start
    while current < end:
        current += timedelta(days=1)
        if _counts(cal, current, mode):
            count += 1
    return count
