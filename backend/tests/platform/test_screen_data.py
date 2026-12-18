"""Data the work screens need: option keys and colours, who a waiting step waits on,
the delay reason and note on completion, and the field definitions of a workflow.

The API tests go through the real app with committed data (see test_api.py).
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
import yaml
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.platform.audit.models import AuditEntry
from app.platform.org.models import OptionList, Role
from app.platform.templates import registry
from app.platform.tenancy.rls import set_tenant
from tests.platform.helpers import make_org
from tests.platform.test_api import (  # noqa: F401
    _add_person,
    _item_body,
    call,
    client,
    seed,
    token_for,
)


def _lists(client, org, token) -> dict[str, dict]:
    r = call(client, "GET", "/option-lists", sub=org.sub, token=token)
    assert r.status_code == 200, r.text
    return {ol["key"] or ol["name"]: ol for ol in r.json()}


def _value(lists, key, label) -> dict:
    return next(v for v in lists[key]["values"] if v["label"] == label)


def _today_utc() -> date:
    return datetime.now(timezone.utc).date()


def _new_item(client, org, token) -> dict:
    r = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=token,
             json=_item_body(org))
    assert r.status_code == 201, r.text
    return r.json()


def _open_step(item: dict) -> dict:
    return next(st for st in item["steps"] if st["status"] == "open")


# --- option keys and colours ------------------------------------------------------------------


def test_option_value_colour_round_trip(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    lists = _lists(client, org, admin)
    value = _value(lists, "waiting_on", "Supplier")
    r = call(client, "PUT", f"/option-values/{value['id']}", sub=org.sub, token=admin,
             json={"label": "Supplier", "position": value["position"], "colour": "#0F766E"})
    assert r.status_code == 200, r.text
    assert r.json()["colour"] == "#0F766E"
    lists = _lists(client, org, admin)
    assert _value(lists, "waiting_on", "Supplier")["colour"] == "#0F766E"
    assert lists["waiting_on"]["key"] == "waiting_on"
    # The template's system lists arrive with keys and colours.
    status = {v["label"]: v["colour"] for v in lists["item_status"]["values"]}
    assert status["In progress"] and status["Completed"]
    assert {"item_status", "risk_level", "escalation_level", "urgency", "waiting_on",
            "delay_reason"} <= set(lists)


def test_option_value_colour_rejects_bad_hex(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    value = _value(_lists(client, org, admin), "waiting_on", "Bank")
    r = call(client, "PUT", f"/option-values/{value['id']}", sub=org.sub, token=admin,
             json={"label": "Bank", "position": value["position"], "colour": "teal"})
    assert r.status_code == 422
    assert r.json() == {"errors": {"colour": "Enter a colour such as #0066FF."}}
    lst = _lists(client, org, admin)["waiting_on"]
    r = call(client, "POST", f"/option-lists/{lst['id']}/values", sub=org.sub, token=admin,
             json={"label": "Courier", "colour": "#12345"})
    assert r.status_code == 422
    assert r.json() == {"errors": {"colour": "Enter a colour such as #0066FF."}}


def test_option_list_key_unique_per_org(db):
    first = make_org(db)
    db.add(OptionList(organisation_id=first.id, name="Waiting on", key="waiting_on"))
    db.add(OptionList(organisation_id=first.id, name="Unkeyed"))
    db.add(OptionList(organisation_id=first.id, name="Also unkeyed"))
    db.flush()
    with pytest.raises(IntegrityError):
        with db.begin_nested():
            db.add(OptionList(organisation_id=first.id, name="Who", key="waiting_on"))
            db.flush()
    second = make_org(db)
    db.add(OptionList(organisation_id=second.id, name="Waiting on", key="waiting_on"))
    db.flush()


# --- waiting on an external party -------------------------------------------------------------


def test_waiting_requires_party_and_date(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    step = _open_step(_new_item(client, org, admin))
    r = call(client, "POST", f"/steps/{step['instance_id']}/waiting", sub=org.sub, token=admin,
             json={"waiting": True})
    assert r.status_code == 422
    assert r.json() == {"errors": {
        "party_value_id": "Choose who you are waiting on.",
        "expected_on": "Choose a date for when you expect it.",
    }}


def test_waiting_rejects_past_date(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    step = _open_step(_new_item(client, org, admin))
    party = _value(_lists(client, org, admin), "waiting_on", "Bank")
    r = call(client, "POST", f"/steps/{step['instance_id']}/waiting", sub=org.sub, token=admin,
             json={"waiting": True, "party_value_id": party["id"],
                   "expected_on": (_today_utc() - timedelta(days=2)).isoformat()})
    assert r.status_code == 422
    assert r.json() == {"errors": {"expected_on": "Choose today or a later date."}}


def test_waiting_stores_party_and_clears_on_resume(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    item = _new_item(client, org, admin)
    step = _open_step(item)
    lists = _lists(client, org, admin)
    party = _value(lists, "waiting_on", "Supplier")
    expected = (_today_utc() + timedelta(days=3)).isoformat()
    path = f"/steps/{step['instance_id']}/waiting"
    # A value from another list is not a party.
    wrong = _value(lists, "delay_reason", "Workload")
    r = call(client, "POST", path, sub=org.sub, token=admin,
             json={"waiting": True, "party_value_id": wrong["id"], "expected_on": expected})
    assert r.status_code == 422 and "party_value_id" in r.json()["errors"]

    r = call(client, "POST", path, sub=org.sub, token=admin,
             json={"waiting": True, "party_value_id": party["id"], "expected_on": expected,
                   "note": "Quote requested"})
    assert r.status_code == 200, r.text
    assert r.json()["waiting_party_label"] == "Supplier"
    assert r.json()["waiting_expected_on"] == expected
    got = call(client, "GET", f"/items/{item['id']}", sub=org.sub, token=admin).json()
    waiting = next(st for st in got["steps"] if st["instance_id"] == step["instance_id"])
    assert waiting["status"] == "waiting_external"
    assert waiting["waiting_party_label"] == "Supplier"
    assert waiting["waiting_expected_on"] == expected

    r = call(client, "POST", path, sub=org.sub, token=admin, json={"waiting": False})
    assert r.status_code == 200, r.text
    assert r.json()["waiting_party_label"] is None
    assert r.json()["waiting_expected_on"] is None


# --- completing with a delay reason and note --------------------------------------------------


def test_complete_records_delay_reason_and_note(client, seed, app_engine):
    org = seed()
    with Session(app_engine, expire_on_commit=False) as s:
        set_tenant(s, org.org.id)
        requester_role = s.scalar(select(Role).where(Role.name == "Requester"))
        requester = _add_person(s, org.org, requester_role, "Rana Requester", branch=org.branch)
        s.commit()
    admin = token_for(client, org.admin)
    token = token_for(client, requester)
    item = _new_item(client, org, admin)
    step = _open_step(item)
    assert step["owner_person_id"] == str(requester.id)
    reason = _value(_lists(client, org, admin), "delay_reason", "Workload")
    path = f"/steps/{step['instance_id']}/complete"

    r = call(client, "POST", path, sub=org.sub, token=token,
             json={"lock_version": step["lock_version"], "values": {},
                   "delay_reason_value_id": str(uuid.uuid4())})
    assert r.status_code == 422 and "delay_reason_value_id" in r.json()["errors"]

    r = call(client, "POST", path, sub=org.sub, token=token,
             json={"lock_version": step["lock_version"], "values": {},
                   "delay_reason_value_id": reason["id"], "note": "Two people off sick"})
    assert r.status_code == 200, r.text

    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        entry = s.scalars(select(AuditEntry).where(
            AuditEntry.entity_id == uuid.UUID(item["id"]), AuditEntry.action == "Step completed",
        )).one()
        assert entry.reason == "Two people off sick"
        assert {"field": "Delay reason", "before": None, "after": "Workload"} in entry.changes


# --- workflow fields --------------------------------------------------------------------------


def test_workflow_out_includes_item_and_step_fields(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    r = call(client, "GET", f"/workspaces/{org.ws.id}/workflow", sub=org.sub, token=admin)
    assert r.status_code == 200, r.text
    fields = r.json()["fields"]
    item_fields = [f for f in fields if f["step_id"] is None]
    assert {f["key"] for f in item_fields} >= {"summary", "priority", "needed_by"}
    needed_by = next(f for f in item_fields if f["key"] == "needed_by")
    assert needed_by["key_date"] and needed_by["required"] and needed_by["type"] == "date"
    priority = next(f for f in item_fields if f["key"] == "priority")
    assert priority["option_list_id"] is not None
    assert set(fields[0]) == {
        "id", "key", "label", "type", "required", "group", "on_create", "option_list_id",
        "key_date", "position", "step_id",
    }


# --- template loader --------------------------------------------------------------------------


def test_template_option_lists_check_keys_and_colours():
    base = registry.get("starter").model_dump(mode="json")
    bad_colour = {**base, "option_lists": [
        {"name": "Waiting on", "key": "waiting_on", "values": [{"label": "A", "colour": "teal"}]},
    ]}
    dup = {**base, "option_lists": [
        {"name": "One", "key": "urgency", "values": ["A"]},
        {"name": "Two", "key": "urgency", "values": ["B"]},
    ]}
    unknown = {**base, "option_lists": [{"name": "One", "key": "mood", "values": ["A"]}]}
    for data, problem in ((bad_colour, "colour"), (dup, "duplicate option list key 'urgency'"),
                          (unknown, "key")):
        with pytest.raises(registry.TemplateInvalid) as exc:
            registry.load_text(yaml.safe_dump(data))
        assert any(problem in p for p in exc.value.problems), exc.value.problems
