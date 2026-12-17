"""Where work is piling up: overdue steps per department."""

import uuid
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform.items.models import Item, StepInstance
from app.platform.org.models import Department
from app.platform.views.common import overdue_days, workspace_and_calendar
from app.platform.workflow.models import Step


@dataclass
class Bottlenecks:
    by_department: list[dict] = field(default_factory=list)
    headline: dict | None = None


def bottlenecks(
    s: Session, *, workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None, today: date
) -> Bottlenecks:
    """Overdue = open (not waiting) step with a target date before ``today``."""
    workspace, cal = workspace_and_calendar(s, workspace_id)
    conditions = [
        Item.workspace_id == workspace_id,
        Item.status == "open",
        StepInstance.status == "open",
        StepInstance.target_date < today,
    ]
    if branch_id is not None:
        conditions.append(Item.branch_id == branch_id)
    # One row per department and step name: the grouping and counting happen in SQL.
    rows = s.execute(
        select(
            Step.department_id, Department.name, Step.name,
            func.count().label("overdue"),
            func.min(StepInstance.target_date).label("oldest"),
        )
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .join(Department, Department.id == Step.department_id)
        .where(*conditions)
        .group_by(Step.department_id, Department.name, Step.name)
    ).all()

    depts: dict[uuid.UUID, dict] = {}
    for dept_id, dept_name, step_name, count, oldest in rows:
        days = overdue_days(cal, workspace, oldest, today)
        d = depts.setdefault(dept_id, {
            "department_id": dept_id, "name": dept_name, "overdue_steps": 0,
            "longest_queue_step": None, "longest_queue_days_over": 0, "_best": None,
        })
        d["overdue_steps"] += count
        # Longest queue: most overdue instances, then the oldest, then name for stability.
        candidate = (count, days, step_name)
        best = d["_best"]
        if best is None or candidate[:2] > best[:2] or (
            candidate[:2] == best[:2] and step_name < best[2]
        ):
            d["_best"] = candidate
            d["longest_queue_step"] = step_name
            d["longest_queue_days_over"] = days
    by_department = sorted(depts.values(), key=lambda d: (-d["overdue_steps"], d["name"]))
    for d in by_department:
        del d["_best"]
    headline = None
    if by_department:
        top = by_department[0]
        headline = {
            "department_id": top["department_id"], "name": top["name"],
            "overdue_steps": top["overdue_steps"],
            "total_overdue": sum(d["overdue_steps"] for d in by_department),
        }
    return Bottlenecks(by_department=by_department, headline=headline)
