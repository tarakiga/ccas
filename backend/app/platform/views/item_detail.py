"""One item with its step instances, in workflow order."""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.calendar import WorkCalendar, local_date
from app.platform.errors import NotFound
from app.platform.items.manage import option_labels
from app.platform.items.models import Item, StepInstance
from app.platform.org.models import Person
from app.platform.views.common import rework_notes, waiting_cap, workspace_and_calendar
from app.platform.workflow.models import FieldDefinition, Stage, Step
from app.platform.workspaces.models import Workspace


@dataclass
class ItemDetail:
    item: Item
    steps: list[tuple[StepInstance, Step]]


def item_detail(s: Session, item_id: uuid.UUID) -> ItemDetail:
    item = s.get(Item, item_id)
    if item is None:
        raise NotFound("item not found")
    rows = s.execute(
        select(StepInstance, Step)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id)
        .order_by(Step.position, Step.key)
    ).all()
    return ItemDetail(item=item, steps=[tuple(row) for row in rows])


@dataclass
class StepContext:
    """What every step of one item shares when it is read, each loaded once (one
    query per kind, never one per step): the on-time rule's calendar, today in the
    organisation's time zone, rework notes, the completion fields of the item's own
    steps, their stages, the owners' names and the waiting parties' labels."""

    workspace: Workspace
    cal: WorkCalendar
    today: date
    rework: dict[str, tuple[str, str | None]]
    fields: dict[uuid.UUID, list[FieldDefinition]]
    stages: dict[uuid.UUID, Stage]
    owner_names: dict[uuid.UUID, str]
    waiting_labels: dict[uuid.UUID, str]
    # The ladder's waiting cap, for ``step_overdue_days``.
    waiting_cap: int


def step_context(
    s: Session,
    item: Item,
    steps: list[tuple[StepInstance, Step]],
    today: date | None = None,
) -> StepContext:
    workspace, cal = workspace_and_calendar(s, item.workspace_id)
    if today is None:
        today = local_date(cal, datetime.now(timezone.utc))
    step_ids = {step.id for _, step in steps}
    fields: dict[uuid.UUID, list[FieldDefinition]] = {i: [] for i in step_ids}
    if step_ids:
        for f in s.scalars(
            select(FieldDefinition)
            .where(FieldDefinition.step_id.in_(step_ids))
            .order_by(FieldDefinition.position, FieldDefinition.key)
        ):
            fields[f.step_id].append(f)
    stage_ids = {step.stage_id for _, step in steps}
    stages = (
        {st.id: st for st in s.scalars(select(Stage).where(Stage.id.in_(stage_ids)))}
        if stage_ids else {}
    )
    owner_ids = {inst.owner_person_id for inst, _ in steps if inst.owner_person_id}
    owner_names = (
        dict(s.execute(
            select(Person.id, Person.full_name).where(Person.id.in_(owner_ids))
        ).all())
        if owner_ids else {}
    )
    return StepContext(
        workspace=workspace, cal=cal, today=today, rework=rework_notes(s, item.id),
        fields=fields, stages=stages, owner_names=owner_names,
        waiting_labels=option_labels(s, (inst.waiting_party_value_id for inst, _ in steps)),
        waiting_cap=waiting_cap(s, workspace),
    )
