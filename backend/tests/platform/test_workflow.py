"""Workflow drafts, validation and publishing."""

from datetime import datetime, timezone

import pytest
from sqlalchemy import select

from app.platform.audit.models import AuditEntry
from app.platform.errors import Forbidden, NotFound, ValidationFailed
from app.platform.items.create import create_item
from app.platform.items.models import StepInstance
from app.platform.org.models import Department
from app.platform.workflow import drafts
from app.platform.workflow.models import FieldDefinition, Stage, Step, WorkflowVersion
from app.platform.workflow.validate import Problem, validate
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace, role

VALUES = {"summary": "New laptop", "needed_by": "2027-02-01"}


@pytest.fixture()
def org(db):
    return make_org(db, time_zone="Asia/Muscat", working_week=(7, 1, 2, 3, 4))


@pytest.fixture()
def branch(db, org):
    return make_branch(db, org)


@pytest.fixture()
def ws(db, branch):
    return make_workspace(db, [branch])


@pytest.fixture()
def staffed(db, org, branch):
    """People for every non-automatic starter step."""
    for role_name in ("Requester", "Reviewer", "Review lead"):
        make_person(db, org, role_name, role_name, branch=branch)


def _versions(db, ws):
    return list(db.scalars(
        select(WorkflowVersion).where(WorkflowVersion.workspace_id == ws.id)
        .order_by(WorkflowVersion.number)
    ))


def _step(db, version, key):
    return db.scalar(select(Step).where(Step.version_id == version.id, Step.key == key))


def _audit(db, action):
    return list(db.scalars(select(AuditEntry).where(AuditEntry.action == action)))


def test_draft_edit_does_not_change_published_version(db, ws, staffed):
    published = _versions(db, ws)[0]
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    assert (draft.status, draft.number) == ("draft", 2)
    assert drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id).id == draft.id

    step = _step(db, draft, "checked")
    drafts.update_step(db, actor=ACTOR, step_id=step.id, target_days=9, name="Double checked")
    assert _step(db, published, "checked").target_days == 2
    assert _step(db, published, "checked").name == "Checked"
    assert _step(db, draft, "checked").target_days == 9
    # Copies, not shared rows; completion fields re-pointed at the copied steps.
    copied_ids = set(db.scalars(select(Step.id).where(Step.version_id == draft.id)))
    assert step.id not in set(db.scalars(select(Step.id).where(Step.version_id == published.id)))
    assert set(db.scalars(select(Stage.version_id).where(Stage.version_id == draft.id))) == {draft.id}
    for sid in db.scalars(
        select(FieldDefinition.step_id).where(
            FieldDefinition.version_id == draft.id, FieldDefinition.step_id.is_not(None)
        )
    ):
        assert sid in copied_ids
    assert len(_audit(db, "Draft started")) == 1
    changed = _audit(db, "Step changed")[0]
    assert (changed.area, changed.entity, changed.entity_label, changed.workspace_id) == (
        "Workflow", "Workflow", ws.name, ws.id)
    assert {c['field'] for c in changed.changes} == {"Name", "Target days"}


def test_edits_refused_on_published_version(db, ws):
    published = _versions(db, ws)[0]
    step = _step(db, published, "checked")
    with pytest.raises(Forbidden):
        drafts.update_step(db, actor=ACTOR, step_id=step.id, target_days=5)
    with pytest.raises(Forbidden):
        drafts.remove_step(db, actor=ACTOR, step_id=step.id)
    with pytest.raises(Forbidden):
        drafts.move_step(db, actor=ACTOR, step_id=step.id, position=0)
    with pytest.raises(Forbidden):
        drafts.add_step(
            db, actor=ACTOR, version_id=published.id, stage_key="review", name="X",
            department_id=step.department_id, owner_role_id=step.owner_role_id, target_days=1,
        )


def test_update_step_rejects_unknown_keys(db, ws):
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    step = _step(db, draft, "checked")
    with pytest.raises(ValidationFailed):
        drafts.update_step(db, actor=ACTOR, step_id=step.id, kit="x")
    with pytest.raises(ValidationFailed):
        drafts.update_step(db, actor=ACTOR, step_id=step.id, automatic=True)


def test_add_remove_move_step(db, ws):
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    base = _step(db, draft, "checked")
    new = drafts.add_step(
        db, actor=ACTOR, version_id=draft.id, stage_key="review", name="Safety check!",
        department_id=base.department_id, owner_role_id=base.owner_role_id, target_days=2,
        after_keys=["checked"],
    )
    assert new.key == "safety_check"
    again = drafts.add_step(
        db, actor=ACTOR, version_id=draft.id, stage_key="review", name="Safety check",
        department_id=base.department_id, owner_role_id=base.owner_role_id, target_days=2,
    )
    assert again.key == "safety_check_2"
    assert again.after_keys == []

    drafts.move_step(db, actor=ACTOR, step_id=new.id, position=0)
    order = list(db.scalars(
        select(Step.key).where(Step.version_id == draft.id).order_by(Step.position)
    ))
    assert order[0] == "safety_check" and len(order) == 6
    assert sorted(db.scalars(select(Step.position).where(Step.version_id == draft.id))) == list(
        range(6))

    # Removal drops the key from other steps' after_keys.
    extra = drafts.add_step(
        db, actor=ACTOR, version_id=draft.id, stage_key="review", name="After safety",
        department_id=base.department_id, owner_role_id=base.owner_role_id, target_days=1,
        after_keys=["safety_check"],
    )
    drafts.remove_step(db, actor=ACTOR, step_id=new.id)
    db.refresh(extra)
    assert extra.after_keys == []
    assert _step(db, draft, "safety_check") is None
    for action in ("Step added", "Step moved", "Step removed"):
        assert _audit(db, action)


def test_validate_reports_problems(db, ws, staffed):
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    assert validate(db, draft.id) == []
    approved = _step(db, draft, "approved")
    checked = _step(db, draft, "checked")
    drafts.update_step(db, actor=ACTOR, step_id=checked.id, after_keys=["approved"])
    drafts.update_step(db, actor=ACTOR, step_id=approved.id, target_days=0, after_keys=["checked", "ghost"])
    messages = [p.message for p in validate(db, draft.id)]
    assert any("cycle" in m.lower() for m in messages)
    assert any("ghost" in m for m in messages)
    assert any("target" in m.lower() for m in messages)
    assert all(isinstance(p, Problem) for p in validate(db, draft.id))


def test_validate_requires_a_step_and_matching_department(db, ws, staffed):
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    other_dept = db.scalar(select(Department).where(Department.name == "Requests"))
    checked = _step(db, draft, "checked")  # owner role belongs to Review
    drafts.update_step(db, actor=ACTOR, step_id=checked.id, department_id=other_dept.id)
    assert any("department" in p.message.lower() for p in validate(db, draft.id))
    for st in db.scalars(select(Step).where(Step.version_id == draft.id)):
        db.query(FieldDefinition).filter(FieldDefinition.step_id == st.id).delete()
        db.delete(st)
    db.flush()
    assert any("no steps" in p.message.lower() for p in validate(db, draft.id))


def test_publish_blocked_when_a_step_has_no_owner(db, ws, branch):
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    problems = validate(db, draft.id)
    assert any(
        p.step_key == "checked" and p.message == f"No one can own 'Checked' at {branch.name}"
        for p in problems
    )
    with pytest.raises(ValidationFailed) as exc:
        drafts.publish(db, actor=ACTOR, version_id=draft.id)
    assert f"No one can own 'Checked' at {branch.name}" in exc.value.errors["workflow"]
    assert db.get(WorkflowVersion, draft.id).status == "draft"


def test_publish_retires_previous_version(db, ws, staffed):
    v1 = _versions(db, ws)[0]
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    published = drafts.publish(db, actor=ACTOR, version_id=draft.id)
    db.refresh(v1)
    assert (v1.status, published.status) == ("retired", "published")
    assert published.published_at is not None
    assert len(_audit(db, "Published")) == 1
    with pytest.raises(Forbidden):
        drafts.publish(db, actor=ACTOR, version_id=v1.id)


def test_open_items_keep_their_version_after_publish(db, ws, branch, staffed):
    now = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)
    v1 = _versions(db, ws)[0]
    old = create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id, values=dict(VALUES), now=now
    )
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    base = _step(db, draft, "checked")
    drafts.add_step(
        db, actor=ACTOR, version_id=draft.id, stage_key="review", name="Extra",
        department_id=base.department_id, owner_role_id=base.owner_role_id, target_days=1,
    )
    v2 = drafts.publish(db, actor=ACTOR, version_id=draft.id)

    v1_steps = set(db.scalars(select(Step.id).where(Step.version_id == v1.id)))
    inst = list(db.scalars(select(StepInstance).where(StepInstance.item_id == old.id)))
    assert len(inst) == 4 and {i.step_id for i in inst} <= v1_steps
    assert db.get(type(old), old.id).version_id == v1.id
    new = create_item(
        db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id, values=dict(VALUES), now=now
    )
    assert new.version_id == v2.id
    assert db.scalar(
        select(StepInstance.id).where(StepInstance.item_id == new.id).limit(1)
    ) is not None
    assert len(list(db.scalars(select(StepInstance).where(StepInstance.item_id == new.id)))) == 5


def test_discard_draft_removes_everything(db, ws):
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    drafts.discard_draft(db, actor=ACTOR, workspace_id=ws.id)
    assert db.get(WorkflowVersion, draft.id) is None
    assert not list(db.scalars(select(Step).where(Step.version_id == draft.id)))
    assert not list(db.scalars(select(Stage).where(Stage.version_id == draft.id)))
    assert not list(db.scalars(select(FieldDefinition).where(FieldDefinition.version_id == draft.id)))
    assert len(_versions(db, ws)) == 1
    assert _audit(db, "Draft discarded")
    with pytest.raises(NotFound):
        drafts.discard_draft(db, actor=ACTOR, workspace_id=ws.id)
