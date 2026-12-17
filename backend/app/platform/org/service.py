"""Organisation structure services. Every mutation records an audit entry."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, record
from app.platform.errors import Forbidden, InUseError, NotFound, ValidationFailed
from app.platform.org.models import Branch, Department, OptionList, OptionValue, Person, Role
from app.platform.workflow.models import Step, WorkflowVersion
from app.platform.workspaces.models import Workspace


AREA = "Organisation"


def _audit(s, actor, entity, entity_id, label, action, changes=()):
    record(
        s, actor=actor, area=AREA, entity=entity, entity_id=entity_id,
        entity_label=label, action=action, changes=changes,
    )


def _get(s: Session, model, entity_id: uuid.UUID):
    row = s.get(model, entity_id)
    if row is None:
        raise NotFound(f"{model.__name__} {entity_id} not found")
    return row


def role_uses_in_workflows(s: Session, role_id: uuid.UUID) -> list[str]:
    """Steps (draft or published versions) using the role as owner or alternate."""
    rows = s.execute(
        select(Workspace.name, Step.name, Step.position)
        .join(WorkflowVersion, WorkflowVersion.workspace_id == Workspace.id)
        .join(Step, Step.version_id == WorkflowVersion.id)
        .where(
            WorkflowVersion.status != "retired",
            or_(Step.owner_role_id == role_id, Step.alternate_role_id == role_id),
        )
        .order_by(Workspace.name, WorkflowVersion.number, Step.position)
    )
    return [f"{ws}: {step}" for ws, step, _ in rows]


def _role_uses(s: Session, role_id: uuid.UUID) -> list[str]:
    names = list(s.scalars(select(Person.full_name).where(Person.role_id == role_id)))
    return names + role_uses_in_workflows(s, role_id)


def archive_branch(s: Session, branch_id: uuid.UUID, *, actor: Actor) -> Branch:
    branch = _get(s, Branch, branch_id)
    if branch.archived_at is None:
        branch.archived_at = datetime.now(timezone.utc)
        s.flush()
        _audit(s, actor, "Branch", branch.id, branch.name, "Archived",
               [("Status", "Active", "Archived")])
    return branch


def remove_role(s: Session, role_id: uuid.UUID, *, actor: Actor) -> None:
    role = _get(s, Role, role_id)
    uses = _role_uses(s, role.id)
    if uses:
        raise InUseError(uses, f"role {role.name!r} is in use")
    name = role.name
    s.delete(role)
    s.flush()
    _audit(s, actor, "Role", role_id, name, "Removed")


def remove_department(s: Session, department_id: uuid.UUID, *, actor: Actor) -> None:
    dept = _get(s, Department, department_id)
    roles = list(s.scalars(select(Role).where(Role.department_id == dept.id)))
    uses: list[str] = []
    for role in roles:
        uses.extend(_role_uses(s, role.id))
    if uses:
        raise InUseError(uses, f"department {dept.name!r} is in use")
    name = dept.name
    # The head is a person of this department, so no person is left once the
    # roles are unused; clear the pointer before deleting.
    dept.head_person_id = None
    for role in roles:
        s.delete(role)
    s.flush()
    s.delete(dept)
    s.flush()
    _audit(s, actor, "Department", department_id, name, "Removed")


def rename_option_list(
    s: Session, list_id: uuid.UUID, name: str, *, actor: Actor
) -> OptionList:
    option_list = _get(s, OptionList, list_id)
    if option_list.system:
        raise Forbidden("system option lists cannot be renamed")
    before = option_list.name
    option_list.name = name
    s.flush()
    _audit(s, actor, "Option list", option_list.id, name, "Renamed", [("Name", before, name)])
    return option_list


def archive_option_value(s: Session, value_id: uuid.UUID, *, actor: Actor) -> OptionValue:
    value = _get(s, OptionValue, value_id)
    if value.archived_at is None:
        value.archived_at = datetime.now(timezone.utc)
        s.flush()
        _audit(s, actor, "Option value", value.id, value.label, "Archived",
               [("Status", "Active", "Archived")])
    return value


def set_department_head(
    s: Session, department_id: uuid.UUID, person_id: uuid.UUID, *, actor: Actor
) -> Department:
    dept = _get(s, Department, department_id)
    person = _get(s, Person, person_id)
    role = s.get(Role, person.role_id)
    if role is None or role.department_id != dept.id:
        raise ValidationFailed({"person_id": "the head must belong to the department"})
    previous = s.get(Person, dept.head_person_id) if dept.head_person_id else None
    dept.head_person_id = person.id
    s.flush()
    _audit(s, actor, "Department", dept.id, dept.name, "Head changed",
           [("Head", previous.full_name if previous else None, person.full_name)])
    return dept
