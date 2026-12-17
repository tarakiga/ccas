"""Self-contained Postgres harness for the platform tests.

Run with the old SQLite conftest excluded:

    .venv/Scripts/python -m pytest tests/platform -v
"""

import os
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

OWNER_URL = os.environ.setdefault(
    "TEST_DATABASE_URL", "postgresql://platform_owner:owner@localhost:55432/platform_test"
)
APP_URL = os.environ.setdefault(
    "TEST_APP_DATABASE_URL", "postgresql://platform_app:app@localhost:55432/platform_test"
)

# The legacy app's Settings requires these; set dummies only when absent.
for _key, _value in {
    "DATABASE_URL": OWNER_URL,
    "REDIS_URL": "redis://localhost:6379/0",
    "AUTH0_DOMAIN": "test.auth0.com",
    "AUTH0_AUDIENCE": "test-audience",
    "SMTP_HOST": "localhost",
    "SMTP_USER": "test@test.com",
    "SMTP_PASSWORD": "test",
    "SMTP_FROM": "test@test.com",
}.items():
    os.environ.setdefault(_key, _value)

BACKEND_DIR = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="session")
def owner_engine():
    _assert_test_database()
    engine = create_engine(OWNER_URL)
    _upgrade_head()
    yield engine
    engine.dispose()


@pytest.fixture(scope="session")
def app_engine(owner_engine):
    engine = create_engine(APP_URL)
    yield engine
    engine.dispose()


def _assert_test_database() -> None:
    for url in (OWNER_URL, APP_URL):
        name = make_url(url).database
        assert name == "platform_test", (
            f"refusing to run platform tests against database {name!r}; "
            "only 'platform_test' is allowed"
        )


def _upgrade_head() -> None:
    from alembic import command
    from alembic.config import Config

    _assert_test_database()
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", OWNER_URL.replace("%", "%%"))
    command.upgrade(cfg, "head")


def _transactional_session(engine):
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")
    try:
        yield session
    finally:
        session.close()
        transaction.rollback()
        connection.close()


@pytest.fixture()
def db(app_engine):
    """Session on the runtime role, rolled back after each test."""
    yield from _transactional_session(app_engine)


@pytest.fixture()
def owner_db(owner_engine):
    """Session on the owner role, rolled back after each test."""
    yield from _transactional_session(owner_engine)
