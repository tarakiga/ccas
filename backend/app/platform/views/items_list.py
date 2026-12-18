"""Searchable, sortable, paged list of items."""

import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timezone

from sqlalchemy import Text, and_, exists, func, literal_column, select
from sqlalchemy.orm import Session, aliased

from app.platform.calendar import local_date
from app.platform.errors import ValidationFailed
from app.platform.items.models import ACTIVE_STEP_STATUSES, Item, StepInstance
from app.platform.org.models import Department, Person
from app.platform.views.common import (
    MAX_PAGE_SIZE,
    Page,
    overdue_cutoff,
    overdue_days,
    risk_for,
    soon_limit,
    workspace_and_calendar,
)
from app.platform.workflow.models import Step

SORTS = ("risk", "reference", "created")
DUES = ("soon", "overdue")


@dataclass(frozen=True)
class OpenStep:
    instance_id: uuid.UUID
    step_name: str
    department_name: str
    owner_name: str | None
    overdue_days: int
    level: int
    waiting: bool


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
    values: dict = field(default_factory=dict)
    # Over the open and waiting steps of an open item.
    days_late: int = 0
    risk: str = "low"
    open_steps: list[OpenStep] = field(default_factory=list)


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
    due: str | None = None,
    today: date | None = None,
) -> Page[ItemRow]:
    """``q`` matches the reference, field values, and the names and owners of open
    steps. ``due``: ``overdue`` has an open step past its target (``overdue_days`` >= 1);
    ``soon`` has one due within one counted day and none overdue."""
    if sort not in SORTS:
        raise ValidationFailed({"sort": f"must be one of {', '.join(SORTS)}"})
    if due is not None and due not in DUES:
        raise ValidationFailed({"due": "Choose soon or overdue."})
    workspace, cal = workspace_and_calendar(s, workspace_id)
    if today is None:
        today = local_date(cal, datetime.now(timezone.utc))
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
    def open_step_exists(*where):
        return exists().where(
            StepInstance.item_id == Item.id,
            Item.status == "open",
            StepInstance.status.in_(ACTIVE_STEP_STATUSES),
            *where,
        )

    if due is not None:
        cutoff = overdue_cutoff(cal, workspace, today)
        overdue = open_step_exists(StepInstance.target_date < cutoff)
        if due == "overdue":
            conditions.append(overdue)
        else:
            conditions.append(~overdue)
            conditions.append(open_step_exists(
                StepInstance.target_date >= cutoff,
                StepInstance.target_date <= soon_limit(cal, workspace, today),
            ))
    if q:
        pattern = _like_pattern(q)
        kv = func.jsonb_each_text(Item.values).table_valued(
            literal_column("key"), literal_column("value")
        ).alias("kv")
        owner = aliased(Person)
        step = aliased(Step)
        conditions.append(
            Item.reference.ilike(pattern, escape="\\")
            | exists().select_from(kv).where(
                kv.c.value.cast(Text).ilike(pattern, escape="\\")
            )
            | select(StepInstance.id)
            .join(step, step.id == StepInstance.step_id)
            .outerjoin(owner, owner.id == StepInstance.owner_person_id)
            .where(
                StepInstance.item_id == Item.id,
                Item.status == "open",
                StepInstance.status.in_(ACTIVE_STEP_STATUSES),
                step.name.ilike(pattern, escape="\\")
                | owner.full_name.ilike(pattern, escape="\\"),
            )
            .exists()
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
    steps = _open_steps(s, [item.id for item, _, _ in rows], cal, workspace, today)
    return Page(
        items=[
            ItemRow(
                id=item.id, reference=item.reference, branch_id=item.branch_id,
                status=item.status, current_steps=list(names or []), worst_level=level,
                key_date=item.key_date, deadline=item.deadline, values=item.values,
                days_late=max((st.overdue_days for st in steps.get(item.id, [])), default=0),
                risk=risk_for(level), open_steps=steps.get(item.id, []),
            )
            for item, level, names in rows
        ],
        total=total, page=page, page_size=page_size,
    )


def _open_steps(s, item_ids, cal, workspace, today) -> dict[uuid.UUID, list[OpenStep]]:
    """Open and waiting steps of the page's open items, in workflow order (one query)."""
    if not item_ids:
        return {}
    owner = aliased(Person)
    rows = s.execute(
        select(StepInstance, Step.name, Department.name, owner.full_name)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .join(Department, Department.id == Step.department_id)
        .outerjoin(owner, owner.id == StepInstance.owner_person_id)
        .where(
            StepInstance.item_id.in_(item_ids),
            StepInstance.status.in_(ACTIVE_STEP_STATUSES),
            Item.status == "open",
        )
        .order_by(StepInstance.item_id, Step.position, Step.key)
    ).all()
    result: dict[uuid.UUID, list[OpenStep]] = {}
    for inst, step_name, dept_name, owner_name in rows:
        result.setdefault(inst.item_id, []).append(OpenStep(
            instance_id=inst.id, step_name=step_name, department_name=dept_name,
            owner_name=owner_name,
            overdue_days=overdue_days(cal, workspace, inst.target_date, today),
            level=inst.escalation_level, waiting=inst.status == "waiting_external",
        ))
    return result
