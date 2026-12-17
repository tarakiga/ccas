"""Creating items and opening their steps."""

import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, record
from app.platform.calendar import calendar_for, local_date
from app.platform.errors import NotFound, ValidationFailed
from app.platform.fields.validate import validate_values
from app.platform.items.models import FINISHED_STEP_STATUSES, Item, StepInstance
from app.platform.items.owners import resolve_owner
from app.platform.items.targets import target_for
from app.platform.workflow.models import FieldDefinition, Step, WorkflowVersion
from app.platform.workspaces.models import Workspace

AREA = "Items"


def _open_one(
    s: Session, inst: StepInstance, step: Step, *, item: Item, workspace: Workspace, cal,
    today: date, now: datetime, previous_done_on: date | None,
) -> None:
    inst.status = "open"
    inst.opened_at = now
    if step.automatic:
        inst.owner_person_id = None
        inst.owner_source = "automatic"
        inst.target_date = None
        if step.kit is None:
            # Nothing to run: an automatic step without a kit completes at once.
            inst.status = "done"
            inst.completed_at = now
            inst.done_on = today
            inst.completed_by = None
        return
    owner = resolve_owner(s, step=step, branch_id=item.branch_id, on=today)
    inst.owner_person_id = owner.person_id
    inst.owner_source = owner.source
    inst.target_date = target_for(
        cal, workspace, step, opened_on=today, item=item, previous_done_on=previous_done_on
    )


def open_ready_steps(
    s: Session, item: Item, *, today: date, now: datetime | None = None
) -> list[StepInstance]:
    """Open every pending step whose ``after_keys`` are all done or skipped.

    Repeats until nothing more becomes ready, because an automatic step without
    a kit completes the moment it opens and may release the steps after it.
    Returns every instance opened by this call, in opening order (automatic
    ones included, already ``done``). When every step is then done or skipped,
    the item becomes ``done``.
    """
    now = now or datetime.now(timezone.utc)
    workspace = s.get(Workspace, item.workspace_id)
    cal = calendar_for(s, item.organisation_id)
    steps = list(s.scalars(
        select(Step).where(Step.version_id == item.version_id).order_by(Step.position)
    ))
    instances = {
        inst.step_id: inst
        for inst in s.scalars(select(StepInstance).where(StepInstance.item_id == item.id))
    }
    by_key = {step.key: instances[step.id] for step in steps}

    opened: list[StepInstance] = []
    progressed = True
    while progressed:
        progressed = False
        for step in steps:
            inst = instances[step.id]
            if inst.status != "pending":
                continue
            before = [by_key[k] for k in step.after_keys]
            if any(b.status not in FINISHED_STEP_STATUSES for b in before):
                continue
            done_days = [b.done_on for b in before if b.done_on is not None]
            _open_one(
                s, inst, step, item=item, workspace=workspace, cal=cal, today=today, now=now,
                previous_done_on=max(done_days) if done_days else None,
            )
            opened.append(inst)
            progressed = True

    if item.status == "open" and all(
        i.status in FINISHED_STEP_STATUSES for i in instances.values()
    ):
        item.status = "done"
    s.flush()
    return opened


def _published_version(s: Session, workspace_id: uuid.UUID) -> WorkflowVersion:
    version = s.scalars(
        select(WorkflowVersion)
        .where(WorkflowVersion.workspace_id == workspace_id, WorkflowVersion.status == "published")
        .order_by(WorkflowVersion.number.desc())
        .limit(1)
    ).first()
    if version is None:
        raise ValidationFailed({"workspace_id": "Workspace has no published workflow"})
    return version


def create_item(
    s: Session,
    *,
    actor: Actor,
    workspace_id: uuid.UUID,
    branch_id: uuid.UUID,
    values: dict,
    now: datetime | None = None,
) -> Item:
    now = now or datetime.now(timezone.utc)
    branch_id = uuid.UUID(str(branch_id))
    # Lock the workspace row so concurrent creations get distinct numbers.
    workspace = s.scalars(
        select(Workspace)
        .where(Workspace.id == workspace_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()
    if workspace is None:
        raise NotFound("workspace not found")
    if workspace.archived_at is not None:
        raise ValidationFailed({"workspace_id": "Workspace is archived"})
    if str(branch_id) not in workspace.branch_ids:
        raise ValidationFailed({"branch_id": "Branch is not part of this workspace"})

    version = _published_version(s, workspace.id)
    fields = list(s.scalars(
        select(FieldDefinition)
        .where(FieldDefinition.version_id == version.id, FieldDefinition.step_id.is_(None))
        .order_by(FieldDefinition.position)
    ))
    cleaned = validate_values(s, fields, values, on_create=True)

    key_field = next((f for f in fields if f.key_date), None)
    key_date = (
        date.fromisoformat(cleaned[key_field.key])
        if key_field is not None and key_field.key in cleaned else None
    )
    deadline = None
    if key_date is not None and workspace.deadline:
        deadline = key_date + timedelta(days=int(workspace.deadline["days_after_key_date"]))

    number = workspace.next_number
    workspace.next_number = number + 1
    item = Item(
        organisation_id=workspace.organisation_id, workspace_id=workspace.id,
        version_id=version.id, reference=f"{workspace.reference_prefix}-{number}",
        branch_id=branch_id, values=cleaned, key_date=key_date, key_date_changes=0,
        deadline=deadline, status="open", created_at=now, created_by=actor.person_id,
    )
    s.add(item)
    s.flush()

    for step in s.scalars(select(Step).where(Step.version_id == version.id)):
        s.add(StepInstance(
            organisation_id=item.organisation_id, item_id=item.id, step_id=step.id,
            status="pending", owner_source="unowned",
        ))
    s.flush()

    cal = calendar_for(s, item.organisation_id)
    open_ready_steps(s, item, today=local_date(cal, now), now=now)

    record(
        s, actor=actor, area=AREA, entity=workspace.item_one, entity_id=item.id,
        entity_label=item.reference, action="Created", workspace_id=workspace.id,
        changes=[(f.label, None, cleaned[f.key]) for f in fields if f.key in cleaned],
    )
    if item.status == "done":
        # Every step was automatic: the item finished the moment it was created.
        record(
            s, actor=actor, area=AREA, entity=workspace.item_one, entity_id=item.id,
            entity_label=item.reference, action="Completed", workspace_id=workspace.id,
            changes=[("Status", "open", "done")],
        )
    return item
