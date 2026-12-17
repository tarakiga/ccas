"""Row-level security helpers.

The runtime role sees only rows of the organisation named by the
transaction-local setting ``app.organisation_id``. ``current_setting(..., true)``
returns NULL when the setting was never defined, and ``NULLIF(.., '')`` covers
the empty string Postgres leaves behind once a transaction-local value ends, so
"no tenant set" matches no rows instead of raising.

The owner role (migrations, platform staff, cross-organisation jobs) needs
``BYPASSRLS``: FORCE makes the policy bind table owners too.
"""

import re
import uuid

from sqlalchemy import text
from sqlalchemy.orm import Session

CURRENT_ORGANISATION = "NULLIF(current_setting('app.organisation_id', true), '')::uuid"
POLICY_NAME = "tenant_isolation"

_IDENTIFIER = re.compile(r"^[a-z_][a-z0-9_]*$")


def set_tenant(session: Session, organisation_id: uuid.UUID) -> None:
    """Scope the session's current transaction to one organisation.

    ``set_config(..., true)`` is ``SET LOCAL`` with a bind parameter: the value
    lasts until the transaction ends.
    """
    session.execute(
        text("SELECT set_config('app.organisation_id', :id, true)"),
        {"id": str(uuid.UUID(str(organisation_id)))},
    )


def enable(op, table: str, column: str = "organisation_id") -> None:
    """Enable and force RLS on ``table`` with the tenant isolation policy."""
    for name in (table, column):
        if not _IDENTIFIER.match(name):
            raise ValueError(f"invalid SQL identifier: {name!r}")
    condition = f"{column} = {CURRENT_ORGANISATION}"
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY {POLICY_NAME} ON {table} FOR ALL "
        f"USING ({condition}) WITH CHECK ({condition})"
    )


def disable(op, table: str) -> None:
    """Undo ``enable`` (for migration downgrades)."""
    if not _IDENTIFIER.match(table):
        raise ValueError(f"invalid SQL identifier: {table!r}")
    op.execute(f"DROP POLICY IF EXISTS {POLICY_NAME} ON {table}")
    op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
