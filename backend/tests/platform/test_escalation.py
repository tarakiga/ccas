"""Escalation ladder, alerts, notifications and the daily digest."""

from datetime import date, datetime, timezone

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.platform.errors import NotFound
from app.platform.escalation.alerts import acknowledge, list_alerts
from app.platform.escalation.digest import Digest, digest_for
from app.platform.escalation.evaluate import evaluate
from app.platform.errors import ValidationFailed
from app.platform.escalation.ladder import (
    LEVEL_NAMES,
    Ladder,
    ladder_for,
    level_for,
    validate_ladder,
)
from app.platform.escalation.models import Alert
from app.platform.escalation.notify import FakeNotifier
from app.platform.items.complete import complete_step
from app.platform.items.create import create_item
from app.platform.items.manage import reopen_step
from app.platform.items.models import StepInstance
from app.platform.org.models import Department
from app.platform.templates import registry
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace

# The test organisation works Monday to Friday in UTC.
# Target day for the tests: Tuesday 2027-01-05.
TARGET = date(2027, 1, 5)


def at(day: date, hour: int = 8) -> datetime:
    return datetime(day.year, day.month, day.day, hour, 0, tzinfo=timezone.utc)


MON = date(2027, 1, 4)
TUE = TARGET
WED = date(2027, 1, 6)  # 1 working day overdue
THU = date(2027, 1, 7)  # 2 working days overdue
NEXT_TUE = date(2027, 1, 12)  # 5 working days overdue

TEMPLATE = """
code: {code}
version: 1
name: Escalate
item_label: Jobs
item_one: Job
reference_prefix: ESC
category: internal
departments:
  - key: ops
    name: Ops
    roles:
      - {{name: Operator, level: 2}}
      - {{name: Supervisor, level: 3}}
  - key: office
    name: Office
    roles:
      - {{name: Boss, level: admin}}
fields:
  - {{key: due, label: Due, type: date, required: true, on_create: true, key_date: true}}
stages:
  - {{key: s1, name: Stage}}
steps:
  - {{key: short, stage: s1, name: Short step, department: ops, owner_role: Operator, target_days: 2, after: []}}
  - {{key: long, stage: s1, name: Long step, department: ops, owner_role: Operator, target_days: 10, after: []}}
on_time:
  mode: working
  clock: previous_step
  key_date_field: due
  goal_percent: 90
  max_key_date_changes: 2
"""


@pytest.fixture()
def org(db):
    return make_org(db)


@pytest.fixture()
def branch(db, org):
    return make_branch(db, org)


@pytest.fixture()
def ws(db, branch, monkeypatch):
    tpl = registry.load_text(TEMPLATE.format(code="esc"))
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("esc", 1): tpl})
    return make_workspace(db, [branch], template_code="esc", name="Jobs")


@pytest.fixture()
def people(db, org, branch, ws):
    class P:
        pass

    p = P()
    p.omar = make_person(db, org, "Operator", "Omar", branch=branch)
    p.head = make_person(db, org, "Supervisor", "Hana", branch=branch)
    p.boss = make_person(db, org, "Boss", "Ada")
    p.ops = db.scalar(select(Department).where(Department.name == "Ops"))
    p.ops.head_person_id = p.head.id
    db.flush()
    return p


@pytest.fixture()
def item(db, branch, ws, people):
    it = create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
        values={"due": "2027-02-01"}, now=at(MON),
    )
    for key in ("short", "long"):
        inst = _inst(db, it, key)
        assert inst.status == "open"
        assert inst.owner_person_id == people.omar.id
        inst.target_date = TARGET
    db.flush()
    return it


def _inst(db, item, key) -> StepInstance:
    return db.scalar(
        select(StepInstance)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id, Step.key == key)
    )


def _alerts(db, inst):
    return {
        (a.level, a.recipient_person_id)
        for a in db.scalars(select(Alert).where(Alert.instance_id == inst.id))
    }


def _run(db, org, day, **kw):
    alerts = evaluate(db, organisation_id=org.id, now=at(day), **kw)
    db.expire_all()
    return alerts


# --- pure ladder ------------------------------------------------------------------------------


def test_level_names_and_default_ladder_are_exact():
    assert LEVEL_NAMES == {
        1: "Due", 2: "Late", 3: "With department head", 4: "With management",
    }
    assert Ladder() == Ladder(
        late_after_days=1, head_after_days=2, head_after_percent=50, management_after_days=5
    )


def test_level_for_pure():
    lad = Ladder()
    assert level_for(lad, target_days=10, overdue_days=-1, due_today=False) == 0
    assert level_for(lad, target_days=10, overdue_days=0, due_today=False) == 0
    assert level_for(lad, target_days=10, overdue_days=0, due_today=True) == 1
    assert level_for(lad, target_days=10, overdue_days=1, due_today=False) == 2
    assert level_for(lad, target_days=10, overdue_days=2, due_today=False) == 3
    assert level_for(lad, target_days=2, overdue_days=1, due_today=False) == 3
    assert level_for(lad, target_days=3, overdue_days=1, due_today=False) == 2
    assert level_for(lad, target_days=10, overdue_days=5, due_today=False) == 4


# --- evaluate ---------------------------------------------------------------------------------


def test_level_due_on_target_day(db, org, item, people):
    assert _run(db, org, MON) == []
    assert _inst(db, item, "long").escalation_level == 0
    _run(db, org, TUE)
    long_ = _inst(db, item, "long")
    assert long_.escalation_level == 1
    assert _alerts(db, long_) == {(1, people.omar.id)}


def test_late_after_one_working_day(db, org, item, people):
    _run(db, org, WED)
    long_ = _inst(db, item, "long")
    assert long_.escalation_level == 2
    assert _alerts(db, long_) == {(2, people.omar.id)}


def test_weekend_after_target_keeps_due(db, org, item, people):
    # Target on a Friday; Saturday adds no working day, but the step stays at least Due.
    long_ = _inst(db, item, "long")
    long_.target_date = date(2027, 1, 8)
    db.flush()
    _run(db, org, date(2027, 1, 9))
    assert _inst(db, item, "long").escalation_level == 1


def test_head_at_fifty_percent_over_before_two_days(db, org, item, people):
    _run(db, org, WED)
    short = _inst(db, item, "short")
    assert short.escalation_level == 3
    assert _alerts(db, short) == {(3, people.omar.id), (3, people.head.id)}
    _run(db, org, THU)
    assert _inst(db, item, "long").escalation_level == 3


def test_management_after_five_days(db, org, item, people):
    _run(db, org, NEXT_TUE)
    long_ = _inst(db, item, "long")
    assert long_.escalation_level == 4
    assert _alerts(db, long_) == {
        (4, people.omar.id), (4, people.head.id), (4, people.boss.id),
    }


def test_waiting_external_pauses_escalation(db, org, item, people):
    long_ = _inst(db, item, "long")
    long_.status = "waiting_external"
    db.flush()
    _run(db, org, NEXT_TUE)
    long_ = _inst(db, item, "long")
    assert long_.escalation_level == 0
    assert _alerts(db, long_) == set()


def test_level_with_nobody_new_skips_to_management(db, org, item, people):
    people.ops.head_person_id = people.omar.id
    db.flush()
    _run(db, org, WED)
    short = _inst(db, item, "short")
    assert short.escalation_level == 4
    assert _alerts(db, short) == {(4, people.omar.id), (4, people.boss.id)}


def test_unowned_goes_straight_to_management(db, org, item, people):
    long_ = _inst(db, item, "long")
    long_.owner_person_id = None
    long_.owner_source = "unowned"
    db.flush()
    _run(db, org, TUE)
    long_ = _inst(db, item, "long")
    assert long_.escalation_level == 4
    assert _alerts(db, long_) == {(4, people.head.id), (4, people.boss.id)}


def test_head_already_alerted_jumps_to_management(db, org, item, people):
    # Hana owned the step while it was Due, so she already knows about it.
    long_ = _inst(db, item, "long")
    long_.owner_person_id = people.head.id
    db.flush()
    _run(db, org, TUE)
    long_ = _inst(db, item, "long")
    assert _alerts(db, long_) == {(1, people.head.id)}
    long_.owner_person_id = people.omar.id
    db.flush()
    _run(db, org, THU)  # 2 working days overdue: With department head, nobody new
    long_ = _inst(db, item, "long")
    assert long_.escalation_level == 4
    assert _alerts(db, long_) == {
        (1, people.head.id), (4, people.omar.id), (4, people.head.id), (4, people.boss.id),
    }


def test_inactive_owner_is_swept_before_alerting(db, org, item, people):
    # Deactivated without moving steps: the tick re-resolves the owner first
    # (here the department head), so the alert goes to an active owner.
    people.omar.status = "deactivated"
    db.flush()
    fake = FakeNotifier()
    evaluate(db, organisation_id=org.id, now=at(TUE), notifier=fake)
    db.expire_all()
    long_ = _inst(db, item, "long")
    assert (long_.owner_person_id, long_.owner_source) == (people.head.id, "department_head")
    assert long_.escalation_level == 1
    assert _alerts(db, long_) == {(1, people.head.id)}
    assert people.omar.id not in {p.id for p, _, _ in fake.sent}


def test_automatic_steps_are_skipped(db, org, item, people):
    long_ = _inst(db, item, "long")
    db.get(Step, long_.step_id).automatic = True
    short = _inst(db, item, "short")
    short.owner_source = "automatic"
    db.flush()
    assert _run(db, org, NEXT_TUE) == []
    assert _inst(db, item, "long").escalation_level == 0
    assert _inst(db, item, "short").escalation_level == 0


def test_reopened_step_escalates_afresh(db, org, item, people):
    _run(db, org, WED)
    short = _inst(db, item, "short")
    assert _alerts(db, short) == {(3, people.omar.id), (3, people.head.id)}
    complete_step(
        db, actor_person=people.omar, instance_id=short.id, lock_version=short.lock_version,
        values={}, now=at(WED, 9),
    )
    reopen_step(
        db, actor_person=people.head, instance_id=short.id, reason="redo", now=at(WED, 10),
    )
    short = _inst(db, item, "short")
    assert short.escalation_level == 0
    short.target_date = WED
    db.flush()

    _run(db, org, WED)  # new episode: Due again, the owner is told afresh
    short = _inst(db, item, "short")
    assert short.escalation_level == 1
    new = [a for a in db.scalars(select(Alert).where(Alert.instance_id == short.id))
           if a.opened_at == short.opened_at]
    assert {(a.level, a.recipient_person_id) for a in new} == {(1, people.omar.id)}

    _run(db, org, THU)  # 1 day over a 2-day target: the head is told again, no jump to 4
    short = _inst(db, item, "short")
    assert short.escalation_level == 3
    new = [a for a in db.scalars(select(Alert).where(Alert.instance_id == short.id))
           if a.opened_at == short.opened_at]
    assert {(a.level, a.recipient_person_id) for a in new} == {
        (1, people.omar.id), (3, people.omar.id), (3, people.head.id),
    }


def test_level_never_lowers(db, org, item, people):
    _run(db, org, NEXT_TUE)
    _run(db, org, TUE)
    assert _inst(db, item, "long").escalation_level == 4


def test_workspace_ladder_overrides_organisation(db, org, ws, item, people):
    org.settings = {"ladder": {"late_after_days": 3, "management_after_days": 9}}
    ws.ladder = {"late_after_days": 2, "head_after_days": 4}
    db.flush()
    assert ladder_for(org, ws) == Ladder(
        late_after_days=2, head_after_days=4, head_after_percent=50, management_after_days=9
    )
    ws.ladder = None
    db.flush()
    assert ladder_for(org, ws).late_after_days == 3
    ws.ladder = {"late_after_days": 2, "head_after_days": 4}
    db.flush()
    _run(db, org, WED)  # 1 working day overdue: below the workspace's Late threshold
    assert _inst(db, item, "long").escalation_level == 1


def test_evaluate_is_idempotent(db, org, item, people):
    first = _run(db, org, NEXT_TUE)
    assert len(first) == 6  # two steps x (owner, head, admin)
    second = _run(db, org, NEXT_TUE)
    assert second == []
    assert db.scalar(select(func.count()).select_from(Alert)) == 6


def test_alert_unique_per_instance_level_recipient(db, org, item, people):
    _run(db, org, TUE)
    long_ = _inst(db, item, "long")
    db.add(Alert(
        organisation_id=org.id, instance_id=long_.id, opened_at=long_.opened_at,
        item_id=item.id, level=1, recipient_person_id=people.omar.id,
    ))
    with pytest.raises(IntegrityError):
        db.flush()


# --- notifications ----------------------------------------------------------------------------


def test_levels_three_and_four_are_emailed_immediately(db, org, item, people):
    fake = FakeNotifier()
    evaluate(db, organisation_id=org.id, now=at(TUE), notifier=fake)
    assert fake.sent == []  # Due is digest-only
    evaluate(db, organisation_id=org.id, now=at(WED), notifier=fake)
    # 'short' reaches With department head; 'long' only Late (digest-only).
    assert {p.id for p, _, _ in fake.sent} == {people.omar.id, people.head.id}
    person, subject, body = fake.sent[0]
    assert "With department head" in subject
    assert item.reference in subject and "Short step" in subject
    assert "1 working day overdue" in body
    assert item.reference in body
    assert "http" not in body


# --- alerts API -------------------------------------------------------------------------------


def test_list_and_acknowledge_alerts(db, org, item, people):
    _run(db, org, WED)
    mine = list_alerts(db, person_id=people.head.id)
    assert [a.level for a in mine] == [3]
    with pytest.raises(NotFound):
        acknowledge(db, person_id=people.boss.id, alert_id=mine[0].id)
    acked = acknowledge(db, person_id=people.head.id, alert_id=mine[0].id, now=at(WED, 9))
    assert acked.acknowledged_at == at(WED, 9)
    assert list_alerts(db, person_id=people.head.id) == []
    assert len(list_alerts(db, person_id=people.head.id, unacknowledged_only=False)) == 1


# --- digest -----------------------------------------------------------------------------------


def test_digest_for_owner_and_head(db, org, item, people):
    short = _inst(db, item, "short")
    short.target_date = WED
    db.flush()
    _run(db, org, WED)  # long: Late (1 day over); short: Due today
    d = digest_for(db, person_id=people.omar.id, now=at(WED))
    assert isinstance(d, Digest)
    assert [line.step_name for line in d.due_today] == ["Short step"]
    assert [line.step_name for line in d.late] == ["Long step"]
    assert d.escalated_to_me == []

    _run(db, org, NEXT_TUE)  # short: With department head; long: With management
    head = digest_for(db, person_id=people.head.id, now=at(NEXT_TUE))
    assert head.due_today == [] and head.late == []
    assert {line.step_name for line in head.escalated_to_me} == {"Short step", "Long step"}
    assert all(line.item_reference == item.reference for line in head.escalated_to_me)


# --- wiring (Celery is never run in tests) ----------------------------------------------------


def test_tasks_registered_and_scheduled():
    from celery.schedules import crontab

    from app.celery_app import celery_app
    from app.platform.escalation import tasks  # noqa: F401
    from app.platform.escalation.notify import EmailNotifier

    assert {"platform.escalation.tick", "platform.escalation.digest"} <= set(celery_app.tasks)
    schedule = {v["task"]: v["schedule"] for v in celery_app.conf.beat_schedule.values()}
    assert schedule["platform.escalation.tick"] == crontab(minute="*/5")
    assert schedule["platform.escalation.digest"] == crontab(minute=0)
    EmailNotifier()


@pytest.mark.parametrize("unset", ["PLATFORM_DATABASE_URL", "PLATFORM_OWNER_DATABASE_URL"])
@pytest.mark.parametrize("job", ["tick", "send_digests"])
def test_jobs_skip_with_one_warning_without_database_urls(monkeypatch, caplog, unset, job):
    import logging

    from app.config import settings
    from app.platform import db as platform_db
    from app.platform.escalation import tasks

    monkeypatch.setattr(settings, "PLATFORM_DATABASE_URL", "postgresql://x@localhost/none")
    monkeypatch.setattr(settings, "PLATFORM_OWNER_DATABASE_URL", "postgresql://x@localhost/none")
    monkeypatch.setattr(settings, unset, None)
    monkeypatch.setattr(platform_db, "_factories", {})
    with caplog.at_level(logging.WARNING, logger=tasks.logger.name):
        assert getattr(tasks, job)(notifier=FakeNotifier()) == 0
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING]
    assert len(warnings) == 1 and unset in warnings[0].getMessage()
    assert platform_db._factories == {}


# --- ladder validation ------------------------------------------------------------------------


def test_validate_ladder():
    assert validate_ladder({}) == []
    assert validate_ladder({"late_after_days": 2, "head_after_percent": 1000}) == []
    assert validate_ladder("soon") != []
    problems = validate_ladder({
        "bogus": 1, "late_after_days": 0, "head_after_days": True,
        "management_after_days": "5", "head_after_percent": 1001,
    })
    assert len(problems) == 5


def test_bad_stored_ladder_values_are_ignored_not_fatal(db, org, ws, caplog, monkeypatch):
    import logging

    from app.platform.escalation import ladder as ladder_module

    # Alembic's fileConfig (run by the session fixture) disables loggers created before it.
    monkeypatch.setattr(ladder_module.logger, "disabled", False)
    org.settings = {"ladder": {
        "late_after_days": "x", "head_after_days": -1, "management_after_days": 7,
    }}
    ws.ladder = {"head_after_percent": 0}
    with caplog.at_level(logging.WARNING):
        ladder = ladder_for(org, ws)
    assert ladder == Ladder(management_after_days=7)
    assert len([r for r in caplog.records if r.levelno == logging.WARNING]) == 3
    org.settings = {"ladder": ["not", "a", "mapping"]}
    assert ladder_for(org, ws) == Ladder()


def test_organisation_settings_refuse_an_invalid_ladder(db, org):
    from app.platform.tenancy.service import update_organisation

    with pytest.raises(ValidationFailed) as exc:
        update_organisation(
            db, actor=ACTOR, changes={"settings": {"ladder": {"late_after_days": 0}}}
        )
    assert "settings.ladder" in exc.value.errors
    with pytest.raises(ValidationFailed) as exc:
        update_organisation(
            db, actor=ACTOR, changes={"settings": {"ladder": {"soon": 1}}}
        )
    assert "settings.ladder" in exc.value.errors
    update_organisation(
        db, actor=ACTOR, changes={"settings": {"ladder": {"late_after_days": 2}}}
    )
    assert org.settings == {"ladder": {"late_after_days": 2}}


# --- a tick never alerts on a step being completed concurrently ---------------------------------


def test_tick_skips_steps_on_an_item_locked_by_someone_else(owner_engine, app_engine, monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.orm import Session

    from app.platform.items.models import Item
    from app.platform.tenancy.rls import set_tenant
    from tests.platform.test_api import _cleanup

    tpl = registry.load_text(TEMPLATE.format(code="escl"))
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("escl", 1): tpl})
    org_id = None
    try:
        with Session(owner_engine) as seed:
            org = make_org(seed)
            org_id = org.id
            branch = make_branch(seed, org)
            ws = make_workspace(seed, [branch], template_code="escl", name="Jobs")
            make_person(seed, org, "Operator", "Omar", branch=branch)
            it = create_item(
                seed, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
                values={"due": "2027-02-01"}, now=at(MON),
            )
            for key in ("short", "long"):
                _inst(seed, it, key).target_date = TARGET
            item_id = it.id
            seed.commit()

        with Session(app_engine) as holder, Session(app_engine) as ticker:
            set_tenant(holder, org_id)
            # A completion in progress holds the item row.
            holder.scalars(select(Item).where(Item.id == item_id).with_for_update()).one()
            set_tenant(ticker, org_id)
            ticker.execute(text("SET LOCAL lock_timeout = '3s'"))
            assert evaluate(ticker, organisation_id=org_id, now=at(WED)) == []
            ticker.rollback()
            holder.rollback()
            set_tenant(ticker, org_id)
            assert len(evaluate(ticker, organisation_id=org_id, now=at(WED))) > 0
            ticker.rollback()
    finally:
        if org_id is not None:
            _cleanup(owner_engine, org_id)
