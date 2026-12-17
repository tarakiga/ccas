"""Working-time calendar."""

import uuid
from datetime import UTC, date, datetime

import pytest

from app.platform.calendar import WorkCalendar, add_days, calendar_for, days_between, local_date
from app.platform.errors import NotFound
from app.platform.org.models import Holiday
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant

SUN_THU = frozenset({7, 1, 2, 3, 4})
THU = date(2027, 1, 7)


def _cal(holidays=()) -> WorkCalendar:
    return WorkCalendar("Asia/Muscat", SUN_THU, frozenset(holidays))


def test_add_working_days_skips_weekend():
    assert add_days(_cal(), THU, 1, "working") == date(2027, 1, 10)


def test_add_working_days_skips_holiday():
    cal = _cal({date(2027, 1, 10)})
    assert add_days(cal, THU, 1, "working") == date(2027, 1, 11)


def test_calendar_mode_ignores_weekends():
    assert add_days(_cal(), THU, 1, "calendar") == date(2027, 1, 8)


def test_add_zero_days_returns_start():
    assert add_days(_cal(), date(2027, 1, 8), 0, "working") == date(2027, 1, 8)


def test_add_working_days_from_non_working_start():
    # Friday is off; the first working day after it (Sunday) is day 1.
    assert add_days(_cal(), date(2027, 1, 8), 1, "working") == date(2027, 1, 10)


def test_local_date_uses_time_zone():
    cal = _cal()
    at = datetime(2027, 1, 6, 20, 30, tzinfo=UTC)
    assert local_date(cal, at) == date(2027, 1, 7)


def test_days_between_counts_working_days_overdue():
    assert days_between(_cal(), THU, date(2027, 1, 11), "working") == 2


def test_days_between_is_negative_when_end_is_before_start():
    assert days_between(_cal(), date(2027, 1, 11), THU, "working") == -2
    assert days_between(_cal(), THU, THU, "working") == 0


def test_days_between_calendar_mode():
    assert days_between(_cal(), THU, date(2027, 1, 11), "calendar") == 4


def test_calendar_for_loads_organisation_and_holidays(db):
    org = Organisation(
        id=uuid.uuid4(),
        name="Cal",
        display_name="Cal",
        subdomain=f"cal-{uuid.uuid4().hex[:8]}",
        time_zone="Asia/Muscat",
        working_week=[7, 1, 2, 3, 4],
    )
    set_tenant(db, org.id)
    db.add(org)
    db.flush()
    db.add(Holiday(organisation_id=org.id, day=date(2027, 1, 10), name="Test day"))
    db.flush()
    cal = calendar_for(db, org.id)
    assert cal == WorkCalendar("Asia/Muscat", SUN_THU, frozenset({date(2027, 1, 10)}))


def test_calendar_for_unknown_organisation_raises(db):
    missing = uuid.uuid4()
    set_tenant(db, missing)
    with pytest.raises(NotFound):
        calendar_for(db, missing)
