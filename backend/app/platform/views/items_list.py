"""Searchable, sortable, paged list of items."""

import uuid
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import Text, and_, exists, func, literal_column, select
from sqlalchemy.orm import Session

from app.platform.errors import ValidationFailed
from app.platform.items.models import Item, StepInstance
from app.platform.views.common import MAX_PAGE_SIZE, Page
from app.platform.workflow.models import Step

SORTS = ("risk", "reference", "created")


@dataclass(frozen=True)
class ItemRow:
    id: uuid.UUID
    reference: str
    branch_id: uuid.UUID
    status: str
    current_steps: list[str] = field(default_factory=list)
    worst_level: int = 0
    key_date: date | None = None
    deadline: date | None = None


def _like_pattern(q: str) -> str:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def list_items(
    s: Session,
    *,
    workspace_id: uuid.UUID,
    branch_id: uuid.UUID | None = None,
    status: str | None = None,
    department_id: uuid.UUID | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 25,
    sort: str = "risk",
) -> Page[ItemRow]:
    if sort not in SORTS:
        raise ValidationFailed({"sort": f"must be one of {', '.join(SORTS)}"})
    page = max(page, 1)
    page_size = min(max(page_size, 1), MAX_PAGE_SIZE)

    open_steps = (
        select(
            StepInstance.item_id.label("item_id"),
            func.max(StepInstance.escalation_level).label("worst"),
            func.min(StepInstance.target_date).label("earliest"),
            func.array_agg(Step.name).label("names"),
        )
        .join(Step, Step.id == StepInstance.step_id)
        .join(Item, Item.id == StepInstance.item_id)
        # Only open items have current steps (a cancelled item keeps its instances).
        .where(StepInstance.status == "open", Item.status == "open")
        .group_by(StepInstance.item_id)
        .subquery()
    )

    conditions = [Item.workspace_id == workspace_id]
    if branch_id is not None:
        conditions.append(Item.branch_id == branch_id)
    if status is not None:
        conditions.append(Item.status == status)
    if department_id is not None:
        conditions.append(
            exists().where(
                StepInstance.item_id == Item.id,
                Item.status == "open",
                StepInstance.status == "open",
                StepInstance.step_id == Step.id,
                Step.department_id == department_id,
            )
        )
    if q:
        pattern = _like_pattern(q)
        kv = func.jsonb_each_text(Item.values).table_valued(
            literal_column("key"), literal_column("value")
        ).alias("kv")
        conditions.append(
            Item.reference.ilike(pattern, escape="\\")
            | exists().select_from(kv).where(
                kv.c.value.cast(Text).ilike(pattern, escape="\\")
            )
        )

    total = s.scalar(select(func.count()).select_from(Item).where(and_(*conditions))) or 0

    worst = func.coalesce(open_steps.c.worst, 0)
    if sort == "risk":
        order = [worst.desc(), open_steps.c.earliest.asc().nulls_last(), Item.reference]
    elif sort == "reference":
        order = [Item.reference]
    else:
        order = [Item.created_at.desc(), Item.reference]
    rows = s.execute(
        select(Item, worst, open_steps.c.names)
        .outerjoin(open_steps, open_steps.c.item_id == Item.id)
        .where(and_(*conditions))
        .order_by(*order, Item.id)
        .limit(page_size)
        .offset((page - 1) * page_size)
    ).all()
    return Page(
        items=[
            ItemRow(
                id=item.id, reference=item.reference, branch_id=item.branch_id,
                status=item.status, current_steps=list(names or []), worst_level=level,
                key_date=item.key_date, deadline=item.deadline,
            )
            for item, level, names in rows
        ],
        total=total, page=page, page_size=page_size,
    )
