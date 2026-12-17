"""Platform audit trail (insert-only).

Revision ID: 007
Revises: 006
Create Date: 2026-12-17
"""

import os
import re

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from app.platform.tenancy import rls

revision = "007"
down_revision = "006"
branch_labels = None
depends_on = None


def _app_role() -> str:
    role = os.environ.get("PLATFORM_APP_DB_ROLE", "platform_app")
    if not re.fullmatch(r"[a-z_][a-z0-9_]*", role):
        raise ValueError(f"invalid database role name: {role!r}")
    return role


def upgrade() -> None:
    op.create_table(
        "audit_entry",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organisation_id", sa.Uuid(), sa.ForeignKey("organisation.id"), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("actor_person_id", sa.Uuid()),
        sa.Column("actor_label", sa.String(200), nullable=False),
        sa.Column("area", sa.String(100), nullable=False),
        sa.Column("entity", sa.String(100), nullable=False),
        sa.Column("entity_id", sa.Uuid()),
        sa.Column("entity_label", sa.String(300), nullable=False),
        sa.Column("action", sa.String(100), nullable=False),
        sa.Column("changes", JSONB(), nullable=False),
        sa.Column("reason", sa.String(1000)),
        sa.Column("workspace_id", sa.Uuid()),
    )
    op.create_index("ix_audit_entry_organisation_id", "audit_entry", ["organisation_id"])
    rls.enable(op, "audit_entry")
    op.execute(f"REVOKE UPDATE, DELETE, TRUNCATE ON audit_entry FROM {_app_role()}")


def downgrade() -> None:
    op.drop_table("audit_entry")
