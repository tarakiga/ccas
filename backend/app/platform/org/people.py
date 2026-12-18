"""People lifecycle: deactivation, away periods and role changes.

Deactivating a person, or moving them to a role that no longer fits, moves the
steps they own that are in progress: to the named successor when that person
can own the step, otherwise to whoever ``resolve_owner`` finds (alternate role
holder, then the department head, then nobody).
"""

import re
import uuid
from datetime import date, datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform.audit.service import SYSTEM_LABEL, Actor, record
from app.platform.calendar import calendar_for, local_date
from app.platform.errors import Conflict, NotFound, ValidationFailed
from app.platform.items.complete import can_own_step, owner_source_for
from app.platform.items.create import AREA as ITEM_AREA
from app.platform.items.models import ACTIVE_STEP_STATUSES, Item, StepInstance
from app.platform.items.owners import resolve_owner
from app.platform.org.models import THEMES, Branch, Department, Person, Role, preferences_of
from app.platform.workflow.models import Step
from app.platform.workspaces.models import Workspace

AREA = "People"
# Audit entity and action for a password reset the person asked for.
PASSWORD_ENTITY = "Password"
PASSWORD_RESET_ACTION = "Requested"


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


LAST_ADMIN_MESSAGE = "An organisation needs at least one active administrator"


def _is_active_admin(s: Session, person: Person) -> bool:
    role = s.get(Role, person.role_id)
    return person.status == "active" and role is not None and role.level == "admin"


def _keep_an_admin(s: Session, person: Person) -> None:
    """Refuse when ``person`` is the organisation's last active admin-level person.

    The active admins are locked so two admins cannot remove each other at once.
    """
    others = s.scalars(
        select(Person.id)
        .join(Role, Role.id == Person.role_id)
        .where(Person.status == "active", Role.level == "admin", Person.id != person.id)
        .with_for_update(of=Person)
    ).all()
    if not others:
        raise Conflict(LAST_ADMIN_MESSAGE)


def sweep_inactive_owners(
    s: Session, *, organisation_id: uuid.UUID, now: datetime | None = None
) -> list[StepInstance]:
    """Re-resolve in-progress steps whose owner is no longer active.

    Deactivation moves a person's steps, but a completion or reassignment racing
    with it can still hand them a newly opened step. The escalation tick runs this
    first, so such a step is moved before anyone is alerted about it. Items locked
    by someone else are skipped and picked up by the next tick. Returns the moved
    instances.
    """
    now = now or datetime.now(timezone.utc)
    stale = (
        select(StepInstance.item_id)
        .join(Person, Person.id == StepInstance.owner_person_id)
        .join(Item, Item.id == StepInstance.item_id)
        .where(
            StepInstance.organisation_id == organisation_id,
            StepInstance.status.in_(ACTIVE_STEP_STATUSES),
            StepInstance.owner_source != "automatic",
            Person.status != "active",
            Item.status == "open",
        )
        .distinct()
    )
    item_ids = sorted(s.scalars(stale))
    if not item_ids:
        return []
    items = list(s.scalars(
        select(Item)
        .where(Item.id.in_(item_ids), Item.status == "open")
        .order_by(Item.id)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    ))
    today = local_date(calendar_for(s, organisation_id), now)
    actor = Actor(person_id=None, label=SYSTEM_LABEL)
    moved: list[StepInstance] = []
    for item in items:
        instances = s.scalars(
            select(StepInstance)
            .where(
                StepInstance.item_id == item.id,
                StepInstance.status.in_(ACTIVE_STEP_STATUSES),
                StepInstance.owner_person_id.is_not(None),
                StepInstance.owner_source != "automatic",
            )
            .order_by(StepInstance.id)
            .execution_options(populate_existing=True)
        )
        workspace = s.get(Workspace, item.workspace_id)
        for inst in instances:
            old = s.get(Person, inst.owner_person_id)
            if old is not None and old.status == "active":
                continue
            step = s.get(Step, inst.step_id)
            owner = resolve_owner(s, step=step, branch_id=item.branch_id, on=today)
            inst.owner_person_id, inst.owner_source = owner.person_id, owner.source
            inst.lock_version += 1
            s.flush()
            new = s.get(Person, owner.person_id) if owner.person_id else None
            record(
                s, actor=actor, area=AREA, entity=workspace.item_one, entity_id=item.id,
                entity_label=f"{item.reference}: {step.name}", action="Step reassigned",
                changes=[("Owner", old.full_name if old else None,
                          new.full_name if new else None)],
                reason="Owner no longer active", workspace_id=workspace.id,
            )
            moved.append(inst)
    return moved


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
    if _is_active_admin(s, person):
        _keep_an_admin(s, person)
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
    if role.level != "admin" and _is_active_admin(s, person):
        _keep_an_admin(s, person)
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


# --- listing, inviting, editing and first sign-in ---------------------------------------------

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def list_people(s: Session, *, include_deactivated: bool = False) -> list[Person]:
    query = select(Person).order_by(Person.full_name, Person.email)
    if not include_deactivated:
        query = query.where(Person.status != "deactivated")
    return list(s.scalars(query))


def _clean_person_fields(
    s: Session, *, email: str, full_name: str, exclude_id: uuid.UUID | None = None
) -> tuple[str, str]:
    errors: dict[str, str] = {}
    email = (email or "").strip()
    full_name = (full_name or "").strip()
    if not _EMAIL.match(email) or len(email) > 320:
        errors["email"] = "Enter a valid email address"
    else:
        taken = select(Person.id).where(func.lower(Person.email) == email.lower())
        if exclude_id is not None:
            taken = taken.where(Person.id != exclude_id)
        if s.scalar(taken.limit(1)) is not None:
            errors["email"] = "Someone in this organisation already uses this email"
    if not full_name:
        errors["full_name"] = "Name is required"
    elif len(full_name) > 200:
        errors["full_name"] = "Keep the name under 200 characters"
    if errors:
        raise ValidationFailed(errors)
    return email, full_name


def invite_person(
    s: Session,
    *,
    actor: Actor,
    email: str,
    full_name: str,
    role_id: uuid.UUID,
    branch_id: uuid.UUID | None,
) -> Person:
    email, full_name = _clean_person_fields(s, email=email, full_name=full_name)
    errors: dict[str, str] = {}
    role = _fresh(s, Role, _as_uuid(role_id, "role_id"))
    if role is None:
        errors["role_id"] = "Unknown role"
    branch = None
    if branch_id is not None:
        branch = _fresh(s, Branch, _as_uuid(branch_id, "branch_id"))
        if branch is None or branch.archived_at is not None:
            errors["branch_id"] = "Choose a branch that is not archived"
    if errors:
        raise ValidationFailed(errors)
    person = Person(
        organisation_id=role.organisation_id, email=email, full_name=full_name,
        role_id=role.id, branch_id=branch.id if branch else None, status="invited",
    )
    s.add(person)
    s.flush()
    record(
        s, actor=actor, area=AREA, entity="Person", entity_id=person.id,
        entity_label=person.full_name, action="Invited",
        changes=[("Email", None, email), ("Role", None, role.name),
                 ("Branch", None, branch.name if branch else "All branches")],
    )
    return person


def edit_person(
    s: Session, *, actor: Actor, person_id: uuid.UUID, email: str, full_name: str
) -> Person:
    person = _person(s, person_id)
    email, full_name = _clean_person_fields(
        s, email=email, full_name=full_name, exclude_id=person.id
    )
    changes = []
    if person.email != email:
        changes.append(("Email", person.email, email))
        person.email = email
    if person.full_name != full_name:
        changes.append(("Name", person.full_name, full_name))
        person.full_name = full_name
    s.flush()
    if changes:
        record(
            s, actor=actor, area=AREA, entity="Person", entity_id=person.id,
            entity_label=person.full_name, action="Changed", changes=changes,
        )
    return person


_UNSET = object()


def set_preferences(
    s: Session, *, actor: Actor, person: Person, theme=_UNSET, email_alerts=_UNSET
) -> Person:
    """Change the person's own preferences; only the given ones change."""
    errors = {}
    if theme is not _UNSET and theme not in THEMES:
        errors["theme"] = "Choose light, dark or system."
    if email_alerts is not _UNSET and not isinstance(email_alerts, bool):
        errors["email_alerts"] = "Choose on or off."
    if errors:
        raise ValidationFailed(errors)
    before = preferences_of(person)
    after = dict(before)
    if theme is not _UNSET:
        after["theme"] = theme
    if email_alerts is not _UNSET:
        after["email_alerts"] = email_alerts
    changes = [
        (label, before[key], after[key])
        for key, label in (("theme", "Theme"), ("email_alerts", "Email alerts"))
        if before[key] != after[key]
    ]
    if not changes:
        return person
    # Only changed keys are written; keys never set keep reading as the defaults.
    # A new dict (not an in-place change) so the JSONB column is marked dirty.
    person.preferences = {**(person.preferences or {}), **{
        key: after[key] for key in ("theme", "email_alerts") if before[key] != after[key]
    }}
    s.flush()
    record(
        s, actor=actor, area=AREA, entity="Person", entity_id=person.id,
        entity_label=person.full_name, action="Preferences changed", changes=changes,
    )
    return person


def request_password_reset(s: Session, *, actor: Actor, person: Person, provider) -> None:
    """Ask the identity provider to email the person its own reset link, then audit it.

    The platform never sees a password or a reset token. A provider failure raises
    ``IdentityProviderUnavailable`` before anything is written."""
    provider.send_password_reset(person.email)
    record(
        s, actor=actor, area=AREA, entity=PASSWORD_ENTITY, entity_id=person.id,
        entity_label=person.full_name, action=PASSWORD_RESET_ACTION,
    )


def person_for_sign_in(
    s: Session, *, auth0_sub: str, email: str | None, email_verified: bool
) -> Person | None:
    """The person signing in, by identity; an invited person is linked and activated on
    first sign-in when the (verified) email matches. Returns None when nobody matches."""
    person = s.scalars(select(Person).where(Person.auth0_sub == auth0_sub).limit(1)).first()
    if person is not None or not email or not email_verified:
        return person
    person = s.scalars(
        select(Person)
        .where(
            func.lower(Person.email) == email.strip().lower(),
            Person.status == "invited",
            Person.auth0_sub.is_(None),
        )
        .with_for_update()
        .limit(1)
    ).first()
    if person is None:
        return None
    person.auth0_sub = auth0_sub
    person.status = "active"
    s.flush()
    record(
        s, actor=Actor(person_id=person.id, label=person.full_name), area=AREA,
        entity="Person", entity_id=person.id, entity_label=person.full_name,
        action="Signed in for the first time", changes=[("Status", "invited", "active")],
    )
    return person
