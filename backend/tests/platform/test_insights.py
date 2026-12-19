"""The insights read model behind the Bottlenecks screen.

A Monday to Friday organisation in UTC; ``TODAY`` is Friday 8 January 2027. Every step
starts immediately (``after: []``), so a new item has all seven measured steps open.
The default ladder's waiting cap is 5 days.
"""

from datetime import date, datetime, timezone

import pytest
from sqlalchemy import select

from app.platform.items.create import create_item
from app.platform.items.models import StepInstance
from app.platform.templates import registry
from app.platform.views.insights import insights
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace
from tests.platform.test_api import (  # noqa: F401
    _item_body,
    call,
    client,
    seed,
    token_for,
)

DEC_31 = date(2026, 12, 31)  # Thursday
MON = date(2027, 1, 4)
TUE = date(2027, 1, 5)
WED = date(2027, 1, 6)
THU = date(2027, 1, 7)
TODAY = date(2027, 1, 8)  # Friday
NEXT_MON = date(2027, 1, 11)
LATER = date(2027, 1, 15)

TEMPLATE = """
code: ins
version: 1
name: Insights
item_label: Jobs
item_one: Job
reference_prefix: IN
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
fields:
  - {key: client, label: Client, type: text, required: true, on_create: true}
stages:
  - {key: intake, name: Intake}
  - {key: delivery, name: Delivery}
steps:
  - {key: pack, stage: intake, name: Pack, department: ops, owner_role: Operator, target_days: 2, after: []}
  - {key: check, stage: intake, name: Check, department: ops, owner_role: Operator, target_days: 1, after: []}
  - {key: label, stage: intake, name: Label, department: ops, owner_role: Operator, target_days: 1, after: []}
  - {key: ship, stage: delivery, name: Ship, department: ops, owner_role: Operator, target_days: 5, after: [], critical: true}
  - {key: invoice, stage: delivery, name: Invoice, department: office, owner_role: Boss, target_days: 3, after: []}
  - {key: report, stage: delivery, name: Report, department: office, owner_role: Boss, target_days: 2, after: []}
  - {key: file, stage: delivery, name: File, department: office, owner_role: Boss, target_days: 1, after: []}
  - {key: auto, stage: delivery, name: Auto, department: ops, owner_role: Operator, target_days: 0, after: [], automatic: true}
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
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("ins", 1): tpl})


@pytest.fixture()
def ws(db, north, south, template):
    """A workspace using both branches."""
    return make_workspace(db, [north, south], template_code="ins", name="Jobs")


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


def test_insights_empty_workspace_zeroes(db, ws, people):
    got = insights(db, workspace_id=ws.id, today=TODAY)

    assert got.stats == {
        "on_time_by_step": None, "on_time_by_item": None, "goal_percent": 90,
        "avg_delay_days": None, "overdue_steps": 0, "overdue_items": 0, "with_management": 0,
        "open_steps": 0, "open_items": 0, "due_within_2_days": 0, "waiting_external_steps": 0,
        "waiting_external_days": 0,
    }
    assert got.stages == []
    assert got.departments == []
    assert got.slowest_steps == []
    assert got.overdue == []
    assert got.branches == []


def test_insights_counts_overdue_and_stage_waiting(db, ws, north, people):
    i1, i2 = new_item(db, ws, north, "Acme"), new_item(db, ws, north, "Beta")
    set_inst(db, i1, "pack", target_date=MON, escalation_level=4)  # 4 working days over
    set_inst(db, i2, "ship", target_date=WED, escalation_level=2)  # 2
    # Waiting since 31 December: 6 working days, 1 past the cap of 5.
    set_inst(db, i2, "invoice", status="waiting_external", waiting_since=DEC_31,
             target_date=MON, escalation_level=1)
    # Waiting 1 day: inside the cap, so not overdue even though its target has passed.
    set_inst(db, i1, "check", status="waiting_external", waiting_since=THU, target_date=TUE)
    set_inst(db, i1, "label", target_date=NEXT_MON)  # due within 2 working days
    set_inst(db, i2, "label", target_date=TODAY)  # due today: not overdue, due soon

    got = insights(db, workspace_id=ws.id, today=TODAY)

    assert got.stats == {
        "on_time_by_step": None, "on_time_by_item": None, "goal_percent": 90,
        "avg_delay_days": 2.3, "overdue_steps": 3, "overdue_items": 2, "with_management": 1,
        "open_steps": 14, "open_items": 2, "due_within_2_days": 2,
        "waiting_external_steps": 2, "waiting_external_days": 7,
    }
    assert [
        (r["item_reference"], r["step_name"], r["overdue_days"], r["level"],
         r["waiting_cap_passed"], r["department_name"])
        for r in got.overdue
    ] == [
        (i1.reference, "Pack", 4, 4, False, "Ops"),
        (i2.reference, "Ship", 2, 2, False, "Ops"),
        (i2.reference, "Invoice", 1, 1, True, "Office"),
    ]
    assert got.overdue[0]["owner_name"] == "Omar"
    assert got.overdue[0]["item_values"] == {"client": "Acme"}
    assert got.stages == [
        {"key": "intake", "name": "Intake", "waiting": 6, "overdue": 1,
         "department_names": ["Ops"]},
        {"key": "delivery", "name": "Delivery", "waiting": 8, "overdue": 2,
         "department_names": ["Ops", "Office"]},
    ]
    depts = {d["name"]: d for d in got.departments}
    assert [d["name"] for d in got.departments] == ["Ops", "Office"]
    assert (depts["Ops"]["open"], depts["Ops"]["overdue"], depts["Ops"]["avg_delay_days"]) == (
        8, 2, 3.0)
    assert (depts["Office"]["open"], depts["Office"]["overdue"]) == (6, 1)
    assert depts["Office"]["avg_delay_days"] == 1.0
    assert depts["Ops"]["on_time_percent"] is None


def test_insights_slowest_steps_top_six(db, ws, north, people):
    i1, i2 = new_item(db, ws, north, "Acme"), new_item(db, ws, north, "Beta")
    # i1 finished; its working days late per step (target -> done on).
    late = {
        "pack": (MON, TUE),  # 1
        "check": (MON, WED),  # 2
        "label": (MON, THU),  # 3
        "ship": (MON, TODAY),  # 4
        "invoice": (MON, MON),  # on time
        "report": (DEC_31, TODAY),  # 6
        "file": (TUE, MON),  # early: on time
    }
    for key, (target, done) in late.items():
        set_inst(db, i1, key, status="done", target_date=target, done_on=done)
    i1.status = "done"
    set_inst(db, i2, "pack", target_date=MON)  # open and 4 days over: Pack averages 2.5
    db.flush()

    got = insights(db, workspace_id=ws.id, today=TODAY)

    assert [(r["key"], r["avg_overrun_days"]) for r in got.slowest_steps] == [
        ("report", 6.0), ("ship", 4.0), ("label", 3.0), ("pack", 2.5), ("check", 2.0),
        ("invoice", 0.0),
    ]
    ship = got.slowest_steps[1]
    assert ship["critical"] is True and ship["department_name"] == "Ops"
    assert ship["role_name"] == "Operator" and ship["target_days"] == 5
    pack = got.slowest_steps[3]
    assert (pack["waiting"], pack["overdue"]) == (1, 1)
    # On time: invoice and file of the seven measured steps; the item had late steps.
    assert got.stats["on_time_by_step"] == 28.6
    assert got.stats["on_time_by_item"] == 0.0
    assert {d["name"]: d["on_time_percent"] for d in got.departments} == {
        "Ops": 0.0, "Office": 66.7,
    }


def test_insights_branch_filter(db, ws, north, south, people):
    a = new_item(db, ws, north, "Acme")
    new_item(db, ws, south, "Beta")
    set_inst(db, a, "pack", target_date=MON)

    south_view = insights(db, workspace_id=ws.id, branch_id=south.id, today=TODAY)
    assert south_view.overdue == []
    assert south_view.stats["overdue_steps"] == 0
    assert south_view.stats["open_items"] == 1 and south_view.stats["open_steps"] == 7
    assert south_view.branches == []

    north_view = insights(db, workspace_id=ws.id, branch_id=north.id, today=TODAY)
    assert [r["item_reference"] for r in north_view.overdue] == [a.reference]
    assert north_view.stats["open_items"] == 1


def test_insights_branch_comparison_only_without_filter(db, org, ws, north, south, people):
    a = new_item(db, ws, north, "Acme")
    new_item(db, ws, north, "Beta")
    new_item(db, ws, south, "Gamma")
    set_inst(db, a, "pack", target_date=MON)

    got = insights(db, workspace_id=ws.id, today=TODAY)
    rows = {r["branch_id"]: r for r in got.branches}
    assert [r["branch_id"] for r in got.branches] == [north.id, south.id]
    assert rows[north.id]["open_items"] == 2 and rows[north.id]["overdue_steps"] == 1
    assert rows[north.id]["avg_delay_days"] == 4.0
    assert rows[north.id]["biggest_hold_up"] == {
        "step_name": "Pack", "department_name": "Ops", "count": 1,
    }
    assert rows[south.id] == {
        "branch_id": south.id, "open_items": 1, "overdue_steps": 0, "on_time_percent": None,
        "avg_delay_days": None, "biggest_hold_up": None,
    }
    # A filter turns the comparison off.
    assert insights(db, workspace_id=ws.id, branch_id=north.id, today=TODAY).branches == []

    # A workspace with a single branch has nothing to compare.
    single = make_workspace(db, [north], template_code="ins", name="Single")
    new_item(db, single, north, "Delta")
    assert insights(db, workspace_id=single.id, today=TODAY).branches == []


def test_insights_tenant_isolation(client, seed):
    a, b = seed(), seed()
    created = call(client, "POST", f"/workspaces/{a.ws.id}/items", sub=a.sub,
                   token=token_for(client, a.admin), json=_item_body(a))
    assert created.status_code == 201, created.text

    # Open to every level, including level 1.
    mine = call(client, "GET", f"/workspaces/{a.ws.id}/insights", sub=a.sub,
                token=token_for(client, a.clerk))
    assert mine.status_code == 200, mine.text
    assert mine.json()["stats"]["open_items"] == 1

    theirs = call(client, "GET", f"/workspaces/{b.ws.id}/insights", sub=b.sub,
                  token=token_for(client, b.admin))
    assert theirs.status_code == 200, theirs.text
    assert theirs.json()["stats"]["open_items"] == 0
    assert theirs.json()["overdue"] == []

    # Another organisation's workspace id is not found, not forbidden.
    r = call(client, "GET", f"/workspaces/{a.ws.id}/insights", sub=b.sub,
             token=token_for(client, b.admin))
    assert r.status_code == 404
