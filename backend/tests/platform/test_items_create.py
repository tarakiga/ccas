"""Creating items: references, first steps, owners, targets, cascade of automatic steps."""

from datetime import date, datetime, timezone

import pytest
from sqlalchemy import select

from app.platform.audit.models import AuditEntry
from app.platform.errors import ValidationFailed
from app.platform.items.create import create_item
from app.platform.items.models import Item, StepInstance
from app.platform.templates import registry
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace

SUN_THU = (7, 1, 2, 3, 4)
VALUES = {"summary": "New laptop", "needed_by": "2027-02-01"}


@pytest.fixture()
def org(db):
    return make_org(db, time_zone="Asia/Muscat", working_week=SUN_THU)


@pytest.fixture()
def branch(db, org):
    return make_branch(db, org)


@pytest.fixture()
def ws(db, branch):
    return make_workspace(db, [branch])


def _create(db, ws, branch, now, values=VALUES):
    return create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id, values=dict(values), now=now
    )


def _instances(db, item) -> dict[str, StepInstance]:
    rows = db.execute(
        select(Step.key, StepInstance)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id)
    ).all()
    return {key: inst for key, inst in rows}


def test_reference_numbers_are_sequential_per_workspace(db, org, branch, ws):
    now = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)
    first = _create(db, ws, branch, now)
    second = _create(db, ws, branch, now)
    assert (first.reference, second.reference) == ("REQ-1", "REQ-2")
    other = make_workspace(db, [branch], name="Other")
    assert _create(db, other, branch, now).reference == "REQ-1"
    db.refresh(ws)
    assert ws.next_number == 3


def test_first_steps_open_with_targets(db, org, branch, ws):
    requester = make_person(db, org, "Requester", "Rana", branch=branch)
    # Tuesday 2027-01-05, 12:00 in Muscat.
    now = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)
    item = _create(db, ws, branch, now)
    assert item.status == "open"
    assert item.values == {"summary": "New laptop", "needed_by": "2027-02-01"}
    assert item.key_date == date(2027, 2, 1)
    assert item.deadline is None
    assert item.created_at == now
    inst = _instances(db, item)
    assert set(inst) == {"submitted", "checked", "approved", "closed"}
    sub = inst["submitted"]
    assert sub.status == "open"
    assert sub.opened_at == now
    assert sub.target_date == date(2027, 1, 6)
    assert (sub.owner_person_id, sub.owner_source) == (requester.id, "role_at_branch")
    for key in ("checked", "approved", "closed"):
        assert inst[key].status == "pending"
        assert inst[key].opened_at is None and inst[key].target_date is None
    entry = db.scalar(select(AuditEntry).where(AuditEntry.entity_id == item.id))
    assert (entry.area, entry.entity, entry.action, entry.entity_label, entry.workspace_id) == (
        "Items", "Request", "Created", "REQ-1", ws.id)


def test_item_created_late_evening_uses_local_date(db, org, branch, ws):
    # 20:30 UTC on Wednesday is 00:30 Thursday in Muscat; next working day is Sunday.
    item = _create(db, ws, branch, datetime(2027, 1, 6, 20, 30, tzinfo=timezone.utc))
    assert _instances(db, item)["submitted"].target_date == date(2027, 1, 10)


def test_branch_outside_workspace_refused(db, org, branch, ws):
    stray = make_branch(db, org, "Stray")
    with pytest.raises(ValidationFailed) as exc:
        _create(db, ws, stray, datetime(2027, 1, 5, tzinfo=timezone.utc))
    assert "branch_id" in exc.value.errors


def test_invalid_values_refused_without_using_a_number(db, org, branch, ws):
    now = datetime(2027, 1, 5, tzinfo=timezone.utc)
    with pytest.raises(ValidationFailed) as exc:
        _create(db, ws, branch, now, values={"summary": "x"})
    assert "needed_by" in exc.value.errors
    assert _create(db, ws, branch, now).reference == "REQ-1"


PARALLEL = """
code: parallel
version: 1
name: Parallel
item_label: Jobs
item_one: Job
reference_prefix: JOB
category: internal
departments:
  - key: ops
    name: Ops
    roles:
      - {name: Operator, level: 2}
stages:
  - {key: s1, name: Stage}
steps:
  - {key: left, stage: s1, name: Left, department: ops, owner_role: Operator, target_days: 2, after: []}
  - {key: right, stage: s1, name: Right, department: ops, owner_role: Operator, target_days: 3, after: []}
  - {key: auto, stage: s1, name: Auto, department: ops, owner_role: Operator, target_days: 0, after: [], automatic: true}
  - {key: after_auto, stage: s1, name: After auto, department: ops, owner_role: Operator, target_days: 1, after: [auto]}
  - {key: join, stage: s1, name: Join, department: ops, owner_role: Operator, target_days: 1, after: [left, right]}
on_time:
  mode: working
  clock: previous_step
  goal_percent: 90
  max_key_date_changes: 2
"""


@pytest.fixture()
def parallel_ws(db, branch, monkeypatch):
    tpl = registry.load_text(PARALLEL)
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("parallel", 1): tpl})
    return make_workspace(db, [branch], template_code="parallel", name="Jobs")


def test_parallel_steps_open_together(db, org, branch, parallel_ws):
    now = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)
    item = _create(db, parallel_ws, branch, now, values={})
    assert item.reference == "JOB-1"
    inst = _instances(db, item)
    assert inst["left"].status == "open" and inst["right"].status == "open"
    assert inst["left"].target_date == date(2027, 1, 7)
    assert inst["right"].target_date == date(2027, 1, 10)
    assert inst["join"].status == "pending"


def test_automatic_step_completes_and_next_step_opens(db, org, branch, parallel_ws):
    now = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)
    item = _create(db, parallel_ws, branch, now, values={})
    inst = _instances(db, item)
    auto = inst["auto"]
    assert auto.status == "done"
    assert auto.completed_at == now and auto.completed_by is None
    assert (auto.owner_person_id, auto.owner_source, auto.target_date) == (None, "automatic", None)
    assert inst["after_auto"].status == "open"
    assert inst["after_auto"].owner_source == "unowned"
    assert db.get(Item, item.id).status == "open"


def _inline_ws(db, branch, monkeypatch, code, clock, *, deadline=None, key_date=False):
    deadline_yaml = (
        f"deadline:\n  days_after_key_date: {deadline}\n  cost_per_day: 10\n" if deadline else ""
    )
    field_yaml = (
        "fields:\n  - {key: due, label: Due, type: date, required: true, on_create: true, "
        "key_date: true}\n" if key_date else ""
    )
    key_field_yaml = "  key_date_field: due\n" if key_date else ""
    text = f"""
code: {code}
version: 1
name: Inline
item_label: Jobs
item_one: Job
reference_prefix: INL
category: internal
departments:
  - key: ops
    name: Ops
    roles:
      - {{name: Operator, level: 2}}
{field_yaml}stages:
  - {{key: s1, name: Stage}}
steps:
  - {{key: only, stage: s1, name: Only, department: ops, owner_role: Operator, target_days: 3, after: []}}
on_time:
  mode: working
  clock: {clock}
{key_field_yaml}  goal_percent: 90
  max_key_date_changes: 2
{deadline_yaml}"""
    tpl = registry.load_text(text)
    monkeypatch.setattr(registry, "_cache", {**registry._all(), (code, 1): tpl})
    return make_workspace(db, [branch], template_code=code, name="Inline")


def test_item_created_clock_counts_from_creation_date(db, org, branch, monkeypatch):
    ws = _inline_ws(db, branch, monkeypatch, "inl_created", "item_created")
    # Tuesday 2027-01-05 local; 3 working days (Sun-Thu) -> Sunday 2027-01-10.
    item = _create(db, ws, branch, datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc), values={})
    assert _instances(db, item)["only"].target_date == date(2027, 1, 10)


def test_key_date_clock_counts_from_key_date(db, org, branch, monkeypatch):
    ws = _inline_ws(db, branch, monkeypatch, "inl_key", "key_date", key_date=True)
    # Key date Sunday 2027-02-07; 3 working days later is Wednesday 2027-02-10.
    item = _create(
        db, ws, branch, datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc),
        values={"due": "2027-02-07"},
    )
    assert _instances(db, item)["only"].target_date == date(2027, 2, 10)


def test_deadline_is_key_date_plus_configured_days(db, org, branch, monkeypatch):
    ws = _inline_ws(
        db, branch, monkeypatch, "inl_deadline", "previous_step", deadline=14, key_date=True
    )
    item = _create(
        db, ws, branch, datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc),
        values={"due": "2027-02-07"},
    )
    assert item.deadline == date(2027, 2, 21)


def test_created_entry_records_initial_values(db, org, branch, ws):
    make_person(db, org, "Requester", "Rana", branch=branch)
    item = _create(db, ws, branch, datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc))
    [entry] = db.scalars(
        select(AuditEntry).where(AuditEntry.entity_id == item.id, AuditEntry.action == "Created")
    )
    assert entry.changes == [
        {"field": "Summary", "before": None, "after": "New laptop"},
        {"field": "Needed by", "before": None, "after": "2027-02-01"},
    ]


ALL_AUTOMATIC = """
code: allauto
version: 1
name: All automatic
item_label: Jobs
item_one: Job
reference_prefix: AUT
category: internal
departments:
  - key: ops
    name: Ops
    roles:
      - {name: Operator, level: 2}
stages:
  - {key: s1, name: Stage}
steps:
  - {key: one, stage: s1, name: One, department: ops, owner_role: Operator, target_days: 0, after: [], automatic: true}
  - {key: two, stage: s1, name: Two, department: ops, owner_role: Operator, target_days: 0, automatic: true}
on_time:
  mode: working
  clock: previous_step
  goal_percent: 90
  max_key_date_changes: 2
"""


def test_item_finished_at_creation_gets_a_completed_entry(db, org, branch, monkeypatch):
    tpl = registry.load_text(ALL_AUTOMATIC)
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("allauto", 1): tpl})
    ws = make_workspace(db, [branch], template_code="allauto", name="Auto")
    item = _create(db, ws, branch, datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc), values={})
    assert item.status == "done"
    actions = [
        e.action for e in db.scalars(
            select(AuditEntry).where(AuditEntry.entity_id == item.id).order_by(AuditEntry.at)
        )
    ]
    assert sorted(actions) == ["Completed", "Created"]
    [done] = db.scalars(
        select(AuditEntry).where(AuditEntry.entity_id == item.id, AuditEntry.action == "Completed")
    )
    assert done.changes == [{"field": "Status", "before": "open", "after": "done"}]
