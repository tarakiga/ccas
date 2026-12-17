"""Workspaces: one per kind of tracked item, created from a template."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, Integer, String, Uuid, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.db import PlatformBase, TenantMixin


class Workspace(TenantMixin, PlatformBase):
    __tablename__ = "workspace"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    template_code: Mapped[str] = mapped_column(String(100), nullable=False)
    template_version: Mapped[int] = mapped_column(Integer, nullable=False)
    item_label: Mapped[str] = mapped_column(String(100), nullable=False)
    item_one: Mapped[str] = mapped_column(String(100), nullable=False)
    reference_prefix: Mapped[str] = mapped_column(String(20), nullable=False)
    next_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # List of branch id strings used by this workspace.
    branch_ids: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    modules: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    on_time: Mapped[dict] = mapped_column(JSONB, nullable=False)
    deadline: Mapped[dict | None] = mapped_column(JSONB)
    # None means the organisation default ladder applies.
    ladder: Mapped[dict | None] = mapped_column(JSONB)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
