"""Audit trail: insert-only entries recording who changed what."""

import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import ProgrammingError

from app.platform.audit.models import AuditEntry
from app.platform.audit.service import Actor, record
from app.platform.org import service
from app.platform.org.models import Branch
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant


@pytest.fixture()
def org(db):
    org = Organisation(
        id=uuid.uuid4(),
        name="Org audit",
        display_name="Org audit",
        subdomain=f"org-audit-{uuid.uuid4().hex[:8]}",
        time_zone="UTC",
        working_week=[1, 2, 3, 4, 5],
    )
    set_tenant(db, org.id)
    db.add(org)
    db.flush()
    return org


ACTOR = Actor(person_id=None, label="Test Person")


def test_archiving_a_branch_records_before_and_after(db, org):
    branch = Branch(organisation_id=org.id, name="HQ", city="X", kind="office")
    db.add(branch)
    db.flush()
    service.archive_branch(db, branch.id, actor=ACTOR)
    entries = list(db.scalars(select(AuditEntry)))
    assert len(entries) == 1
    entry = entries[0]
    assert entry.action == "Archived"
    assert entry.area == "Organisation"
    assert entry.entity == "Branch"
    assert entry.entity_id == branch.id
    assert entry.entity_label == "HQ"
    assert entry.actor_label == "Test Person"
    assert entry.organisation_id == org.id
    assert entry.changes == [{"field": "Status", "before": "Active", "after": "Archived"}]


def test_audit_entries_cannot_be_updated_by_app_role(db, org):
    record(db, actor=ACTOR, area="Organisation", entity="Branch", entity_id=None,
           entity_label="HQ", action="Archived")
    with pytest.raises(ProgrammingError, match="permission denied"):
        with db.begin_nested():
            db.execute(text("UPDATE audit_entry SET action = 'Tampered'"))


def test_audit_entries_cannot_be_deleted_by_app_role(db, org):
    record(db, actor=ACTOR, area="Organisation", entity="Branch", entity_id=None,
           entity_label="HQ", action="Archived")
    with pytest.raises(ProgrammingError, match="permission denied"):
        with db.begin_nested():
            db.execute(text("DELETE FROM audit_entry"))


def test_record_without_a_tenant_is_refused(db):
    with pytest.raises(RuntimeError):
        record(db, actor=ACTOR, area="Organisation", entity="Branch", entity_id=None,
               entity_label="HQ", action="Archived")


def test_record_takes_the_organisation_from_the_tenant_setting(db, org):
    entry = record(
        db, actor=Actor(person_id=None, label="System"), area="Organisation", entity="Role",
        entity_id=None, entity_label="R", action="Removed",
        changes=[("Name", "a", "b")], reason="because",
    )
    assert entry.organisation_id == org.id
    assert entry.changes == [{"field": "Name", "before": "a", "after": "b"}]
    assert entry.reason == "because"
