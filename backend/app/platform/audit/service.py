"""Writing audit entries.

``Actor`` lives here. ``record`` takes the organisation from the transaction's
tenant setting, never from the caller, so a caller cannot write an audit entry
for another organisation.
"""

import uuid
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Sequence

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.platform.audit.models import AuditEntry

STAFF_LABEL = "Platform staff"
SYSTEM_LABEL = "System"


@dataclass
class Actor:
    person_id: uuid.UUID | None
    label: str


def _plain(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _current_organisation(s: Session) -> uuid.UUID:
    raw = s.execute(text("SELECT current_setting('app.organisation_id', true)")).scalar()
    if not raw:
        raise RuntimeError("cannot record an audit entry: no organisation is set on the session")
    return uuid.UUID(raw)


def record(
    s: Session,
    *,
    actor: Actor,
    area: str,
    entity: str,
    entity_id: uuid.UUID | None,
    entity_label: str,
    action: str,
    changes: Sequence[tuple[str, Any, Any]] = (),
    reason: str | None = None,
    workspace_id: uuid.UUID | None = None,
) -> AuditEntry:
    entry = AuditEntry(
        organisation_id=_current_organisation(s),
        actor_person_id=actor.person_id,
        actor_label=actor.label,
        area=area,
        entity=entity,
        entity_id=entity_id,
        entity_label=entity_label,
        action=action,
        changes=[
            {"field": f, "before": _plain(b), "after": _plain(a)} for f, b, a in changes
        ],
        reason=reason,
        workspace_id=workspace_id,
    )
    s.add(entry)
    s.flush()
    return entry
