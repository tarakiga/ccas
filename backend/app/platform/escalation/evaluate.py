"""Raise the escalation level of overdue steps and create the matching alerts.

Levels only ever rise here. No audit entries are written (system bookkeeping);
escalations are visible through their alerts. Levels 3 and 4 are emailed at
once; levels 1 and 2 reach people only through the daily digest.
"""

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.calendar import calendar_for, days_between, local_date
from app.platform.errors import NotFound
from app.platform.escalation.ladder import LEVEL_NAMES, ladder_for, level_for
from app.platform.escalation.models import Alert
from app.platform.escalation.notify import Notifier, deliver
from app.platform.items.models import Item, StepInstance
from app.platform.org.models import Department, Person, Role
from app.platform.org.people import sweep_inactive_owners
from app.platform.tenancy.models import Organisation
from app.platform.workflow.models import Step
from app.platform.workspaces.models import Workspace

EMAILED_LEVELS = (3, 4)
# Episode marker for an open instance that somehow has no opened_at.
_NO_EPISODE = datetime(1970, 1, 1, tzinfo=timezone.utc)


@dataclass
class Message:
    person: Person
    subject: str
    body: str


@dataclass
class EscalationRun:
    alerts: list[Alert] = field(default_factory=list)
    messages: list[Message] = field(default_factory=list)


def _days_text(days: int) -> str:
    return f"{days} working day{'' if days == 1 else 's'} overdue"


def compose(level: int, reference: str, step_name: str, overdue_days: int) -> tuple[str, str]:
    """Subject and plain-text body for an escalation email (no links)."""
    name = LEVEL_NAMES[level]
    subject = f"{name}: {reference} - {step_name}"
    overdue = "due today" if overdue_days <= 0 else _days_text(overdue_days)
    body = (
        f"Item: {reference}\n"
        f"Step: {step_name}\n"
        f"Level: {name}\n"
        f"Status: {overdue}\n"
    )
    return subject, body


def _active_person(s: Session, person_id: uuid.UUID | None) -> uuid.UUID | None:
    if person_id is None:
        return None
    person = s.get(Person, person_id)
    return person_id if person is not None and person.status == "active" else None


def _admin_ids(s: Session, organisation_id: uuid.UUID) -> list[uuid.UUID]:
    return list(s.scalars(
        select(Person.id)
        .join(Role, Role.id == Person.role_id)
        .where(
            Person.organisation_id == organisation_id,
            Role.level == "admin",
            Person.status == "active",
        )
        .order_by(Person.full_name)
    ))


def _recipients(
    s: Session, inst: StepInstance, step: Step, level: int, admins: list[uuid.UUID],
    already: set[uuid.UUID],
) -> tuple[int, list[uuid.UUID]]:
    """The final level (after skipping) and who to tell at it."""
    owner = _active_person(s, inst.owner_person_id)
    if owner is None:
        level = 4  # nobody (active) owns it: management must know
    dept = s.get(Department, step.department_id) if step.department_id else None
    head = _active_person(s, dept.head_person_id if dept else None)
    if level == 3 and (head is None or head == owner or head in already):
        level = 4  # nobody new to tell
    people: list[uuid.UUID | None] = [owner]
    if level >= 3:
        people.append(head)
    if level == 4:
        people.extend(admins)
    seen: list[uuid.UUID] = []
    for p in people:
        if p is not None and p not in seen:
            seen.append(p)
    return level, seen


def run_escalation(
    s: Session, *, organisation_id: uuid.UUID, now: datetime | None = None
) -> EscalationRun:
    """Raise levels and create alerts; return them with the emails to send.

    The tenant must already be set to ``organisation_id``.
    """
    now = now or datetime.now(timezone.utc)
    org = s.get(Organisation, organisation_id)
    if org is None:
        raise NotFound("organisation not found")
    # Steps left with an owner who is no longer active move before anyone is alerted.
    sweep_inactive_owners(s, organisation_id=organisation_id, now=now)
    cal = calendar_for(s, organisation_id)
    today = local_date(cal, now)
    run = EscalationRun()
    admins: list[uuid.UUID] | None = None

    rows = s.execute(
        select(StepInstance, Step, Item, Workspace)
        .join(Step, Step.id == StepInstance.step_id)
        .join(Item, Item.id == StepInstance.item_id)
        .join(Workspace, Workspace.id == Item.workspace_id)
        .where(
            StepInstance.organisation_id == organisation_id,
            StepInstance.status == "open",
            StepInstance.target_date.is_not(None),
            StepInstance.target_date <= today,
            StepInstance.owner_source != "automatic",
            Step.automatic.is_(False),
            Item.status == "open",
        )
        .order_by(Item.reference, Step.position)
        # A step whose item is locked (being completed or changed right now) is left
        # for the next tick, so nobody is alerted about work that was just done.
        .with_for_update(of=(StepInstance, Item), skip_locked=True)
    ).all()

    for inst, step, item, workspace in rows:
        overdue = max(days_between(cal, inst.target_date, today, workspace.on_time["mode"]), 0)
        level = level_for(
            ladder_for(org, workspace), target_days=step.target_days,
            overdue_days=overdue, due_today=today >= inst.target_date,
        )
        if level <= inst.escalation_level:
            continue
        episode = inst.opened_at or _NO_EPISODE
        existing = {
            (a.level, a.recipient_person_id)
            for a in s.scalars(
                select(Alert).where(Alert.instance_id == inst.id, Alert.opened_at == episode)
            )
        }
        already = {person_id for _, person_id in existing}
        if admins is None:
            admins = _admin_ids(s, organisation_id)
        level, recipients = _recipients(s, inst, step, level, admins, already)
        if level <= inst.escalation_level:
            continue
        inst.escalation_level = level
        subject, body = compose(level, item.reference, step.name, overdue)
        for person_id in recipients:
            if (level, person_id) in existing:
                continue
            alert = Alert(
                organisation_id=organisation_id, instance_id=inst.id, opened_at=episode,
                item_id=item.id,
                level=level, recipient_person_id=person_id, created_at=now,
            )
            s.add(alert)
            run.alerts.append(alert)
            if level in EMAILED_LEVELS:
                run.messages.append(Message(s.get(Person, person_id), subject, body))
    s.flush()
    return run


def send_messages(messages: list[Message], notifier: Notifier) -> None:
    for m in messages:
        deliver(notifier, m.person, m.subject, m.body)


def evaluate(
    s: Session,
    *,
    organisation_id: uuid.UUID,
    now: datetime | None = None,
    notifier: Notifier | None = None,
) -> list[Alert]:
    """Escalate overdue steps; send level 3 and 4 emails through ``notifier`` if given.

    Idempotent for the same ``now``: a second run creates no alerts.
    """
    run = run_escalation(s, organisation_id=organisation_id, now=now)
    if notifier is not None:
        send_messages(run.messages, notifier)
    return run.alerts
