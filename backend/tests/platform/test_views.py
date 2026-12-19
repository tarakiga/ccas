"""Read models: my work, items list, bottlenecks and on-time metrics."""

from datetime import date, datetime, timezone

import pytest
from sqlalchemy import select

from app.platform.errors import ValidationFailed
from app.platform.items.create import create_item
from app.platform.items.models import StepInstance
from app.platform.org.models import Department
from app.platform.templates import registry
from app.platform.views.bottlenecks import bottlenecks
from app.platform.views.items_list import list_items
from app.platform.views.metrics import on_time
from app.platform.views.my_work import my_work
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace

MON = date(2027, 1, 4)
TUE = date(2027, 1, 5)
WED = date(2027, 1, 6)
THU = date(2027, 1, 7)
TODAY = date(2027, 1, 8)  # Friday
LATER = date(2027, 1, 15)

TEMPLATE = """
code: {code}
version: 1
name: Views
item_label: Jobs
item_one: Job
reference_prefix: VW
category: internal
departments:
  - key: ops
    name: Ops
    roles:
      - {{name: Operator, level: 2}}
  - key: office
    name: Office
    roles:
      - {{name: Boss, level: admin}}
fields:
  - {{key: client, label: Client, type: text, required: true, on_create: true}}
  - {{key: due, label: Due, type: date, required: true, on_create: true, key_date: true}}
stages:
  - {{key: s1, name: Stage}}
steps:
  - {{key: ops_a, stage: s1, name: Pack, department: ops, owner_role: Operator, target_days: 2, after: []}}
  - {{key: ops_b, stage: s1, name: Ship, department: ops, owner_role: Operator, target_days: 5, after: []}}
  - {{key: off_a, stage: s1, name: Invoice, department: office, owner_role: Boss, target_days: 3, after: []}}
  - {{key: opt, stage: s1, name: Extra, department: ops, owner_role: Operator, target_days: 1, after: [], optional: true}}
  - {{key: auto, stage: s1, name: Auto, department: ops, owner_role: Operator, target_days: 0, after: [], automatic: true}}
on_time:
  mode: working
  clock: previous_step
  key_date_field: due
  goal_percent: 90
  max_key_date_changes: 2
"""


def at(day: date, hour: int = 8) -> datetime:
    return datetime(day.year, day.month, day.day, hour, 0, tzinfo=timezone.utc)


@pytest.fixture()
def org(db):
    return make_org(db)


@pytest.fixture()
def branch(db, org):
    return make_branch(db, org)


@pytest.fixture()
def ws(db, branch, monkeypatch):
    tpl = registry.load_text(TEMPLATE.format(code="vw"))
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("vw", 1): tpl})
    return make_workspace(db, [branch], template_code="vw", name="Jobs")


@pytest.fixture()
def omar(db, org, branch, ws):
    make_person(db, org, "Boss", "Ada")
    return make_person(db, org, "Operator", "Omar", branch=branch)


def inst(db, item, key) -> StepInstance:
    return db.scalar(
        select(StepInstance)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id, Step.key == key)
    )


@pytest.fixture()
def items(db, branch, ws, omar):
    """Three items; every open step is due LATER and the optional step is skipped."""
    made = []
    for client in ("Acme Ltd", "Beta Co", "Gamma 100%"):
        it = create_item(
            db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
            values={"client": client, "due": "2027-03-01"}, now=at(MON),
        )
        for i in db.scalars(select(StepInstance).where(StepInstance.item_id == it.id)):
            if i.status == "open":
                i.target_date = LATER
        inst(db, it, "opt").status = "skipped"
        made.append(it)
    db.flush()
    return made


def set_inst(db, item, key, **kw):
    i = inst(db, item, key)
    for k, v in kw.items():
        setattr(i, k, v)
    db.flush()
    return i


def test_my_work_orders_by_overdue(db, ws, org, omar, items):
    i1, i2, i3 = items
    set_inst(db, i1, "ops_a", target_date=MON)  # 4 working days overdue
    set_inst(db, i2, "ops_a", target_date=WED)  # 2
    # Waiting since Tuesday: its clock is paused and the waiting cap is not passed: 0.
    set_inst(db, i3, "ops_a", target_date=MON, status="waiting_external", waiting_since=TUE)
    set_inst(db, i1, "ops_b", target_date=TODAY)  # 0
    set_inst(db, i2, "ops_b", status="done", done_on=TUE)  # not work any more
    set_inst(db, i3, "ops_b", target_date=LATER)  # not yet due: 0, never negative
    set_inst(db, i1, "ops_a", escalation_level=2)

    rows = my_work(db, person_id=omar.id, workspace_id=ws.id, today=TODAY)

    got = [(r.item_reference, r.step_name, r.overdue_days, r.waiting) for r in rows]
    assert got[:3] == [
        (i1.reference, "Pack", 4, False),
        (i2.reference, "Pack", 2, False),
        # Ties keep the target date order.
        (i3.reference, "Pack", 0, True),
    ]
    assert {(r.item_reference, r.step_name) for r in rows[3:]} == {
        (i1.reference, "Ship"), (i3.reference, "Ship"),
    }
    assert all(r.overdue_days == 0 for r in rows[3:])
    assert rows[0].level == 2 and rows[0].target_date == MON
    assert rows[0].instance_id == inst(db, i1, "ops_a").id
    assert len(rows) == 5


def test_bottleneck_headline_names_department_with_most_overdue(db, ws, org, omar, items):
    i1, i2, i3 = items
    set_inst(db, i1, "ops_a", target_date=MON)
    set_inst(db, i2, "ops_a", target_date=WED)
    set_inst(db, i3, "ops_b", target_date=TUE)
    set_inst(db, i3, "ops_a", target_date=MON, status="waiting_external")  # not counted
    set_inst(db, i1, "off_a", target_date=THU)

    result = bottlenecks(db, workspace_id=ws.id, today=TODAY)

    ops = db.scalar(select(Department).where(Department.name == "Ops"))
    office = db.scalar(select(Department).where(Department.name == "Office"))
    assert [d["name"] for d in result.by_department] == ["Ops", "Office"]
    top = result.by_department[0]
    assert top == {
        "department_id": ops.id, "name": "Ops", "overdue_steps": 3,
        "longest_queue_step": "Pack", "longest_queue_days_over": 4,
    }
    assert result.by_department[1]["department_id"] == office.id
    assert result.by_department[1]["overdue_steps"] == 1
    assert result.by_department[1]["longest_queue_days_over"] == 1
    assert result.headline == {
        "department_id": ops.id, "name": "Ops", "overdue_steps": 3, "total_overdue": 4,
    }


def test_bottlenecks_none_overdue_has_no_headline(db, ws, omar, items):
    result = bottlenecks(db, workspace_id=ws.id, today=TODAY)
    assert result.by_department == [] and result.headline is None


def test_bottlenecks_branch_filter(db, org, ws, omar, items):
    other = make_branch(db, org, "Other")
    set_inst(db, items[0], "ops_a", target_date=MON)
    assert bottlenecks(db, workspace_id=ws.id, branch_id=other.id, today=TODAY).headline is None
    assert bottlenecks(db, workspace_id=ws.id, branch_id=items[0].branch_id, today=TODAY).headline


def test_on_time_excludes_automatic_and_skipped_steps(db, ws, omar, items):
    i1, i2, i3 = items
    # I1: everything on time.
    set_inst(db, i1, "ops_a", status="done", target_date=TUE, done_on=TUE)
    set_inst(db, i1, "ops_b", status="done", target_date=WED, done_on=TUE)
    set_inst(db, i1, "off_a", status="done", target_date=WED, done_on=WED)
    # I2: Pack one day late.
    set_inst(db, i2, "ops_a", status="done", target_date=TUE, done_on=WED)
    set_inst(db, i2, "ops_b", status="done", target_date=WED, done_on=WED)
    set_inst(db, i2, "off_a", status="done", target_date=WED, done_on=WED)
    # I3: Pack skipped, Ship finished before the window.
    set_inst(db, i3, "ops_a", status="skipped", target_date=TUE, done_on=WED)
    set_inst(db, i3, "ops_b", status="done", target_date=date(2026, 12, 2), done_on=date(2026, 12, 1))
    # Automatic step: done late but never counted.
    for it in items:
        set_inst(db, it, "auto", status="done", target_date=MON, done_on=THU)
    i1.status = "done"
    i2.status = "done"

    result = on_time(db, workspace_id=ws.id, since=date(2027, 1, 1))

    by_step = {r["step_key"]: r for r in result.by_step}
    assert "auto" not in by_step and "opt" not in by_step
    assert by_step["ops_a"] == {
        "step_key": "ops_a", "step_name": "Pack", "completed": 2, "on_time": 1, "percent": 50.0,
    }
    assert (by_step["ops_b"]["completed"], by_step["ops_b"]["on_time"]) == (2, 2)
    assert by_step["ops_b"]["percent"] == 100.0
    assert by_step["off_a"]["percent"] == 100.0
    assert result.by_item == 50.0


def test_on_time_empty_is_none(db, ws, omar, items):
    result = on_time(db, workspace_id=ws.id, since=date(2027, 1, 1))
    assert result.by_step == [] and result.by_item is None


def test_items_search_matches_reference_and_values(db, ws, omar, items):
    i1, i2, i3 = items
    assert [r.id for r in list_items(db, workspace_id=ws.id, q="acme").items] == [i1.id]
    assert [r.id for r in list_items(db, workspace_id=ws.id, q="BETA").items] == [i2.id]
    assert [r.id for r in list_items(db, workspace_id=ws.id, q=i3.reference.lower()).items] == [i3.id]
    # Wildcard characters are literal.
    assert [r.id for r in list_items(db, workspace_id=ws.id, q="100%").items] == [i3.id]
    assert list_items(db, workspace_id=ws.id, q="%").total == 1
    # Keys are not searched, only values.
    assert list_items(db, workspace_id=ws.id, q="client").total == 0


def test_items_list_filters_sort_and_paging(db, org, ws, omar, items):
    i1, i2, i3 = items
    set_inst(db, i2, "ops_a", escalation_level=3, target_date=MON)
    set_inst(db, i3, "ops_a", escalation_level=1, target_date=MON)
    set_inst(db, i1, "ops_a", escalation_level=1, target_date=TUE)
    i3.status = "cancelled"
    db.flush()

    page = list_items(db, workspace_id=ws.id)
    assert page.total == 3 and (page.page, page.page_size) == (1, 25)
    # Highest level first, then earliest target date; a cancelled item has no current steps.
    assert [r.id for r in page.items] == [i2.id, i1.id, i3.id]
    assert (page.items[2].current_steps, page.items[2].worst_level) == ([], 0)
    top = page.items[0]
    assert top.worst_level == 3
    assert sorted(top.current_steps) == ["Invoice", "Pack", "Ship"]
    assert top.status == "open" and top.branch_id == i2.branch_id and top.reference == i2.reference

    assert [r.id for r in list_items(db, workspace_id=ws.id, status="cancelled").items] == [i3.id]
    assert list_items(db, workspace_id=ws.id, branch_id=make_branch(db, org, "Z").id).total == 0
    ops = db.scalar(select(Department).where(Department.name == "Ops"))
    assert list_items(db, workspace_id=ws.id, department_id=ops.id).total == 2  # not i3
    set_inst(db, i1, "ops_a", status="done")
    set_inst(db, i1, "ops_b", status="done")
    assert i1.id not in [r.id for r in list_items(db, workspace_id=ws.id, department_id=ops.id).items]

    refs = sorted([i1.reference, i2.reference, i3.reference])
    by_ref = list_items(db, workspace_id=ws.id, sort="reference", page=2, page_size=2)
    assert [r.reference for r in by_ref.items] == refs[2:] and by_ref.total == 3
    newest = list_items(db, workspace_id=ws.id, sort="created")
    assert newest.total == 3
    assert list_items(db, workspace_id=ws.id, page_size=1000).page_size == 100


def test_items_list_unknown_sort(db, ws, omar, items):
    with pytest.raises(ValidationFailed) as e:
        list_items(db, workspace_id=ws.id, sort="bogus")
    assert "sort" in e.value.errors
