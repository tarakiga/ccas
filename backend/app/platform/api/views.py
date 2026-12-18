"""Read models: my work, bottlenecks, insights, on-time performance and metrics."""

import uuid
from datetime import date, datetime, timezone

from fastapi import Depends, Query
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import current_person, tenant_session
from app.platform.auth.levels import require
from app.platform.calendar import calendar_for, local_date
from app.platform.org.models import Person
from app.platform.views.bottlenecks import bottlenecks
from app.platform.views.common import workspace_and_calendar
from app.platform.views.insights import insights
from app.platform.views.metrics import metrics, on_time
from app.platform.views.my_work import unowned_work, work_list

router = platform_api_router()
TAGS = ["platform: views"]


def _today(s: Session, person: Person) -> date:
    return local_date(calendar_for(s, person.organisation_id), datetime.now(timezone.utc))


@router.get("/workspaces/{workspace_id}/my-work", response_model=list[sc.WorkRowOut], tags=TAGS)
def get_my_work(
    workspace_id: uuid.UUID, scope: str = "mine", department_id: uuid.UUID | None = None,
    branch_id: uuid.UUID | None = None, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    """``scope``: ``mine`` (default), ``department`` (my role's department) or ``all``
    (level 3, admin and auditor). Most overdue first, then the earliest target date."""
    return work_list(
        s, viewer=person, workspace_id=workspace_id, today=_today(s, person), scope=scope,
        department_id=department_id, branch_id=branch_id,
    )


@router.get("/workspaces/{workspace_id}/unowned", response_model=list[sc.WorkRowOut], tags=TAGS)
def get_unowned(
    workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None,
    person: Person = Depends(require("admin")), s: Session = Depends(tenant_session),
):
    return unowned_work(s, workspace_id=workspace_id, today=_today(s, person), branch_id=branch_id)


@router.get("/workspaces/{workspace_id}/bottlenecks", response_model=sc.BottlenecksOut,
            tags=TAGS)
def get_bottlenecks(
    workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None,
    person: Person = Depends(current_person), s: Session = Depends(tenant_session),
):
    return bottlenecks(s, workspace_id=workspace_id, branch_id=branch_id, today=_today(s, person))


@router.get("/workspaces/{workspace_id}/on-time", response_model=sc.OnTimeOut, tags=TAGS)
def get_on_time(
    workspace_id: uuid.UUID, since: date, branch_id: uuid.UUID | None = None,
    person: Person = Depends(current_person), s: Session = Depends(tenant_session),
):
    workspace_and_calendar(s, workspace_id)  # 404 for a workspace of another organisation
    return on_time(s, workspace_id=workspace_id, branch_id=branch_id, since=since)


@router.get("/workspaces/{workspace_id}/insights", response_model=sc.InsightsOut, tags=TAGS)
def get_insights(
    workspace_id: uuid.UUID, branch_id: uuid.UUID | None = None,
    person: Person = Depends(current_person), s: Session = Depends(tenant_session),
):
    """Everything the Bottlenecks screen shows; open to every level. ``branches`` is
    filled only without ``branch_id`` and when the workspace uses two or more branches."""
    return insights(s, workspace_id=workspace_id, branch_id=branch_id, today=_today(s, person))


@router.get("/workspaces/{workspace_id}/metrics", response_model=sc.MetricsOut, tags=TAGS)
def get_metrics(
    workspace_id: uuid.UUID,
    period_from: date | None = Query(None, alias="from"),
    period_to: date | None = Query(None, alias="to"),
    branch_id: uuid.UUID | None = None,
    person: Person = Depends(current_person), s: Session = Depends(tenant_session),
):
    """Metrics and the period summary; open to every level. The period defaults to the
    56 days ending today in the organisation's time zone."""
    return metrics(
        s, workspace_id=workspace_id, today=_today(s, person), period_from=period_from,
        period_to=period_to, branch_id=branch_id,
    )
