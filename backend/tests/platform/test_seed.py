"""The demo seed: one organisation with items overdue at every escalation level.

Committed data (the seed and the escalation run use real transactions on the owner
connection), removed by organisation id afterwards, as in test_api.py.
"""

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.platform import seed as seed_module
from app.platform.errors import Conflict
from app.platform.escalation.evaluate import evaluate
from app.platform.escalation.models import Alert
from app.platform.escalation.notify import FakeNotifier
from app.platform.items.models import Item
from app.platform.org.models import Branch, Person, Role
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant
from app.platform.workspaces.models import Workspace
from tests.platform.test_api import _cleanup


@pytest.fixture()
def subdomain(owner_engine):
    name = f"demo-{uuid.uuid4().hex[:8]}"
    yield name
    with Session(owner_engine) as s:
        org_id = s.scalar(select(Organisation.id).where(Organisation.subdomain == name))
    if org_id is not None:
        _cleanup(owner_engine, org_id)


def _seed(owner_engine, subdomain, now=None):
    with Session(owner_engine, expire_on_commit=False) as s:
        org = seed_module.seed_demo(s, subdomain=subdomain, now=now)
        s.commit()
        return org.id


# Today, then a Wednesday, a Saturday, a Sunday and a Monday: the levels must not depend on
# the weekday the seed happens to run on.
NOWS = [None] + [datetime(2026, 12, d, 10, 30, tzinfo=timezone.utc) for d in (16, 19, 20, 21)]


@pytest.mark.parametrize("now", NOWS)
def test_seed_creates_items_at_every_level(owner_engine, subdomain, now):
    org_id = _seed(owner_engine, subdomain, now)

    notifier = FakeNotifier()
    with Session(owner_engine) as s:
        set_tenant(s, org_id)
        evaluate(s, organisation_id=org_id, notifier=notifier, now=now)
        s.commit()
    with Session(owner_engine) as s:
        levels = set(s.scalars(select(Alert.level).where(Alert.organisation_id == org_id)))
    assert levels == {1, 2, 3, 4}
    assert notifier.sent  # levels 3 and 4 are emailed


def test_seed_builds_the_described_organisation(owner_engine, subdomain):
    org_id = _seed(owner_engine, subdomain)
    with Session(owner_engine) as s:
        set_tenant(s, org_id)
        branches = s.scalars(select(Branch).order_by(Branch.name)).all()
        assert sorted(b.kind for b in branches) == ["showroom", "showroom", "warehouse"]
        items = s.scalars(select(Item)).all()
        assert len(items) == 10
        assert {i.status for i in items} == {"open", "done"}
        assert s.scalar(select(func.count()).select_from(Workspace)) == 1
        # Every role of the template has a person, and nobody is a real address.
        for role in s.scalars(select(Role).where(Role.name != "Administrator")):
            assert s.scalar(
                select(func.count()).select_from(Person).where(Person.role_id == role.id)
            ) >= 1
        assert all(p.email.endswith("@example.test") for p in s.scalars(select(Person)))
        # The starter template stops at level 2, so the demo adds a level 1 role, one person
        # per branch, holding no step's role.
        level_one = s.scalars(select(Person).join(Role, Role.id == Person.role_id)
                              .where(Role.level == "1")).all()
        assert sorted(p.branch_id for p in level_one) == sorted(b.id for b in branches)
        assert {s.get(Role, p.role_id).name for p in level_one} == {seed_module.LEVEL_ONE_ROLE}
        assert all(p.status == "active" for p in level_one)


def test_seed_refuses_an_existing_subdomain_and_reset_replaces_it(owner_engine, subdomain):
    org_id = _seed(owner_engine, subdomain)
    with Session(owner_engine) as s:
        with pytest.raises(Conflict):
            seed_module.seed_demo(s, subdomain=subdomain)
        s.rollback()

    with Session(owner_engine, expire_on_commit=False) as s:
        new_org = seed_module.seed_demo(s, subdomain=subdomain, reset=True)
        s.commit()
    assert new_org.id != org_id
    with Session(owner_engine) as s:
        assert s.scalar(
            select(func.count()).select_from(Organisation)
            .where(Organisation.subdomain == subdomain)
        ) == 1
        assert s.get(Organisation, org_id) is None


def test_command_refuses_outside_debug_without_force(monkeypatch, capsys):
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "PLATFORM_OWNER_DATABASE_URL", "postgresql://unused/unused")
    assert seed_module.main(["--subdomain", "demo"]) == 1
    assert "DEBUG" in capsys.readouterr().err
