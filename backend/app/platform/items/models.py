"""Tracked items and the per-item instances of their workflow steps."""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.db import PlatformBase, TenantMixin

ITEM_STATUSES = ("open", "done", "cancelled")
STEP_STATUSES = ("pending", "open", "waiting_external", "done", "skipped")
# 'automatic': the step is run by the system (automatic steps never get a person).
OWNER_SOURCES = (
    "role_at_branch", "role_all_branches", "alternate", "department_head", "unowned", "automatic",
)
# Statuses that count as work currently sitting with the owner.
ACTIVE_STEP_STATUSES = ("open", "waiting_external")
FINISHED_STEP_STATUSES = ("done", "skipped")
# Audit actions that put a finished step back to work; the read models show the
# reopened step as rework.
STEP_REOPENED_ACTION = "Step reopened"
SENT_BACK_ACTION = "Sent back"
SENT_BACK_FIELD = "Sent back to"
# Audit action for a change to an item's own values (PUT /items/{id}).
ITEM_UPDATED_ACTION = "Updated"
# A completion dated before the day it was recorded (backdated) carries this change row
# in its "Step completed" audit entry; the audit trail reads it as the Backdated flag.
BACKDATED_FIELD = "Backdated to"


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


class Item(TenantMixin, PlatformBase):
    __tablename__ = "item"
    __table_args__ = (
        CheckConstraint(_in("status", ITEM_STATUSES), name="ck_item_status"),
        UniqueConstraint("workspace_id", "reference", name="uq_item_workspace_reference"),
    )

    id: Mapped[uuid.UUID] = _pk()
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workspace.id"), nullable=False, index=True
    )
    version_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workflow_version.id"), nullable=False
    )
    reference: Mapped[str] = mapped_column(String(50), nullable=False)
    branch_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("branch.id"), nullable=False)
    values: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    key_date: Mapped[date | None] = mapped_column(Date)
    key_date_changes: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    deadline: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="open")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("person.id"))


class StepInstance(TenantMixin, PlatformBase):
    __tablename__ = "step_instance"
    __table_args__ = (
        CheckConstraint(_in("status", STEP_STATUSES), name="ck_step_instance_status"),
        CheckConstraint(_in("owner_source", OWNER_SOURCES), name="ck_step_instance_owner_source"),
        CheckConstraint(
            "escalation_level BETWEEN 0 AND 4", name="ck_step_instance_escalation_level"
        ),
        UniqueConstraint("item_id", "step_id", name="uq_step_instance_item_step"),
    )

    id: Mapped[uuid.UUID] = _pk()
    item_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("item.id"), nullable=False, index=True
    )
    step_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("step.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    owner_person_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("person.id"), index=True
    )
    # Meaningful once the step has opened; pending steps carry 'unowned'.
    owner_source: Mapped[str] = mapped_column(String(30), nullable=False, default="unowned")
    opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    target_date: Mapped[date | None] = mapped_column(Date)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The local date the work was done (may be before completed_at when backdated).
    done_on: Mapped[date | None] = mapped_column(Date)
    completed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("person.id"))
    on_behalf_reason: Mapped[str | None] = mapped_column(Text)
    backdated: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    values: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    escalation_level: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    # Local date the step started waiting on an external party; the target moves
    # forward by the days spent waiting when it resumes.
    waiting_since: Mapped[date | None] = mapped_column(Date)
    # Who the step is waiting on (a value of the ``waiting_on`` list) and when it is expected.
    waiting_party_value_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("option_value.id")
    )
    waiting_expected_on: Mapped[date | None] = mapped_column(Date)
    lock_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
