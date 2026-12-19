"""Completing (or skipping) an open step instance.

Who may complete:
- the instance's current owner;
- an active person holding the step's owner or alternate role whose branch is
  the item's branch or all branches;
- the head of the step's department, from level 2 (ruling R7: level 1
  completes only as owner or role holder);
- a person at level ``admin`` who is none of those, only with a non-empty
  ``on_behalf_reason`` (stored on the instance and in the audit entry).
Anyone else, and any deactivated person, is refused. Level 1 completes as of
today only: any other ``done_on`` is refused (403).

The status change is one conditional UPDATE guarded by ``lock_version`` and
``status = 'open'``; zero rows means someone else got there first
(``Conflict``). The item row is locked first so completions on one item are
serialised and successors are opened once.
"""

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, record
from app.platform.calendar import calendar_for, local_date
from app.platform.errors import Conflict, Forbidden, NotFound, ValidationFailed
from app.platform.fields.validate import validate_values
from app.platform.items.create import AREA, open_ready_steps
from app.platform.items.models import BACKDATED_FIELD, Item, StepInstance
from app.platform.org.models import Department, OptionList, OptionValue, Person, Role
from app.platform.workflow.models import FieldDefinition, Step
from app.platform.workspaces.models import Workspace

# audit_entry.reason is String(1000).
MAX_REASON = 1000


def _fresh(s: Session, model, id_: uuid.UUID, *, lock: bool = False):
    stmt = select(model).where(model.id == id_).execution_options(populate_existing=True)
    if lock:
        stmt = stmt.with_for_update()
    return s.scalars(stmt).one_or_none()


def holds_step_role(person: Person, step: Step, item: Item) -> bool:
    """Whether ``person`` holds the step's owner or alternate role at the item's branch."""
    return person.role_id in (step.owner_role_id, step.alternate_role_id) and (
        person.branch_id is None or person.branch_id == item.branch_id
    )


def is_department_head(s: Session, person: Person, step: Step) -> bool:
    dept = s.get(Department, step.department_id)
    return dept is not None and dept.head_person_id == person.id


def can_own_step(s: Session, person: Person, step: Step, item: Item) -> bool:
    """Whether an active ``person`` may own ``step``: role holder at the branch, or head."""
    return person.status == "active" and (
        holds_step_role(person, step, item) or is_department_head(s, person, step)
    )


def owner_source_for(s: Session, person: Person, step: Step, item: Item) -> str:
    """The owner_source describing why ``person`` owns ``step`` on ``item``."""
    at_branch = person.branch_id is not None and person.branch_id == item.branch_id
    all_branches = person.branch_id is None
    if person.role_id == step.owner_role_id:
        if at_branch:
            return "role_at_branch"
        if all_branches:
            return "role_all_branches"
    if person.role_id == step.alternate_role_id and (at_branch or all_branches):
        return "alternate"
    return "department_head"


def _on_behalf_reason(
    s: Session, actor: Person, inst: StepInstance, step: Step, item: Item, reason: str | None
) -> str | None:
    """None when ``actor`` may complete in their own right, else the checked reason."""
    if actor.status != "active":
        raise Forbidden("deactivated people cannot complete steps")
    if inst.owner_person_id == actor.id or holds_step_role(actor, step, item):
        return None
    level = _level_of(s, actor)
    # Ruling R7: level 1 completes only as owner or role holder, never as head.
    if level != "1" and is_department_head(s, actor, step):
        return None
    if level != "admin":
        raise Forbidden("you cannot complete this step")
    if reason is None or not reason.strip():
        raise ValidationFailed(
            {"on_behalf_reason": "Give a reason to complete this step on someone's behalf"}
        )
    if len(reason.strip()) > MAX_REASON:
        raise ValidationFailed({"on_behalf_reason": f"Keep the reason under {MAX_REASON} characters"})
    return reason.strip()


def _level_of(s: Session, person: Person) -> str | None:
    role = s.get(Role, person.role_id)
    return role.level if role is not None else None


def _delay_reason_label(s: Session, value_id) -> str | None:
    """The label of an active value of the ``delay_reason`` list, else a 422."""
    if value_id is None:
        return None
    message = {"delay_reason_value_id": "Choose a reason from the list."}
    try:
        value = s.get(OptionValue, uuid.UUID(str(value_id)))
    except ValueError:
        raise ValidationFailed(message) from None
    option_list = s.get(OptionList, value.list_id) if value is not None else None
    if option_list is None or option_list.key != "delay_reason" or value.archived_at is not None:
        raise ValidationFailed(message)
    return value.label


def _note(note: str | None) -> str | None:
    text = (note or "").strip()
    if len(text) > MAX_REASON:
        raise ValidationFailed({"note": f"Keep the note under {MAX_REASON} characters"})
    return text or None


def complete_step(
    s: Session,
    *,
    actor_person: Person,
    instance_id: uuid.UUID,
    lock_version: int,
    values: dict,
    done_on: date | None = None,
    on_behalf_reason: str | None = None,
    skip: bool = False,
    delay_reason_value_id: uuid.UUID | None = None,
    note: str | None = None,
    now: datetime | None = None,
) -> list[StepInstance]:
    """Complete (or, for an optional step, skip) one open step instance.

    A delay reason (a value of the ``delay_reason`` list) and a note are only
    recorded in the audit entry: the reason as a change row, the note as the
    entry's reason. With both a note and an on-behalf reason, the on-behalf
    reason becomes a change row instead.

    Returns the step instances newly opened as a result.
    """
    now = now or datetime.now(timezone.utc)
    inst = _fresh(s, StepInstance, instance_id)
    if inst is None:
        raise NotFound("step not found")
    # Serialise completions on the same item.
    item = _fresh(s, Item, inst.item_id, lock=True)
    if item.status != "open":
        raise Conflict(f"this item is {item.status} and cannot be changed")
    inst = _fresh(s, StepInstance, instance_id)
    step = s.get(Step, inst.step_id)
    if step.kit is not None:
        raise Forbidden(f"completed by {step.kit}")

    actor = _fresh(s, Person, actor_person.id)
    if actor is None:
        raise Forbidden("unknown person")
    reason = _on_behalf_reason(s, actor, inst, step, item, on_behalf_reason)

    if inst.status != "open" or inst.lock_version != lock_version:
        raise Conflict("this step has changed; reload and try again")

    if skip and not step.optional:
        raise ValidationFailed({"skip": "This step is required and cannot be skipped"})
    delay_reason = _delay_reason_label(s, delay_reason_value_id)
    note = _note(note)

    cal = calendar_for(s, item.organisation_id)
    today = local_date(cal, now)
    done_on = done_on or today
    if done_on != today and _level_of(s, actor) == "1":
        # Ruling R7: level 1 completes as of today, never backdated.
        raise Forbidden("your role cannot set the completion date")
    if done_on > today:
        raise ValidationFailed({"done_on": "The completion date cannot be in the future"})
    if inst.opened_at is not None and done_on < local_date(cal, inst.opened_at):
        raise ValidationFailed(
            {"done_on": "The completion date cannot be before the step started"}
        )

    fields = list(s.scalars(
        select(FieldDefinition)
        .where(FieldDefinition.step_id == step.id)
        .order_by(FieldDefinition.position)
    ))
    if skip:
        # Nothing is required when skipping; anything given is still checked.
        given = [f for f in fields if f.key in values]
        cleaned = validate_values(s, given, values, on_create=False)
    else:
        cleaned = validate_values(s, fields, values, on_create=False)

    result = s.execute(
        update(StepInstance)
        .where(
            StepInstance.id == inst.id,
            StepInstance.lock_version == lock_version,
            StepInstance.status == "open",
        )
        .values(
            status="skipped" if skip else "done",
            lock_version=StepInstance.lock_version + 1,
            completed_at=now,
            completed_by=actor.id,
            done_on=done_on,
            backdated=done_on < today,
            on_behalf_reason=reason,
            values=cleaned,
        )
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        raise Conflict("this step has changed; reload and try again")
    s.refresh(inst)

    workspace = s.get(Workspace, item.workspace_id)
    audit_actor = Actor(person_id=actor.id, label=actor.full_name)
    labels = {f.key: f.label for f in fields}
    changes = [(labels[k], None, v) for k, v in cleaned.items()]
    if delay_reason is not None:
        changes.append(("Delay reason", None, delay_reason))
    if done_on < today:
        changes.append((BACKDATED_FIELD, None, done_on))
    entry_reason = reason
    if note is not None:
        if reason is not None:
            changes.append(("On behalf reason", None, reason))
        entry_reason = note
    record(
        s, actor=audit_actor, area=AREA, entity=workspace.item_one, entity_id=item.id,
        entity_label=f"{item.reference}: {step.name}",
        action="Step skipped" if skip else "Step completed",
        changes=changes, reason=entry_reason, workspace_id=workspace.id,
    )

    was_open = item.status == "open"
    opened = open_ready_steps(s, item, today=today, now=now)
    if was_open and item.status == "done":
        record(
            s, actor=audit_actor, area=AREA, entity=workspace.item_one, entity_id=item.id,
            entity_label=item.reference, action="Completed", workspace_id=workspace.id,
            changes=[("Status", "open", "done")],
        )
    return opened
