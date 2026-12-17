"""Row-level tenant isolation.

Fixture rows are inserted from the runtime-role session ``db`` itself, switching
``set_tenant`` between inserts inside the test's single outer transaction. That
keeps every row inside the rolled-back transaction (no commits, no cleanup) and
lets ``db`` see them, which rows written through ``owner_db`` would not be.
"""

import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError, ProgrammingError

from app.platform.tenancy.models import Organisation, TenancyProbe
from app.platform.tenancy.rls import set_tenant


def _org(label: str) -> Organisation:
    return Organisation(
        id=uuid.uuid4(),
        name=f"Org {label}",
        display_name=f"Org {label}",
        subdomain=f"org-{label}-{uuid.uuid4().hex[:8]}",
        time_zone="UTC",
        working_week=[1, 2, 3, 4, 5],
    )


def _seed(db, org: Organisation, probe_label: str) -> None:
    set_tenant(db, org.id)
    db.add(org)
    db.flush()
    db.add(TenancyProbe(organisation_id=org.id, label=probe_label))
    db.flush()


@pytest.fixture()
def two_orgs(db):
    a, b = _org("a"), _org("b")
    _seed(db, a, "probe-a")
    _seed(db, b, "probe-b")
    return a, b


def test_rows_of_other_organisation_are_invisible(db, two_orgs):
    a, _ = two_orgs
    set_tenant(db, a.id)

    probes = db.query(TenancyProbe).all()

    assert [p.label for p in probes] == ["probe-a"]
    assert [o.id for o in db.scalars(select(Organisation))] == [a.id]


def test_insert_for_other_organisation_is_refused(db, two_orgs):
    a, b = two_orgs
    set_tenant(db, a.id)

    db.add(TenancyProbe(organisation_id=b.id, label="smuggled"))
    with pytest.raises(ProgrammingError):
        db.flush()


def test_no_tenant_set_sees_nothing(db, two_orgs):
    # Clear the transaction-local setting the fixture left behind.
    db.execute(text("SELECT set_config('app.organisation_id', '', true)"))

    assert db.query(TenancyProbe).all() == []
    assert db.scalars(select(Organisation)).all() == []


def test_setting_does_not_leak_past_the_transaction(app_engine):
    # After a transaction-local setting ends, Postgres leaves the variable
    # defined as ''. The policy must treat that as "no tenant", not error.
    with app_engine.connect() as conn:
        with conn.begin():
            conn.execute(
                text("SELECT set_config('app.organisation_id', :id, true)"),
                {"id": str(uuid.uuid4())},
            )
        with conn.begin():
            assert conn.execute(text("SELECT count(*) FROM tenancy_probe")).scalar() == 0
            assert conn.execute(text("SELECT count(*) FROM organisation")).scalar() == 0


def test_owner_role_bypasses_rls_for_cross_organisation_reads(owner_engine):
    with owner_engine.connect() as conn:
        bypass = conn.execute(
            text("SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user")
        ).scalar()
    assert bypass is True


def test_tenant_tables_force_rls(owner_engine):
    with owner_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class "
                "WHERE relname IN ('organisation', 'tenancy_probe') ORDER BY relname"
            )
        ).all()
    assert [tuple(r) for r in rows] == [
        ("organisation", True, True),
        ("tenancy_probe", True, True),
    ]


def test_subdomain_is_stored_lowercase(db):
    org = _org("c")
    org.subdomain = "MixedCase"
    set_tenant(db, org.id)
    db.add(org)
    with pytest.raises(IntegrityError):
        db.flush()
