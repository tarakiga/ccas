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
