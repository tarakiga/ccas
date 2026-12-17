"""Self-contained Postgres harness for the platform tests.

Run with the old SQLite conftest excluded:

    .venv/Scripts/python -m pytest tests/platform --confcutdir=tests/platform
"""

import os
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

OWNER_URL = os.environ.setdefault(
    "TEST_DATABASE_URL", "postgresql://platform_owner:owner@localhost:55432/platform_test"
)
APP_URL = os.environ.setdefault(
    "TEST_APP_DATABASE_URL", "postgresql://platform_app:app@localhost:55432/platform_test"
)

# The legacy app's Settings requires these; set dummies only when absent.
for _key, _value in {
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
    engine = create_engine(OWNER_URL)
    _upgrade_head()
    yield engine
    engine.dispose()


@pytest.fixture(scope="session")
def app_engine(owner_engine):
    engine = create_engine(APP_URL)
    yield engine
    engine.dispose()


def _upgrade_head() -> None:
    from alembic import command
    from alembic.config import Config

    # alembic/env.py reads settings.DATABASE_URL; point it at the owner role.
    previous = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = OWNER_URL
    try:
        cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        command.upgrade(cfg, "head")
    finally:
        if previous is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = previous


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
