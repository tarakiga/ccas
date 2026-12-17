"""Alerts belong to an escalation episode (the instance's opened_at).

Revision ID: 012
Revises: 011
Create Date: 2026-12-17
"""

import sqlalchemy as sa
from alembic import op

revision = "012"
down_revision = "011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("alert", sa.Column("opened_at", sa.DateTime(timezone=True)))
    op.execute(
        "UPDATE alert SET opened_at = COALESCE("
        "(SELECT si.opened_at FROM step_instance si WHERE si.id = alert.instance_id), "
        "alert.created_at)"
    )
    op.alter_column("alert", "opened_at", nullable=False)
    op.drop_constraint("uq_alert_instance_level_recipient", "alert", type_="unique")
    op.create_unique_constraint(
        "uq_alert_instance_episode_level_recipient",
        "alert",
        ["instance_id", "opened_at", "level", "recipient_person_id"],
    )


def downgrade() -> None:
    op.drop_constraint("uq_alert_instance_episode_level_recipient", "alert", type_="unique")
    op.execute(
        "DELETE FROM alert a USING alert b WHERE a.instance_id = b.instance_id "
        "AND a.level = b.level AND a.recipient_person_id = b.recipient_person_id "
        "AND (a.opened_at, a.id) < (b.opened_at, b.id)"
    )
    op.create_unique_constraint(
        "uq_alert_instance_level_recipient", "alert", ["instance_id", "level", "recipient_person_id"]
    )
    op.drop_column("alert", "opened_at")
