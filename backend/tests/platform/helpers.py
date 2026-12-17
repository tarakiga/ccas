"""Small builders shared by the item, owner and field tests."""

import uuid
from datetime import date

from sqlalchemy import select

from app.platform.audit.service import Actor
from app.platform.org.models import Branch, Person, Role
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant
from app.platform.workspaces import service as ws_service

ACTOR = Actor(person_id=None, label="Test Person")


def make_org(db, *, time_zone="UTC", working_week=(1, 2, 3, 4, 5)) -> Organisation:
    org = Organisation(
        id=uuid.uuid4(), name="Org", display_name="Org",
        subdomain=f"org-{uuid.uuid4().hex[:8]}", time_zone=time_zone,
        working_week=list(working_week),
    )
    set_tenant(db, org.id)
    db.add(org)
    db.flush()
    return org


def make_branch(db, org, name="Main") -> Branch:
    b = Branch(organisation_id=org.id, name=name, kind="office")
    db.add(b)
    db.flush()
    return b


def make_workspace(db, branches, template_code="starter", name="Intake"):
    return ws_service.create_workspace(
        db, actor=ACTOR, name=name, template_code=template_code,
        branch_ids=[b.id for b in branches],
    )


def role(db, name: str) -> Role:
    return db.scalar(select(Role).where(Role.name == name))


def make_person(
    db, org, role_name: str, name: str, *, branch=None, status="active",
    away_from: date | None = None, away_until: date | None = None, stand_in=None,
) -> Person:
    p = Person(
        organisation_id=org.id, email=f"{uuid.uuid4().hex[:10]}@example.test", full_name=name,
        role_id=role(db, role_name).id, branch_id=branch.id if branch else None, status=status,
        away_from=away_from, away_until=away_until,
        stand_in_person_id=stand_in.id if stand_in else None,
    )
    db.add(p)
    db.flush()
    return p
