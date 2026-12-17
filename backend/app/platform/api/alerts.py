"""The signed-in person's escalation alerts."""

import uuid

from fastapi import Depends
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import current_person, tenant_session
from app.platform.escalation.alerts import acknowledge, list_alerts
from app.platform.org.models import Person

router = platform_api_router()
TAGS = ["platform: alerts"]


@router.get("/alerts", response_model=list[sc.AlertOut], tags=TAGS)
def get_alerts(
    include_acknowledged: bool = False, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    return list_alerts(s, person_id=person.id, unacknowledged_only=not include_acknowledged)


@router.post("/alerts/{alert_id}/acknowledge", response_model=sc.AlertOut, tags=TAGS)
def post_acknowledge(
    alert_id: uuid.UUID, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    return acknowledge(s, person_id=person.id, alert_id=alert_id)
