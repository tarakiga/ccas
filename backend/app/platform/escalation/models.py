"""Alerts: who was told that a step reached an escalation level."""

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, UniqueConstraint, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.db import PlatformBase, TenantMixin


class Alert(TenantMixin, PlatformBase):
    __tablename__ = "alert"
    __table_args__ = (
        CheckConstraint("level BETWEEN 1 AND 4", name="ck_alert_level"),
        # One alert per person and level within one escalation episode: a reopened
        # step (new opened_at) escalates afresh.
        UniqueConstraint(
            "instance_id", "opened_at", "level", "recipient_person_id",
            name="uq_alert_instance_episode_level_recipient",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    instance_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("step_instance.id"), nullable=False, index=True
    )
    # The instance's opened_at when the alert was raised (the escalation episode).
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    item_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("item.id"), nullable=False)
    level: Mapped[int] = mapped_column(Integer, nullable=False)
    recipient_person_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("person.id"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
