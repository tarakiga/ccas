"""Organisations and the tenancy probe table."""

import uuid
from datetime import datetime

from sqlalchemy import (
    ARRAY,
    CheckConstraint,
    DateTime,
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


class Organisation(PlatformBase):
    __tablename__ = "organisation"
    __table_args__ = (
        UniqueConstraint("subdomain", name="uq_organisation_subdomain"),
        CheckConstraint("subdomain = lower(subdomain)", name="ck_organisation_subdomain_lowercase"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    subdomain: Mapped[str] = mapped_column(String(63), nullable=False)
    tagline: Mapped[str | None] = mapped_column(String(300))
    logo_url: Mapped[str | None] = mapped_column(Text)
    colours: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    time_zone: Mapped[str] = mapped_column(String(64), nullable=False)
    # ISO weekday numbers, Monday = 1 ... Sunday = 7.
    working_week: Mapped[list[int]] = mapped_column(ARRAY(Integer), nullable=False)
    settings: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="active", server_default="active"
    )
    # The identity provider's organisation (e.g. Auth0 ``org_...``); set by platform staff.
    identity_org_id: Mapped[str | None] = mapped_column(String(100))


class TenancyProbe(TenantMixin, PlatformBase):
    """Throwaway tenant table used only to test row-level isolation."""

    __tablename__ = "tenancy_probe"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
