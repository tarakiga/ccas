"""People lifecycle: deactivation, away periods and role changes.

Deactivating a person, or moving them to a role that no longer fits, moves the
steps they own that are in progress: to the named successor when that person
can own the step, otherwise to whoever ``resolve_owner`` finds (alternate role
holder, then the department head, then nobody).
"""

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, record
from app.platform.calendar import calendar_for, local_date
from app.platform.errors import NotFound, ValidationFailed
from app.platform.items.complete import can_own_step, owner_source_for
from app.platform.items.create import AREA as ITEM_AREA
from app.platform.items.models import ACTIVE_STEP_STATUSES, Item, StepInstance
from app.platform.items.owners import resolve_owner
from app.platform.org.models import Branch, Department, Person, Role
from app.platform.workflow.models import Step
from app.platform.workspaces.models import Workspace

AREA = "People"


def _fresh(s: Session, model, id_: uuid.UUID, *, lock: bool = False):
    stmt = select(model).where(model.id == id_).execution_options(populate_existing=True)
    if lock:
        stmt = stmt.with_for_update()
    return s.scalars(stmt).one_or_none()


def _person(s: Session, person_id: uuid.UUID, name: str = "person_id") -> Person:
    person = _fresh(s, Person, _as_uuid(person_id, name))
    if person is None:
        raise NotFound("person not found")
    return person


def _move_open_steps(
    s: Session,
    *,
    person: Person,
    successor: Person | None,
    only_ineligible: bool,
    reason: str,
    actor: Actor,
    now: datetime,
) -> None:
    rows = s.execute(
        select(StepInstance.id, StepInstance.item_id)
        .where(
            StepInstance.owner_person_id == person.id,
            StepInstance.status.in_(ACTIVE_STEP_STATUSES),
        )
        .order_by(StepInstance.item_id, StepInstance.id)
    ).all()
    if not rows:
        return
    cal = calendar_for(s, person.organisation_id)
    today = local_date(cal, now)
    # Lock items in a stable order so concurrent completions on them wait.
    items = {
        item_id: _fresh(s, Item, item_id, lock=True)
        for item_id in sorted({item_id for _, item_id in rows})
    }
    for inst_id, item_id in rows:
        inst = _fresh(s, StepInstance, inst_id)
        if inst.owner_person_id != person.id or inst.status not in ACTIVE_STEP_STATUSES:
            continue
        item = items[item_id]
        step = s.get(Step, inst.step_id)
        if only_ineligible and can_own_step(s, person, step, item):
            source = owner_source_for(s, person, step, item)
            if inst.owner_source != source:
                inst.owner_source = source
                inst.lock_version += 1
                s.flush()
            continue
        if successor is not None and can_own_step(s, successor, step, item):
            new_owner, source = successor.id, owner_source_for(s, successor, step, item)
        else:
            owner = resolve_owner(s, step=step, branch_id=item.branch_id, on=today)
            new_owner, source = owner.person_id, owner.source
        before = inst.owner_person_id
        inst.owner_person_id = new_owner
        inst.owner_source = source
        inst.lock_version += 1
        s.flush()
        workspace = s.get(Workspace, item.workspace_id)
        new = s.get(Person, new_owner) if new_owner else None
        record(
            s, actor=actor, area=AREA, entity=workspace.item_one, entity_id=item.id,
            entity_label=f"{item.reference}: {step.name}", action="Step reassigned",
            changes=[("Owner", person.full_name if before == person.id else None,
                      new.full_name if new else None)],
            reason=reason, workspace_id=workspace.id,
        )


def deactivate_person(
    s: Session,
    *,
    actor: Actor,
    person_id: uuid.UUID,
    successor_person_id: uuid.UUID | None,
    now: datetime | None = None,
) -> Person:
    now = now or datetime.now(timezone.utc)
    person = _person(s, person_id)
    successor = None
    if successor_person_id is not None:
        successor = _person(s, successor_person_id, "successor_person_id")
        if successor.id == person.id or successor.status != "active":
            raise ValidationFailed(
                {"successor_person_id": "Choose a different active person as successor"}
            )
    before = person.status
    person.status = "deactivated"
    person.successor_person_id = successor.id if successor else None
    s.flush()
    record(
        s, actor=actor, area=AREA, entity="Person", entity_id=person.id,
        entity_label=person.full_name, action="Deactivated",
        changes=[("Status", before, "deactivated"),
                 ("Successor", None, successor.full_name if successor else None)],
    )
    for dept in s.scalars(select(Department).where(Department.head_person_id == person.id)):
        dept.head_person_id = None
        s.flush()
        record(
            s, actor=actor, area=AREA, entity="Department", entity_id=dept.id,
            entity_label=dept.name, action="Department head cleared",
            changes=[("Head", person.full_name, None)], reason="Head deactivated",
        )
    _move_open_steps(
        s, person=person, successor=successor, only_ineligible=False,
        reason="Owner deactivated", actor=actor, now=now,
    )
    return person


def set_away(
    s: Session,
    *,
    actor: Actor,
    person_id: uuid.UUID,
    from_: date,
    until: date,
    stand_in_person_id: uuid.UUID | None,
) -> Person:
    person = _person(s, person_id)
    if from_ > until:
        raise ValidationFailed({"until": "The end date cannot be before the start date"})
    stand_in = None
    if stand_in_person_id is not None:
        stand_in = _fresh(s, Person, _as_uuid(stand_in_person_id, "stand_in_person_id"))
        if stand_in is None or stand_in.id == person.id or stand_in.status != "active":
            raise ValidationFailed(
                {"stand_in_person_id": "Choose a different active person as stand-in"}
            )
    before = (person.away_from, person.away_until, person.stand_in_person_id)
    person.away_from, person.away_until = from_, until
    person.stand_in_person_id = stand_in.id if stand_in else None
    s.flush()
    old_stand_in = s.get(Person, before[2]) if before[2] else None
    record(
        s, actor=actor, area=AREA, entity="Person", entity_id=person.id,
        entity_label=person.full_name, action="Away set",
        changes=[
            ("Away from", before[0], from_),
            ("Away until", before[1], until),
            ("Stand-in", old_stand_in.full_name if old_stand_in else None,
             stand_in.full_name if stand_in else None),
        ],
    )
    return person


def change_role(
    s: Session,
    *,
    actor: Actor,
    person_id: uuid.UUID,
    role_id: uuid.UUID,
    branch_id: uuid.UUID | None,
    now: datetime | None = None,
) -> Person:
    now = now or datetime.now(timezone.utc)
    person = _person(s, person_id)
    role = _fresh(s, Role, _as_uuid(role_id, "role_id"))
    errors: dict[str, str] = {}
    if role is None:
        errors["role_id"] = "Unknown role"
    branch = None
    if branch_id is not None:
        branch = _fresh(s, Branch, _as_uuid(branch_id, "branch_id"))
        if branch is None or branch.archived_at is not None:
            errors["branch_id"] = "Choose a branch that is not archived"
    if errors:
        raise ValidationFailed(errors)
    old_role = s.get(Role, person.role_id)
    old_branch = s.get(Branch, person.branch_id) if person.branch_id else None
    person.role_id = role.id
    person.branch_id = branch.id if branch else None
    s.flush()
    changes = []
    if old_role.id != role.id:
        changes.append(("Role", old_role.name, role.name))
    if old_branch != branch:
        changes.append((
            "Branch", old_branch.name if old_branch else "All branches",
            branch.name if branch else "All branches",
        ))
    if changes:
        record(
            s, actor=actor, area=AREA, entity="Person", entity_id=person.id,
            entity_label=person.full_name, action="Role changed", changes=changes,
        )
    _move_open_steps(
        s, person=person, successor=None, only_ineligible=True,
        reason="Role changed", actor=actor, now=now,
    )
    return person


def _as_uuid(value, name: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        raise ValidationFailed({name: "Invalid id"}) from None
