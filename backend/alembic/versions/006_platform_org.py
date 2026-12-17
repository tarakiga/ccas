"""Platform organisation structure: branches, departments, roles, people, option lists.

Revision ID: 006
Revises: 005
Create Date: 2026-12-17
"""

import sqlalchemy as sa
from alembic import op

from app.platform.tenancy import rls

revision = "006"
down_revision = "005"
branch_labels = None
depends_on = None

TABLES = ["branch", "department", "role", "person", "option_list", "option_value", "holiday"]


def _org_col():
    return sa.Column("organisation_id", sa.Uuid(), sa.ForeignKey("organisation.id"), nullable=False)


def _in(column, values):
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def upgrade() -> None:
    op.create_table(
        "branch",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("city", sa.String(200)),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            _in("kind", ("office", "warehouse", "showroom", "site")), name="ck_branch_kind"
        ),
    )
    op.create_table(
        "department",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("head_person_id", sa.Uuid()),
    )
    op.create_table(
        "role",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("department_id", sa.Uuid(), sa.ForeignKey("department.id"), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("level", sa.String(10), nullable=False),
        sa.CheckConstraint(
            _in("level", ("1", "2", "3", "admin", "auditor")), name="ck_role_level"
        ),
    )
    op.create_table(
        "person",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("auth0_sub", sa.String(200)),
        sa.Column("email", sa.String(320), nullable=False),
        sa.Column("full_name", sa.String(200), nullable=False),
        sa.Column("role_id", sa.Uuid(), sa.ForeignKey("role.id"), nullable=False),
        sa.Column("branch_id", sa.Uuid(), sa.ForeignKey("branch.id")),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("away_from", sa.Date()),
        sa.Column("away_until", sa.Date()),
        sa.Column("stand_in_person_id", sa.Uuid(), sa.ForeignKey("person.id")),
        sa.Column("successor_person_id", sa.Uuid(), sa.ForeignKey("person.id")),
        sa.CheckConstraint(
            _in("status", ("invited", "active", "deactivated")), name="ck_person_status"
        ),
    )
    op.create_foreign_key(
        "fk_department_head_person_id",
        "department",
        "person",
        ["head_person_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_table(
        "option_list",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("system", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("template_code", sa.String(100)),
    )
    op.create_table(
        "option_value",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("list_id", sa.Uuid(), sa.ForeignKey("option_list.id"), nullable=False),
        sa.Column("label", sa.String(200), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "holiday",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org_col(),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
    )

    for table in TABLES:
        op.create_index(f"ix_{table}_organisation_id", table, ["organisation_id"])
    op.create_index("ix_role_department_id", "role", ["department_id"])
    op.create_index("ix_person_role_id", "person", ["role_id"])
    op.create_index("ix_option_value_list_id", "option_value", ["list_id"])
    op.create_index(
        "uq_person_organisation_email",
        "person",
        ["organisation_id", sa.text("lower(email)")],
        unique=True,
    )

    for table in TABLES:
        rls.enable(op, table)


def downgrade() -> None:
    op.drop_constraint("fk_department_head_person_id", "department", type_="foreignkey")
    for table in ("holiday", "option_value", "option_list", "person", "role", "department", "branch"):
        op.drop_table(table)
