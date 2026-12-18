"""On-time performance: how many finished steps and items met their target."""

import uuid
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import Date, case, cast, func, select
from sqlalchemy.orm import Session

from app.platform.items.models import FINISHED_STEP_STATUSES, Item, StepInstance
from app.platform.workflow.models import Step


@dataclass
class OnTime:
    by_step: list[dict] = field(default_factory=list)
    by_item: float | None = None


def _percent(part: int, whole: int) -> float | None:
    return round(100 * part / whole, 1) if whole else None


def counted_steps() -> tuple:
    """The steps on-time rates count: completed (not skipped), non-automatic, with a
    target date. Needs ``Step`` joined to ``StepInstance``."""
    return (
        StepInstance.status == "done",
        StepInstance.owner_source != "automatic",
        Step.automatic.is_(False),
        StepInstance.target_date.is_not(None),
        StepInstance.done_on.is_not(None),
    )


def done_on_time():
    """A counted step finished on or before its target date."""
    return StepInstance.done_on <= StepInstance.target_date


def on_time_percent_by(
    s: Session, group, *, workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None,
    since: date,
) -> dict:
    """On-time rate of counted steps per value of ``group`` (a column of ``Item`` or
    ``Step``), with the same rule as ``on_time``; one grouped query."""
    conditions = [Item.workspace_id == workspace_id, StepInstance.done_on >= since]
    if branch_id is not None:
        conditions.append(Item.branch_id == branch_id)
    rows = s.execute(
        select(group, func.count(), func.count().filter(done_on_time()))
        .select_from(StepInstance)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(*conditions, *counted_steps())
        .group_by(group)
    ).all()
    return {key: _percent(ok, done) for key, done, ok in rows}


def on_time(
    s: Session, *, workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None, since: date
) -> OnTime:
    """Counted steps are completed (not skipped), non-automatic, with a target date."""
    counted = counted_steps()
    conditions = [Item.workspace_id == workspace_id]
    if branch_id is not None:
        conditions.append(Item.branch_id == branch_id)
    is_on_time = done_on_time()

    step_rows = s.execute(
        select(
            Step.key, Step.name, func.count(),
            func.sum(case((is_on_time, 1), else_=0)),
        )
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(*conditions, *counted, StepInstance.done_on >= since)
        .group_by(Step.key, Step.name)
        .order_by(func.min(Step.position), Step.key)
    ).all()
    by_step = [
        {
            "step_key": key, "step_name": name, "completed": done, "on_time": int(ok),
            "percent": _percent(int(ok), done),
        }
        for key, name, done, ok in step_rows
    ]

    # Per done item: when it finished, and whether every counted step was on time.
    finished_on = func.max(
        case(
            (StepInstance.status.in_(FINISHED_STEP_STATUSES),
             func.coalesce(StepInstance.done_on, cast(StepInstance.completed_at, Date))),
        )
    )
    counted_total = func.count().filter(*counted)
    all_on_time = func.bool_and(is_on_time).filter(*counted)
    per_item = (
        select(Item.id.label("id"), all_on_time.label("ok"))
        .join(StepInstance, StepInstance.item_id == Item.id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(*conditions, Item.status == "done")
        .group_by(Item.id)
        .having(counted_total > 0, finished_on >= since)
        .subquery()
    )
    done_items, ok_items = s.execute(
        select(func.count(), func.count().filter(per_item.c.ok))
    ).one()
    return OnTime(by_step=by_step, by_item=_percent(ok_items, done_items))
