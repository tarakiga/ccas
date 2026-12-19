"""Lists of open and waiting steps, most overdue first: a person's own work, their
department's, everything (for managers), and the steps nobody owns (for admins)."""

import uuid
from dataclasses import dataclass
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.platform.errors import Forbidden, ValidationFailed
from app.platform.items.manage import option_labels
from app.platform.items.models import ACTIVE_STEP_STATUSES, Item, StepInstance
from app.platform.org.models import Department, Person, Role
from app.platform.views.common import (
    reworked_steps,
    step_overdue_days,
    waiting_cap,
    workspace_and_calendar,
)
from app.platform.workflow.models import Step

SCOPES = ("mine", "department", "all")
# Who may see every step of a workspace at once.
ALL_SCOPE_LEVELS = ("3", "admin", "auditor")


@dataclass(frozen=True)
class WorkRow:
    instance_id: uuid.UUID
    item_id: uuid.UUID
    item_reference: str
    item_values: dict
    branch_id: uuid.UUID
    step_id: uuid.UUID
    step_name: str
    department_id: uuid.UUID
    department_name: str
    owner_person_id: uuid.UUID | None
    owner_name: str | None
    owner_source: str
    target_date: date | None
    overdue_days: int
    level: int
    waiting: bool
    waiting_party_label: str | None
    waiting_expected_on: date | None
    status: str  # open | waiting | rework
    # The instance's own step (its workflow version), so step actions can be
    # worked out even after the workflow is republished with new step ids.
    step_key: str
    owner_role_id: uuid.UUID
    alternate_role_id: uuid.UUID | None
    optional: bool
    automatic: bool
    kit: str | None
    lock_version: int


_ANYONE = object()


def work_rows(
    s: Session,
    *,
    workspace_id: uuid.UUID,
    today: date,
    owner_person_id=_ANYONE,
    department_id: uuid.UUID | None = None,
    branch_id: uuid.UUID | None = None,
) -> list[WorkRow]:
    """Open and waiting steps of open items; ``owner_person_id=None`` means unowned.

    One joined query for the rows, then one each for waiting labels and rework.
    """
    workspace, cal = workspace_and_calendar(s, workspace_id)
    cap = waiting_cap(s, workspace)
    owner = aliased(Person)
    conditions = [
        StepInstance.status.in_(ACTIVE_STEP_STATUSES),
        Item.workspace_id == workspace_id,
        Item.status == "open",
    ]
    if owner_person_id is None:
        conditions += [
            StepInstance.owner_person_id.is_(None),
            StepInstance.owner_source != "automatic",
            Step.automatic.is_(False),
        ]
    elif owner_person_id is not _ANYONE:
        conditions.append(StepInstance.owner_person_id == owner_person_id)
    if department_id is not None:
        conditions.append(Step.department_id == department_id)
    if branch_id is not None:
        conditions.append(Item.branch_id == branch_id)
    rows = s.execute(
        select(StepInstance, Item, Step, Department.name, owner.full_name)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Step, Step.id == StepInstance.step_id)
        .join(Department, Department.id == Step.department_id)
        .outerjoin(owner, owner.id == StepInstance.owner_person_id)
        .where(*conditions)
        .order_by(StepInstance.target_date.asc().nulls_last(), Item.reference, Step.position)
    ).all()
    labels = option_labels(s, (inst.waiting_party_value_id for inst, *_ in rows))
    rework = reworked_steps(s, {item.id for _, item, *_ in rows})

    result = []
    for inst, item, step, dept_name, owner_name in rows:
        waiting = inst.status == "waiting_external"
        if waiting:
            status = "waiting"
        elif (item.id, step.name) in rework:
            status = "rework"
        else:
            status = "open"
        result.append(WorkRow(
            instance_id=inst.id, item_id=item.id, item_reference=item.reference,
            item_values=item.values, branch_id=item.branch_id, step_id=step.id,
            step_name=step.name, department_id=step.department_id, department_name=dept_name,
            owner_person_id=inst.owner_person_id, owner_name=owner_name,
            owner_source=inst.owner_source, target_date=inst.target_date,
            overdue_days=step_overdue_days(cal, workspace, inst, today, cap),
            level=inst.escalation_level, waiting=waiting,
            waiting_party_label=labels.get(inst.waiting_party_value_id),
            waiting_expected_on=inst.waiting_expected_on, status=status,
            step_key=step.key, owner_role_id=step.owner_role_id,
            alternate_role_id=step.alternate_role_id, optional=step.optional,
            automatic=step.automatic, kit=step.kit, lock_version=inst.lock_version,
        ))
    # Stable: ties keep the SQL order (target date, reference, step position).
    result.sort(key=lambda r: (-r.overdue_days, r.target_date is None, r.target_date or today))
    return result


def my_work(
    s: Session, *, person_id: uuid.UUID, workspace_id: uuid.UUID, today: date
) -> list[WorkRow]:
    return work_rows(s, workspace_id=workspace_id, today=today, owner_person_id=person_id)


def work_list(
    s: Session,
    *,
    viewer: Person,
    workspace_id: uuid.UUID,
    today: date,
    scope: str = "mine",
    department_id: uuid.UUID | None = None,
    branch_id: uuid.UUID | None = None,
) -> list[WorkRow]:
    """``mine``: the viewer's steps. ``department``: steps of the viewer's role's
    department. ``all``: every step (level 3, admin and auditor only)."""
    if scope not in SCOPES:
        raise ValidationFailed({"scope": "Choose mine, department or all."})
    role = s.get(Role, viewer.role_id)
    kw: dict = {"department_id": department_id, "branch_id": branch_id}
    if scope == "mine":
        kw["owner_person_id"] = viewer.id
    elif scope == "department":
        if role is None:
            return []
        if department_id is not None and department_id != role.department_id:
            return []
        kw["department_id"] = role.department_id
    elif role is None or role.level not in ALL_SCOPE_LEVELS:
        raise Forbidden("Your role does not allow this")
    return work_rows(s, workspace_id=workspace_id, today=today, **kw)


def unowned_work(
    s: Session, *, workspace_id: uuid.UUID, today: date, branch_id: uuid.UUID | None = None
) -> list[WorkRow]:
    return work_rows(
        s, workspace_id=workspace_id, today=today, owner_person_id=None, branch_id=branch_id
    )
