"""Workflow definition: versions, stages, steps and field definitions."""

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Uuid,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.db import PlatformBase, TenantMixin

VERSION_STATUSES = ("draft", "published", "retired")


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


class WorkflowVersion(TenantMixin, PlatformBase):
    __tablename__ = "workflow_version"
    __table_args__ = (
        CheckConstraint(
            "status IN ('draft', 'published', 'retired')", name="ck_workflow_version_status"
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workspace.id"), nullable=False, index=True
    )
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)


class Stage(TenantMixin, PlatformBase):
    __tablename__ = "stage"

    id: Mapped[uuid.UUID] = _pk()
    version_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workflow_version.id"), nullable=False, index=True
    )
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)


class Step(TenantMixin, PlatformBase):
    __tablename__ = "step"

    id: Mapped[uuid.UUID] = _pk()
    version_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workflow_version.id"), nullable=False, index=True
    )
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    stage_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("stage.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    department_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("department.id"), nullable=False
    )
    owner_role_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("role.id"), nullable=False, index=True
    )
    alternate_role_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("role.id"), index=True
    )
    target_days: Mapped[int] = mapped_column(Integer, nullable=False)
    after_keys: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    critical: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    automatic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    optional: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    kit: Mapped[str | None] = mapped_column(String(100))
    position: Mapped[int] = mapped_column(Integer, nullable=False)


class FieldDefinition(TenantMixin, PlatformBase):
    __tablename__ = "field_definition"

    id: Mapped[uuid.UUID] = _pk()
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workspace.id"), nullable=False, index=True
    )
    version_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workflow_version.id"), nullable=False, index=True
    )
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    type: Mapped[str] = mapped_column(String(20), nullable=False)
    required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    group: Mapped[str] = mapped_column(String(100), nullable=False, default="", server_default="")
    on_create: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    option_list_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("option_list.id"))
    key_date: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    # Set when this is a completion field of a step.
    step_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("step.id"), index=True)
