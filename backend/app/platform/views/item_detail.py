"""One item with its step instances, in workflow order."""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.calendar import WorkCalendar, local_date
from app.platform.errors import NotFound
from app.platform.items.models import Item, StepInstance
from app.platform.views.common import rework_notes, workspace_and_calendar
from app.platform.workflow.models import FieldDefinition, Step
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
    """What every step of one item shares when it is read: the on-time rule's
    calendar, today in the organisation's time zone, rework notes and the
    completion fields of the item's own steps."""

    workspace: Workspace
    cal: WorkCalendar
    today: date
    rework: dict[str, tuple[str, str | None]]
    fields: dict[uuid.UUID, list[FieldDefinition]]


def step_context(
    s: Session, item: Item, step_ids, today: date | None = None
) -> StepContext:
    workspace, cal = workspace_and_calendar(s, item.workspace_id)
    if today is None:
        today = local_date(cal, datetime.now(timezone.utc))
    ids = set(step_ids)
    fields: dict[uuid.UUID, list[FieldDefinition]] = {i: [] for i in ids}
    if ids:
        for f in s.scalars(
            select(FieldDefinition)
            .where(FieldDefinition.step_id.in_(ids))
            .order_by(FieldDefinition.position, FieldDefinition.key)
        ):
            fields[f.step_id].append(f)
    return StepContext(
        workspace=workspace, cal=cal, today=today, rework=rework_notes(s, item.id),
        fields=fields,
    )
