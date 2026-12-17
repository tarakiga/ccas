"""Escalation alerts.

Revision ID: 011
Revises: 010
Create Date: 2026-12-17
"""

import sqlalchemy as sa
from alembic import op

from app.platform.tenancy import rls

revision = "011"
down_revision = "010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "alert",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "organisation_id", sa.Uuid(), sa.ForeignKey("organisation.id"), nullable=False
        ),
        sa.Column("instance_id", sa.Uuid(), sa.ForeignKey("step_instance.id"), nullable=False),
        sa.Column("item_id", sa.Uuid(), sa.ForeignKey("item.id"), nullable=False),
        sa.Column("level", sa.Integer(), nullable=False),
        sa.Column("recipient_person_id", sa.Uuid(), sa.ForeignKey("person.id"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("acknowledged_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("level BETWEEN 1 AND 4", name="ck_alert_level"),
        sa.UniqueConstraint(
            "instance_id", "level", "recipient_person_id", name="uq_alert_instance_level_recipient"
        ),
    )
    op.create_index("ix_alert_organisation_id", "alert", ["organisation_id"])
    op.create_index("ix_alert_instance_id", "alert", ["instance_id"])
    op.create_index("ix_alert_recipient_person_id", "alert", ["recipient_person_id"])
    rls.enable(op, "alert")


def downgrade() -> None:
    op.drop_table("alert")
