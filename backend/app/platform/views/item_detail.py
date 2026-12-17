"""One item with its step instances, in workflow order."""

import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.errors import NotFound
from app.platform.items.models import Item, StepInstance
from app.platform.workflow.models import Step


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
