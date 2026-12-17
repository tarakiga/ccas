"""Permission levels: ``1 < 2 < 3 < admin``; ``auditor`` stands apart.

``require(level)`` is a dependency factory returning the current person when
their role's level is enough. An auditor passes only ``require('auditor')``
(audit trail reads), which admins pass too.
"""

from typing import Callable, Literal

from fastapi import Depends
from sqlalchemy.orm import Session

from app.platform.auth.identity import current_person, tenant_session
from app.platform.errors import Forbidden
from app.platform.org.models import Person, Role

Level = Literal["1", "2", "3", "admin", "auditor"]

RANK = {"1": 1, "2": 2, "3": 3, "admin": 4}


def level_of(s: Session, person: Person) -> str | None:
    role = s.get(Role, person.role_id)
    return role.level if role is not None else None


def allows(have: str | None, need: Level) -> bool:
    if need == "auditor":
        return have in ("auditor", "admin")
    if need not in RANK:
        raise ValueError(f"unknown level {need!r}")
    return have in RANK and RANK[have] >= RANK[need]


def require(level: Level) -> Callable[..., Person]:
    if level != "auditor" and level not in RANK:
        raise ValueError(f"unknown level {level!r}")

    def dependency(
        person: Person = Depends(current_person), s: Session = Depends(tenant_session)
    ) -> Person:
        if not allows(level_of(s, person), level):
            raise Forbidden("Your role does not allow this")
        return person

    dependency.__name__ = f"require_{level}"
    return dependency
