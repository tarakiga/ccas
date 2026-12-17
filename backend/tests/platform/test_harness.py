from sqlalchemy import text


def test_runtime_role_cannot_bypass_rls(app_engine):
    with app_engine.connect() as conn:
        row = conn.execute(
            text("SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user")
        ).one()
    assert tuple(row) == (False, False)
