"""On-time performance, and the period metrics behind the Metrics and Reports screens.

``on_time`` holds the on-time rule that Bottlenecks and Metrics share. ``metrics``
aggregates each section in SQL with a fixed number of queries; working-day arithmetic
goes through ``days_between`` on grouped dates, never per item.
"""

import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import Date, DateTime, and_, case, cast, exists, func, literal, or_, select
from sqlalchemy.orm import Session

from app.platform.audit.models import AuditEntry
from app.platform.calendar import days_between
from app.platform.errors import ValidationFailed
from app.platform.escalation.ladder import ladder_for
from app.platform.items.manage import option_labels
from app.platform.items.models import (
    ACTIVE_STEP_STATUSES,
    FINISHED_STEP_STATUSES,
    SENT_BACK_ACTION,
    STEP_REOPENED_ACTION,
    Item,
    StepInstance,
)
from app.platform.org.models import Department
from app.platform.tenancy.models import Organisation
from app.platform.views.common import (
    overdue_condition,
    overdue_cutoff,
    overdue_rows,
    soon_limit,
    waited_past,
    workspace_and_calendar,
)
from app.platform.workflow.models import Step, WorkflowVersion


@dataclass
class OnTime:
    by_step: list[dict] = field(default_factory=list)
    by_item: float | None = None
    items_measured: int = 0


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


def item_finished_on():
    """Aggregate over an item's step instances: the day its last finished step was done."""
    return func.max(
        case(
            (StepInstance.status.in_(FINISHED_STEP_STATUSES),
             func.coalesce(StepInstance.done_on, cast(StepInstance.completed_at, Date))),
        )
    )


def on_time_percent_by(
    s: Session, group, *, workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None,
    since: date, until: date | None = None,
) -> dict:
    """On-time rate of counted steps per value of ``group`` (a column of ``Item`` or
    ``Step``, or an expression over them), with the same rule as ``on_time``; one
    grouped query."""
    conditions = [Item.workspace_id == workspace_id, StepInstance.done_on >= since]
    if until is not None:
        conditions.append(StepInstance.done_on <= until)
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
    s: Session, *, workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None, since: date,
    until: date | None = None,
) -> OnTime:
    """Counted steps are completed (not skipped), non-automatic, with a target date.
    Steps count when done in ``since``..``until``; items when they finished then."""
    counted = counted_steps()
    conditions = [Item.workspace_id == workspace_id]
    if branch_id is not None:
        conditions.append(Item.branch_id == branch_id)
    step_period = [StepInstance.done_on >= since]
    if until is not None:
        step_period.append(StepInstance.done_on <= until)
    is_on_time = done_on_time()

    step_rows = s.execute(
        select(
            Step.key, Step.name, func.count(),
            func.sum(case((is_on_time, 1), else_=0)),
        )
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(*conditions, *counted, *step_period)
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
    finished_on = item_finished_on()
    item_period = [finished_on >= since]
    if until is not None:
        item_period.append(finished_on <= until)
    counted_total = func.count().filter(*counted)
    all_on_time = func.bool_and(is_on_time).filter(*counted)
    per_item = (
        select(Item.id.label("id"), all_on_time.label("ok"))
        .join(StepInstance, StepInstance.item_id == Item.id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(*conditions, Item.status == "done")
        .group_by(Item.id)
        .having(counted_total > 0, *item_period)
        .subquery()
    )
    done_items, ok_items = s.execute(
        select(func.count(), func.count().filter(per_item.c.ok))
    ).one()
    return OnTime(
        by_step=by_step, by_item=_percent(ok_items, done_items), items_measured=done_items
    )


# --- period metrics ---------------------------------------------------------------------------

PERIOD_DAYS = 56
WEEKS = 8
DEADLINE_SOON_DAYS = 3
KEY_DATE_CHANGED_ACTION = "Key date changed"
REASSIGNED_ACTION = "Step reassigned"
OTHER_REASON = "Other"
REVERSED_PERIOD = "Choose a start date on or before the end date."


@dataclass
class Metrics:
    on_time: dict
    deadline: dict | None
    key_date_changes: dict
    waiting: dict
    rework: dict
    weekly: list[dict]
    status_counts: dict
    avg_delay_by_department: list[dict]
    summary: dict


def _money(value) -> float | None:
    return None if value is None else float(value)


def _monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def metrics(
    s: Session, *, workspace_id: uuid.UUID, today: date, period_from: date | None = None,
    period_to: date | None = None, branch_id: uuid.UUID | None = None,
) -> Metrics:
    """Metrics for ``period_from``..``period_to`` (by default the 56 days ending ``today``).

    ``weekly`` covers the eight weeks (Monday to Sunday) ending with the week of
    ``period_to``. The deadline, waiting, status (except ``completed``) and delay
    sections describe the open work on ``today``.
    """
    workspace, cal = workspace_and_calendar(s, workspace_id)
    period_to = period_to or today
    period_from = period_from or period_to - timedelta(days=PERIOD_DAYS - 1)
    if period_from > period_to:
        raise ValidationFailed({"from": REVERSED_PERIOD})
    mode = workspace.on_time["mode"]
    cap = ladder_for(s.get(Organisation, workspace.organisation_id), workspace).waiting_cap_days

    scope = [Item.workspace_id == workspace_id]
    if branch_id is not None:
        scope.append(Item.branch_id == branch_id)
    active = [*scope, Item.status == "open", StepInstance.status.in_(ACTIVE_STEP_STATUSES)]
    zone = ZoneInfo(cal.time_zone)
    # Audit entries and completions are timestamps: the period's local days as instants.
    starts = datetime.combine(period_from, time.min, zone)
    ends = datetime.combine(period_to + timedelta(days=1), time.min, zone)
    week0 = _monday(period_to) - timedelta(weeks=WEEKS - 1)

    # Audit entries of this workspace, of the filtered branch's items.
    audited = [AuditEntry.workspace_id == workspace_id]
    if branch_id is not None:
        audited.append(AuditEntry.entity_id.in_(select(Item.id).where(*scope)))
    audit_period = [AuditEntry.at >= starts, AuditEntry.at < ends]

    cycles = _cycles(s, cal, mode, scope, since=min(period_from, week0), until=period_to)
    period_cycles = [(days, n) for finished, days, n in cycles if finished >= period_from]
    completed = sum(n for _, n in period_cycles)

    cost_per_day_late = _money(workspace.on_time.get("cost_per_day_late"))
    late_days = _late_days(s, cal, mode, scope, period_from, period_to)

    return Metrics(
        on_time=_on_time_section(s, workspace, branch_id, scope, period_from, period_to),
        deadline=_deadline(s, workspace, scope, today),
        key_date_changes=_key_date_changes(s, workspace, scope, audited, starts, ends),
        waiting=_waiting(s, cal, mode, active, today, cap),
        rework=_rework(s, scope, audited, audit_period, starts, ends),
        weekly=_weekly(s, workspace_id, branch_id, cycles, week0, period_to),
        status_counts={**_open_status(s, cal, workspace, scope, today, cap), "completed": completed},
        avg_delay_by_department=_avg_delay(s, workspace, cal, today, active, cap),
        summary={
            "completed_items": completed,
            "avg_cycle_days": _weighted_average(period_cycles),
            "est_cost_of_delay": (
                round(late_days * cost_per_day_late, 2)
                if cost_per_day_late is not None else None
            ),
            "late_days": late_days,
            "cost_per_day_late": cost_per_day_late,
        },
    )


def _weighted_average(pairs) -> float | None:
    """Average of ``value`` over (value, count) pairs."""
    total = sum(n for _, n in pairs)
    return round(sum(v * n for v, n in pairs) / total, 1) if total else None


def _on_time_section(s, workspace, branch_id, scope, period_from, period_to) -> dict:
    rates = on_time(
        s, workspace_id=workspace.id, branch_id=branch_id, since=period_from, until=period_to
    )
    measured = sum(r["completed"] for r in rates.by_step)
    on_target = sum(r["on_time"] for r in rates.by_step)
    skipped = s.scalar(
        select(func.count())
        .select_from(StepInstance)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(
            *scope, StepInstance.status == "skipped", Step.automatic.is_(False),
            StepInstance.done_on >= period_from, StepInstance.done_on <= period_to,
        )
    )
    # Automatic steps in the workflow (the published version).
    published = (
        select(WorkflowVersion.id)
        .where(WorkflowVersion.workspace_id == workspace.id,
               WorkflowVersion.status == "published")
        .order_by(WorkflowVersion.number.desc())
        .limit(1)
        .scalar_subquery()
    )
    automatic = s.scalar(
        select(func.count()).select_from(Step)
        .where(Step.version_id == published, Step.automatic.is_(True))
    )
    return {
        "by_step": _percent(on_target, measured), "by_item": rates.by_item,
        "steps_on_time": on_target, "steps_measured": measured,
        "items_measured": rates.items_measured, "automatic_steps": automatic or 0,
        "skipped": skipped or 0, "goal_percent": workspace.on_time["goal_percent"],
    }


def _deadline(s, workspace, scope, today) -> dict | None:
    """Open items against the whole-item deadline (calendar days after the key date)."""
    if not workspace.deadline:
        return None
    cost_per_day = _money(workspace.deadline.get("cost_per_day"))
    past = Item.deadline < today
    total, open_past, days_past, reaching = s.execute(
        select(
            func.count(),
            func.count().filter(past),
            func.coalesce(func.sum(literal(today, Date) - Item.deadline).filter(past), 0),
            func.count().filter(
                Item.deadline >= today,
                Item.deadline <= today + timedelta(days=DEADLINE_SOON_DAYS),
            ),
        )
        .where(*scope, Item.status == "open", Item.deadline.is_not(None))
    ).one()
    return {
        "days": int(workspace.deadline["days_after_key_date"]), "cost_per_day": cost_per_day,
        "open_past": open_past, "open_total": total, "days_past_total": int(days_past),
        "cost_so_far": (
            round(int(days_past) * cost_per_day, 2) if cost_per_day is not None else None
        ),
        "reaching_in_3_days": reaching,
    }


def _key_date_changes(s, workspace, scope, audited, starts, ends) -> dict:
    """Key date changes in the period, counted against the department holding the item
    when the date moved: the department of its earliest open step at that moment."""
    changed = [*audited, AuditEntry.action == KEY_DATE_CHANGED_ACTION]
    holder = (
        select(AuditEntry.id, Department.name.label("department_name"))
        .join(StepInstance, and_(
            StepInstance.item_id == AuditEntry.entity_id,
            StepInstance.opened_at <= AuditEntry.at,
            or_(StepInstance.completed_at.is_(None), StepInstance.completed_at > AuditEntry.at),
        ))
        .join(Step, Step.id == StepInstance.step_id)
        .join(Department, Department.id == Step.department_id)
        .where(*changed, AuditEntry.at >= starts, AuditEntry.at < ends,
               Step.automatic.is_(False))
        .distinct(AuditEntry.id)
        .order_by(AuditEntry.id, Step.position, Step.key)
        .subquery()
    )
    by_department = [
        {"department_name": name, "count": count}
        for name, count in s.execute(
            select(holder.c.department_name, func.count())
            .group_by(holder.c.department_name)
            .order_by(func.count().desc(), holder.c.department_name)
        ).all()
    ]

    # Each item's changes numbered in order: those past the limit needed an unlock.
    limit = workspace.on_time.get("max_key_date_changes")
    numbered = (
        select(
            AuditEntry.at.label("at"),
            func.row_number().over(
                partition_by=AuditEntry.entity_id, order_by=(AuditEntry.at, AuditEntry.id)
            ).label("n"),
        )
        .where(*changed)
        .subquery()
    )
    in_period = and_(numbered.c.at >= starts, numbered.c.at < ends)
    past_limit = numbered.c.n > int(limit) if limit is not None else literal(False)
    total, unlocked = s.execute(
        select(func.count().filter(in_period), func.count().filter(in_period, past_limit))
    ).one()
    at_limit = 0
    if limit is not None:
        at_limit = s.scalar(
            select(func.count()).where(
                *scope, Item.status == "open", Item.key_date_changes >= int(limit)
            )
        )
    return {
        "by_department": by_department, "total": total, "unlocked": unlocked,
        "items_at_limit": at_limit,
    }


def _waiting(s, cal, mode, active, today, cap) -> dict:
    """Open steps waiting on an external party now, with the days waited so far."""
    rows = s.execute(
        select(StepInstance.waiting_party_value_id, StepInstance.waiting_since, func.count())
        .join(Item, Item.id == StepInstance.item_id)
        .where(*active, StepInstance.status == "waiting_external")
        .group_by(StepInstance.waiting_party_value_id, StepInstance.waiting_since)
    ).all()
    labels = option_labels(s, (party for party, _, _ in rows))
    by_reason: Counter = Counter()
    steps = total = passed = 0
    for party, since, count in rows:
        days = max(days_between(cal, since, today, mode), 0) if since else 0
        by_reason[labels.get(party, OTHER_REASON)] += days * count
        steps += count
        total += days * count
        if days > cap:
            passed += count
    return {
        "by_reason": [
            {"label": label, "days": days}
            for label, days in sorted(by_reason.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        "open_waiting_steps": steps, "waiting_days_total": total, "passed_cap": passed,
    }


def _rework(s, scope, audited, audit_period, starts, ends) -> dict:
    """Sending back, reopening and reassigning from the audit trail; completions on
    someone's behalf and backdated completions from the steps completed in the period."""
    reworked, reassigned = s.execute(
        select(
            func.count().filter(
                AuditEntry.action.in_((STEP_REOPENED_ACTION, SENT_BACK_ACTION))
            ),
            func.count().filter(AuditEntry.action == REASSIGNED_ACTION),
        )
        .where(*audited, *audit_period)
    ).one()
    on_behalf, backdated = s.execute(
        select(
            func.count().filter(StepInstance.on_behalf_reason.is_not(None)),
            func.count().filter(StepInstance.backdated.is_(True)),
        )
        .join(Item, Item.id == StepInstance.item_id)
        .where(
            *scope, StepInstance.status.in_(FINISHED_STEP_STATUSES),
            StepInstance.completed_at >= starts, StepInstance.completed_at < ends,
        )
    ).one()
    return {
        "sent_back_or_reopened": reworked, "reassigned": reassigned,
        "on_behalf": on_behalf, "backdated": backdated,
    }


def _cycles(s, cal, mode, scope, *, since, until) -> list[tuple[date, int, int]]:
    """(finished on, cycle days, items) for items that finished in ``since``..``until``.

    Cycle time runs from the item's creation (a local date) to its last step's
    completion, counted in the workspace's mode.
    """
    finished = item_finished_on()
    created = cast(func.timezone(cal.time_zone, Item.created_at), Date)
    per_item = (
        select(created.label("created"), finished.label("finished"))
        .join(StepInstance, StepInstance.item_id == Item.id)
        .where(*scope, Item.status == "done")
        .group_by(Item.id, Item.created_at)
        .having(finished >= since, finished <= until)
        .subquery()
    )
    rows = s.execute(
        select(per_item.c.created, per_item.c.finished, func.count())
        .group_by(per_item.c.created, per_item.c.finished)
    ).all()
    return [
        (done, max(days_between(cal, start, done, mode), 0), count)
        for start, done, count in rows
    ]


def _weekly(s, workspace_id, branch_id, cycles, week0, period_to) -> list[dict]:
    week_of = cast(func.date_trunc("week", cast(StepInstance.done_on, DateTime)), Date)
    rates = on_time_percent_by(
        s, week_of, workspace_id=workspace_id, branch_id=branch_id, since=week0,
        until=period_to,
    )
    by_week: dict = defaultdict(list)
    for finished, days, count in cycles:
        if finished >= week0:
            by_week[_monday(finished)].append((days, count))
    weeks = [week0 + timedelta(weeks=n) for n in range(WEEKS)]
    return [
        {"week_start": week, "avg_cycle_days": _weighted_average(by_week[week]),
         "on_time_by_step": rates.get(week)}
        for week in weeks
    ]


def _open_status(s, cal, workspace, scope, today, cap) -> dict:
    """Open items now: delayed (an overdue step by the one rule, ``overdue_condition``:
    an open step past its target, or a waiting step past the waiting ``cap``), at risk
    (not delayed, an open step due by the next counted day) or in progress. The same
    rules as the Items list's ``due`` filter and ``display_status``."""
    cutoff = overdue_cutoff(cal, workspace, today)

    def active_step(*where):
        return exists().where(
            StepInstance.item_id == Item.id,
            StepInstance.status.in_(ACTIVE_STEP_STATUSES),
            *where,
        )

    flags = (
        select(
            active_step(
                overdue_condition(cutoff, waited_past(cal, workspace, today, cap))
            ).label("delayed"),
            active_step(
                # A waiting step's clock is paused: it is never due soon.
                StepInstance.status == "open",
                StepInstance.target_date >= cutoff,
                StepInstance.target_date <= soon_limit(cal, workspace, today),
            ).label("soon"),
        )
        .where(*scope, Item.status == "open")
        .subquery()
    )
    total, delayed, at_risk = s.execute(
        select(
            func.count(),
            func.count().filter(flags.c.delayed),
            func.count().filter(~flags.c.delayed, flags.c.soon),
        )
    ).one()
    return {"in_progress": total - delayed - at_risk, "at_risk": at_risk, "delayed": delayed}


def _avg_delay(s, workspace, cal, today, active, cap) -> list[dict]:
    """Average days overdue of the late open steps per department, with Bottlenecks'
    rule (waiting steps count once past the waiting cap). Longest delay first."""
    rows = overdue_rows(
        s, workspace, cal, today, active, overdue_cutoff(cal, workspace, today),
        waited_past=waited_past(cal, workspace, today, cap), cap=cap,
    )
    delays: dict = defaultdict(list)
    for r in rows:
        delays[r["department_name"]].append(r["overdue_days"])
    result = [
        {"department_name": name, "days": round(sum(days) / len(days), 1)}
        for name, days in delays.items()
    ]
    result.sort(key=lambda r: (-r["days"], r["department_name"]))
    return result


def _late_days(s, cal, mode, scope, period_from, period_to) -> int:
    """Days past target, summed over the counted steps completed late in the period."""
    rows = s.execute(
        select(StepInstance.target_date, StepInstance.done_on, func.count())
        .select_from(StepInstance)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .where(
            *scope, *counted_steps(), StepInstance.done_on > StepInstance.target_date,
            StepInstance.done_on >= period_from, StepInstance.done_on <= period_to,
        )
        .group_by(StepInstance.target_date, StepInstance.done_on)
    ).all()
    return sum(max(days_between(cal, target, done, mode), 0) * n for target, done, n in rows)
