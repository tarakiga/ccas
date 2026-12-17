"""The daily digest: a person's steps due today, late, and escalated to them."""

import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.calendar import calendar_for, local_date
from app.platform.errors import NotFound
from app.platform.escalation.ladder import LEVEL_NAMES
from app.platform.escalation.models import Alert
from app.platform.items.models import ACTIVE_STEP_STATUSES, Item, StepInstance
from app.platform.org.models import Person
from app.platform.workflow.models import Step


@dataclass(frozen=True)
class DigestLine:
    instance_id: uuid.UUID
    item_id: uuid.UUID
    item_reference: str
    step_name: str
    target_date: date | None
    escalation_level: int


@dataclass
class Digest:
    due_today: list[DigestLine] = field(default_factory=list)
    late: list[DigestLine] = field(default_factory=list)
    escalated_to_me: list[DigestLine] = field(default_factory=list)

    @property
    def empty(self) -> bool:
        return not (self.due_today or self.late or self.escalated_to_me)


def _lines(s: Session, query) -> list[DigestLine]:
    rows = s.execute(
        query.join(Step, Step.id == StepInstance.step_id)
        .join(Item, Item.id == StepInstance.item_id)
        .where(Item.status == "open")
        .order_by(StepInstance.target_date, Item.reference, Step.position)
    ).all()
    return [
        DigestLine(
            instance_id=inst.id, item_id=inst.item_id, item_reference=ref, step_name=name,
            target_date=inst.target_date, escalation_level=inst.escalation_level,
        )
        for inst, ref, name in rows
    ]


def digest_for(s: Session, *, person_id: uuid.UUID, now: datetime | None = None) -> Digest:
    """The tenant must already be set to the person's organisation."""
    now = now or datetime.now(timezone.utc)
    person = s.get(Person, person_id)
    if person is None:
        raise NotFound("person not found")
    today = local_date(calendar_for(s, person.organisation_id), now)
    base = select(StepInstance, Item.reference, Step.name)
    mine = base.where(
        StepInstance.owner_person_id == person_id, StepInstance.status == "open"
    )
    escalated_ids = (
        select(Alert.instance_id)
        .where(
            Alert.recipient_person_id == person_id,
            Alert.acknowledged_at.is_(None),
            Alert.level >= 3,
        )
        .distinct()
    )
    return Digest(
        due_today=_lines(s, mine.where(StepInstance.target_date == today)),
        late=_lines(s, mine.where(StepInstance.target_date < today)),
        escalated_to_me=_lines(s, base.where(
            StepInstance.id.in_(escalated_ids),
            StepInstance.escalation_level >= 3,
            StepInstance.status.in_(ACTIVE_STEP_STATUSES),
        )),
    )


def compose_digest(digest: Digest) -> tuple[str, str]:
    """Subject and plain-text body for a digest email (no links)."""
    parts: list[str] = []

    def section(title: str, lines: list[DigestLine], with_level: bool = False) -> None:
        if not lines:
            return
        parts.append(f"{title} ({len(lines)})")
        for line in lines:
            text = f"- {line.item_reference}: {line.step_name}"
            if line.target_date is not None:
                text += f" (target {line.target_date.isoformat()})"
            if with_level and line.escalation_level in LEVEL_NAMES:
                text += f" - {LEVEL_NAMES[line.escalation_level]}"
            parts.append(text)
        parts.append("")

    section("Due today", digest.due_today)
    section("Late", digest.late)
    section("Escalated to you", digest.escalated_to_me, with_level=True)
    counts = (len(digest.due_today), len(digest.late), len(digest.escalated_to_me))
    subject = "Daily digest: {} due today, {} late, {} escalated to you".format(*counts)
    return subject, "\n".join(parts)
