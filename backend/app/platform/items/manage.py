"""Managing steps and items after they have started.

Reassigning, reopening, sending back, marking a step as waiting on an external
party, and changing an item's key date. All of these lock the item row first
(like completion does) and bump ``lock_version`` on every step instance they
change, so a stale screen cannot overwrite them.

Who may: every action here needs level 2 and above (checked by the API, so a
level 1 department head or owner is refused). Within that, the head of the
step's department or a person at level ``admin``; the current owner may also
mark a step as waiting. Changing a key date is for an admin or the head of a
department that has a step in the item's workflow. Editing an item's own
values is for level 2 and above (checked by the API). Cancelling an item is
for an admin only.

Only an open item can be changed; a step of a done item may still be reopened
(which reopens the item), but nothing happens to a cancelled item any more.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, record
from app.platform.calendar import add_days, calendar_for, days_between, local_date
from app.platform.errors import Conflict, Forbidden, NotFound, ValidationFailed
from app.platform.fields.validate import validate_values
from app.platform.items.complete import (
    MAX_REASON,
    can_own_step,
    is_department_head,
    owner_source_for,
)
from app.platform.items.create import AREA
from app.platform.items.models import (
    ACTIVE_STEP_STATUSES,
    FINISHED_STEP_STATUSES,
    ITEM_UPDATED_ACTION,
    SENT_BACK_ACTION,
    SENT_BACK_FIELD,
    STEP_REOPENED_ACTION,
    Item,
    StepInstance,
)
from app.platform.items.owners import resolve_owner
from app.platform.escalation.ladder import ladder_for, level_now
from app.platform.items.targets import target_for
from app.platform.org.models import Department, OptionList, OptionValue, Person, Role
from app.platform.tenancy.models import Organisation
from app.platform.workflow.models import FieldDefinition, Step
from app.platform.workspaces.models import Workspace


def _fresh(s: Session, model, id_: uuid.UUID, *, lock: bool = False):
    stmt = select(model).where(model.id == id_).execution_options(populate_existing=True)
    if lock:
        stmt = stmt.with_for_update()
    return s.scalars(stmt).one_or_none()


def _require_open_item(item: Item, *, allow_done: bool = False) -> None:
    allowed = ("open", "done") if allow_done else ("open",)
    if item.status not in allowed:
        raise Conflict(f"this item is {item.status} and cannot be changed")


def _level(
    s: Session, item: Item, workspace: Workspace, step: Step, target: date | None, today: date
) -> int:
    """The escalation level ``step`` has reached on ``today`` with ``target``."""
    org = s.get(Organisation, item.organisation_id)
    return level_now(
        ladder_for(org, workspace), calendar_for(s, item.organisation_id), workspace,
        target_days=step.target_days, target=target, today=today,
    )


class _Ctx:
    """The locked item, the instance and everything usually needed around them."""

    def __init__(
        self, s: Session, actor_person: Person, instance_id: uuid.UUID, *,
        allow_done: bool = False,
    ):
        self.s = s
        inst = _fresh(s, StepInstance, instance_id)
        if inst is None:
            raise NotFound("step not found")
        self.item = _fresh(s, Item, inst.item_id, lock=True)
        _require_open_item(self.item, allow_done=allow_done)
        self.inst = _fresh(s, StepInstance, instance_id)
        self.step = s.get(Step, self.inst.step_id)
        self.workspace = s.get(Workspace, self.item.workspace_id)
        self.actor = _fresh(s, Person, actor_person.id)
        if self.actor is None or self.actor.status != "active":
            raise Forbidden("you cannot manage this step")
        self.audit_actor = Actor(person_id=self.actor.id, label=self.actor.full_name)

    def label(self) -> str:
        return f"{self.item.reference}: {self.step.name}"

    def record(self, action: str, *, changes=(), reason: str | None = None) -> None:
        record(
            self.s, actor=self.audit_actor, area=AREA, entity=self.workspace.item_one,
            entity_id=self.item.id, entity_label=self.label(), action=action,
            changes=changes, reason=reason, workspace_id=self.workspace.id,
        )


def _is_admin(s: Session, person: Person) -> bool:
    role = s.get(Role, person.role_id)
    return role is not None and role.level == "admin"


def _require_manager(s: Session, ctx: _Ctx) -> None:
    if not (_is_admin(s, ctx.actor) or is_department_head(s, ctx.actor, ctx.step)):
        raise Forbidden("only the department head or an admin can do this")


def _reason(reason: str | None, *, required: bool = True) -> str | None:
    text = (reason or "").strip()
    if not text:
        if required:
            raise ValidationFailed({"reason": "Give a reason"})
        return None
    if len(text) > MAX_REASON:
        raise ValidationFailed({"reason": f"Keep the reason under {MAX_REASON} characters"})
    return text


def check_reason(reason: str | None) -> str:
    """A required reason, trimmed, else a 422 on ``reason`` (blank, or too long)."""
    return _reason(reason)


def _name(s: Session, person_id: uuid.UUID | None) -> str | None:
    person = s.get(Person, person_id) if person_id else None
    return person.full_name if person else None


def _as_uuid(value, name: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        raise ValidationFailed({name: "Invalid id"}) from None


# --- reassign ---------------------------------------------------------------------------------


def reassign_step(
    s: Session,
    *,
    actor_person: Person,
    instance_id: uuid.UUID,
    to_person_id: uuid.UUID,
    reason: str,
    now: datetime | None = None,
) -> StepInstance:
    ctx = _Ctx(s, actor_person, instance_id)
    _require_manager(s, ctx)
    reason = _reason(reason)
    inst = ctx.inst
    if inst.status not in ACTIVE_STEP_STATUSES:
        raise Conflict("only a step that is in progress can be reassigned")
    target = _fresh(s, Person, _as_uuid(to_person_id, "to_person_id"))
    if target is None or not can_own_step(s, target, ctx.step, ctx.item):
        raise ValidationFailed(
            {"to_person_id": "Choose an active person who can own this step"}
        )
    before = _name(s, inst.owner_person_id)
    inst.owner_person_id = target.id
    inst.owner_source = owner_source_for(s, target, ctx.step, ctx.item)
    inst.lock_version += 1
    s.flush()
    ctx.record("Step reassigned", changes=[("Owner", before, target.full_name)], reason=reason)
    return inst


# --- reopen and send back ---------------------------------------------------------------------


def _successors(steps: list[Step], key: str) -> set[str]:
    """Keys of every step that depends on ``key``, directly or through others."""
    found: set[str] = set()
    todo = [key]
    while todo:
        current = todo.pop()
        for step in steps:
            if current in step.after_keys and step.key not in found:
                found.add(step.key)
                todo.append(step.key)
    return found


def _predecessors(steps: list[Step], key: str) -> set[str]:
    by_key = {st.key: st for st in steps}
    found: set[str] = set()
    todo = [key]
    while todo:
        current = todo.pop()
        for k in by_key[current].after_keys:
            if k not in found:
                found.add(k)
                todo.append(k)
    return found


def _reopen(
    s: Session, ctx: _Ctx, inst: StepInstance, step: Step, *, steps: list[Step],
    instances: dict[uuid.UUID, StepInstance], today: date, now: datetime,
) -> bool:
    """Reopen the finished ``inst`` and return later steps in progress to pending.

    Returns True when the item itself went from done back to open.
    """
    cal = calendar_for(s, ctx.item.organisation_id)
    by_key = {st.key: instances[st.id] for st in steps}
    inst.status = "open"
    inst.completed_at = None
    inst.completed_by = None
    inst.done_on = None
    inst.backdated = False
    inst.on_behalf_reason = None
    inst.opened_at = now
    inst.escalation_level = 0
    _clear_waiting(inst)
    inst.lock_version += 1
    if step.automatic:
        inst.owner_person_id, inst.owner_source, inst.target_date = None, "automatic", None
    else:
        owner = resolve_owner(s, step=step, branch_id=ctx.item.branch_id, on=today)
        inst.owner_person_id, inst.owner_source = owner.person_id, owner.source
        done_days = [
            by_key[k].done_on for k in step.after_keys if by_key[k].done_on is not None
        ]
        inst.target_date = target_for(
            cal, ctx.workspace, step, opened_on=today, item=ctx.item,
            previous_done_on=max(done_days) if done_days else None,
        )
    for key in _successors(steps, step.key):
        later = by_key[key]
        if later.status in ACTIVE_STEP_STATUSES:
            _make_pending(later)
    reopened_item = ctx.item.status == "done"
    if reopened_item:
        ctx.item.status = "open"
    s.flush()
    return reopened_item


def _make_pending(inst: StepInstance) -> None:
    inst.status = "pending"
    inst.owner_person_id = None
    inst.owner_source = "unowned"
    inst.target_date = None
    inst.opened_at = None
    inst.escalation_level = 0
    _clear_waiting(inst)
    inst.lock_version += 1


def _item_steps(s: Session, item: Item):
    steps = list(s.scalars(
        select(Step).where(Step.version_id == item.version_id).order_by(Step.position)
    ))
    instances = {
        i.step_id: i
        for i in s.scalars(
            select(StepInstance)
            .where(StepInstance.item_id == item.id)
            .execution_options(populate_existing=True)
        )
    }
    return steps, instances


def _today(s: Session, item: Item, now: datetime) -> date:
    return local_date(calendar_for(s, item.organisation_id), now)


def reopen_step(
    s: Session,
    *,
    actor_person: Person,
    instance_id: uuid.UUID,
    reason: str,
    now: datetime | None = None,
) -> StepInstance:
    now = now or datetime.now(timezone.utc)
    ctx = _Ctx(s, actor_person, instance_id, allow_done=True)
    _require_manager(s, ctx)
    reason = _reason(reason)
    inst = ctx.inst
    if inst.status not in FINISHED_STEP_STATUSES:
        raise Conflict("only a completed or skipped step can be reopened")
    if ctx.step.automatic and ctx.step.kit is None:
        raise ValidationFailed({"instance_id": "An automatic step cannot be reopened"})
    before = inst.status
    steps, instances = _item_steps(s, ctx.item)
    item_reopened = _reopen(
        s, ctx, inst, ctx.step, steps=steps, instances=instances,
        today=_today(s, ctx.item, now), now=now,
    )
    changes = [("Status", before, "open")]
    ctx.record(STEP_REOPENED_ACTION, changes=changes, reason=reason)
    if item_reopened:
        record(
            s, actor=ctx.audit_actor, area=AREA, entity=ctx.workspace.item_one,
            entity_id=ctx.item.id, entity_label=ctx.item.reference, action="Reopened",
            changes=[("Status", "done", "open")], reason=reason, workspace_id=ctx.workspace.id,
        )
    return inst


def send_back(
    s: Session,
    *,
    actor_person: Person,
    instance_id: uuid.UUID,
    to_step_key: str,
    reason: str,
    now: datetime | None = None,
) -> StepInstance:
    """Reopen an earlier step this one depends on; this step returns to pending."""
    now = now or datetime.now(timezone.utc)
    ctx = _Ctx(s, actor_person, instance_id)
    _require_manager(s, ctx)
    reason = _reason(reason)
    inst = ctx.inst
    if inst.status not in ACTIVE_STEP_STATUSES:
        raise Conflict("only a step that is in progress can be sent back")
    steps, instances = _item_steps(s, ctx.item)
    earlier = _predecessors(steps, ctx.step.key)
    if to_step_key not in earlier:
        raise ValidationFailed(
            {"to_step_key": "Choose an earlier step that this step depends on"}
        )
    target_step = next(st for st in steps if st.key == to_step_key)
    target = instances[target_step.id]
    if target.status not in FINISHED_STEP_STATUSES:
        raise ValidationFailed({"to_step_key": "That step has not been completed"})
    if target_step.automatic and target_step.kit is None:
        raise ValidationFailed({"to_step_key": "An automatic step cannot be reopened"})
    _reopen(
        s, ctx, target, target_step, steps=steps, instances=instances,
        today=_today(s, ctx.item, now), now=now,
    )
    if inst.status != "pending":
        _make_pending(inst)
        s.flush()
    ctx.record(
        SENT_BACK_ACTION, changes=[(SENT_BACK_FIELD, None, target_step.name)], reason=reason
    )
    return target


# --- waiting on an external party -------------------------------------------------------------


def _clear_waiting(inst: StepInstance) -> None:
    inst.waiting_since = None
    inst.waiting_party_value_id = None
    inst.waiting_expected_on = None


def _option_value_in(
    s: Session, value_id, list_key: str, field: str, message: str
) -> OptionValue:
    """An active value of the organisation's list with ``list_key``, else a 422 on ``field``."""
    value = s.get(OptionValue, _as_uuid(value_id, field))
    option_list = s.get(OptionList, value.list_id) if value is not None else None
    if option_list is None or option_list.key != list_key or value.archived_at is not None:
        raise ValidationFailed({field: message})
    return value


def option_label(s: Session, value_id: uuid.UUID | None) -> str | None:
    value = s.get(OptionValue, value_id) if value_id else None
    return value.label if value else None


def option_labels(s: Session, value_ids) -> dict[uuid.UUID, str]:
    """``option_label`` for many values in one query (for lists)."""
    ids = {v for v in value_ids if v is not None}
    if not ids:
        return {}
    rows = s.execute(
        select(OptionValue.id, OptionValue.label).where(OptionValue.id.in_(ids))
    ).all()
    return dict(rows)


def set_waiting(
    s: Session,
    *,
    actor_person: Person,
    instance_id: uuid.UUID,
    waiting: bool,
    note: str | None,
    party_value_id: uuid.UUID | None = None,
    expected_on: date | None = None,
    now: datetime | None = None,
) -> StepInstance:
    """Waiting pauses the clock: on resuming, the target moves forward by the days
    spent waiting (counted in the workspace's mode) and the level is re-evaluated.

    Starting to wait needs who the step waits on (a value of the ``waiting_on``
    list) and when it is expected (today or later, in the organisation's time
    zone). Resuming clears both."""
    now = now or datetime.now(timezone.utc)
    ctx = _Ctx(s, actor_person, instance_id)
    inst = ctx.inst
    if inst.owner_person_id != ctx.actor.id:
        _require_manager(s, ctx)
    note = _reason(note, required=False)
    cal = calendar_for(s, ctx.item.organisation_id)
    today = local_date(cal, now)
    party = None
    if waiting:
        errors = {}
        if party_value_id is None:
            errors["party_value_id"] = "Choose who you are waiting on."
        if expected_on is None:
            errors["expected_on"] = "Choose a date for when you expect it."
        elif expected_on < today:
            errors["expected_on"] = "Choose today or a later date."
        if errors:
            raise ValidationFailed(errors)
        party = _option_value_in(
            s, party_value_id, "waiting_on", "party_value_id", "Choose who you are waiting on."
        )
    expected, new = ("open", "waiting_external") if waiting else ("waiting_external", "open")
    if inst.status != expected:
        raise Conflict(
            "this step is not in progress" if waiting else "this step is not waiting"
        )
    changes: list[tuple] = [("Status", expected, new)]
    inst.status = new
    if waiting:
        inst.waiting_since = today
        inst.waiting_party_value_id = party.id
        inst.waiting_expected_on = expected_on
        changes += [("Waiting on", None, party.label), ("Expected on", None, expected_on)]
    else:
        before = inst.target_date
        mode = ctx.workspace.on_time.get("mode", "working")
        spent = (
            max(days_between(cal, inst.waiting_since, today, mode), 0)
            if inst.waiting_since is not None else 0
        )
        if before is not None and spent:
            inst.target_date = add_days(cal, before, spent, mode)
        changes += [
            ("Waiting on", option_label(s, inst.waiting_party_value_id), None),
            ("Expected on", inst.waiting_expected_on, None),
        ]
        _clear_waiting(inst)
        # Outside the tick a level may only go down; the tick raises it and alerts.
        inst.escalation_level = min(inst.escalation_level, _level(
            s, ctx.item, ctx.workspace, ctx.step, inst.target_date, today
        ))
        changes.append(("Target date", before, inst.target_date))
    inst.lock_version += 1
    s.flush()
    ctx.record(
        "Waiting on external party" if waiting else "No longer waiting",
        changes=changes, reason=note,
    )
    return inst


# --- key dates --------------------------------------------------------------------------------


def change_key_date(
    s: Session,
    *,
    actor_person: Person,
    item_id: uuid.UUID,
    new_date: date,
    reason: str,
    now: datetime | None = None,
) -> Item:
    now = now or datetime.now(timezone.utc)
    item = _fresh(s, Item, item_id, lock=True)
    if item is None:
        raise NotFound("item not found")
    _require_open_item(item)
    actor = _fresh(s, Person, actor_person.id)
    if actor is None or actor.status != "active":
        raise Forbidden("you cannot change this key date")
    workspace = s.get(Workspace, item.workspace_id)
    is_admin = _is_admin(s, actor)
    if not is_admin:
        heads_here = s.scalar(
            select(Department.id)
            .join(Step, Step.department_id == Department.id)
            .where(Step.version_id == item.version_id, Department.head_person_id == actor.id)
            .limit(1)
        )
        if heads_here is None:
            raise Forbidden("only a department head or an admin can change the key date")
    reason = _reason(reason)
    key_field = s.scalars(
        select(FieldDefinition).where(
            FieldDefinition.version_id == item.version_id,
            FieldDefinition.step_id.is_(None),
            FieldDefinition.key_date.is_(True),
        )
    ).first()
    if key_field is None:
        raise ValidationFailed({"new_date": "This workflow has no key date"})
    limit = workspace.on_time.get("max_key_date_changes")
    if limit is not None and item.key_date_changes + 1 > int(limit) and not is_admin:
        raise Forbidden("the key date has been changed the maximum number of times")

    before = item.key_date
    item.key_date = new_date
    item.values = {**item.values, key_field.key: new_date.isoformat()}
    item.key_date_changes += 1
    if workspace.deadline:
        item.deadline = new_date + timedelta(days=int(workspace.deadline["days_after_key_date"]))
    s.flush()

    if workspace.on_time.get("clock") == "key_date":
        cal = calendar_for(s, item.organisation_id)
        today = local_date(cal, now)
        steps, instances = _item_steps(s, item)
        by_key = {st.key: instances[st.id] for st in steps}
        for step in steps:
            inst = instances[step.id]
            if inst.status not in ACTIVE_STEP_STATUSES or step.automatic:
                continue
            done_days = [
                by_key[k].done_on for k in step.after_keys if by_key[k].done_on is not None
            ]
            inst.target_date = target_for(
                cal, workspace, step,
                opened_on=local_date(cal, inst.opened_at or now), item=item,
                previous_done_on=max(done_days) if done_days else None,
            )
            # A new target means a new level (usually back to 0). Outside the tick a
            # level may only go down; the tick raises it and creates the alerts.
            inst.escalation_level = min(
                inst.escalation_level,
                _level(s, item, workspace, step, inst.target_date, today),
            )
            inst.lock_version += 1
        s.flush()

    record(
        s, actor=Actor(person_id=actor.id, label=actor.full_name), area=AREA,
        entity=workspace.item_one, entity_id=item.id, entity_label=item.reference,
        action="Key date changed",
        changes=[(key_field.label, before, new_date)], reason=reason,
        workspace_id=workspace.id,
    )
    return item


# --- editing an item's values -----------------------------------------------------------------

NOT_OPEN = "This item is no longer open."


def edit_item(s: Session, *, actor: Actor, item_id: uuid.UUID, values: dict) -> Item:
    """Change the item's own values (the caller checks the level).

    Only item fields other than the key date are editable: step fields, the key
    date (see ``change_key_date``) and the branch are reported as unknown fields
    by the validator. Keys left out keep their value; an empty value clears an
    optional field. One ``Updated`` entry lists the changed fields; nothing
    changed writes nothing.
    """
    item = _fresh(s, Item, item_id, lock=True)
    if item is None:
        raise NotFound("item not found")
    if item.status != "open":
        raise Conflict(NOT_OPEN)
    editable = [
        f for f in s.scalars(
            select(FieldDefinition)
            .where(FieldDefinition.version_id == item.version_id,
                   FieldDefinition.step_id.is_(None))
            .order_by(FieldDefinition.position)
        )
        if not f.key_date
    ]
    keys = {f.key for f in editable}
    current = {k: v for k, v in (item.values or {}).items() if k in keys}
    # Unchanged values are kept as stored (see ``validate_values``), so only what the
    # edit changes is checked and compared for the audit entry.
    cleaned = validate_values(
        s, editable, {**current, **values}, on_create=False, stored=current
    )
    changes = [
        (f.label, current.get(f.key), cleaned.get(f.key))
        for f in editable if current.get(f.key) != cleaned.get(f.key)
    ]
    if not changes:
        return item
    kept = {k: v for k, v in (item.values or {}).items() if k not in keys}
    item.values = {**kept, **cleaned}
    s.flush()
    workspace = s.get(Workspace, item.workspace_id)
    record(
        s, actor=actor, area=AREA, entity=workspace.item_one, entity_id=item.id,
        entity_label=item.reference, action=ITEM_UPDATED_ACTION, changes=changes,
        workspace_id=workspace.id,
    )
    return item


# --- cancelling an item -----------------------------------------------------------------------


def cancel_item(
    s: Session,
    *,
    actor: Actor,
    actor_person: Person,
    item_id: uuid.UUID,
    reason: str,
    now: datetime | None = None,
) -> Item:
    """Cancel an open item (admin only). Its step instances are left as they are;
    escalation, views, the digest and personal work lists only follow open items."""
    item = _fresh(s, Item, item_id, lock=True)
    if item is None:
        raise NotFound("item not found")
    person = _fresh(s, Person, actor_person.id)
    if person is None or person.status != "active" or not _is_admin(s, person):
        raise Forbidden("only an admin can cancel an item")
    reason = _reason(reason)
    if item.status != "open":
        raise Conflict("only an open item can be cancelled")
    workspace = s.get(Workspace, item.workspace_id)
    item.status = "cancelled"
    s.flush()
    record(
        s, actor=actor, area=AREA, entity=workspace.item_one, entity_id=item.id,
        entity_label=item.reference, action="Cancelled",
        changes=[("Status", "open", "cancelled")], reason=reason, workspace_id=workspace.id,
    )
    return item
