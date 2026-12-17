"""Sending escalation and digest messages to people."""

import logging
from typing import Protocol

from app.platform.org.models import Person

logger = logging.getLogger(__name__)


class Notifier(Protocol):
    def send(self, person: Person, subject: str, body: str) -> None: ...


class FakeNotifier:
    """Records every message instead of sending it (tests)."""

    def __init__(self) -> None:
        self.sent: list[tuple[Person, str, str]] = []

    def send(self, person: Person, subject: str, body: str) -> None:
        self.sent.append((person, subject, body))


class EmailNotifier:
    """Plain-text email through the app's existing SMTP sender."""

    def send(self, person: Person, subject: str, body: str) -> None:
        # Imported lazily: the legacy email module pulls in Celery and the old models.
        from app.tasks.email_tasks import send_email_smtp

        html = "<pre>" + _escape(body) + "</pre>"
        if not send_email_smtp(person.email, subject, html, body):
            logger.warning("escalation email to person %s was not sent", person.id)


def _escape(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
