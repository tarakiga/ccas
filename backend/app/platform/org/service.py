"""Organisation structure services. Every mutation records an audit entry."""

import re
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, _current_organisation, record
from app.platform.errors import Forbidden, InUseError, NotFound, ValidationFailed
from app.platform.org.models import (
    BRANCH_KINDS,
    COLOUR_PATTERN,
    ROLE_LEVELS,
    Branch,
    Department,
    OptionList,
    OptionValue,
    Person,
    Role,
)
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


# --- creating and editing structure -----------------------------------------------------------


def _name(value, field: str = "name") -> str:
    text_ = (value or "").strip()
    if not text_:
        raise ValidationFailed({field: "Name is required"})
    if len(text_) > 200:
        raise ValidationFailed({field: "Keep the name under 200 characters"})
    return text_


def _diff(row, changes: dict, labels: dict[str, str]) -> list[tuple[str, object, object]]:
    """Apply ``changes`` to ``row``; return (label, before, after) for what really changed."""
    out = []
    for attr, new in changes.items():
        old = getattr(row, attr)
        if old != new:
            out.append((labels[attr], old, new))
            setattr(row, attr, new)
    return out


def list_branches(s: Session, *, include_archived: bool = False) -> list[Branch]:
    query = select(Branch).order_by(Branch.name)
    if not include_archived:
        query = query.where(Branch.archived_at.is_(None))
    return list(s.scalars(query))


def _branch_fields(name, city, kind) -> dict:
    if kind not in BRANCH_KINDS:
        raise ValidationFailed({"kind": f"Choose one of {', '.join(BRANCH_KINDS)}"})
    return {"name": _name(name), "city": (city or "").strip() or None, "kind": kind}


def create_branch(
    s: Session, *, actor: Actor, name: str, kind: str, city: str | None = None
) -> Branch:
    fields = _branch_fields(name, city, kind)
    branch = Branch(organisation_id=_current_organisation(s), **fields)
    s.add(branch)
    s.flush()
    _audit(s, actor, "Branch", branch.id, branch.name, "Created",
           [("Name", None, branch.name), ("Kind", None, branch.kind)])
    return branch


def update_branch(
    s: Session, branch_id: uuid.UUID, *, actor: Actor, name: str, kind: str,
    city: str | None = None,
) -> Branch:
    branch = _get(s, Branch, branch_id)
    changes = _diff(branch, _branch_fields(name, city, kind),
                    {"name": "Name", "city": "City", "kind": "Kind"})
    s.flush()
    if changes:
        _audit(s, actor, "Branch", branch.id, branch.name, "Changed", changes)
    return branch


def list_departments(s: Session) -> list[Department]:
    return list(s.scalars(select(Department).order_by(Department.name)))


def create_department(s: Session, *, actor: Actor, name: str) -> Department:
    dept = Department(organisation_id=_current_organisation(s), name=_name(name))
    s.add(dept)
    s.flush()
    _audit(s, actor, "Department", dept.id, dept.name, "Created", [("Name", None, dept.name)])
    return dept


def rename_department(s: Session, department_id: uuid.UUID, *, actor: Actor, name: str) -> Department:
    dept = _get(s, Department, department_id)
    changes = _diff(dept, {"name": _name(name)}, {"name": "Name"})
    s.flush()
    if changes:
        _audit(s, actor, "Department", dept.id, dept.name, "Renamed", changes)
    return dept


def list_roles(s: Session) -> list[Role]:
    return list(s.scalars(select(Role).order_by(Role.name)))


def _role_fields(s: Session, department_id, name, level) -> dict:
    errors = {}
    if level not in ROLE_LEVELS:
        errors["level"] = f"Choose one of {', '.join(ROLE_LEVELS)}"
    if department_id is None or s.get(Department, department_id) is None:
        errors["department_id"] = "Unknown department"
    if errors:
        raise ValidationFailed(errors)
    return {"department_id": department_id, "name": _name(name), "level": level}


def create_role(
    s: Session, *, actor: Actor, department_id: uuid.UUID, name: str, level: str
) -> Role:
    role = Role(organisation_id=_current_organisation(s),
                **_role_fields(s, department_id, name, level))
    s.add(role)
    s.flush()
    _audit(s, actor, "Role", role.id, role.name, "Created",
           [("Name", None, role.name), ("Level", None, role.level)])
    return role


def update_role(
    s: Session, role_id: uuid.UUID, *, actor: Actor, department_id: uuid.UUID, name: str,
    level: str,
) -> Role:
    role = _get(s, Role, role_id)
    fields = _role_fields(s, department_id, name, level)
    before_dept = s.get(Department, role.department_id)
    changes = _diff(role, fields, {"department_id": "Department", "name": "Name", "level": "Level"})
    changes = [
        (label, before_dept.name, s.get(Department, after).name) if label == "Department"
        else (label, before, after)
        for label, before, after in changes
    ]
    s.flush()
    if changes:
        _audit(s, actor, "Role", role.id, role.name, "Changed", changes)
    return role


def list_option_lists(s: Session) -> list[tuple[OptionList, list[OptionValue]]]:
    lists = list(s.scalars(select(OptionList).order_by(OptionList.name)))
    values = list(s.scalars(select(OptionValue).order_by(OptionValue.position, OptionValue.label)))
    by_list: dict[uuid.UUID, list[OptionValue]] = {}
    for v in values:
        by_list.setdefault(v.list_id, []).append(v)
    return [(ol, by_list.get(ol.id, [])) for ol in lists]


def create_option_list(
    s: Session, *, actor: Actor, name: str, values: list[str] = ()
) -> OptionList:
    option_list = OptionList(organisation_id=_current_organisation(s), name=_name(name))
    s.add(option_list)
    s.flush()
    _audit(s, actor, "Option list", option_list.id, option_list.name, "Created",
           [("Name", None, option_list.name)])
    for label in values:
        add_option_value(s, option_list.id, actor=actor, label=label)
    return option_list


# Passed as ``colour`` to leave an option value's colour as it is.
KEEP = object()


def _colour(value: str | None) -> str | None:
    text_ = (value or "").strip()
    if not text_:
        return None
    if not re.fullmatch(COLOUR_PATTERN, text_):
        raise ValidationFailed({"colour": "Enter a colour such as #0066FF."})
    return text_


def add_option_value(
    s: Session, list_id: uuid.UUID, *, actor: Actor, label: str, colour: str | None = None
) -> OptionValue:
    option_list = _get(s, OptionList, list_id)
    position = s.scalar(
        select(func.coalesce(func.max(OptionValue.position) + 1, 0))
        .where(OptionValue.list_id == option_list.id)
    )
    value = OptionValue(
        organisation_id=option_list.organisation_id, list_id=option_list.id,
        label=_name(label, "label"), position=position, colour=_colour(colour),
    )
    s.add(value)
    s.flush()
    changes = [("List", None, option_list.name), ("Label", None, value.label)]
    if value.colour:
        changes.append(("Colour", None, value.colour))
    _audit(s, actor, "Option value", value.id, value.label, "Created", changes)
    return value


def update_option_value(
    s: Session, value_id: uuid.UUID, *, actor: Actor, label: str, position: int,
    colour=KEEP,
) -> OptionValue:
    """``colour`` left as ``KEEP`` keeps the current colour; None clears it."""
    value = _get(s, OptionValue, value_id)
    if position < 0:
        raise ValidationFailed({"position": "Must not be negative"})
    fields = {"label": _name(label, "label"), "position": position}
    if colour is not KEEP:
        fields["colour"] = _colour(colour)
    changes = _diff(value, fields, {"label": "Label", "position": "Position", "colour": "Colour"})
    s.flush()
    if changes:
        _audit(s, actor, "Option value", value.id, value.label, "Changed", changes)
    return value


def option_values(s: Session, list_id: uuid.UUID) -> list[OptionValue]:
    return list(s.scalars(
        select(OptionValue).where(OptionValue.list_id == list_id)
        .order_by(OptionValue.position, OptionValue.label)
    ))
