"""Insights for the Bottlenecks screen: where work is waiting, which department holds
it, the slowest steps, every overdue step with its owner, and a branch comparison.

Each section is aggregated in SQL; the only per-step rows loaded are the overdue steps,
which the response lists in full. Working-day arithmetic goes through
``days_between`` on grouped dates, never per item.
"""

import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, aliased

from app.platform.calendar import WorkCalendar, add_days, days_between
from app.platform.escalation.ladder import ladder_for
from app.platform.items.models import ACTIVE_STEP_STATUSES, Item, StepInstance
from app.platform.org.models import Department, Person, Role
from app.platform.tenancy.models import Organisation
from app.platform.views.common import overdue_cutoff, overdue_days, workspace_and_calendar
from app.platform.views.metrics import counted_steps, on_time, on_time_percent_by
from app.platform.workflow.models import Stage, Step, WorkflowVersion
from app.platform.workspaces.models import Workspace

# On-time rates on this screen cover all completed work (the period select is not wired).
ALL_TIME = date.min
SLOWEST_STEPS = 6
DUE_SOON_DAYS = 2
# Level at which an overdue step is with management.
MANAGEMENT_LEVEL = 4


@dataclass
class Insights:
    stats: dict
    stages: list[dict] = field(default_factory=list)
    departments: list[dict] = field(default_factory=list)
    slowest_steps: list[dict] = field(default_factory=list)
    overdue: list[dict] = field(default_factory=list)
    branches: list[dict] = field(default_factory=list)


def _average(values) -> float | None:
    values = list(values)
    return round(sum(values) / len(values), 1) if values else None


def _waited_past(cal: WorkCalendar, workspace: Workspace, today: date, cap: int) -> date:
    """The latest ``waiting_since`` with more than ``cap`` counted days waited by ``today``."""
    mode = workspace.on_time["mode"]
    day = add_days(cal, today, -(cap + 1), mode)
    while days_between(cal, day, today, mode) <= cap:
        day = add_days(cal, day, -1, mode)
    while days_between(cal, day + timedelta(days=1), today, mode) > cap:
        day += timedelta(days=1)
    return day


def _published_version_id(s: Session, workspace_id: uuid.UUID) -> uuid.UUID | None:
    return s.scalar(
        select(WorkflowVersion.id)
        .where(WorkflowVersion.workspace_id == workspace_id,
               WorkflowVersion.status == "published")
        .order_by(WorkflowVersion.number.desc())
        .limit(1)
    )


def insights(
    s: Session, *, workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None, today: date
) -> Insights:
    workspace, cal = workspace_and_calendar(s, workspace_id)
    mode = workspace.on_time["mode"]
    ladder = ladder_for(s.get(Organisation, workspace.organisation_id), workspace)

    scope = [Item.workspace_id == workspace_id]
    if branch_id is not None:
        scope.append(Item.branch_id == branch_id)
    active = [*scope, Item.status == "open", StepInstance.status.in_(ACTIVE_STEP_STATUSES)]

    # Items per branch and status.
    item_counts = s.execute(
        select(Item.branch_id, Item.status, func.count()).where(*scope)
        .group_by(Item.branch_id, Item.status)
    ).all()
    open_items_by_branch: Counter = Counter()
    for b_id, status, count in item_counts:
        if status == "open":
            open_items_by_branch[b_id] += count

    # Open and waiting steps per step key, department and branch.
    active_counts = s.execute(
        select(
            Step.key, Stage.key, Step.department_id, Item.branch_id, func.count(),
            func.count().filter(StepInstance.status == "waiting_external"),
        )
        .select_from(StepInstance)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .join(Stage, Stage.id == Step.stage_id)
        .where(*active)
        .group_by(Step.key, Stage.key, Step.department_id, Item.branch_id)
    ).all()
    open_by_step: Counter = Counter()
    open_by_stage: Counter = Counter()
    open_by_dept: Counter = Counter()
    for step_key, stage_key, dept_id, _, count, _ in active_counts:
        open_by_step[step_key] += count
        open_by_stage[stage_key] += count
        open_by_dept[dept_id] += count
    waiting_steps = sum(row[5] for row in active_counts)

    # Days waited on external parties, grouped by the day the wait began.
    waited = s.execute(
        select(StepInstance.waiting_since, func.count())
        .join(Item, Item.id == StepInstance.item_id)
        .where(*active, StepInstance.status == "waiting_external",
               StepInstance.waiting_since.is_not(None))
        .group_by(StepInstance.waiting_since)
    ).all()
    waiting_days = sum(
        max(days_between(cal, since, today, mode), 0) * count for since, count in waited
    )

    # Steps due within two counted days that are not overdue yet.
    cutoff = overdue_cutoff(cal, workspace, today)
    due_soon = s.scalar(
        select(func.count())
        .select_from(StepInstance)
        .join(Item, Item.id == StepInstance.item_id)
        .where(
            *active, StepInstance.status == "open",
            StepInstance.target_date >= cutoff,
            StepInstance.target_date <= add_days(cal, today, DUE_SOON_DAYS, mode),
        )
    ) or 0

    overdue = _overdue_rows(
        s, workspace, cal, today, active, cutoff,
        waited_past=_waited_past(cal, workspace, today, ladder.waiting_cap_days),
        cap=ladder.waiting_cap_days,
    )

    rates = on_time(s, workspace_id=workspace_id, branch_id=branch_id, since=ALL_TIME)
    completed = sum(r["completed"] for r in rates.by_step)
    stats = {
        "on_time_by_step": (
            round(100 * sum(r["on_time"] for r in rates.by_step) / completed, 1)
            if completed else None
        ),
        "on_time_by_item": rates.by_item,
        "goal_percent": workspace.on_time["goal_percent"],
        "avg_delay_days": _average(r["overdue_days"] for r in overdue),
        "overdue_steps": len(overdue),
        "overdue_items": len({r["item_id"] for r in overdue}),
        "with_management": sum(1 for r in overdue if r["level"] >= MANAGEMENT_LEVEL),
        "open_steps": sum(open_by_step.values()),
        "open_items": sum(open_items_by_branch.values()),
        "due_within_2_days": due_soon,
        "waiting_external_steps": waiting_steps,
        "waiting_external_days": waiting_days,
    }
    result = Insights(stats=stats, overdue=[_public(r) for r in overdue])
    if not item_counts:
        return result  # no work here yet: nothing to break down

    version_id = _published_version_id(s, workspace_id)
    stages = list(s.scalars(
        select(Stage).where(Stage.version_id == version_id).order_by(Stage.position, Stage.key)
    ))
    steps = s.execute(
        select(Step, Department.name, Role.name)
        .join(Department, Department.id == Step.department_id)
        .join(Role, Role.id == Step.owner_role_id)
        .where(Step.version_id == version_id)
        .order_by(Step.position, Step.key)
    ).all()

    overdue_by_step = Counter(r["step_key"] for r in overdue)
    overdue_by_stage = Counter(r["stage_key"] for r in overdue)
    delays_by_dept: dict = defaultdict(list)
    for r in overdue:
        delays_by_dept[r["department_id"]].append(r["overdue_days"])

    # Stages, in workflow order, with the departments that own their steps.
    for stage in stages:
        names: list[str] = []
        for step, dept_name, _ in steps:
            if step.stage_id == stage.id and dept_name not in names:
                names.append(dept_name)
        result.stages.append({
            "key": stage.key, "name": stage.name, "waiting": open_by_stage[stage.key],
            "overdue": overdue_by_stage[stage.key], "department_names": names,
        })

    # Departments that own a step, in the order of their first step.
    dept_rates = on_time_percent_by(
        s, Step.department_id, workspace_id=workspace_id, branch_id=branch_id, since=ALL_TIME
    )
    seen: set[uuid.UUID] = set()
    for step, dept_name, _ in steps:
        dept_id = step.department_id
        if dept_id in seen:
            continue
        seen.add(dept_id)
        result.departments.append({
            "id": dept_id, "name": dept_name, "open": open_by_dept[dept_id],
            "overdue": len(delays_by_dept[dept_id]),
            "on_time_percent": dept_rates.get(dept_id),
            "avg_delay_days": _average(delays_by_dept[dept_id]),
        })

    result.slowest_steps = _slowest_steps(
        s, cal, mode, steps, scope, overdue, open_by_step, overdue_by_step
    )

    if branch_id is None and len(workspace.branch_ids) >= 2:
        branch_rates = on_time_percent_by(
            s, Item.branch_id, workspace_id=workspace_id, since=ALL_TIME
        )
        for raw in workspace.branch_ids:
            b_id = uuid.UUID(str(raw))
            rows = [r for r in overdue if r["branch_id"] == b_id]
            holds = Counter((r["step_name"], r["department_name"]) for r in rows)
            hold_up = None
            if holds:
                (step_name, dept_name), count = min(
                    holds.items(), key=lambda kv: (-kv[1], kv[0])
                )
                hold_up = {"step_name": step_name, "department_name": dept_name, "count": count}
            result.branches.append({
                "branch_id": b_id, "open_items": open_items_by_branch[b_id],
                "overdue_steps": len(rows), "on_time_percent": branch_rates.get(b_id),
                "avg_delay_days": _average(r["overdue_days"] for r in rows),
                "biggest_hold_up": hold_up,
            })
    return result


def _overdue_rows(s, workspace, cal, today, active, cutoff, *, waited_past, cap) -> list[dict]:
    """Open steps past their target, and waiting steps that have passed the waiting cap
    (overdue by the days waited beyond it). Most overdue first."""
    owner = aliased(Person)
    mode = workspace.on_time["mode"]
    rows = s.execute(
        select(StepInstance, Item, Step, Stage.key, Department.name, owner.full_name)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .join(Stage, Stage.id == Step.stage_id)
        .join(Department, Department.id == Step.department_id)
        .outerjoin(owner, owner.id == StepInstance.owner_person_id)
        .where(
            *active,
            or_(
                (StepInstance.status == "open") & (StepInstance.target_date < cutoff),
                (StepInstance.status == "waiting_external")
                & (StepInstance.waiting_since <= waited_past),
            ),
        )
        .order_by(Item.reference, Step.position, Step.key)
    ).all()
    result = []
    for inst, item, step, stage_key, dept_name, owner_name in rows:
        capped = inst.status == "waiting_external"
        days = (
            days_between(cal, inst.waiting_since, today, mode) - cap
            if capped else overdue_days(cal, workspace, inst.target_date, today)
        )
        result.append({
            "instance_id": inst.id, "item_id": item.id, "item_reference": item.reference,
            "item_values": item.values, "step_name": step.name,
            "department_id": step.department_id, "department_name": dept_name,
            "owner_person_id": inst.owner_person_id, "owner_name": owner_name,
            "owner_source": inst.owner_source, "branch_id": item.branch_id,
            "overdue_days": days, "level": inst.escalation_level, "waiting_cap_passed": capped,
            "step_key": step.key, "stage_key": stage_key,
        })
    # Stable: ties keep the reference and workflow order.
    result.sort(key=lambda r: -r["overdue_days"])
    return result


def _public(row: dict) -> dict:
    return {k: v for k, v in row.items() if k not in ("step_key", "stage_key")}


def _slowest_steps(
    s, cal, mode, steps, scope, overdue, open_by_step, overdue_by_step
) -> list[dict]:
    """Average days over target per measured step: completed steps (on time counts as 0)
    and the steps overdue now. Automatic steps are left out."""
    late = s.execute(
        select(Step.key, StepInstance.target_date, StepInstance.done_on, func.count())
        .select_from(StepInstance)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(*scope, *counted_steps(), StepInstance.done_on > StepInstance.target_date)
        .group_by(Step.key, StepInstance.target_date, StepInstance.done_on)
    ).all()
    measured = dict(s.execute(
        select(Step.key, func.count())
        .select_from(StepInstance)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(*scope, *counted_steps())
        .group_by(Step.key)
    ).all())
    days_over: Counter = Counter()
    for key, target, done, count in late:
        days_over[key] += max(days_between(cal, target, done, mode), 0) * count
    for r in overdue:
        days_over[r["step_key"]] += r["overdue_days"]

    rows = []
    for position, (step, dept_name, role_name) in enumerate(steps):
        if step.automatic:
            continue
        count = measured.get(step.key, 0) + overdue_by_step[step.key]
        rows.append((position, {
            "step_id": step.id, "key": step.key, "name": step.name, "critical": step.critical,
            "department_name": dept_name, "role_name": role_name,
            "target_days": step.target_days,
            "avg_overrun_days": round(days_over[step.key] / count, 1) if count else 0.0,
            "waiting": open_by_step[step.key], "overdue": overdue_by_step[step.key],
        }))
    rows.sort(key=lambda pr: (
        -pr[1]["avg_overrun_days"], -pr[1]["overdue"], -pr[1]["waiting"], pr[0]
    ))
    return [row for _, row in rows[:SLOWEST_STEPS]]
