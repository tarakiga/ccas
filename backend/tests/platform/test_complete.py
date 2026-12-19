"""Completing and skipping steps: who may, dates, locking, successors, item completion."""

import uuid
from datetime import date, datetime, timezone

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.platform.api.schemas import AuditEntryOut
from app.platform.audit.models import AuditEntry
from app.platform.errors import Conflict, Forbidden, ValidationFailed
from app.platform.items.complete import BACKDATED_FIELD, complete_step
from app.platform.items.create import create_item
from app.platform.items.models import Item, StepInstance
from app.platform.org.models import Department, Person
from app.platform.templates import registry
from app.platform.tenancy.rls import set_tenant
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace

# Tuesday 2027-01-05, 08:00 UTC; the test organisation works Monday to Friday in UTC.
NOW = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)
TODAY = date(2027, 1, 5)

TEMPLATE = """
code: compl
version: 1
name: Completion
item_label: Jobs
item_one: Job
reference_prefix: CMP
category: internal
departments:
  - key: ops
    name: Ops
    roles:
      - {name: Operator, level: 2}
      - {name: Supervisor, level: 3}
  - key: office
    name: Office
    roles:
      - {name: Administrator, level: admin}
      - {name: Clerk, level: 1}
stages:
  - {key: s1, name: Stage}
steps:
  - key: first
    stage: s1
    name: First
    department: ops
    owner_role: Operator
    alternate_role: Supervisor
    target_days: 2
    completion_fields:
      - {key: note, label: Note, type: text, required: true}
      - {key: count, label: Count, type: number}
  - {key: extra, stage: s1, name: Extra, department: ops, owner_role: Operator, target_days: 1, optional: true}
  - {key: last, stage: s1, name: Last, department: ops, owner_role: Operator, target_days: 1}
on_time:
  mode: working
  clock: previous_step
  goal_percent: 90
  max_key_date_changes: 2
"""

GOOD = {"note": "All fine", "count": 3}


@pytest.fixture()
def org(db):
    return make_org(db)


@pytest.fixture()
def branch(db, org):
    return make_branch(db, org)


@pytest.fixture()
def ws(db, branch, monkeypatch):
    tpl = registry.load_text(TEMPLATE)
    monkeypatch.setattr(registry, "_cache", {**registry._all(), ("compl", 1): tpl})
    return make_workspace(db, [branch], template_code="compl", name="Jobs")


@pytest.fixture()
def operator(db, org, branch, ws):
    return make_person(db, org, "Operator", "Omar", branch=branch)


@pytest.fixture()
def item(db, branch, ws, operator):
    return create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id, values={}, now=NOW
    )


def _inst(db, item, key) -> StepInstance:
    return db.scalar(
        select(StepInstance)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id, Step.key == key)
    )


def _complete(db, person, inst, values=GOOD, **kw):
    kw.setdefault("now", NOW)
    return complete_step(
        db, actor_person=person, instance_id=inst.id, lock_version=inst.lock_version,
        values=dict(values), **kw,
    )


def _audit(db, item, action):
    return list(db.scalars(
        select(AuditEntry).where(AuditEntry.entity_id == item.id, AuditEntry.action == action)
    ))


def test_owner_completes_and_successor_opens(db, item, operator):
    first = _inst(db, item, "first")
    assert first.status == "open" and first.owner_person_id == operator.id
    opened = _complete(db, operator, first)
    assert [i.id for i in opened] == [_inst(db, item, "extra").id]
    assert opened[0].status == "open" and opened[0].owner_person_id == operator.id
    db.refresh(first)
    assert first.status == "done"
    assert (first.completed_by, first.completed_at) == (operator.id, NOW)
    assert (first.done_on, first.backdated, first.on_behalf_reason) == (TODAY, False, None)
    assert first.values == {"note": "All fine", "count": "3"}
    assert first.lock_version == 1
    assert _inst(db, item, "last").status == "pending"
    [entry] = _audit(db, item, "Step completed")
    assert (entry.area, entry.entity, entry.entity_label, entry.actor_person_id) == (
        "Items", "Job", "CMP-1: First", operator.id)
    assert entry.actor_label == "Omar"
    assert entry.changes == [
        {"field": "Note", "before": None, "after": "All fine"},
        {"field": "Count", "before": None, "after": "3"},
    ]
    assert entry.reason is None
    assert db.get(Item, item.id).status == "open"


def test_alternate_role_holder_and_department_head_may_complete(db, org, branch, item):
    supervisor = make_person(db, org, "Supervisor", "Sara")  # all branches
    _complete(db, supervisor, _inst(db, item, "first"))
    assert _inst(db, item, "first").completed_by == supervisor.id

    # The head rule applies from level 2 (ruling R7): a level 1 head is refused.
    dept = db.get(Department, db.get(Step, _inst(db, item, "extra").step_id).department_id)
    clerk = make_person(db, org, "Clerk", "Cleo", branch=branch)
    dept.head_person_id = clerk.id
    db.flush()
    with pytest.raises(Forbidden):
        _complete(db, clerk, _inst(db, item, "extra"), values={})

    head = make_person(db, org, "Supervisor", "Hana", branch=branch)
    dept.head_person_id = head.id
    db.flush()
    _complete(db, head, _inst(db, item, "extra"), values={})
    assert _inst(db, item, "extra").completed_by == head.id


def test_admin_must_give_reason_to_complete_on_behalf(db, org, branch, item):
    admin = make_person(db, org, "Administrator", "Adil", branch=branch)
    first = _inst(db, item, "first")
    for reason in (None, "   ", "x" * 1001):
        with pytest.raises(ValidationFailed) as exc:
            _complete(db, admin, first, on_behalf_reason=reason)
        assert "on_behalf_reason" in exc.value.errors
    assert _inst(db, item, "first").status == "open"

    _complete(db, admin, first, on_behalf_reason="Omar is off sick")
    first = _inst(db, item, "first")
    assert (first.status, first.completed_by) == ("done", admin.id)
    assert first.on_behalf_reason == "Omar is off sick"
    [entry] = _audit(db, item, "Step completed")
    assert entry.reason == "Omar is off sick"


def test_other_person_is_forbidden(db, org, branch, item, operator):
    clerk = make_person(db, org, "Clerk", "Carl", branch=branch)
    elsewhere = make_person(db, org, "Operator", "Olga", branch=make_branch(db, org, "North"))
    first = _inst(db, item, "first")
    for person in (clerk, elsewhere):
        with pytest.raises(Forbidden):
            _complete(db, person, first, on_behalf_reason="trying anyway")
    operator.status = "deactivated"
    db.flush()
    with pytest.raises(Forbidden):
        _complete(db, operator, first)
    assert _inst(db, item, "first").status == "open"


def test_stale_lock_version_conflicts(db, item, operator):
    first = _inst(db, item, "first")
    with pytest.raises(Conflict):
        complete_step(
            db, actor_person=operator, instance_id=first.id, lock_version=7,
            values=dict(GOOD), now=NOW,
        )
    _complete(db, operator, first)
    with pytest.raises(Conflict):  # already done
        complete_step(
            db, actor_person=operator, instance_id=first.id, lock_version=1,
            values=dict(GOOD), now=NOW,
        )
    with pytest.raises(Conflict):  # not open yet
        _complete(db, operator, _inst(db, item, "last"), values={})


def _opened_monday(db, inst):
    """Pretend the step opened the day before, so it can be backdated to then."""
    inst.opened_at = datetime(2027, 1, 4, 8, 0, tzinfo=timezone.utc)
    db.flush()
    return inst


def test_backdated_completion_is_flagged(db, item, operator):
    _opened_monday(db, _inst(db, item, "first"))
    first = _inst(db, item, "first")
    _complete(db, operator, first, done_on=date(2027, 1, 4))
    first = _inst(db, item, "first")
    assert (first.done_on, first.backdated, first.completed_at) == (date(2027, 1, 4), True, NOW)


def test_done_on_today_is_not_backdated(db, item, operator):
    _complete(db, operator, _inst(db, item, "first"), done_on=TODAY)
    assert _inst(db, item, "first").backdated is False
    [entry] = _audit(db, item, "Step completed")
    assert all(c["field"] != BACKDATED_FIELD for c in entry.changes)
    assert AuditEntryOut.model_validate(entry).backdated is False


def test_backdated_completion_is_flagged_in_the_audit_trail(db, item, operator):
    _opened_monday(db, _inst(db, item, "first"))
    _complete(db, operator, _inst(db, item, "first"), done_on=date(2027, 1, 4))
    [entry] = _audit(db, item, "Step completed")
    assert {"field": BACKDATED_FIELD, "before": None, "after": "2027-01-04"} in entry.changes
    out = AuditEntryOut.model_validate(entry)
    assert out.backdated is True
    assert out.model_dump()["backdated"] is True


def test_future_completion_date_is_refused(db, item, operator):
    with pytest.raises(ValidationFailed) as exc:
        _complete(db, operator, _inst(db, item, "first"), done_on=date(2027, 1, 6))
    assert "done_on" in exc.value.errors
    assert _inst(db, item, "first").status == "open"


def test_required_completion_fields_are_validated(db, item, operator):
    with pytest.raises(ValidationFailed) as exc:
        _complete(db, operator, _inst(db, item, "first"), values={"count": "x", "colour": "red"})
    assert set(exc.value.errors) == {"note", "count", "colour"}
    assert _inst(db, item, "first").status == "open"


def test_optional_step_can_be_skipped_but_required_cannot(db, item, operator):
    with pytest.raises(ValidationFailed) as exc:
        _complete(db, operator, _inst(db, item, "first"), values={}, skip=True)
    assert "skip" in exc.value.errors
    _complete(db, operator, _inst(db, item, "first"))
    opened = _complete(db, operator, _inst(db, item, "extra"), values={}, skip=True)
    extra = _inst(db, item, "extra")
    assert (extra.status, extra.completed_by) == ("skipped", operator.id)
    assert [i.id for i in opened] == [_inst(db, item, "last").id]
    [entry] = _audit(db, item, "Step skipped")
    assert entry.entity_label == "CMP-1: Extra"


def test_item_done_when_last_step_done(db, item, operator):
    _complete(db, operator, _inst(db, item, "first"))
    _complete(db, operator, _inst(db, item, "extra"), values={})
    assert _audit(db, item, "Completed") == []
    opened = _complete(db, operator, _inst(db, item, "last"), values={})
    assert opened == []
    assert db.get(Item, item.id).status == "done"
    [entry] = _audit(db, item, "Completed")
    assert (entry.entity, entry.entity_label) == ("Job", "CMP-1")


def test_kit_steps_refuse_manual_completion(db, item, operator):
    first = _inst(db, item, "first")
    db.get(Step, first.step_id).kit = "courier"
    db.flush()
    with pytest.raises(Forbidden) as exc:
        _complete(db, operator, first)
    assert str(exc.value) == "completed by courier"


def test_completion_date_uses_the_organisation_time_zone(db, branch, item, operator, org):
    # 22:00 UTC on Tuesday is already Wednesday in Muscat.
    org.time_zone = "Asia/Muscat"
    db.flush()
    late = datetime(2027, 1, 5, 22, 0, tzinfo=timezone.utc)
    _complete(db, operator, _inst(db, item, "first"), now=late, done_on=date(2027, 1, 6))
    first = _inst(db, item, "first")
    assert (first.done_on, first.backdated) == (date(2027, 1, 6), False)


# --- Review Focus 4: two sessions on separate connections -------------------------------------

_CLEANUP_TABLES = (
    "audit_entry", "step_instance", "item", "field_definition", "step", "stage",
    "workflow_version", "workspace", "person", "role", "department", "option_value",
    "option_list", "holiday", "branch",
)


def _cleanup(owner_engine, org_id: uuid.UUID) -> None:
    with owner_engine.begin() as conn:
        conn.execute(
            text("UPDATE department SET head_person_id = NULL WHERE organisation_id = :o"),
            {"o": org_id},
        )
        for table in _CLEANUP_TABLES:
            conn.execute(text(f"DELETE FROM {table} WHERE organisation_id = :o"), {"o": org_id})
        conn.execute(text("DELETE FROM organisation WHERE id = :o"), {"o": org_id})


def test_concurrent_completion_opens_successor_once(owner_engine, app_engine):
    org_id = None
    try:
        with Session(owner_engine) as seed:
            org = make_org(seed)
            org_id = org.id
            branch = make_branch(seed, org)
            ws = make_workspace(seed, [branch])  # starter: submitted -> checked
            requester = make_person(seed, org, "Requester", "Rana", branch=branch)
            item = create_item(
                seed, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id,
                values={"summary": "Laptop", "needed_by": "2027-02-01"}, now=NOW,
            )
            submitted = _inst(seed, item, "submitted")
            item_id, inst_id, person_id = item.id, submitted.id, requester.id
            seed.commit()

        with Session(app_engine) as a, Session(app_engine) as b:
            set_tenant(a, org_id)
            set_tenant(b, org_id)
            # Both sessions read the open instance at lock_version 0.
            for sess in (a, b):
                read = sess.get(StepInstance, inst_id)
                assert (read.status, read.lock_version) == ("open", 0)
            actor_a = a.get(Person, person_id)
            actor_b = b.get(Person, person_id)

            opened = complete_step(
                a, actor_person=actor_a, instance_id=inst_id, lock_version=0, values={}, now=NOW
            )
            assert len(opened) == 1
            a.commit()

            with pytest.raises(Conflict):
                complete_step(
                    b, actor_person=actor_b, instance_id=inst_id, lock_version=0, values={},
                    now=NOW,
                )
            b.rollback()

        with Session(app_engine) as check:
            set_tenant(check, org_id)
            item = check.get(Item, item_id)
            successor = check.scalar(
                select(func.count())
                .select_from(StepInstance)
                .join(Step, Step.id == StepInstance.step_id)
                .where(
                    StepInstance.item_id == item_id, Step.key == "checked",
                    StepInstance.status == "open",
                )
            )
            assert successor == 1
            assert check.get(StepInstance, inst_id).lock_version == 1
            completions = check.scalar(
                select(func.count()).select_from(AuditEntry).where(
                    AuditEntry.entity_id == item.id, AuditEntry.action == "Step completed"
                )
            )
            assert completions == 1
    finally:
        if org_id is not None:
            _cleanup(owner_engine, org_id)


def test_skip_reports_unknown_value_keys(db, item, operator):
    _complete(db, operator, _inst(db, item, "first"))
    with pytest.raises(ValidationFailed) as exc:
        _complete(db, operator, _inst(db, item, "extra"), values={"colour": "red"}, skip=True)
    assert set(exc.value.errors) == {"colour"}
    assert _inst(db, item, "extra").status == "open"


def test_successor_target_uses_done_on_of_predecessors(db, item, operator, monkeypatch):
    from app.platform.items import create as create_mod

    seen = []
    real = create_mod.target_for

    def spy(cal, workspace, step, **kw):
        seen.append((step.key, kw["previous_done_on"]))
        return real(cal, workspace, step, **kw)

    monkeypatch.setattr(create_mod, "target_for", spy)
    _complete(db, operator, _opened_monday(db, _inst(db, item, "first")), done_on=date(2027, 1, 4))
    assert ("extra", date(2027, 1, 4)) in seen


def test_completion_date_before_the_step_opened_is_refused(db, item, operator):
    # The step opened on TODAY (local date of NOW); the day before is too early.
    with pytest.raises(ValidationFailed) as exc:
        _complete(db, operator, _inst(db, item, "first"), done_on=date(2027, 1, 4))
    assert "done_on" in exc.value.errors
    _complete(db, operator, _inst(db, item, "first"), done_on=TODAY)


def test_completion_fields_have_the_item_form_limits(db, item, operator):
    with pytest.raises(ValidationFailed) as exc:
        _complete(db, operator, _inst(db, item, "first"), values={"note": "x" * 81, "count": -1})
    assert exc.value.errors == {
        "note": "Keep this to 80 characters or fewer", "count": "Enter 0 or more",
    }
