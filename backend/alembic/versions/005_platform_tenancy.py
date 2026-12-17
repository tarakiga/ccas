"""Platform tenancy: organisation, tenancy_probe, row-level security.

Revision ID: 005
Revises: 003
Create Date: 2026-12-17

Requires the migrating (owner) role to have BYPASSRLS so owner connections can
still read across organisations once RLS is forced.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from app.platform.tenancy import rls

revision = "005"
down_revision = "003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "organisation",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=False),
        sa.Column("subdomain", sa.String(63), nullable=False),
        sa.Column("tagline", sa.String(300)),
        sa.Column("logo_url", sa.Text()),
        sa.Column(
            "colours", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("time_zone", sa.String(64), nullable=False),
        sa.Column("working_week", postgresql.ARRAY(sa.Integer()), nullable=False),
        sa.Column(
            "settings", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("status", sa.String(20), nullable=False, server_default="active"),
        sa.UniqueConstraint("subdomain", name="uq_organisation_subdomain"),
        sa.CheckConstraint(
            "subdomain = lower(subdomain)", name="ck_organisation_subdomain_lowercase"
        ),
    )
    rls.enable(op, "organisation", column="id")

    op.create_table(
        "tenancy_probe",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "organisation_id", sa.Uuid(), sa.ForeignKey("organisation.id"), nullable=False
        ),
        sa.Column("label", sa.String(100), nullable=False),
    )
    op.create_index("ix_tenancy_probe_organisation_id", "tenancy_probe", ["organisation_id"])
    rls.enable(op, "tenancy_probe")


def downgrade() -> None:
    op.drop_table("tenancy_probe")
    op.drop_table("organisation")
