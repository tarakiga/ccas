"""Who owns a step: role at branch, role for all branches, alternate, head, unowned."""

from datetime import date, datetime, timezone

import pytest
from sqlalchemy import select

from app.platform.items.create import create_item
from app.platform.items.owners import resolve_owner
from app.platform.org.models import Department
from app.platform.workflow.models import Step
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace

ON = date(2027, 1, 5)


@pytest.fixture()
def org(db):
    return make_org(db)


@pytest.fixture()
def branch(db, org):
    return make_branch(db, org, "Main")


@pytest.fixture()
def other_branch(db, org):
    return make_branch(db, org, "Other")


@pytest.fixture()
def ws(db, branch, other_branch):
    return make_workspace(db, [branch, other_branch])


@pytest.fixture()
def checked(db, ws):
    # Owner role "Reviewer", alternate "Review lead", department "Review".
    return db.scalar(select(Step).where(Step.key == "checked"))


def _resolve(db, step, branch):
    return resolve_owner(db, step=step, branch_id=branch.id, on=ON)


def test_owner_at_branch_beats_all_branches_holder(db, org, branch, checked):
    make_person(db, org, "Reviewer", "Aaron Everywhere")
    local = make_person(db, org, "Reviewer", "Zed Local", branch=branch)
    result = _resolve(db, checked, branch)
    assert (result.person_id, result.source) == (local.id, "role_at_branch")


def test_all_branches_holder_used_when_nobody_at_branch(db, org, branch, other_branch, checked):
    make_person(db, org, "Reviewer", "Elsewhere", branch=other_branch)
    everywhere = make_person(db, org, "Reviewer", "Everywhere")
    result = _resolve(db, checked, branch)
    assert (result.person_id, result.source) == (everywhere.id, "role_all_branches")


def test_alternate_used_when_role_empty(db, org, branch, checked):
    lead = make_person(db, org, "Review lead", "Lead")
    result = _resolve(db, checked, branch)
    assert (result.person_id, result.source) == (lead.id, "alternate")


def test_head_used_when_role_and_alternate_empty(db, org, branch, other_branch, checked):
    head = make_person(db, org, "Reviewer", "Head", branch=other_branch)
    db.get(Department, checked.department_id).head_person_id = head.id
    db.flush()
    result = _resolve(db, checked, branch)
    assert (result.person_id, result.source) == (head.id, "department_head")


def test_unowned_when_nobody(db, org, branch, checked):
    result = _resolve(db, checked, branch)
    assert (result.person_id, result.source) == (None, "unowned")


def test_away_person_replaced_by_stand_in(db, org, branch, checked):
    stand_in = make_person(db, org, "Requester", "Stand In")
    make_person(
        db, org, "Reviewer", "Away", branch=branch,
        away_from=date(2027, 1, 1), away_until=ON, stand_in=stand_in,
    )
    result = _resolve(db, checked, branch)
    assert (result.person_id, result.source) == (stand_in.id, "role_at_branch")


def test_away_person_without_stand_in_is_skipped(db, org, branch, checked):
    make_person(db, org, "Reviewer", "Away", branch=branch,
                away_from=ON, away_until=date(2027, 1, 9))
    everywhere = make_person(db, org, "Reviewer", "Everywhere")
    result = _resolve(db, checked, branch)
    assert (result.person_id, result.source) == (everywhere.id, "role_all_branches")


def test_away_period_over_does_not_count(db, org, branch, checked):
    back = make_person(db, org, "Reviewer", "Back", branch=branch,
                       away_from=date(2026, 12, 1), away_until=date(2027, 1, 4))
    result = _resolve(db, checked, branch)
    assert result.person_id == back.id


def test_deactivated_person_never_resolved(db, org, branch, checked):
    gone = make_person(db, org, "Reviewer", "Gone", branch=branch, status="deactivated")
    make_person(db, org, "Review lead", "Invited lead", status="invited")
    db.get(Department, checked.department_id).head_person_id = gone.id
    db.flush()
    result = _resolve(db, checked, branch)
    assert (result.person_id, result.source) == (None, "unowned")


def test_tie_goes_to_fewest_open_steps_then_name(db, org, branch, ws):
    # "submitted" is owned by the Requester role.
    busy = make_person(db, org, "Requester", "Alice", branch=branch)
    free = make_person(db, org, "Requester", "Bob", branch=branch)
    submitted = db.scalar(select(Step).where(Step.key == "submitted"))
    assert resolve_owner(db, step=submitted, branch_id=branch.id, on=ON).person_id == busy.id
    now = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)
    values = {"summary": "One", "needed_by": "2027-02-01"}
    create_item(db, actor=ACTOR, workspace_id=ws.id, branch_id=branch.id, values=values, now=now)
    assert resolve_owner(db, step=submitted, branch_id=branch.id, on=ON).person_id == free.id
