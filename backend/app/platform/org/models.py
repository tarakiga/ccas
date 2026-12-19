"""Organisation structure: branches, departments, roles, people, option lists, holidays."""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.db import PlatformBase, TenantMixin

BRANCH_KINDS = ("office", "warehouse", "showroom", "site")
ROLE_LEVELS = ("1", "2", "3", "admin", "auditor")
PERSON_STATUSES = ("invited", "active", "deactivated")
# Option lists the screens look up by key (labels and colours of badges come from them).
OPTION_LIST_KEYS = (
    "item_status", "risk_level", "escalation_level", "urgency", "waiting_on", "delay_reason",
    "currency",
)
COLOUR_PATTERN = r"^#[0-9A-Fa-f]{6}$"
# A person's own settings; stored sparsely (only what they changed), read through
# ``preferences_of`` so a missing key takes its default.
THEMES = ("light", "dark", "system")
DEFAULT_PREFERENCES = {"theme": "system", "email_alerts": True}
PREFERENCES_CHECK = (
    "jsonb_typeof(preferences) = 'object'"
    " AND (NOT preferences ? 'theme' OR preferences->>'theme' IN ('light', 'dark', 'system'))"
    " AND (NOT preferences ? 'email_alerts'"
    " OR jsonb_typeof(preferences->'email_alerts') = 'boolean')"
)


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


class Branch(TenantMixin, PlatformBase):
    __tablename__ = "branch"
    __table_args__ = (CheckConstraint(_in("kind", BRANCH_KINDS), name="ck_branch_kind"),)

    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    city: Mapped[str | None] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Department(TenantMixin, PlatformBase):
    __tablename__ = "department"

    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    # Circular with person (person -> role -> department): added after both tables.
    head_person_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey(
            "person.id", use_alter=True, name="fk_department_head_person_id", ondelete="SET NULL"
        ),
    )


class Role(TenantMixin, PlatformBase):
    __tablename__ = "role"
    __table_args__ = (CheckConstraint(_in("level", ROLE_LEVELS), name="ck_role_level"),)

    id: Mapped[uuid.UUID] = _pk()
    department_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("department.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    level: Mapped[str] = mapped_column(String(10), nullable=False)


class Person(TenantMixin, PlatformBase):
    __tablename__ = "person"
    __table_args__ = (
        CheckConstraint(_in("status", PERSON_STATUSES), name="ck_person_status"),
        Index("uq_person_organisation_email", "organisation_id", text("lower(email)"), unique=True),
        CheckConstraint(PREFERENCES_CHECK, name="ck_person_preferences"),
    )

    id: Mapped[uuid.UUID] = _pk()
    auth0_sub: Mapped[str | None] = mapped_column(String(200))
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    full_name: Mapped[str] = mapped_column(String(200), nullable=False)
    role_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("role.id"), nullable=False, index=True
    )
    # None means the person works across all branches.
    branch_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("branch.id"))
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="invited")
    away_from: Mapped[date | None] = mapped_column(Date)
    away_until: Mapped[date | None] = mapped_column(Date)
    stand_in_person_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("person.id"))
    successor_person_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("person.id"))
    preferences: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )


def preferences_of(person: Person) -> dict:
    """The person's preferences with the defaults filled in."""
    return {**DEFAULT_PREFERENCES, **(person.preferences or {})}


class OptionList(TenantMixin, PlatformBase):
    __tablename__ = "option_list"
    __table_args__ = (
        Index(
            "uq_option_list_organisation_key", "organisation_id", "key", unique=True,
            postgresql_where=text("key IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    system: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    template_code: Mapped[str | None] = mapped_column(String(100))
    # A well-known key (OPTION_LIST_KEYS) the screens find the list by; unique per organisation.
    key: Mapped[str | None] = mapped_column(String(50))


class OptionValue(TenantMixin, PlatformBase):
    __tablename__ = "option_value"
    __table_args__ = (
        CheckConstraint(
            f"colour IS NULL OR colour ~ '{COLOUR_PATTERN}'", name="ck_option_value_colour"
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    list_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("option_list.id"), nullable=False, index=True
    )
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Badge colour, "#RRGGBB".
    colour: Mapped[str | None] = mapped_column(String(7))


class Holiday(TenantMixin, PlatformBase):
    __tablename__ = "holiday"

    id: Mapped[uuid.UUID] = _pk()
    day: Mapped[date] = mapped_column(Date, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
