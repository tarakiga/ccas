"""Resolving who owns a step at a branch on a given day.

Order, exactly:
1. an active person holding the step's owner role at the branch;
2. an active person holding the owner role for all branches (``branch_id IS NULL``);
3. the same two lookups for the alternate role (source ``alternate``);
4. the department's head (when active);
5. nobody: ``(None, 'unowned')``.

A person away on the day (``away_from <= on <= away_until``) is replaced by
their stand-in when the stand-in is active and not away; otherwise they are
skipped. When several people qualify at one level, the one with the fewest
open steps wins, then by full name, then by id.
"""

import uuid
from dataclasses import dataclass
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform.items.models import ACTIVE_STEP_STATUSES, StepInstance
from app.platform.org.models import Department, Person
from app.platform.workflow.models import Step


@dataclass
class OwnerResult:
    person_id: uuid.UUID | None
    source: str


def _is_away(p: Person, on: date) -> bool:
    return (
        p.away_from is not None and p.away_until is not None
        and p.away_from <= on <= p.away_until
    )


def _available(s: Session, p: Person | None, on: date) -> Person | None:
    """``p`` itself, its stand-in when ``p`` is away, or None."""
    if p is None or p.status != "active":
        return None
    if not _is_away(p, on):
        return p
    if p.stand_in_person_id is None:
        return None
    stand_in = s.get(Person, p.stand_in_person_id)
    if stand_in is None or stand_in.status != "active" or _is_away(stand_in, on):
        return None
    return stand_in


def _open_counts(s: Session, person_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    rows = s.execute(
        select(StepInstance.owner_person_id, func.count())
        .where(
            StepInstance.owner_person_id.in_(person_ids),
            StepInstance.status.in_(ACTIVE_STEP_STATUSES),
        )
        .group_by(StepInstance.owner_person_id)
    )
    return {pid: n for pid, n in rows}


def _pick(s: Session, candidates: list[Person], on: date) -> Person | None:
    available: dict[uuid.UUID, Person] = {}
    for p in candidates:
        chosen = _available(s, p, on)
        if chosen is not None:
            available[chosen.id] = chosen
    if not available:
        return None
    counts = _open_counts(s, list(available))
    return min(available.values(), key=lambda p: (counts.get(p.id, 0), p.full_name, str(p.id)))


def _holders(s: Session, role_id: uuid.UUID, branch_id: uuid.UUID | None) -> list[Person]:
    branch_cond = Person.branch_id.is_(None) if branch_id is None else Person.branch_id == branch_id
    return list(s.scalars(
        select(Person).where(Person.role_id == role_id, Person.status == "active", branch_cond)
    ))


def resolve_owner(s: Session, *, step: Step, branch_id: uuid.UUID, on: date) -> OwnerResult:
    levels: list[tuple[uuid.UUID | None, uuid.UUID | None, str]] = [
        (step.owner_role_id, branch_id, "role_at_branch"),
        (step.owner_role_id, None, "role_all_branches"),
        (step.alternate_role_id, branch_id, "alternate"),
        (step.alternate_role_id, None, "alternate"),
    ]
    for role_id, at_branch, source in levels:
        if role_id is None:
            continue
        chosen = _pick(s, _holders(s, role_id, at_branch), on)
        if chosen is not None:
            return OwnerResult(chosen.id, source)

    dept = s.get(Department, step.department_id)
    if dept is not None and dept.head_person_id is not None:
        head = _available(s, s.get(Person, dept.head_person_id), on)
        if head is not None:
            return OwnerResult(head.id, "department_head")
    return OwnerResult(None, "unowned")
