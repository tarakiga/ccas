"""Reading the audit trail with filters, newest first, paged."""

import uuid
from datetime import datetime

from sqlalchemy import Text, cast, func, or_, select
from sqlalchemy.orm import Session

from app.platform.audit.models import AuditEntry
from app.platform.items.models import StepInstance
from app.platform.views.common import MAX_PAGE_SIZE, Page, like_pattern


def list_entries(
    s: Session,
    *,
    area: str | None = None,
    entity_id: uuid.UUID | None = None,
    workspace_id: uuid.UUID | None = None,
    actor_person_id: uuid.UUID | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    action: str | None = None,
    q: str | None = None,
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
    if action is not None:
        conditions.append(AuditEntry.action == action)
    if q is not None and q.strip():
        # Bound parameter with LIKE wildcards escaped: the text is matched literally.
        pattern = like_pattern(q.strip())
        conditions.append(or_(
            AuditEntry.actor_label.ilike(pattern, escape="\\"),
            AuditEntry.entity_label.ilike(pattern, escape="\\"),
            cast(AuditEntry.entity_id, Text).ilike(pattern, escape="\\"),
        ))
    total = s.scalar(select(func.count()).select_from(AuditEntry).where(*conditions)) or 0
    rows = list(s.scalars(
        select(AuditEntry)
        .where(*conditions)
        .order_by(AuditEntry.at.desc(), AuditEntry.id)
        .limit(page_size)
        .offset((page - 1) * page_size)
    ))
    return Page(items=rows, total=total, page=page, page_size=page_size)


def distinct_actions(s: Session) -> list[str]:
    """Every action recorded in the session's organisation (row-level security scopes it), sorted."""
    return sorted(s.scalars(select(AuditEntry.action).distinct()))


def item_activity(s: Session, item_id: uuid.UUID, *, limit: int = 50) -> list[AuditEntry]:
    """Entries about the item and its step instances, newest first (at most ``limit``)."""
    limit = min(max(limit, 1), MAX_PAGE_SIZE)
    instance_ids = select(StepInstance.id).where(StepInstance.item_id == item_id)
    return list(s.scalars(
        select(AuditEntry)
        .where(or_(AuditEntry.entity_id == item_id, AuditEntry.entity_id.in_(instance_ids)))
        .order_by(AuditEntry.at.desc(), AuditEntry.id)
        .limit(limit)
    ))
