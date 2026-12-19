"""A person's own preferences (theme, email alerts) as sparse JSONB.

``person`` already has row-level security (006), so the tenant policy covers the
new column. Existing people get ``{}``, which reads as the defaults.

Revision ID: 016
Revises: 015
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "016"
down_revision = "015"
branch_labels = None
depends_on = None

# Same rule as app.platform.org.models.PREFERENCES_CHECK (copied: migrations stay frozen).
PREFERENCES_CHECK = (
    "jsonb_typeof(preferences) = 'object'"
    " AND (NOT preferences ? 'theme' OR preferences->>'theme' IN ('light', 'dark', 'system'))"
    " AND (NOT preferences ? 'email_alerts'"
    " OR jsonb_typeof(preferences->'email_alerts') = 'boolean')"
)


def upgrade() -> None:
    op.add_column(
        "person",
        sa.Column("preferences", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
    )
    op.create_check_constraint("ck_person_preferences", "person", PREFERENCES_CHECK)


def downgrade() -> None:
    op.drop_constraint("ck_person_preferences", "person", type_="check")
    op.drop_column("person", "preferences")
