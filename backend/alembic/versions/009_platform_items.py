"""Platform items and step instances.

Revision ID: 009
Revises: 008
Create Date: 2026-12-17
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from app.platform.tenancy import rls

revision = "009"
down_revision = "008"
branch_labels = None
depends_on = None

TABLES = ["item", "step_instance"]


def _org_col():
    return sa.Column("organisation_id", sa.Uuid(), sa.ForeignKey("organisation.id"), nullable=False)


def upgrade() -> None:
    op.create_table(
        "item",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspace.id"), nullable=False),
        sa.Column("version_id", sa.Uuid(), sa.ForeignKey("workflow_version.id"), nullable=False),
        sa.Column("reference", sa.String(50), nullable=False),
        sa.Column("branch_id", sa.Uuid(), sa.ForeignKey("branch.id"), nullable=False),
        sa.Column("values", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("key_date", sa.Date()),
        sa.Column("key_date_changes", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("deadline", sa.Date()),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("person.id")),
        sa.CheckConstraint("status IN ('open', 'done', 'cancelled')", name="ck_item_status"),
        sa.UniqueConstraint("workspace_id", "reference", name="uq_item_workspace_reference"),
    )
    op.create_table(
        "step_instance",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("item_id", sa.Uuid(), sa.ForeignKey("item.id"), nullable=False),
        sa.Column("step_id", sa.Uuid(), sa.ForeignKey("step.id"), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("owner_person_id", sa.Uuid(), sa.ForeignKey("person.id")),
        sa.Column("owner_source", sa.String(30), nullable=False),
        sa.Column("opened_at", sa.DateTime(timezone=True)),
        sa.Column("target_date", sa.Date()),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.Column("completed_by", sa.Uuid(), sa.ForeignKey("person.id")),
        sa.Column("on_behalf_reason", sa.Text()),
        sa.Column("backdated", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("values", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("escalation_level", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("lock_version", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.CheckConstraint(
            "status IN ('pending', 'open', 'waiting_external', 'done', 'skipped')",
            name="ck_step_instance_status",
        ),
        sa.CheckConstraint(
            "owner_source IN ('role_at_branch', 'role_all_branches', 'alternate', "
            "'department_head', 'unowned', 'automatic')",
            name="ck_step_instance_owner_source",
        ),
        sa.CheckConstraint(
            "escalation_level BETWEEN 0 AND 4", name="ck_step_instance_escalation_level"
        ),
        sa.UniqueConstraint("item_id", "step_id", name="uq_step_instance_item_step"),
    )

    for table in TABLES:
        op.create_index(f"ix_{table}_organisation_id", table, ["organisation_id"])
    op.create_index("ix_item_workspace_id", "item", ["workspace_id"])
    op.create_index("ix_step_instance_item_id", "step_instance", ["item_id"])
    op.create_index("ix_step_instance_owner_person_id", "step_instance", ["owner_person_id"])

    for table in TABLES:
        rls.enable(op, table)


def downgrade() -> None:
    op.drop_table("step_instance")
    op.drop_table("item")
