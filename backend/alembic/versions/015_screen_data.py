"""Data the work screens need: option list keys, option colours, who a waiting step waits on.

The new columns sit on tables that already have row-level security (006, 009), so
the tenant policy covers them; no new table needs ``rls.enable``. Existing
organisations get no backfill: their lists keep a null key and null colours.

Revision ID: 015
Revises: 014
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "015"
down_revision = "014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("option_list", sa.Column("key", sa.String(length=50)))
    op.create_index(
        "uq_option_list_organisation_key", "option_list", ["organisation_id", "key"],
        unique=True, postgresql_where=sa.text("key IS NOT NULL"),
    )
    op.add_column("option_value", sa.Column("colour", sa.String(length=7)))
    op.create_check_constraint(
        "ck_option_value_colour", "option_value",
        "colour IS NULL OR colour ~ '^#[0-9A-Fa-f]{6}$'",
    )
    op.add_column(
        "step_instance",
        sa.Column(
            "waiting_party_value_id", sa.Uuid(),
            sa.ForeignKey("option_value.id", name="fk_step_instance_waiting_party_value_id"),
        ),
    )
    op.add_column("step_instance", sa.Column("waiting_expected_on", sa.Date()))


def downgrade() -> None:
    op.drop_column("step_instance", "waiting_expected_on")
    op.drop_constraint(
        "fk_step_instance_waiting_party_value_id", "step_instance", type_="foreignkey"
    )
    op.drop_column("step_instance", "waiting_party_value_id")
    op.drop_constraint("ck_option_value_colour", "option_value", type_="check")
    op.drop_column("option_value", "colour")
    op.drop_index("uq_option_list_organisation_key", table_name="option_list")
    op.drop_column("option_list", "key")
