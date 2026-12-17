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
        UniqueConstraint(
            "instance_id", "level", "recipient_person_id", name="uq_alert_instance_level_recipient"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    instance_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("step_instance.id"), nullable=False, index=True
    )
    item_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("item.id"), nullable=False)
    level: Mapped[int] = mapped_column(Integer, nullable=False)
    recipient_person_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("person.id"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
