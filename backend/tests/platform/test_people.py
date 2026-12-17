"""Deactivation, away periods and role changes."""

import uuid
from datetime import date, datetime, timezone

import pytest
from sqlalchemy import select

from app.platform.audit.models import AuditEntry
from app.platform.errors import Conflict, NotFound, ValidationFailed
from app.platform.items.create import create_item
from app.platform.items.models import StepInstance
from app.platform.org.models import Branch, Department, Person, Role
from app.platform.org.people import (
    change_role,
    deactivate_person,
    set_away,
    sweep_inactive_owners,
)
from app.platform.templates import registry
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace

NOW = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)

TEMPLATE = """
code: ppl
version: 1
name: People
item_label: Jobs
item_one: Job
reference_prefix: PPL
category: internal
departments:
  - key: ops
    name: Ops
    roles:
      - {name: Operator, level: 2}
      - {name: Supervisor, level: 3}
      - {name: Trainee, level: 1}
stages:
  - {key: s1, name: Stage}
steps:
  - {key: a, stage: s1, name: A, department: ops, owner_role: Operator, alternate_role: Supervisor, target_days: 1, after: []}
  - {key: b, stage: s1, name: B, department: ops, owner_role: Operator, target_days: 1, after: []}
on_time:
  mode: working
  clock: previous_step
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
    tpl = registry.load_text(TEMPLATE)
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("ppl", 1): tpl})
    return make_workspace(db, [branch], template_code="ppl", name="Jobs")


def _mk_item(db, ws, branch):
    return create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id, values={}, now=NOW
    )


def _inst(db, item, key) -> StepInstance:
    return db.scalar(
        select(StepInstance)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id, Step.key == key)
    )


def _audit(db, action):
    return list(db.scalars(select(AuditEntry).where(AuditEntry.action == action)))


def test_deactivated_owner_steps_go_to_successor(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    item = _mk_item(db, ws, branch)
    assert _inst(db, item, "a").owner_person_id == omar.id
    olga = make_person(db, org, "Operator", "Olga", branch=branch)
    deactivate_person(
        db, actor=ACTOR, person_id=omar.id, successor_person_id=olga.id, now=NOW
    )
    assert db.get(Person, omar.id).status == "deactivated"
    assert db.get(Person, omar.id).successor_person_id == olga.id
    for key in "ab":
        inst = _inst(db, item, key)
        assert (inst.owner_person_id, inst.owner_source) == (olga.id, "role_at_branch")
        assert inst.lock_version == 1
    moved = _audit(db, "Step reassigned")
    assert len(moved) == 2 and all(e.reason == "Owner deactivated" for e in moved)
    assert all(e.area == "People" for e in moved)
    [entry] = _audit(db, "Deactivated")
    assert (entry.area, entry.entity, entry.entity_label) == ("People", "Person", "Omar")


def test_ineligible_successor_is_ignored_and_chain_is_used(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    trainee = make_person(db, org, "Trainee", "Tim", branch=branch)
    sup = make_person(db, org, "Supervisor", "Sue", branch=branch)
    item = _mk_item(db, ws, branch)
    deactivate_person(
        db, actor=ACTOR, person_id=omar.id, successor_person_id=trainee.id, now=NOW
    )
    a = _inst(db, item, "a")
    assert (a.owner_person_id, a.owner_source) == (sup.id, "alternate")
    # B has no alternate and no head: nobody left.
    b = _inst(db, item, "b")
    assert (b.owner_person_id, b.owner_source) == (None, "unowned")


def test_deactivated_owner_without_successor_falls_down_chain(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    item = _mk_item(db, ws, branch)
    sup = make_person(db, org, "Supervisor", "Sue", branch=branch)
    head = make_person(db, org, "Trainee", "Hal", branch=branch)
    ops = db.scalar(select(Department).where(Department.name == "Ops"))
    ops.head_person_id = head.id
    db.flush()
    deactivate_person(db, actor=ACTOR, person_id=omar.id, successor_person_id=None, now=NOW)
    a, b = _inst(db, item, "a"), _inst(db, item, "b")
    # A: alternate role holder; B: no alternate role, so the department head.
    assert (a.owner_person_id, a.owner_source) == (sup.id, "alternate")
    assert (b.owner_person_id, b.owner_source) == (head.id, "department_head")
    # With the head deactivated too, B has nobody.
    deactivate_person(db, actor=ACTOR, person_id=head.id, successor_person_id=None, now=NOW)
    b = _inst(db, item, "b")
    assert (b.owner_person_id, b.owner_source) == (None, "unowned")
    db.refresh(ops)
    assert ops.head_person_id is None
    [cleared] = _audit(db, "Department head cleared")
    assert (cleared.area, cleared.entity_label) == ("People", "Ops")


def test_deactivate_unknown_and_self_successor(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    with pytest.raises(NotFound):
        deactivate_person(
            db, actor=ACTOR, person_id=uuid.uuid4(), successor_person_id=None, now=NOW
        )
    with pytest.raises(ValidationFailed) as exc:
        deactivate_person(
            db, actor=ACTOR, person_id=omar.id, successor_person_id=omar.id, now=NOW
        )
    assert "successor_person_id" in exc.value.errors


def test_set_away_validates_and_audits(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    olga = make_person(db, org, "Operator", "Olga", branch=branch)
    gone = make_person(db, org, "Operator", "Gone", branch=branch, status="deactivated")
    with pytest.raises(ValidationFailed) as exc:
        set_away(
            db, actor=ACTOR, person_id=omar.id, from_=date(2027, 2, 2), until=date(2027, 2, 1),
            stand_in_person_id=olga.id,
        )
    assert "until" in exc.value.errors
    for bad in (omar.id, gone.id):
        with pytest.raises(ValidationFailed) as exc:
            set_away(
                db, actor=ACTOR, person_id=omar.id, from_=date(2027, 2, 1),
                until=date(2027, 2, 2), stand_in_person_id=bad,
            )
        assert "stand_in_person_id" in exc.value.errors
    set_away(
        db, actor=ACTOR, person_id=omar.id, from_=date(2027, 2, 1), until=date(2027, 2, 2),
        stand_in_person_id=olga.id,
    )
    omar = db.get(Person, omar.id)
    assert (omar.away_from, omar.away_until, omar.stand_in_person_id) == (
        date(2027, 2, 1), date(2027, 2, 2), olga.id)
    [entry] = _audit(db, "Away set")
    assert entry.area == "People" and entry.entity_label == "Omar"


def test_change_role_re_resolves_open_steps(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    olga = make_person(db, org, "Operator", "Olga", branch=branch)
    item = _mk_item(db, ws, branch)
    owners = {k: _inst(db, item, k).owner_person_id for k in "ab"}
    assert set(owners.values()) <= {omar.id, olga.id}
    trainee = db.scalar(select(Role).where(Role.name == "Trainee"))
    mine = [k for k, v in owners.items() if v == omar.id]
    assert mine
    change_role(
        db, actor=ACTOR, person_id=omar.id, role_id=trainee.id, branch_id=branch.id, now=NOW
    )
    assert db.get(Person, omar.id).role_id == trainee.id
    for k in mine:
        inst = _inst(db, item, k)
        assert inst.owner_person_id == olga.id
    [entry] = _audit(db, "Role changed")
    assert entry.area == "People"
    assert {c["field"] for c in entry.changes} == {"Role"}
    assert all(e.reason == "Role changed" for e in _audit(db, "Step reassigned"))


def test_change_role_keeps_steps_when_still_eligible_and_validates(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    item = _mk_item(db, ws, branch)
    sup = db.scalar(select(Role).where(Role.name == "Supervisor"))
    change_role(
        db, actor=ACTOR, person_id=omar.id, role_id=sup.id, branch_id=None, now=NOW
    )
    # Supervisor is only the alternate for A, so A stays and B (Operator only) is re-resolved.
    assert _inst(db, item, "a").owner_person_id == omar.id
    assert _inst(db, item, "b").owner_person_id is None
    with pytest.raises(ValidationFailed) as exc:
        change_role(
            db, actor=ACTOR, person_id=omar.id, role_id=uuid.uuid4(), branch_id=None, now=NOW
        )
    assert "role_id" in exc.value.errors
    archived = Branch(organisation_id=org.id, name="Old", kind="office", archived_at=NOW)
    db.add(archived)
    db.flush()
    for bad in (uuid.uuid4(), archived.id):
        with pytest.raises(ValidationFailed) as exc:
            change_role(
                db, actor=ACTOR, person_id=omar.id, role_id=sup.id, branch_id=bad, now=NOW
            )
        assert "branch_id" in exc.value.errors


def test_change_role_bad_ids_and_noop_and_source_refresh(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    item = _mk_item(db, ws, branch)
    with pytest.raises(ValidationFailed) as exc:
        change_role(db, actor=ACTOR, person_id=omar.id, role_id="x", branch_id=None, now=NOW)
    assert "role_id" in exc.value.errors
    op = db.scalar(select(Role).where(Role.name == "Operator"))
    # Branch -> all branches: still eligible, source updated; role unchanged.
    change_role(db, actor=ACTOR, person_id=omar.id, role_id=op.id, branch_id=None, now=NOW)
    assert _inst(db, item, "a").owner_source == "role_all_branches"
    assert len(_audit(db, "Role changed")) == 1
    change_role(db, actor=ACTOR, person_id=omar.id, role_id=op.id, branch_id=None, now=NOW)
    assert len(_audit(db, "Role changed")) == 1


# --- sweeping steps left with an owner who is no longer active ----------------------------------


def test_sweep_reassigns_steps_of_owners_no_longer_active(db, org, branch, ws):
    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    item = _mk_item(db, ws, branch)
    olga = make_person(db, org, "Operator", "Olga", branch=branch)
    # The stale state a concurrent completion can leave: deactivated, steps not moved.
    omar.status = "deactivated"
    db.flush()
    moved = sweep_inactive_owners(db, organisation_id=org.id, now=NOW)
    assert len(moved) == 2
    for key in "ab":
        inst = _inst(db, item, key)
        assert (inst.owner_person_id, inst.owner_source) == (olga.id, "role_at_branch")
        assert inst.lock_version == 1
    entries = _audit(db, "Step reassigned")
    assert len(entries) == 2
    for e in entries:
        assert (e.area, e.reason, e.actor_label, e.actor_person_id) == (
            "People", "Owner no longer active", "System", None)
        assert e.changes == [{"field": "Owner", "before": "Omar", "after": "Olga"}]
    assert sweep_inactive_owners(db, organisation_id=org.id, now=NOW) == []
    assert len(_audit(db, "Step reassigned")) == 2


def test_escalation_run_sweeps_first(db, org, branch, ws):
    from app.platform.escalation.evaluate import evaluate

    omar = make_person(db, org, "Operator", "Omar", branch=branch)
    item = _mk_item(db, ws, branch)
    olga = make_person(db, org, "Operator", "Olga", branch=branch)
    omar.status = "deactivated"
    db.flush()
    evaluate(db, organisation_id=org.id, now=NOW)
    assert _inst(db, item, "a").owner_person_id == olga.id


# --- the last active administrator ---------------------------------------------------------------

LAST_ADMIN = "at least one active administrator"


def _admin_role(db, org, name="Boss"):
    ops = db.scalar(select(Department).where(Department.name == "Ops"))
    r = Role(organisation_id=org.id, department_id=ops.id, name=name, level="admin")
    db.add(r)
    db.flush()
    return r


def test_last_active_admin_cannot_be_deactivated_or_demoted(db, org, branch, ws):
    _admin_role(db, org)
    other_admin_role = _admin_role(db, org, "Director")
    ada = make_person(db, org, "Boss", "Ada")
    operator = db.scalar(select(Role).where(Role.name == "Operator"))
    with pytest.raises(Conflict, match=LAST_ADMIN):
        deactivate_person(db, actor=ACTOR, person_id=ada.id, successor_person_id=None, now=NOW)
    with pytest.raises(Conflict, match=LAST_ADMIN):
        change_role(db, actor=ACTOR, person_id=ada.id, role_id=operator.id, branch_id=None,
                    now=NOW)
    assert db.get(Person, ada.id).status == "active"
    # Another admin-level role is not a demotion.
    change_role(db, actor=ACTOR, person_id=ada.id, role_id=other_admin_role.id, branch_id=None,
                now=NOW)
    # An invited administrator does not count.
    make_person(db, org, "Boss", "Ian", status="invited")
    with pytest.raises(Conflict, match=LAST_ADMIN):
        deactivate_person(db, actor=ACTOR, person_id=ada.id, successor_person_id=None, now=NOW)
    # With a second active administrator it is allowed.
    bea = make_person(db, org, "Boss", "Bea")
    change_role(db, actor=ACTOR, person_id=ada.id, role_id=operator.id, branch_id=None, now=NOW)
    with pytest.raises(Conflict, match=LAST_ADMIN):
        deactivate_person(db, actor=ACTOR, person_id=bea.id, successor_person_id=None, now=NOW)
