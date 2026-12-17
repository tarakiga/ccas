"""Reading and acknowledging a person's alerts (for the API)."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.errors import NotFound
from app.platform.escalation.models import Alert


def list_alerts(
    s: Session, *, person_id: uuid.UUID, unacknowledged_only: bool = True
) -> list[Alert]:
    query = select(Alert).where(Alert.recipient_person_id == person_id)
    if unacknowledged_only:
        query = query.where(Alert.acknowledged_at.is_(None))
    return list(s.scalars(query.order_by(Alert.created_at.desc(), Alert.level.desc())))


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
