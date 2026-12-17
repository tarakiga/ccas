"""When a step started waiting on an external party (local date).

Revision ID: 014
Revises: 013
Create Date: 2026-12-18
"""

import sqlalchemy as sa
from alembic import op

revision = "014"
down_revision = "013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("step_instance", sa.Column("waiting_since", sa.Date()))


def downgrade() -> None:
    op.drop_column("step_instance", "waiting_since")
