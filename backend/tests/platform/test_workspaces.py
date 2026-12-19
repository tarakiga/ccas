"""Workspaces created from templates."""

import uuid

import pytest
from sqlalchemy import func, select

from app.platform.audit.models import AuditEntry
from app.platform.audit.service import Actor
from app.platform.errors import InUseError, ValidationFailed
from app.platform.org import service as org_service
from app.platform.org.models import Branch, Department, OptionList, OptionValue, Role
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant
from app.platform.workflow.models import FieldDefinition, Stage, Step, WorkflowVersion
from app.platform.workspaces import service
from app.platform.workspaces.models import Workspace

ACTOR = Actor(person_id=None, label="Test Person")


@pytest.fixture()
def org(db):
    org = Organisation(
        id=uuid.uuid4(), name="Org", display_name="Org",
        subdomain=f"org-{uuid.uuid4().hex[:8]}", time_zone="UTC", working_week=[1, 2, 3, 4, 5],
    )
    set_tenant(db, org.id)
    db.add(org)
    db.flush()
    return org


@pytest.fixture()
def branch(db, org):
    b = Branch(organisation_id=org.id, name="Main", kind="office")
    db.add(b)
    db.flush()
    return b


def _create(db, branch, name="Intake"):
    return service.create_workspace(
        db, actor=ACTOR, name=name, template_code="starter", branch_ids=[branch.id]
    )


def test_workspace_copies_steps_and_fields(db, org, branch):
    ws = _create(db, branch)
    assert ws.next_number == 1
    assert ws.ladder is None
    assert ws.branch_ids == [str(branch.id)]
    versions = list(db.scalars(select(WorkflowVersion).where(WorkflowVersion.workspace_id == ws.id)))
    assert len(versions) == 1
    assert versions[0].number == 1 and versions[0].status == "published"
    assert versions[0].published_at is not None
    steps = list(db.scalars(
        select(Step).where(Step.version_id == versions[0].id).order_by(Step.position)
    ))
    assert [s.key for s in steps] == ["submitted", "checked", "approved", "closed"]
    by_key = {s.key: s for s in steps}
    assert by_key["submitted"].after_keys == []
    assert by_key["checked"].after_keys == ["submitted"]
    assert by_key["approved"].after_keys == ["checked"]
    assert by_key["closed"].after_keys == ["approved"]
    assert by_key["approved"].critical and by_key["closed"].automatic
    stages = list(db.scalars(select(Stage).where(Stage.version_id == versions[0].id)))
    assert len(stages) == 2
    fields = list(db.scalars(select(FieldDefinition).where(FieldDefinition.workspace_id == ws.id)))
    assert {f.key for f in fields} == {"summary", "priority", "needed_by"}
    assert all(f.step_id is None and f.version_id == versions[0].id for f in fields)
    priority = next(f for f in fields if f.key == "priority")
    olist = db.get(OptionList, priority.option_list_id)
    assert olist.name == "Priorities" and olist.system and olist.template_code == "starter"
    values = list(db.scalars(
        select(OptionValue).where(OptionValue.list_id == olist.id).order_by(OptionValue.position)
    ))
    assert [v.label for v in values] == ["Low", "Normal", "High"]


def test_second_workspace_reuses_existing_departments(db, org, branch):
    _create(db, branch, "First")
    lists = db.scalar(select(func.count()).select_from(OptionList))
    _create(db, branch, "Second")
    assert db.scalar(select(func.count()).select_from(Department)) == 2
    assert db.scalar(select(func.count()).select_from(Role)) == 4
    # Priorities plus the six keyed system lists, made once.
    assert lists == 7
    assert db.scalar(select(func.count()).select_from(OptionList)) == 7


def test_role_used_by_step_cannot_be_removed(db, org, branch):
    _create(db, branch, "Intake")
    role = db.scalar(select(Role).where(Role.name == "Reviewer"))
    with pytest.raises(InUseError) as exc:
        org_service.remove_role(db, role.id, actor=ACTOR)
    assert "Intake: Checked" in exc.value.uses


def test_audit_entry_written(db, org, branch):
    ws = _create(db, branch)
    entries = list(db.scalars(select(AuditEntry).where(AuditEntry.action == "Workspace created")))
    assert len(entries) == 1
    e = entries[0]
    assert (e.area, e.entity, e.entity_label, e.workspace_id) == (
        "Workspaces", "Workspace", "Intake", ws.id)


def test_unknown_template_rejected(db, org, branch):
    with pytest.raises(ValidationFailed) as exc:
        service.create_workspace(
            db, actor=ACTOR, name="X", template_code="nope", branch_ids=[branch.id])
    assert exc.value.errors == {"template_code": "Unknown template"}


def test_branches_validated(db, org, branch):
    with pytest.raises(ValidationFailed):
        service.create_workspace(db, actor=ACTOR, name="X", template_code="starter", branch_ids=[])
    with pytest.raises(ValidationFailed):
        service.create_workspace(
            db, actor=ACTOR, name="X", template_code="starter", branch_ids=[uuid.uuid4()])
    org_service.archive_branch(db, branch.id, actor=ACTOR)
    with pytest.raises(ValidationFailed):
        service.create_workspace(
            db, actor=ACTOR, name="X", template_code="starter", branch_ids=[branch.id])
