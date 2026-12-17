"""A person's own list of open and waiting steps, most overdue first."""

import uuid
from dataclasses import dataclass
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.items.models import ACTIVE_STEP_STATUSES, Item, StepInstance
from app.platform.views.common import overdue_days, workspace_and_calendar
from app.platform.workflow.models import Step


@dataclass(frozen=True)
class WorkRow:
    instance_id: uuid.UUID
    item_reference: str
    step_name: str
    target_date: date | None
    overdue_days: int
    level: int
    waiting: bool


def my_work(s: Session, *, person_id: uuid.UUID, workspace_id: uuid.UUID, today: date) -> list[WorkRow]:
    workspace, cal = workspace_and_calendar(s, workspace_id)
    rows = s.execute(
        select(StepInstance, Item.reference, Step.name)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(
            StepInstance.owner_person_id == person_id,
            StepInstance.status.in_(ACTIVE_STEP_STATUSES),
            Item.workspace_id == workspace_id,
            Item.status == "open",
        )
        .order_by(StepInstance.target_date.asc().nulls_last(), Item.reference, Step.position)
    ).all()
    result = [
        WorkRow(
            instance_id=inst.id, item_reference=ref, step_name=name,
            target_date=inst.target_date,
            overdue_days=overdue_days(cal, workspace, inst.target_date, today),
            level=inst.escalation_level, waiting=inst.status == "waiting_external",
        )
        for inst, ref, name in rows
    ]
    # Stable: ties keep the SQL order (target date, reference, step position).
    result.sort(key=lambda r: (-r.overdue_days, r.waiting))
    return result
