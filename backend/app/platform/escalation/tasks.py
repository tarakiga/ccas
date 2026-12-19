"""Celery tasks: escalation tick (every 5 minutes) and the daily digest (hourly).

Organisations are listed on the owner connection; all tenant work then runs on
the runtime connection with the tenant set, one organisation per transaction.
"""

import logging
import uuid
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.celery_app import celery_app
from app.platform.db import owner_session_factory, runtime_session_factory
from app.platform.escalation.digest import compose_digest, digest_for
from app.platform.escalation.evaluate import Message, run_escalation
from app.platform.escalation.notify import EmailNotifier, Notifier, deliver
from app.platform.org.models import Person
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant

logger = logging.getLogger(__name__)

DIGEST_HOUR = 7


def _safe_send(notifier: Notifier, person: Person, subject: str, body: str) -> bool:
    """Send one message (unless the person turned email off); a failure is logged and
    does not stop the others. True when the message was sent."""
    try:
        return deliver(notifier, person, subject, body)
    except Exception:
        logger.exception("could not send a message to person %s", person.id)
        return False


def _send_all(messages: list[Message], notifier: Notifier) -> None:
    for m in messages:
        _safe_send(notifier, m.person, m.subject, m.body)


_DATABASE_SETTINGS = ("PLATFORM_DATABASE_URL", "PLATFORM_OWNER_DATABASE_URL")


def _databases_configured(job: str) -> bool:
    """False (after one warning) when a platform database URL is unset.

    The beat entries stay registered in every deployment; without the platform
    databases the jobs do nothing instead of failing every few minutes.
    """
    from app.config import settings  # lazy: importing settings needs the app's env vars

    missing = [name for name in _DATABASE_SETTINGS if not getattr(settings, name, None)]
    if missing:
        logger.warning("platform %s skipped: %s not set", job, " and ".join(missing))
        return False
    return True


def _active_organisations() -> list[tuple[uuid.UUID, str]]:
    with owner_session_factory()() as s:
        return list(s.execute(
            select(Organisation.id, Organisation.time_zone)
            .where(Organisation.status == "active")
        ).tuples())


def tick(now: datetime | None = None, notifier: Notifier | None = None) -> int:
    """Escalate every active organisation; returns the number of alerts created."""
    if not _databases_configured("escalation tick"):
        return 0
    now = now or datetime.now(timezone.utc)
    notifier = notifier or EmailNotifier()
    total = 0
    for org_id, _ in _active_organisations():
        try:
            with runtime_session_factory()() as s:
                set_tenant(s, org_id)
                run = run_escalation(s, organisation_id=org_id, now=now)
                s.commit()
            total += len(run.alerts)
            _send_all(run.messages, notifier)
        except Exception:
            logger.exception("escalation failed for organisation %s", org_id)
    return total


def send_digests(now: datetime | None = None, notifier: Notifier | None = None) -> int:
    """Send the digest to active people whose organisation-local hour is 07."""
    if not _databases_configured("digest"):
        return 0
    now = now or datetime.now(timezone.utc)
    notifier = notifier or EmailNotifier()
    sent = 0
    for org_id, tz in _active_organisations():
        if now.astimezone(ZoneInfo(tz)).hour != DIGEST_HOUR:
            continue
        try:
            with runtime_session_factory()() as s:
                set_tenant(s, org_id)
                people = list(s.scalars(select(Person).where(Person.status == "active")))
                for person in people:
                    digest = digest_for(s, person_id=person.id, now=now)
                    if digest.empty:
                        continue
                    subject, body = compose_digest(digest)
                    if _safe_send(notifier, person, subject, body):
                        sent += 1
                s.rollback()
        except Exception:
            logger.exception("digest failed for organisation %s", org_id)
    return sent


@celery_app.task(name="platform.escalation.tick")
def tick_task() -> int:
    return tick()


@celery_app.task(name="platform.escalation.digest")
def digest_task() -> int:
    return send_digests()
