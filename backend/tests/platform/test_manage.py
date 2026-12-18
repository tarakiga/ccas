"""Reassign, reopen, send back, waiting on an external party and key-date changes."""

from datetime import date, datetime, timezone

import pytest
from sqlalchemy import select

from app.platform.audit.models import AuditEntry
from app.platform.errors import Conflict, Forbidden, ValidationFailed
from app.platform.items.complete import complete_step
from app.platform.items.create import create_item
from app.platform.audit.service import Actor
from app.platform.escalation.digest import digest_for
from app.platform.escalation.evaluate import evaluate
from app.platform.items.manage import (
    cancel_item,
    change_key_date,
    reassign_step,
    reopen_step,
    send_back,
    set_waiting,
)
from app.platform.items.models import Item, StepInstance
from app.platform.org.models import Department, OptionList, OptionValue, Person
from app.platform.templates import registry
from app.platform.views.bottlenecks import bottlenecks
from app.platform.views.items_list import list_items
from app.platform.views.my_work import my_work
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace

# Tuesday 2027-01-05, 08:00 UTC; the test organisation works Monday to Friday in UTC.
NOW = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)
TODAY = date(2027, 1, 5)
LATER = datetime(2027, 1, 6, 9, 0, tzinfo=timezone.utc)

TEMPLATE = """
code: {code}
version: 1
name: Manage
item_label: Jobs
item_one: Job
reference_prefix: MNG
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
option_lists:
  - {{name: Waiting on, key: waiting_on, values: [Supplier, Bank]}}
fields:
  - {{key: due, label: Due, type: date, required: true, on_create: true, key_date: true}}
stages:
  - {{key: s1, name: Stage}}
steps:
  - {{key: a, stage: s1, name: A, department: ops, owner_role: Operator, alternate_role: Supervisor, target_days: 1, after: []}}
  - {{key: b, stage: s1, name: B, department: ops, owner_role: Operator, target_days: 1}}
  - {{key: c, stage: s1, name: C, department: ops, owner_role: Operator, target_days: 1}}
  - {{key: d, stage: s1, name: D, department: ops, owner_role: Operator, target_days: 1, after: [a]}}
on_time:
  mode: working
  clock: {clock}
  key_date_field: due
  goal_percent: 90
  max_key_date_changes: 2
deadline:
  days_after_key_date: 7
  cost_per_day: 10
"""


def _workspace(db, branch, monkeypatch, code, clock):
    tpl = registry.load_text(TEMPLATE.format(code=code, clock=clock))
    monkeypatch.setattr(registry, "_cache", {**registry._all(), (code, 1): tpl})
    return make_workspace(db, [branch], template_code=code, name="Jobs")


@pytest.fixture()
def org(db):
    return make_org(db)


@pytest.fixture()
def branch(db, org):
    return make_branch(db, org)


@pytest.fixture()
def ws(db, branch, monkeypatch):
    return _workspace(db, branch, monkeypatch, "mng", "previous_step")


@pytest.fixture()
def people(db, org, branch, ws):
    class P:
        pass

    p = P()
    p.omar = make_person(db, org, "Operator", "Omar", branch=branch)
    p.olga = make_person(db, org, "Operator", "Olga", branch=branch)
    p.head = make_person(db, org, "Supervisor", "Hana", branch=branch)
    p.boss = make_person(db, org, "Boss", "Ada")
    ops = db.scalar(select(Department).where(Department.name == "Ops"))
    ops.head_person_id = p.head.id
    db.flush()
    return p


@pytest.fixture()
def item(db, branch, ws, people):
    return create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
        values={"due": "2027-02-01"}, now=NOW,
    )


def _inst(db, item, key) -> StepInstance:
    return db.scalar(
        select(StepInstance)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id, Step.key == key)
    )


def _done(db, person, item, key, now=NOW, **kw):
    inst = _inst(db, item, key)
    complete_step(
        db, actor_person=person, instance_id=inst.id, lock_version=inst.lock_version,
        values={}, now=now, **kw,
    )
    db.refresh(inst)
    return inst


def _party(db, label="Supplier") -> dict:
    """Arguments for starting to wait: a party from the waiting_on list, expected in a week."""
    value = db.scalar(
        select(OptionValue).join(OptionList, OptionList.id == OptionValue.list_id)
        .where(OptionList.key == "waiting_on", OptionValue.label == label)
    )
    return {"party_value_id": value.id, "expected_on": date(2027, 1, 12)}


def _audit(db, item, action):
    return list(db.scalars(
        select(AuditEntry).where(AuditEntry.entity_id == item.id, AuditEntry.action == action)
    ))


def _statuses(db, item):
    return {k: _inst(db, item, k).status for k in "abcd"}


# --- reassign ---------------------------------------------------------------------------------


def test_reassign_requires_head_or_admin(db, item, people):
    a = _inst(db, item, "a")
    assert a.owner_person_id in (people.omar.id, people.olga.id)
    with pytest.raises(Forbidden):
        reassign_step(
            db, actor_person=people.omar, instance_id=a.id, to_person_id=people.olga.id,
            reason="busy", now=NOW,
        )
    reassign_step(
        db, actor_person=people.head, instance_id=a.id, to_person_id=people.olga.id,
        reason="Omar is busy", now=NOW,
    )
    db.refresh(a)
    assert a.owner_person_id == people.olga.id
    assert a.lock_version == 1
    [entry] = _audit(db, item, "Step reassigned")
    assert (entry.area, entry.entity_label, entry.reason) == ("Items", "MNG-1: A", "Omar is busy")
    assert entry.actor_person_id == people.head.id
    assert entry.changes[0]["after"] == "Olga"
    reassign_step(
        db, actor_person=people.boss, instance_id=a.id, to_person_id=people.omar.id,
        reason="back", now=NOW,
    )
    db.refresh(a)
    assert a.owner_person_id == people.omar.id


def test_reassign_target_must_be_active_and_eligible(db, org, item, people):
    _done(db, people.omar, item, "a")
    a = _inst(db, item, "d")
    gone = make_person(db, org, "Operator", "Gone", status="deactivated")
    for bad in (gone.id, people.boss.id):
        with pytest.raises(ValidationFailed) as exc:
            reassign_step(
                db, actor_person=people.head, instance_id=a.id, to_person_id=bad,
                reason="x", now=NOW,
            )
        assert "to_person_id" in exc.value.errors
    reassign_step(
        db, actor_person=people.boss, instance_id=a.id, to_person_id=people.head.id,
        reason="head takes it", now=NOW,
    )
    db.refresh(a)
    assert (a.owner_person_id, a.owner_source) == (people.head.id, "department_head")


def test_reassign_only_active_steps(db, item, people):
    c = _inst(db, item, "c")
    assert c.status == "pending"
    with pytest.raises(Conflict):
        reassign_step(
            db, actor_person=people.head, instance_id=c.id, to_person_id=people.olga.id,
            reason="x", now=NOW,
        )


# --- reopen and send back ---------------------------------------------------------------------


def test_reopen_returns_uncompleted_successors_to_pending(db, item, people):
    a = _done(db, people.omar, item, "a")
    owner_of_b = _inst(db, item, "b").owner_person_id
    _done(db, people.omar, item, "b")
    assert _statuses(db, item) == {"a": "done", "b": "done", "c": "open", "d": "open"}
    with pytest.raises(Forbidden):
        reopen_step(db, actor_person=people.omar, instance_id=a.id, reason="oops", now=LATER)
    with pytest.raises(ValidationFailed):
        reopen_step(db, actor_person=people.head, instance_id=a.id, reason=" ", now=LATER)
    reopen_step(db, actor_person=people.head, instance_id=a.id, reason="Wrong figures", now=LATER)
    db.refresh(a)
    assert _statuses(db, item) == {"a": "open", "b": "done", "c": "pending", "d": "pending"}
    assert (a.completed_at, a.completed_by, a.done_on, a.backdated) == (None, None, None, False)
    assert a.opened_at == LATER
    assert a.owner_person_id is not None and a.target_date == date(2027, 1, 7)
    assert a.lock_version == 2
    for key in "cd":
        inst = _inst(db, item, key)
        assert (inst.owner_person_id, inst.target_date, inst.owner_source) == (
            None, None, "unowned")
    assert _inst(db, item, "b").owner_person_id == owner_of_b
    [entry] = _audit(db, item, "Step reopened")
    assert (entry.entity_label, entry.reason) == ("MNG-1: A", "Wrong figures")


def test_reopen_only_finished_steps_and_reopens_a_done_item(db, item, people):
    with pytest.raises(Conflict):
        reopen_step(
            db, actor_person=people.head, instance_id=_inst(db, item, "a").id,
            reason="x", now=LATER,
        )
    for key in "abcd":
        _done(db, people.omar, item, key)
    assert db.get(Item, item.id).status == "done"
    reopen_step(
        db, actor_person=people.boss, instance_id=_inst(db, item, "c").id,
        reason="Redo", now=LATER,
    )
    assert db.get(Item, item.id).status == "open"
    assert _statuses(db, item)["c"] == "open"


def test_send_back_reopens_earlier_step_and_current_goes_pending(db, item, people):
    _done(db, people.omar, item, "a")
    _done(db, people.omar, item, "b")
    c = _inst(db, item, "c")
    assert c.status == "open"
    with pytest.raises(ValidationFailed) as exc:
        send_back(
            db, actor_person=people.head, instance_id=c.id, to_step_key="d",
            reason="x", now=LATER,
        )
    assert "to_step_key" in exc.value.errors
    with pytest.raises(ValidationFailed):
        send_back(
            db, actor_person=people.head, instance_id=c.id, to_step_key="nope",
            reason="x", now=LATER,
        )
    with pytest.raises(Forbidden):
        send_back(
            db, actor_person=people.omar, instance_id=c.id, to_step_key="b",
            reason="x", now=LATER,
        )
    send_back(
        db, actor_person=people.head, instance_id=c.id, to_step_key="a",
        reason="Start again", now=LATER,
    )
    assert _statuses(db, item) == {"a": "open", "b": "done", "c": "pending", "d": "pending"}
    db.refresh(c)
    assert c.owner_person_id is None and c.target_date is None
    [entry] = _audit(db, item, "Sent back")
    assert (entry.entity_label, entry.reason) == ("MNG-1: C", "Start again")
    assert entry.changes[0]["after"] == "A"


# --- waiting on an external party -------------------------------------------------------------


def test_waiting_external_is_audited_and_reversible(db, item, people):
    a = _inst(db, item, "a")
    owner = db.get(type(people.omar), a.owner_person_id)
    other = people.olga if owner.id == people.omar.id else people.omar
    with pytest.raises(Forbidden):
        set_waiting(
            db, actor_person=other, instance_id=a.id, waiting=True, note="supplier", now=NOW,
            **_party(db),
        )
    set_waiting(
        db, actor_person=owner, instance_id=a.id, waiting=True, note="Waiting for supplier",
        now=NOW, **_party(db),
    )
    db.refresh(a)
    assert a.status == "waiting_external" and a.lock_version == 1
    with pytest.raises(Conflict):
        set_waiting(
            db, actor_person=owner, instance_id=a.id, waiting=True, note="", now=NOW,
            **_party(db),
        )
    set_waiting(db, actor_person=people.head, instance_id=a.id, waiting=False, note="Reply in", now=NOW)
    db.refresh(a)
    assert a.status == "open" and a.lock_version == 2
    with pytest.raises(Conflict):
        set_waiting(db, actor_person=owner, instance_id=a.id, waiting=False, note="", now=NOW)
    [on] = _audit(db, item, "Waiting on external party")
    [off] = _audit(db, item, "No longer waiting")
    assert (on.reason, off.reason) == ("Waiting for supplier", "Reply in")
    assert on.changes == [
        {"field": "Status", "before": "open", "after": "waiting_external"},
        {"field": "Waiting on", "before": None, "after": "Supplier"},
        {"field": "Expected on", "before": None, "after": "2027-01-12"},
    ]
    assert {"field": "Waiting on", "before": "Supplier", "after": None} in off.changes
    assert (a.waiting_party_value_id, a.waiting_expected_on) == (None, None)


# --- key dates --------------------------------------------------------------------------------


def test_key_date_change_beyond_limit_needs_admin_and_reason(db, item, people):
    assert item.key_date == date(2027, 2, 1) and item.deadline == date(2027, 2, 8)
    with pytest.raises(Forbidden):
        change_key_date(
            db, actor_person=people.omar, item_id=item.id, new_date=date(2027, 2, 2),
            reason="x", now=NOW,
        )
    with pytest.raises(ValidationFailed) as exc:
        change_key_date(
            db, actor_person=people.head, item_id=item.id, new_date=date(2027, 2, 2),
            reason="  ", now=NOW,
        )
    assert "reason" in exc.value.errors
    change_key_date(
        db, actor_person=people.head, item_id=item.id, new_date=date(2027, 2, 2),
        reason="Customer asked", now=NOW,
    )
    change_key_date(
        db, actor_person=people.head, item_id=item.id, new_date=date(2027, 2, 3),
        reason="Again", now=NOW,
    )
    db.refresh(item)
    assert (item.key_date, item.key_date_changes) == (date(2027, 2, 3), 2)
    assert item.values["due"] == "2027-02-03"
    assert item.deadline == date(2027, 2, 10)
    with pytest.raises(Forbidden):
        change_key_date(
            db, actor_person=people.head, item_id=item.id, new_date=date(2027, 2, 4),
            reason="third time", now=NOW,
        )
    change_key_date(
        db, actor_person=people.boss, item_id=item.id, new_date=date(2027, 2, 4),
        reason="Approved exception", now=NOW,
    )
    db.refresh(item)
    assert item.key_date_changes == 3
    entries = _audit(db, item, "Key date changed")
    assert len(entries) == 3
    assert any(
        e.reason == "Approved exception"
        and {"field": "Due", "before": "2027-02-03", "after": "2027-02-04"} in e.changes
        for e in entries
    )


def test_key_date_change_recalculates_targets_when_clock_is_key_date(
    db, org, branch, monkeypatch, people
):
    ws = _workspace(db, branch, monkeypatch, "mngk", "key_date")
    item = create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
        values={"due": "2027-02-01"}, now=NOW,
    )
    a = _inst(db, item, "a")
    assert a.target_date == date(2027, 2, 2)
    lock = a.lock_version
    change_key_date(
        db, actor_person=people.head, item_id=item.id, new_date=date(2027, 2, 8),
        reason="Moved", now=NOW,
    )
    db.refresh(a)
    assert a.target_date == date(2027, 2, 9) and a.lock_version == lock + 1


def test_key_date_requires_a_key_date_field_and_a_valid_item(db, item, people):
    from app.platform.errors import NotFound

    import uuid

    with pytest.raises(NotFound):
        change_key_date(
            db, actor_person=people.boss, item_id=uuid.uuid4(), new_date=TODAY,
            reason="x", now=NOW,
        )


def test_reassign_recomputes_owner_source(db, item, people):
    _done(db, people.omar, item, "a")
    a = _inst(db, item, "d")
    reassign_step(
        db, actor_person=people.boss, instance_id=a.id, to_person_id=people.head.id,
        reason="head", now=NOW,
    )
    db.refresh(a)
    assert a.owner_source == "department_head"
    reassign_step(
        db, actor_person=people.boss, instance_id=a.id, to_person_id=people.olga.id,
        reason="back to role", now=NOW,
    )
    db.refresh(a)
    assert a.owner_source == "role_at_branch"
    a.owner_person_id, a.owner_source = None, "unowned"
    db.flush()
    reassign_step(
        db, actor_person=people.boss, instance_id=a.id, to_person_id=people.omar.id,
        reason="fill", now=NOW,
    )
    db.refresh(a)
    assert a.owner_source == "role_at_branch"


def test_reassign_to_alternate_role_holder_is_alternate(db, item, people):
    a = _inst(db, item, "a")
    reassign_step(
        db, actor_person=people.boss, instance_id=a.id, to_person_id=people.head.id,
        reason="sup", now=NOW,
    )
    db.refresh(a)
    assert a.owner_source == "alternate"


def test_reassign_bad_id_is_a_validation_error(db, item, people):
    with pytest.raises(ValidationFailed) as exc:
        reassign_step(
            db, actor_person=people.boss, instance_id=_inst(db, item, "a").id,
            to_person_id="nope", reason="x", now=NOW,
        )
    assert "to_person_id" in exc.value.errors


# --- waiting pauses the clock -----------------------------------------------------------------


def test_waiting_pauses_the_clock(db, item, people):
    a = _inst(db, item, "a")
    assert a.target_date == date(2027, 1, 6)
    owner = db.get(Person, a.owner_person_id)
    set_waiting(
        db, actor_person=owner, instance_id=a.id, waiting=True, note="Supplier", now=NOW,
        **_party(db),
    )
    db.refresh(a)
    assert a.waiting_since == TODAY
    a.escalation_level = 2  # raised before it started waiting
    db.flush()
    # Ten working days later (Tuesday 2027-01-19).
    resume = datetime(2027, 1, 19, 8, 0, tzinfo=timezone.utc)
    set_waiting(
        db, actor_person=owner, instance_id=a.id, waiting=False, note=None, now=resume
    )
    db.refresh(a)
    assert a.status == "open"
    assert a.target_date == date(2027, 1, 20)  # moved by 10 working days
    assert a.waiting_since is None and a.escalation_level == 0
    [off] = _audit(db, item, "No longer waiting")
    assert {"field": "Target date", "before": "2027-01-06", "after": "2027-01-20"} in off.changes


def test_resuming_the_same_day_keeps_the_target(db, item, people):
    a = _inst(db, item, "a")
    owner = db.get(Person, a.owner_person_id)
    set_waiting(
        db, actor_person=owner, instance_id=a.id, waiting=True, note=None, now=NOW,
        **_party(db),
    )
    set_waiting(db, actor_person=owner, instance_id=a.id, waiting=False, note=None, now=NOW)
    db.refresh(a)
    assert (a.target_date, a.waiting_since) == (date(2027, 1, 6), None)


# --- key date change resets escalation ----------------------------------------------------------


def test_key_date_moved_later_resets_escalation(db, org, branch, monkeypatch, people):
    ws = _workspace(db, branch, monkeypatch, "mngr", "key_date")
    item = create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
        values={"due": "2027-02-01"}, now=NOW,
    )
    a = _inst(db, item, "a")
    a.target_date = date(2026, 12, 29)  # five working days before TODAY
    db.flush()
    evaluate(db, organisation_id=org.id, now=NOW)
    db.refresh(a)
    assert a.escalation_level >= 3
    assert digest_for(db, person_id=people.head.id, now=NOW).escalated_to_me
    change_key_date(
        db, actor_person=people.head, item_id=item.id, new_date=date(2027, 2, 8),
        reason="Moved", now=NOW,
    )
    db.refresh(a)
    assert a.target_date == date(2027, 2, 9) and a.escalation_level == 0
    assert digest_for(db, person_id=people.head.id, now=NOW).escalated_to_me == []


# --- cancelling an item -----------------------------------------------------------------------


def _as_actor(person) -> Actor:
    return Actor(person_id=person.id, label=person.full_name)


def _cancel(db, person, item, reason="Customer withdrew"):
    return cancel_item(
        db, actor=_as_actor(person), actor_person=person, item_id=item.id, reason=reason,
        now=NOW,
    )


def test_cancel_item_is_admin_only_needs_a_reason_and_is_audited(db, item, people):
    with pytest.raises(Forbidden):
        _cancel(db, people.head, item)
    with pytest.raises(ValidationFailed) as exc:
        _cancel(db, people.boss, item, reason="  ")
    assert "reason" in exc.value.errors
    before = _statuses(db, item)
    _cancel(db, people.boss, item)
    db.refresh(item)
    assert item.status == "cancelled"
    assert _statuses(db, item) == before  # step instances are left as they are
    [entry] = _audit(db, item, "Cancelled")
    assert (entry.area, entry.reason, entry.actor_label) == ("Items", "Customer withdrew", "Ada")
    assert {"field": "Status", "before": "open", "after": "cancelled"} in entry.changes
    with pytest.raises(Conflict):
        _cancel(db, people.boss, item)


def test_cancel_only_from_open(db, item, people):
    for key in "abcd":
        _done(db, people.omar, item, key)
    assert db.get(Item, item.id).status == "done"
    with pytest.raises(Conflict):
        _cancel(db, people.boss, item)


def test_cancelled_item_leaves_escalation_views_digest_and_my_work(db, org, ws, item, people):
    a = _inst(db, item, "a")
    owner_id = a.owner_person_id
    a.target_date = date(2026, 12, 29)
    a.escalation_level = 2
    db.flush()
    ops = db.scalar(select(Department).where(Department.name == "Ops"))
    _cancel(db, people.boss, item)
    assert evaluate(db, organisation_id=org.id, now=NOW) == []
    assert digest_for(db, person_id=owner_id, now=NOW).empty
    assert my_work(db, person_id=owner_id, workspace_id=ws.id, today=TODAY) == []
    [row] = list_items(db, workspace_id=ws.id).items
    assert (row.status, row.current_steps, row.worst_level) == ("cancelled", [], 0)
    assert list_items(db, workspace_id=ws.id, department_id=ops.id).total == 0
    assert bottlenecks(db, workspace_id=ws.id, today=TODAY).by_department == []


def test_step_actions_on_a_cancelled_item_are_conflicts(db, item, people):
    a = _done(db, people.omar, item, "a")
    b = _inst(db, item, "b")
    assert b.status == "open"
    _cancel(db, people.boss, item)
    boss = people.boss
    with pytest.raises(Conflict):
        complete_step(
            db, actor_person=boss, instance_id=b.id, lock_version=b.lock_version, values={},
            on_behalf_reason="x", now=NOW,
        )
    with pytest.raises(Conflict):
        reassign_step(
            db, actor_person=boss, instance_id=b.id, to_person_id=people.olga.id,
            reason="x", now=NOW,
        )
    with pytest.raises(Conflict):
        set_waiting(db, actor_person=boss, instance_id=b.id, waiting=True, note=None, now=NOW)
    with pytest.raises(Conflict):
        send_back(
            db, actor_person=boss, instance_id=b.id, to_step_key="a", reason="x", now=NOW
        )
    with pytest.raises(Conflict):
        reopen_step(db, actor_person=boss, instance_id=a.id, reason="x", now=NOW)
    with pytest.raises(Conflict):
        change_key_date(
            db, actor_person=boss, item_id=item.id, new_date=date(2027, 2, 2), reason="x",
            now=NOW,
        )
    assert db.get(Item, item.id).status == "cancelled"


def test_key_date_of_a_done_item_cannot_change(db, item, people):
    for key in "abcd":
        _done(db, people.omar, item, key)
    with pytest.raises(Conflict):
        change_key_date(
            db, actor_person=people.boss, item_id=item.id, new_date=date(2027, 2, 2),
            reason="x", now=NOW,
        )


def test_key_date_moved_earlier_leaves_raising_to_the_tick(db, org, branch, monkeypatch, people):
    ws = _workspace(db, branch, monkeypatch, "mnge", "key_date")
    item = create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
        values={"due": "2027-02-01"}, now=NOW,
    )
    a = _inst(db, item, "a")
    assert a.escalation_level == 0
    # Key date 2026-12-28: target 2026-12-29, three working days overdue on TODAY.
    change_key_date(
        db, actor_person=people.head, item_id=item.id, new_date=date(2026, 12, 28),
        reason="Earlier", now=NOW,
    )
    db.refresh(a)
    assert a.target_date == date(2026, 12, 29)
    assert a.escalation_level == 0  # only the tick raises levels (and alerts)
    alerts = evaluate(db, organisation_id=org.id, now=NOW)
    db.refresh(a)
    assert a.escalation_level >= 3
    assert {al.instance_id for al in alerts} == {a.id}
