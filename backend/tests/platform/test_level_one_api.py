"""Level 1 on the API: complete and skip their own steps, nothing that manages a step.

Key date, reassign, reopen, send back and waiting need level 2 or above, even
for a level 1 person who heads the step's department or owns the step. Level 1
may still complete and skip a step they own (R7). The API tests go through the
real app with committed data (see test_api.py).
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.platform.org.models import Department, Role
from app.platform.tenancy.rls import set_tenant
from app.platform.items.models import StepInstance
from app.platform.workflow.models import Step
from tests.platform.test_api import (  # noqa: F401
    _add_person,
    _item_body,
    call,
    client,
    seed,
    token_for,
)


@pytest.fixture()
def setup(client, seed, app_engine):
    """An organisation with an item, a level 1 person and a level 2 person who both may
    act as department heads (one at a time, see ``make_head``)."""
    org = seed()
    with Session(app_engine, expire_on_commit=False) as s:
        set_tenant(s, org.org.id)
        office = s.scalar(select(Department).where(Department.name == "Office"))
        roles = {}
        for name, level in (("Junior", "1"), ("Senior", "2")):
            roles[level] = Role(
                organisation_id=org.org.id, department_id=office.id, name=name, level=level
            )
            s.add(roles[level])
        s.flush()
        one = _add_person(s, org.org, roles["1"], "Lee One", branch=org.branch)
        two = _add_person(s, org.org, roles["2"], "Tess Two", branch=org.branch)
        s.commit()
    admin = token_for(client, org.admin)
    r = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin,
             json=_item_body(org))
    assert r.status_code == 201, r.text

    def make_head(person) -> None:
        with Session(app_engine) as s:
            set_tenant(s, org.org.id)
            s.execute(
                update(Department)
                .where(Department.name.in_(("Requests", "Review")))
                .values(head_person_id=person.id)
            )
            s.commit()

    def item() -> dict:
        got = call(client, "GET", f"/items/{r.json()['id']}", sub=org.sub, token=admin)
        assert got.status_code == 200, got.text
        return got.json()

    def step(key: str) -> dict:
        return next(st for st in item()["steps"] if st["step_key"] == key)

    return SimpleNamespace(
        org=org, admin=admin, one=one, two=two, make_head=make_head, item=item, step=step,
        item_id=r.json()["id"],
        tokens={"1": token_for(client, one), "2": token_for(client, two)},
    )


def _party(client, x) -> str:
    lists = call(client, "GET", "/option-lists", sub=x.org.sub, token=x.admin).json()
    waiting_on = next(ol for ol in lists if ol["key"] == "waiting_on")
    return waiting_on["values"][0]["id"]


def _finish_submitted(client, x) -> None:
    """The admin completes the first step on someone's behalf, opening ``checked``."""
    st = x.step("submitted")
    r = call(client, "POST", f"/steps/{st['instance_id']}/complete", sub=x.org.sub,
             token=x.admin, json={"lock_version": st["lock_version"], "values": {},
                                  "on_behalf_reason": "Covering"})
    assert r.status_code == 200, r.text


def _request(client, x, route: str, level: str):
    """Call one manage route as the person at ``level``, who heads both departments."""
    token = x.tokens[level]
    person = x.one if level == "1" else x.two
    sub = x.org.sub
    if route == "key-date":
        new = (datetime.now(timezone.utc).date() + timedelta(days=40)).isoformat()
        return call(client, "PUT", f"/items/{x.item_id}/key-date", sub=sub, token=token,
                    json={"new_date": new, "reason": "Customer moved it"})
    if route == "reassign":
        st = x.step("submitted")
        return call(client, "POST", f"/steps/{st['instance_id']}/reassign", sub=sub,
                    token=token, json={"to_person_id": str(person.id), "reason": "Cover"})
    if route == "reopen":
        _finish_submitted(client, x)
        st = x.step("submitted")
        return call(client, "POST", f"/steps/{st['instance_id']}/reopen", sub=sub,
                    token=token, json={"reason": "Missed a detail"})
    if route == "send-back":
        _finish_submitted(client, x)
        st = x.step("checked")
        return call(client, "POST", f"/steps/{st['instance_id']}/send-back", sub=sub,
                    token=token, json={"to_step_key": "submitted", "reason": "Incomplete"})
    assert route == "waiting"
    st = x.step("submitted")
    expected = (datetime.now(timezone.utc).date() + timedelta(days=3)).isoformat()
    return call(client, "POST", f"/steps/{st['instance_id']}/waiting", sub=sub, token=token,
                json={"waiting": True, "party_value_id": _party(client, x),
                      "expected_on": expected})


ROUTES = ("key-date", "reassign", "reopen", "send-back", "waiting")


@pytest.mark.parametrize("route", ROUTES)
def test_level_1_department_head_is_refused(client, setup, route):
    setup.make_head(setup.one)
    r = _request(client, setup, route, "1")
    assert r.status_code == 403, r.text


@pytest.mark.parametrize("route", ROUTES)
def test_level_2_department_head_may(client, setup, route):
    setup.make_head(setup.two)
    r = _request(client, setup, route, "2")
    assert r.status_code == 200, r.text


def test_level_1_owner_cannot_mark_waiting(client, setup):
    """Owning the step is not enough at level 1 (the owner rule applies from level 2)."""
    setup.make_head(setup.one)
    st = setup.step("submitted")
    r = call(client, "POST", f"/steps/{st['instance_id']}/reassign", sub=setup.org.sub,
             token=setup.admin, json={"to_person_id": str(setup.one.id), "reason": "Cover"})
    assert r.status_code == 200, r.text
    setup.make_head(setup.two)
    r = _request(client, setup, "waiting", "1")
    assert r.status_code == 403, r.text


def _optional_checked(app_engine, setup) -> None:
    with Session(app_engine) as s:
        set_tenant(s, setup.org.org.id)
        s.execute(update(Step).where(Step.key == "checked").values(optional=True))
        s.commit()


def _assign_to_one(client, setup, key: str) -> dict:
    """The admin assigns the step to the level 1 person (who may own it as head for the
    moment), then the level 2 person becomes head again: from here the level 1 person is
    owner only, neither head nor role holder."""
    setup.make_head(setup.one)
    st = setup.step(key)
    r = call(client, "POST", f"/steps/{st['instance_id']}/reassign", sub=setup.org.sub,
             token=setup.admin, json={"to_person_id": str(setup.one.id), "reason": "Cover"})
    assert r.status_code == 200, r.text
    setup.make_head(setup.two)
    st = setup.step(key)
    assert st["owner_person_id"] == str(setup.one.id)
    return st


def test_level_1_owner_still_completes_and_skips(client, setup, app_engine):
    _optional_checked(app_engine, setup)
    st = _assign_to_one(client, setup, "submitted")
    r = call(client, "POST", f"/steps/{st['instance_id']}/complete", sub=setup.org.sub,
             token=setup.tokens["1"], json={"lock_version": st["lock_version"], "values": {}})
    assert r.status_code == 200, r.text

    st = _assign_to_one(client, setup, "checked")
    r = call(client, "POST", f"/steps/{st['instance_id']}/skip", sub=setup.org.sub,
             token=setup.tokens["1"],
             json={"lock_version": st["lock_version"], "reason": "Not needed here"})
    assert r.status_code == 200, r.text
    assert setup.step("checked")["status"] == "skipped"


def test_level_1_department_head_cannot_complete_or_skip(client, setup, app_engine):
    """Heading the department is not enough at level 1 (R7): owner or role holder only."""
    _optional_checked(app_engine, setup)
    setup.make_head(setup.one)
    st = setup.step("submitted")
    assert st["owner_person_id"] != str(setup.one.id)
    r = call(client, "POST", f"/steps/{st['instance_id']}/complete", sub=setup.org.sub,
             token=setup.tokens["1"], json={"lock_version": st["lock_version"], "values": {}})
    assert r.status_code == 403, r.text

    # The next step opens with someone else as owner, then the level 1 person heads it.
    setup.make_head(setup.two)
    _finish_submitted(client, setup)
    setup.make_head(setup.one)
    st = setup.step("checked")
    assert st["owner_person_id"] != str(setup.one.id)
    r = call(client, "POST", f"/steps/{st['instance_id']}/skip", sub=setup.org.sub,
             token=setup.tokens["1"],
             json={"lock_version": st["lock_version"], "reason": "Not needed here"})
    assert r.status_code == 403, r.text
    assert setup.step("checked")["status"] == "open"


def _yesterday() -> str:
    return (datetime.now(timezone.utc).date() - timedelta(days=1)).isoformat()


def _backdate_item(client, setup, app_engine) -> None:
    """The step started two days back, so yesterday is a valid completion date."""
    st = setup.step("submitted")
    with Session(app_engine) as s:
        set_tenant(s, setup.org.org.id)
        s.execute(
            update(StepInstance).where(StepInstance.id == st["instance_id"])
            .values(opened_at=datetime.now(timezone.utc) - timedelta(days=2))
        )
        s.commit()


def test_level_1_owner_cannot_backdate(client, setup, app_engine):
    _backdate_item(client, setup, app_engine)
    st = _assign_to_one(client, setup, "submitted")
    r = call(client, "POST", f"/steps/{st['instance_id']}/complete", sub=setup.org.sub,
             token=setup.tokens["1"], json={"lock_version": st["lock_version"], "values": {},
                                            "done_on": _yesterday()})
    assert r.status_code == 403, r.text
    assert setup.step("submitted")["status"] == "open"


def test_level_2_head_may_backdate(client, setup, app_engine):
    _backdate_item(client, setup, app_engine)
    setup.make_head(setup.two)
    st = setup.step("submitted")
    r = call(client, "POST", f"/steps/{st['instance_id']}/complete", sub=setup.org.sub,
             token=setup.tokens["2"], json={"lock_version": st["lock_version"], "values": {},
                                            "done_on": _yesterday()})
    assert r.status_code == 200, r.text
    done = setup.step("submitted")
    assert (done["status"], done["done_on"], done["backdated"]) == ("done", _yesterday(), True)
