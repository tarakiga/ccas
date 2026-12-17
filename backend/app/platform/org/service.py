"""Organisation structure services.

``audit_hook`` is a placeholder: Task 5 replaces it with ``actor`` plus the audit
``record`` function. It is called as ``audit_hook(action, entity_id)`` after a
change when supplied.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.errors import Forbidden, InUseError, NotFound, ValidationFailed
from app.platform.org.models import Branch, Department, OptionList, OptionValue, Person, Role


def _audit(audit_hook, action: str, entity_id: uuid.UUID) -> None:
    if audit_hook is not None:
        audit_hook(action, entity_id)


def _get(s: Session, model, entity_id: uuid.UUID):
    row = s.get(model, entity_id)
    if row is None:
        raise NotFound(f"{model.__name__} {entity_id} not found")
    return row


def role_uses_in_workflows(s: Session, role_id: uuid.UUID) -> list[str]:
    """Names of workflow steps using the role as owner or alternate. Task 7 fills this in."""
    return []


def _role_uses(s: Session, role_id: uuid.UUID) -> list[str]:
    names = list(s.scalars(select(Person.full_name).where(Person.role_id == role_id)))
    return names + role_uses_in_workflows(s, role_id)


def archive_branch(s: Session, branch_id: uuid.UUID, audit_hook=None) -> Branch:
    branch = _get(s, Branch, branch_id)
    if branch.archived_at is None:
        branch.archived_at = datetime.now(timezone.utc)
        s.flush()
        _audit(audit_hook, "branch.archive", branch.id)
    return branch


def remove_role(s: Session, role_id: uuid.UUID, audit_hook=None) -> None:
    role = _get(s, Role, role_id)
    uses = _role_uses(s, role.id)
    if uses:
        raise InUseError(uses, f"role {role.name!r} is in use")
    s.delete(role)
    s.flush()
    _audit(audit_hook, "role.remove", role_id)


def remove_department(s: Session, department_id: uuid.UUID, audit_hook=None) -> None:
    dept = _get(s, Department, department_id)
    roles = list(s.scalars(select(Role).where(Role.department_id == dept.id)))
    uses: list[str] = []
    for role in roles:
        uses.extend(_role_uses(s, role.id))
    if uses:
        raise InUseError(uses, f"department {dept.name!r} is in use")
    # The head is a person of this department, so no person is left once the
    # roles are unused; clear the pointer before deleting.
    dept.head_person_id = None
    for role in roles:
        s.delete(role)
    s.flush()
    s.delete(dept)
    s.flush()
    _audit(audit_hook, "department.remove", department_id)


def rename_option_list(s: Session, list_id: uuid.UUID, name: str, audit_hook=None) -> OptionList:
    option_list = _get(s, OptionList, list_id)
    if option_list.system:
        raise Forbidden("system option lists cannot be renamed")
    option_list.name = name
    s.flush()
    _audit(audit_hook, "option_list.rename", option_list.id)
    return option_list


def archive_option_value(s: Session, value_id: uuid.UUID, audit_hook=None) -> OptionValue:
    value = _get(s, OptionValue, value_id)
    if value.archived_at is None:
        value.archived_at = datetime.now(timezone.utc)
        s.flush()
        _audit(audit_hook, "option_value.archive", value.id)
    return value


def set_department_head(
    s: Session, department_id: uuid.UUID, person_id: uuid.UUID, audit_hook=None
) -> Department:
    dept = _get(s, Department, department_id)
    person = _get(s, Person, person_id)
    role = s.get(Role, person.role_id)
    if role is None or role.department_id != dept.id:
        raise ValidationFailed({"person_id": "the head must belong to the department"})
    dept.head_person_id = person.id
    s.flush()
    _audit(audit_hook, "department.set_head", dept.id)
    return dept
