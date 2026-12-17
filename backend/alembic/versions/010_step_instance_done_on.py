"""Local completion date on step instances.

Revision ID: 010
Revises: 009
Create Date: 2026-12-17
"""

import sqlalchemy as sa
from alembic import op

revision = "010"
down_revision = "009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("step_instance", sa.Column("done_on", sa.Date()))


def downgrade() -> None:
    op.drop_column("step_instance", "done_on")
