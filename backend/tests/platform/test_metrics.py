"""The metrics read model behind the Metrics and Reports screens.

A Monday to Friday organisation in UTC; ``TODAY`` is Friday 8 January 2027, so the
default period runs from Saturday 14 November 2026 (56 days ending today). Every step
starts immediately (``after: []``). The default ladder's waiting cap is 5 days.
"""

from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import event, select

from app.platform.audit.models import AuditEntry
from app.platform.items.create import create_item
from app.platform.items.models import StepInstance
from app.platform.org.models import OptionList, OptionValue
from app.platform.templates import registry
from app.platform.views.metrics import metrics
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace
from tests.platform.test_api import (  # noqa: F401
    call,
    client,
    seed,
    token_for,
)

DEC_21 = date(2026, 12, 21)  # Monday
DEC_22 = date(2026, 12, 22)
DEC_23 = date(2026, 12, 23)
DEC_31 = date(2026, 12, 31)  # Thursday
MON = date(2027, 1, 4)
TUE = date(2027, 1, 5)
WED = date(2027, 1, 6)
THU = date(2027, 1, 7)
TODAY = date(2027, 1, 8)  # Friday
LATER = date(2027, 1, 15)

TEMPLATE = """
code: met
version: 1
name: Metrics
item_label: Jobs
item_one: Job
reference_prefix: ME
category: internal
departments:
  - key: ops
    name: Ops
    roles:
      - {name: Operator, level: 2}
  - key: office
    name: Office
    roles:
      - {name: Boss, level: admin}
option_lists:
  - {name: Waiting on, key: waiting_on, values: [Supplier, Bank]}
fields:
  - {key: client, label: Client, type: text, required: true, on_create: true}
stages:
  - {key: s1, name: Work}
steps:
  - {key: pack, stage: s1, name: Pack, department: ops, owner_role: Operator, target_days: 2, after: []}
  - {key: check, stage: s1, name: Check, department: ops, owner_role: Operator, target_days: 1, after: [], optional: true}
  - {key: invoice, stage: s1, name: Invoice, department: office, owner_role: Boss, target_days: 3, after: []}
  - {key: auto, stage: s1, name: Auto, department: ops, owner_role: Operator, target_days: 0, after: [], automatic: true}
on_time:
  mode: working
  clock: previous_step
  goal_percent: 90
  max_key_date_changes: 2
"""


def at(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, 8, 0, tzinfo=timezone.utc)


@pytest.fixture()
def org(db):
    return make_org(db)


@pytest.fixture()
def north(db, org):
    return make_branch(db, org, "North")


@pytest.fixture()
def south(db, org):
    return make_branch(db, org, "South")


@pytest.fixture()
def template(monkeypatch):
    tpl = registry.load_text(TEMPLATE)
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("met", 1): tpl})


@pytest.fixture()
def ws(db, north, south, template):
    return make_workspace(db, [north, south], template_code="met", name="Jobs")


@pytest.fixture()
def people(db, org, north, south, ws):
    make_person(db, org, "Boss", "Ada")
    make_person(db, org, "Operator", "Omar", branch=north)
    make_person(db, org, "Operator", "Sara", branch=south)


def new_item(db, ws, branch, name="Acme"):
    it = create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
        values={"client": name}, now=at(MON),
    )
    for i in db.scalars(select(StepInstance).where(StepInstance.item_id == it.id)):
        if i.status == "open":
            i.target_date = LATER
    db.flush()
    return it


def set_inst(db, item, key, **kw):
    i = db.scalar(
        select(StepInstance)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id, Step.key == key)
    )
    for k, v in kw.items():
        setattr(i, k, v)
    db.flush()
    return i


def finish(db, item, *, target, done, created=None):
    """Complete every measured step of ``item`` on ``done`` against ``target``."""
    for key in ("pack", "check", "invoice"):
        set_inst(db, item, key, status="done", target_date=target, done_on=done,
                 completed_at=at(done))
    set_inst(db, item, "auto", done_on=done)
    item.status = "done"
    if created is not None:
        item.created_at = at(created)
    db.flush()


def audit(db, org, ws, item, action, when, changes=()):
    db.add(AuditEntry(
        organisation_id=org.id, actor_label="Test", area="items", entity="Job",
        entity_id=item.id, entity_label=item.reference, action=action, changes=list(changes),
        workspace_id=ws.id, at=when,
    ))
    db.flush()


def waiting_party(db, label):
    return db.scalar(
        select(OptionValue.id)
        .join(OptionList, OptionList.id == OptionValue.list_id)
        .where(OptionList.key == "waiting_on", OptionValue.label == label)
    )


def test_metrics_defaults_to_last_56_days(db, ws, north, people):
    first, before = new_item(db, ws, north, "Acme"), new_item(db, ws, north, "Beta")
    start = TODAY - timedelta(days=55)  # Saturday 14 November 2026
    set_inst(db, first, "pack", status="done", target_date=start, done_on=start)
    set_inst(db, before, "pack", status="done", target_date=start, done_on=start - timedelta(1))

    got = metrics(db, workspace_id=ws.id, today=TODAY)

    assert got.on_time["steps_measured"] == 1
    assert got.on_time["steps_on_time"] == 1
    assert got.on_time["by_step"] == 100.0
    # The weekly chart ends with the week of the period's end.
    assert got.weekly[-1]["week_start"] == MON


def test_metrics_rejects_reversed_period(client, seed):
    a, b = seed(), seed()
    path = f"/workspaces/{a.ws.id}/metrics"

    r = call(client, "GET", path, sub=a.sub, token=token_for(client, a.clerk),
             params={"from": "2027-01-08", "to": "2027-01-01"})
    assert r.status_code == 422
    assert r.json() == {"errors": {"from": "Choose a start date on or before the end date."}}

    # Open to every level, including level 1.
    ok = call(client, "GET", path, sub=a.sub, token=token_for(client, a.clerk),
              params={"from": "2027-01-01", "to": "2027-01-08"})
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert len(body["weekly"]) == 8
    assert body["weekly"][-1]["week_start"] == "2027-01-04"
    assert body["deadline"] is None
    assert body["status_counts"] == {
        "in_progress": 0, "at_risk": 0, "delayed": 0, "completed": 0,
    }

    # Another organisation's workspace id is not found, not forbidden.
    r = call(client, "GET", path, sub=b.sub, token=token_for(client, b.admin))
    assert r.status_code == 404


def test_metrics_on_time_excludes_automatic_and_skipped(db, ws, north, people):
    item = new_item(db, ws, north)
    set_inst(db, item, "pack", status="done", target_date=TUE, done_on=TUE)
    set_inst(db, item, "check", status="skipped", target_date=TUE, done_on=TUE)
    set_inst(db, item, "invoice", status="done", target_date=TUE, done_on=WED)
    set_inst(db, item, "auto", target_date=MON, done_on=THU)  # late, but automatic
    item.status = "done"
    db.flush()

    got = metrics(db, workspace_id=ws.id, today=TODAY)

    assert got.on_time == {
        "by_step": 50.0, "by_item": 0.0, "steps_on_time": 1, "steps_measured": 2,
        "items_measured": 1, "automatic_steps": 1, "skipped": 1, "goal_percent": 90,
    }


def test_metrics_weekly_has_eight_points(db, ws, north, people):
    recent, older = new_item(db, ws, north, "Acme"), new_item(db, ws, north, "Beta")
    finish(db, recent, target=TODAY, done=TODAY)  # created Monday: 4 working days
    finish(db, older, target=DEC_22, done=DEC_23, created=DEC_21)  # 2 days, late

    got = metrics(db, workspace_id=ws.id, today=TODAY)

    assert [w["week_start"] for w in got.weekly] == [
        MON - timedelta(weeks=n) for n in range(7, -1, -1)
    ]
    by_week = {w["week_start"]: w for w in got.weekly}
    assert by_week[MON] == {"week_start": MON, "avg_cycle_days": 4.0, "on_time_by_step": 100.0}
    assert by_week[DEC_21] == {
        "week_start": DEC_21, "avg_cycle_days": 2.0, "on_time_by_step": 0.0,
    }
    assert by_week[date(2026, 12, 28)] == {
        "week_start": date(2026, 12, 28), "avg_cycle_days": None, "on_time_by_step": None,
    }
    assert got.summary["completed_items"] == 2
    assert got.summary["avg_cycle_days"] == 3.0
    assert got.status_counts["completed"] == 2


def test_metrics_waiting_by_reason(db, ws, north, people):
    a, b = new_item(db, ws, north, "Acme"), new_item(db, ws, north, "Beta")
    supplier = waiting_party(db, "Supplier")
    set_inst(db, a, "pack", status="waiting_external", waiting_since=MON,
             waiting_party_value_id=supplier)  # 4 days
    set_inst(db, a, "invoice", status="waiting_external", waiting_since=THU,
             waiting_party_value_id=supplier)  # 1 day
    set_inst(db, b, "pack", status="waiting_external", waiting_since=DEC_31)  # 6: past the cap

    got = metrics(db, workspace_id=ws.id, today=TODAY)

    assert got.waiting == {
        "by_reason": [{"label": "Other", "days": 6}, {"label": "Supplier", "days": 5}],
        "open_waiting_steps": 3, "waiting_days_total": 11, "passed_cap": 1,
    }


def test_metrics_rework_counts_from_audit(db, org, ws, north, south, people):
    a, far = new_item(db, ws, north, "Acme"), new_item(db, ws, south, "Gamma")
    audit(db, org, ws, a, "Step reopened", at(TUE))
    audit(db, org, ws, a, "Sent back", at(WED), [{"field": "Sent back to", "after": "Pack"}])
    audit(db, org, ws, a, "Step reassigned", at(THU))
    audit(db, org, ws, a, "Step reassigned", at(date(2026, 11, 1)))  # before the period
    audit(db, org, ws, far, "Step reassigned", at(THU))  # the other branch
    set_inst(db, a, "pack", status="done", target_date=LATER, done_on=MON,
             completed_at=at(WED), backdated=True)
    set_inst(db, a, "invoice", status="done", target_date=LATER, done_on=WED,
             completed_at=at(WED), on_behalf_reason="Owner was away")

    got = metrics(db, workspace_id=ws.id, today=TODAY)
    assert got.rework == {
        "sent_back_or_reopened": 2, "reassigned": 2, "on_behalf": 1, "backdated": 1,
    }

    north_only = metrics(db, workspace_id=ws.id, today=TODAY, branch_id=north.id)
    assert north_only.rework["reassigned"] == 1


def test_metrics_no_deadline_rule_gives_null(db, ws, north, people):
    new_item(db, ws, north)

    assert metrics(db, workspace_id=ws.id, today=TODAY).deadline is None


def test_metrics_deadline_key_dates_and_status(db, org, ws, north, people):
    ws.deadline = {"days_after_key_date": 10, "cost_per_day": "25.00"}
    db.flush()
    late, soon, calm, done = (new_item(db, ws, north, n) for n in ("A", "B", "C", "D"))
    late.deadline, soon.deadline = TODAY - timedelta(days=3), TODAY + timedelta(days=2)
    late.key_date_changes = 2
    set_inst(db, late, "pack", target_date=MON)  # 4 working days overdue
    set_inst(db, soon, "pack", status="done", target_date=TUE, done_on=TUE,
             completed_at=at(TUE))
    set_inst(db, soon, "check", status="skipped", done_on=TUE, completed_at=at(TUE))
    set_inst(db, soon, "invoice", target_date=TODAY)  # due today: at risk
    finish(db, done, target=TODAY, done=TODAY)
    done.deadline = TODAY - timedelta(days=5)  # done items are not past the deadline
    # Changes while Pack (Ops) was the first open step, the third past the limit of 2.
    for day in (TUE, WED, THU):
        audit(db, org, ws, late, "Key date changed", at(day))
    # By Wednesday the Ops steps of ``soon`` were finished: the Office held it.
    audit(db, org, ws, soon, "Key date changed", at(WED))
    db.flush()

    got = metrics(db, workspace_id=ws.id, today=TODAY)

    assert got.deadline == {
        "days": 10, "cost_per_day": 25.0, "open_past": 1, "open_total": 2,
        "days_past_total": 3, "cost_so_far": 75.0, "reaching_in_3_days": 1,
    }
    assert got.key_date_changes == {
        "by_department": [
            {"department_name": "Ops", "count": 3}, {"department_name": "Office", "count": 1},
        ],
        "total": 4, "unlocked": 1, "items_at_limit": 1,
    }
    assert got.status_counts == {"in_progress": 1, "at_risk": 1, "delayed": 1, "completed": 1}
    assert got.avg_delay_by_department == [{"department_name": "Ops", "days": 4.0}]


def test_metrics_summary_cost_of_delay(db, ws, north, people):
    item = new_item(db, ws, north)
    set_inst(db, item, "pack", status="done", target_date=MON, done_on=WED)  # 2 days late
    set_inst(db, item, "invoice", status="done", target_date=TUE, done_on=TODAY)  # 3
    set_inst(db, item, "check", status="skipped", done_on=TUE)
    item.status = "done"
    db.flush()

    without = metrics(db, workspace_id=ws.id, today=TODAY).summary
    assert without == {
        "completed_items": 1, "avg_cycle_days": 4.0, "est_cost_of_delay": None,
        "late_days": 5, "cost_per_day_late": None,
    }

    ws.on_time = {**ws.on_time, "cost_per_day_late": 50}
    db.flush()
    got = metrics(db, workspace_id=ws.id, today=TODAY).summary
    assert got["est_cost_of_delay"] == 250.0
    assert got["cost_per_day_late"] == 50.0
    assert got["late_days"] == 5


def _queries(db, run) -> int:
    seen = []

    def count(*_):
        seen.append(1)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", count)
    try:
        run()
    finally:
        event.remove(engine, "before_cursor_execute", count)
    return len(seen)


def test_metrics_query_count_does_not_grow_with_items(db, org, ws, north, people):
    ws.deadline = {"days_after_key_date": 10, "cost_per_day": "25.00"}
    supplier = waiting_party(db, "Supplier")

    def add_work(name):
        a, b = new_item(db, ws, north, f"{name}a"), new_item(db, ws, north, f"{name}b")
        a.deadline = TODAY - timedelta(days=1)
        set_inst(db, a, "pack", target_date=MON)
        set_inst(db, a, "invoice", status="waiting_external", waiting_since=MON,
                 waiting_party_value_id=supplier)
        finish(db, b, target=TUE, done=WED)
        audit(db, org, ws, a, "Key date changed", at(TUE))
        audit(db, org, ws, a, "Step reassigned", at(TUE))

    def run():
        metrics(db, workspace_id=ws.id, today=TODAY)

    add_work("one")
    few = _queries(db, run)
    assert few > 5  # the listener sees the queries
    for n in range(4):
        add_work(f"more{n}")
    assert _queries(db, run) == few
