"""Reading and acknowledging a person's alerts (for the API)."""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.platform.calendar import calendar_for
from app.platform.errors import NotFound
from app.platform.escalation.models import Alert
from app.platform.items.models import Item, StepInstance
from app.platform.org.models import Department, Person
from app.platform.views.common import step_overdue_days, waiting_cap
from app.platform.workflow.models import Step
from app.platform.workspaces.models import Workspace


@dataclass(frozen=True)
class AlertRow:
    id: uuid.UUID
    instance_id: uuid.UUID
    item_id: uuid.UUID
    level: int
    opened_at: datetime
    created_at: datetime
    acknowledged_at: datetime | None
    item_reference: str
    step_name: str
    department_name: str
    owner_name: str | None
    # Days the step is overdue today by ``step_overdue_days`` (0 once it is finished).
    overdue_days: int
    branch_id: uuid.UUID
    acknowledged_by_me: bool
    step_status: str


def list_alerts(
    s: Session, *, person_id: uuid.UUID, unacknowledged_only: bool = True
) -> list[Alert]:
    query = select(Alert).where(Alert.recipient_person_id == person_id)
    if unacknowledged_only:
        query = query.where(Alert.acknowledged_at.is_(None))
    return list(s.scalars(query.order_by(Alert.created_at.desc(), Alert.level.desc())))


def alert_rows(
    s: Session,
    *,
    person_id: uuid.UUID,
    today: date,
    unread_only: bool = True,
    workspace_id: uuid.UUID | None = None,
    level: int | None = None,
    branch_id: uuid.UUID | None = None,
    alert_ids: list[uuid.UUID] | None = None,
) -> list[AlertRow]:
    """The person's alerts with their item and step, newest first (one joined query)."""
    owner = aliased(Person)
    conditions = [Alert.recipient_person_id == person_id]
    if unread_only:
        conditions.append(Alert.acknowledged_at.is_(None))
    if workspace_id is not None:
        conditions.append(Item.workspace_id == workspace_id)
    if level is not None:
        conditions.append(Alert.level == level)
    if branch_id is not None:
        conditions.append(Item.branch_id == branch_id)
    if alert_ids is not None:
        conditions.append(Alert.id.in_(alert_ids))
    rows = s.execute(
        select(Alert, StepInstance, Item, Workspace, Step.name, Department.name, owner.full_name)
        .join(StepInstance, StepInstance.id == Alert.instance_id)
        .join(Item, Item.id == Alert.item_id)
        .join(Workspace, Workspace.id == Item.workspace_id)
        .join(Step, Step.id == StepInstance.step_id)
        .join(Department, Department.id == Step.department_id)
        .outerjoin(owner, owner.id == StepInstance.owner_person_id)
        .where(*conditions)
        .order_by(Alert.created_at.desc(), Alert.level.desc(), Alert.id)
    ).all()
    calendars: dict = {}
    caps: dict = {}
    result = []
    for alert, inst, item, workspace, step_name, dept_name, owner_name in rows:
        cal = calendars.get(alert.organisation_id)
        if cal is None:
            cal = calendars[alert.organisation_id] = calendar_for(s, alert.organisation_id)
        cap = caps.get(workspace.id)
        if cap is None:
            cap = caps[workspace.id] = waiting_cap(s, workspace)
        late = step_overdue_days(cal, workspace, inst, today, cap)
        result.append(AlertRow(
            id=alert.id, instance_id=alert.instance_id, item_id=alert.item_id,
            level=alert.level, opened_at=alert.opened_at, created_at=alert.created_at,
            acknowledged_at=alert.acknowledged_at, item_reference=item.reference,
            step_name=step_name, department_name=dept_name, owner_name=owner_name,
            overdue_days=late, branch_id=item.branch_id,
            # Each alert has one recipient, so acknowledged means acknowledged by them.
            acknowledged_by_me=alert.acknowledged_at is not None,
            step_status=inst.status,
        ))
    return result


def acknowledge(
    s: Session, *, person_id: uuid.UUID, alert_id: uuid.UUID, now: datetime | None = None
) -> Alert:
    """Mark the alert seen; only its recipient may (anyone else gets NotFound)."""
    alert = s.get(Alert, alert_id)
    if alert is None or alert.recipient_person_id != person_id:
        raise NotFound("alert not found")
    if alert.acknowledged_at is None:
        alert.acknowledged_at = now or datetime.now(timezone.utc)
        s.flush()
    return alert
