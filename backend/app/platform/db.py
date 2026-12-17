"""Declarative base for platform models.

Kept separate from the legacy ``app.database.Base`` so old and new models
never share metadata.
"""

import uuid

from sqlalchemy import ForeignKey, Uuid
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class PlatformBase(DeclarativeBase):
    pass


class TenantMixin:
    """Adds the owning organisation to a tenant table.

    Every table using this mixin must also get ``rls.enable`` in its migration.
    """

    organisation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organisation.id"), nullable=False, index=True
    )


# --- sessions for background jobs -------------------------------------------------------------

_factories: dict[str, object] = {}


def _factory(setting: str):
    """A cached session factory for the URL in ``settings.<setting>``."""
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.config import settings  # lazy: importing settings needs the app's env vars

    if setting not in _factories:
        url = getattr(settings, setting, None)
        if not url:
            raise RuntimeError(
                f"{setting} is not set; platform background jobs need it to reach the database"
            )
        engine = create_engine(url, pool_pre_ping=True)
        _factories[setting] = sessionmaker(bind=engine, expire_on_commit=False)
    return _factories[setting]


def runtime_session_factory():
    """Sessions on the runtime role (row-level security applies; call ``set_tenant``)."""
    return _factory("PLATFORM_DATABASE_URL")


def owner_session_factory():
    """Sessions on the owner role (bypasses row-level security; cross-organisation reads)."""
    return _factory("PLATFORM_OWNER_DATABASE_URL")
