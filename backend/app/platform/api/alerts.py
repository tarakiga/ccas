"""The signed-in person's escalation alerts."""

import uuid
from datetime import datetime, timezone

from fastapi import Depends
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import current_person, tenant_session
from app.platform.calendar import calendar_for, local_date
from app.platform.escalation.alerts import acknowledge, alert_rows
from app.platform.org.models import Person

router = platform_api_router()
TAGS = ["platform: alerts"]


@router.get("/alerts", response_model=list[sc.AlertOut], tags=TAGS)
def get_alerts(
    include_acknowledged: bool = False,
    unread_only: bool | None = None,
    workspace_id: uuid.UUID | None = None,
    level: int | None = None,
    branch_id: uuid.UUID | None = None,
    person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    """Unread alerts by default; ``unread_only`` (when given) wins over the older
    ``include_acknowledged``."""
    unread = unread_only if unread_only is not None else not include_acknowledged
    return alert_rows(
        s, person_id=person.id, today=_today(s, person), unread_only=unread,
        workspace_id=workspace_id, level=level, branch_id=branch_id,
    )


@router.post("/alerts/{alert_id}/acknowledge", response_model=sc.AlertOut, tags=TAGS)
def post_acknowledge(
    alert_id: uuid.UUID, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    alert = acknowledge(s, person_id=person.id, alert_id=alert_id)
    return alert_rows(
        s, person_id=person.id, today=_today(s, person), unread_only=False, alert_ids=[alert.id]
    )[0]


def _today(s: Session, person: Person):
    return local_date(calendar_for(s, person.organisation_id), datetime.now(timezone.utc))
