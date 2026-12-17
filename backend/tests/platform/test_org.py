"""Organisation structure: branches, departments, roles, people, option lists."""

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.platform.audit.service import Actor
from app.platform.errors import Forbidden, InUseError, ValidationFailed
from app.platform.org import service
from app.platform.org.models import Branch, Department, OptionList, OptionValue, Person, Role
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant


ACTOR = Actor(person_id=None, label="Test Person")


def _org(db, label: str) -> Organisation:
    org = Organisation(
        id=uuid.uuid4(),
        name=f"Org {label}",
        display_name=f"Org {label}",
        subdomain=f"org-{label}-{uuid.uuid4().hex[:8]}",
        time_zone="UTC",
        working_week=[1, 2, 3, 4, 5],
    )
    set_tenant(db, org.id)
    db.add(org)
    db.flush()
    return org


@pytest.fixture()
def org(db):
    return _org(db, "a")


def _dept(db, org, name="Dept") -> Department:
    d = Department(organisation_id=org.id, name=name)
    db.add(d)
    db.flush()
    return d


def _role(db, org, dept, name="Role", level="1") -> Role:
    r = Role(organisation_id=org.id, department_id=dept.id, name=name, level=level)
    db.add(r)
    db.flush()
    return r


def _person(db, org, role, email="p@example.com", name="Pat Person") -> Person:
    p = Person(
        organisation_id=org.id, email=email, full_name=name, role_id=role.id, status="active"
    )
    db.add(p)
    db.flush()
    return p


def test_role_held_by_person_cannot_be_removed(db, org):
    dept = _dept(db, org)
    role = _role(db, org, dept)
    _person(db, org, role, name="Alice Example")
    with pytest.raises(InUseError) as exc:
        service.remove_role(db, role.id, actor=ACTOR)
    assert "Alice Example" in exc.value.uses
    assert db.get(Role, role.id) is not None


def test_unused_role_is_removed(db, org):
    dept = _dept(db, org)
    role = _role(db, org, dept)
    service.remove_role(db, role.id, actor=ACTOR)
    assert db.get(Role, role.id) is None


def test_archived_branch_is_kept_and_marked(db, org):
    branch = Branch(organisation_id=org.id, name="HQ", city="X", kind="office")
    db.add(branch)
    db.flush()
    service.archive_branch(db, branch.id, actor=ACTOR)
    row = db.scalars(select(Branch).where(Branch.id == branch.id)).one()
    assert row.archived_at is not None


def test_system_option_list_cannot_be_renamed(db, org):
    ol = OptionList(organisation_id=org.id, name="Fixed", system=True)
    custom = OptionList(organisation_id=org.id, name="Mine", system=False)
    db.add_all([ol, custom])
    db.flush()
    with pytest.raises(Forbidden):
        service.rename_option_list(db, ol.id, "Other", actor=ACTOR)
    service.rename_option_list(db, custom.id, "Renamed", actor=ACTOR)
    assert db.get(OptionList, custom.id).name == "Renamed"


def test_option_value_is_archived_not_deleted(db, org):
    ol = OptionList(organisation_id=org.id, name="L", system=False)
    db.add(ol)
    db.flush()
    v = OptionValue(organisation_id=org.id, list_id=ol.id, label="a", position=1)
    db.add(v)
    db.flush()
    service.archive_option_value(db, v.id, actor=ACTOR)
    assert db.get(OptionValue, v.id).archived_at is not None


def test_department_head_must_belong_to_department(db, org):
    d1, d2 = _dept(db, org, "D1"), _dept(db, org, "D2")
    person = _person(db, org, _role(db, org, d1))
    with pytest.raises(ValidationFailed):
        service.set_department_head(db, d2.id, person.id, actor=ACTOR)
    service.set_department_head(db, d1.id, person.id, actor=ACTOR)
    assert db.get(Department, d1.id).head_person_id == person.id


def test_department_with_people_cannot_be_removed(db, org):
    dept = _dept(db, org)
    _person(db, org, _role(db, org, dept), name="Bob Example")
    with pytest.raises(InUseError) as exc:
        service.remove_department(db, dept.id, actor=ACTOR)
    assert "Bob Example" in exc.value.uses


def test_unused_department_is_removed_with_its_roles(db, org):
    dept = _dept(db, org)
    role = _role(db, org, dept)
    service.remove_department(db, dept.id, actor=ACTOR)
    assert db.get(Department, dept.id) is None
    assert db.get(Role, role.id) is None


def test_email_is_unique_within_organisation_only(db):
    a, b = _org(db, "a"), _org(db, "b")
    set_tenant(db, a.id)
    pa = _person(db, a, _role(db, a, _dept(db, a)), email="Same@Example.com")
    with pytest.raises(IntegrityError):
        with db.begin_nested():
            _person(db, a, pa_role(db, pa), email="same@example.com")
    set_tenant(db, b.id)
    _person(db, b, _role(db, b, _dept(db, b)), email="same@example.com")


def pa_role(db, person):
    return db.get(Role, person.role_id)
