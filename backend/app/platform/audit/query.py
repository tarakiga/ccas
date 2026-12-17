"""Reading the audit trail with filters, newest first, paged."""

import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform.audit.models import AuditEntry
from app.platform.views.common import MAX_PAGE_SIZE, Page


def list_entries(
    s: Session,
    *,
    area: str | None = None,
    entity_id: uuid.UUID | None = None,
    workspace_id: uuid.UUID | None = None,
    actor_person_id: uuid.UUID | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    page: int = 1,
    page_size: int = 50,
) -> Page[AuditEntry]:
    page = max(page, 1)
    page_size = min(max(page_size, 1), MAX_PAGE_SIZE)
    conditions = []
    if area is not None:
        conditions.append(AuditEntry.area == area)
    if entity_id is not None:
        conditions.append(AuditEntry.entity_id == entity_id)
    if workspace_id is not None:
        conditions.append(AuditEntry.workspace_id == workspace_id)
    if actor_person_id is not None:
        conditions.append(AuditEntry.actor_person_id == actor_person_id)
    if since is not None:
        conditions.append(AuditEntry.at >= since)
    if until is not None:
        conditions.append(AuditEntry.at < until)
    total = s.scalar(select(func.count()).select_from(AuditEntry).where(*conditions)) or 0
    rows = list(s.scalars(
        select(AuditEntry)
        .where(*conditions)
        .order_by(AuditEntry.at.desc(), AuditEntry.id)
        .limit(page_size)
        .offset((page - 1) * page_size)
    ))
    return Page(items=rows, total=total, page=page, page_size=page_size)
