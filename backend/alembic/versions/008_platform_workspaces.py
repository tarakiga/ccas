"""Platform workspaces and workflow definitions.

Revision ID: 008
Revises: 007
Create Date: 2026-12-17
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from app.platform.tenancy import rls

revision = "008"
down_revision = "007"
branch_labels = None
depends_on = None

TABLES = ["workspace", "workflow_version", "stage", "step", "field_definition"]


def _org_col():
    return sa.Column("organisation_id", sa.Uuid(), sa.ForeignKey("organisation.id"), nullable=False)


def _bool(name):
    return sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.text("false"))


def upgrade() -> None:
    op.create_table(
        "workspace",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("template_code", sa.String(100), nullable=False),
        sa.Column("template_version", sa.Integer(), nullable=False),
        sa.Column("item_label", sa.String(100), nullable=False),
        sa.Column("item_one", sa.String(100), nullable=False),
        sa.Column("reference_prefix", sa.String(20), nullable=False),
        sa.Column("next_number", sa.Integer(), nullable=False),
        sa.Column("branch_ids", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("modules", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("on_time", JSONB(), nullable=False),
        sa.Column("deadline", JSONB()),
        sa.Column("ladder", JSONB()),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "workflow_version",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspace.id"), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("published_at", sa.DateTime(timezone=True)),
        sa.Column("published_by", sa.Uuid()),
        sa.CheckConstraint(
            "status IN ('draft', 'published', 'retired')", name="ck_workflow_version_status"
        ),
    )
    op.create_table(
        "stage",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("version_id", sa.Uuid(), sa.ForeignKey("workflow_version.id"), nullable=False),
        sa.Column("key", sa.String(100), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
    )
    op.create_table(
        "step",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("version_id", sa.Uuid(), sa.ForeignKey("workflow_version.id"), nullable=False),
        sa.Column("key", sa.String(100), nullable=False),
        sa.Column("stage_id", sa.Uuid(), sa.ForeignKey("stage.id"), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("department_id", sa.Uuid(), sa.ForeignKey("department.id"), nullable=False),
        sa.Column("owner_role_id", sa.Uuid(), sa.ForeignKey("role.id"), nullable=False),
        sa.Column("alternate_role_id", sa.Uuid(), sa.ForeignKey("role.id")),
        sa.Column("target_days", sa.Integer(), nullable=False),
        sa.Column("after_keys", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        _bool("critical"),
        _bool("automatic"),
        _bool("optional"),
        sa.Column("kit", sa.String(100)),
        sa.Column("position", sa.Integer(), nullable=False),
    )
    op.create_table(
        "field_definition",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspace.id"), nullable=False),
        sa.Column("version_id", sa.Uuid(), sa.ForeignKey("workflow_version.id"), nullable=False),
        sa.Column("key", sa.String(100), nullable=False),
        sa.Column("label", sa.String(200), nullable=False),
        sa.Column("type", sa.String(20), nullable=False),
        _bool("required"),
        sa.Column("group", sa.String(100), nullable=False, server_default=""),
        _bool("on_create"),
        sa.Column("option_list_id", sa.Uuid(), sa.ForeignKey("option_list.id")),
        _bool("key_date"),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("step_id", sa.Uuid(), sa.ForeignKey("step.id")),
    )

    for table in TABLES:
        op.create_index(f"ix_{table}_organisation_id", table, ["organisation_id"])
    op.create_index("ix_workflow_version_workspace_id", "workflow_version", ["workspace_id"])
    op.create_index("ix_stage_version_id", "stage", ["version_id"])
    op.create_index("ix_step_version_id", "step", ["version_id"])
    op.create_index("ix_step_owner_role_id", "step", ["owner_role_id"])
    op.create_index("ix_step_alternate_role_id", "step", ["alternate_role_id"])
    op.create_index("ix_field_definition_workspace_id", "field_definition", ["workspace_id"])
    op.create_index("ix_field_definition_version_id", "field_definition", ["version_id"])
    op.create_index("ix_field_definition_step_id", "field_definition", ["step_id"])

    for table in TABLES:
        rls.enable(op, table)


def downgrade() -> None:
    for table in ("field_definition", "step", "stage", "workflow_version", "workspace"):
        op.drop_table(table)
