"""The audit trail, for admins and auditors."""

import uuid
from datetime import datetime

from fastapi import Depends, Query
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.audit.query import distinct_actions, list_entries
from app.platform.auth.identity import tenant_session
from app.platform.auth.levels import require
from app.platform.org.models import Person

router = platform_api_router()
TAGS = ["platform: audit"]


@router.get("/audit", response_model=sc.AuditPage, tags=TAGS)
def get_audit(
    area: str | None = None,
    entity_id: uuid.UUID | None = None,
    workspace_id: uuid.UUID | None = None,
    actor_person_id: uuid.UUID | None = None,
    since: datetime | None = Query(None, alias="from"),
    until: datetime | None = Query(None, alias="to"),
    action: str | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 50,
    person: Person = Depends(require("auditor")),
    s: Session = Depends(tenant_session),
):
    """``action`` matches exactly; ``q`` matches the actor label, the entity label or
    the entity id, ignoring case."""
    result = list_entries(
        s, area=area, entity_id=entity_id, workspace_id=workspace_id,
        actor_person_id=actor_person_id, since=since, until=until, action=action, q=q,
        page=page, page_size=page_size,
    )
    return sc.AuditPage(
        items=[sc.AuditEntryOut.model_validate(e) for e in result.items],
        total=result.total, page=result.page, page_size=result.page_size,
    )


@router.get("/audit/actions", response_model=list[str], tags=TAGS)
def get_audit_actions(
    person: Person = Depends(require("auditor")),
    s: Session = Depends(tenant_session),
):
    """The distinct actions recorded in this organisation, sorted: the audit trail's action
    filter. Same access as ``GET /audit``."""
    return distinct_actions(s)
