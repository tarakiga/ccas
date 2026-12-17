"""The identity provider's id for each organisation.

Revision ID: 013
Revises: 012
Create Date: 2026-12-17
"""

import sqlalchemy as sa
from alembic import op

revision = "013"
down_revision = "012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organisation", sa.Column("identity_org_id", sa.String(length=100)))


def downgrade() -> None:
    op.drop_column("organisation", "identity_org_id")
