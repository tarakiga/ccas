"""Editing an item's values, an item's activity, audit filters and password reset.

These go through the real app with committed data (see test_api.py).
"""

import json
import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.main import app
from app.platform.api import staff as staff_api
from app.platform.audit.models import AuditEntry
from app.platform.audit.service import Actor, record
from app.platform.items.models import ITEM_UPDATED_ACTION, Item, StepInstance
from app.platform.org.models import Person, Role
from app.platform.staff.identity_provider import (
    Auth0IdentityProvider,
    FakeIdentityProvider,
    IdentityProviderUnavailable,
)
from app.platform.tenancy.rls import set_tenant
from app.platform.workflow.models import FieldDefinition, Step
from tests.platform.test_api import (  # noqa: F401
    _add_person,
    _item_body,
    call,
    client,
    seed,
    token_for,
)


def _create(client, org, summary="New laptop") -> dict:
    body = _item_body(org)
    body["values"]["summary"] = summary
    r = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub,
             token=token_for(client, org.admin), json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _requester(app_engine, org) -> Person:
    """A level 2 person (the starter template's Requester role)."""
    with Session(app_engine, expire_on_commit=False) as s:
        set_tenant(s, org.org.id)
        role = s.scalar(select(Role).where(Role.name == "Requester"))
        person = _add_person(s, org.org, role, "Rana Requester", branch=org.branch)
        s.commit()
        return person


def _entries(app_engine, org, item_id, action=None) -> list[AuditEntry]:
    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        stmt = select(AuditEntry).where(AuditEntry.entity_id == uuid.UUID(str(item_id)))
        if action is not None:
            stmt = stmt.where(AuditEntry.action == action)
        return list(s.scalars(stmt))


def _edit(client, org, person, item_id, values):
    return call(client, "PUT", f"/items/{item_id}", sub=org.sub,
                token=token_for(client, person), json={"values": values})


# --- editing ----------------------------------------------------------------------------------


def test_edit_item_records_only_changed_fields(client, seed, app_engine):
    org = seed()
    item = _create(client, org)
    rana = _requester(app_engine, org)

    r = _edit(client, org, rana, item["id"], {"summary": "New monitor", "priority": None})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["values"]["summary"] == "New monitor"
    # The key date is not editable here and is kept as it was.
    assert out["values"]["needed_by"] == "2027-02-01"
    assert out["key_date"] == "2027-02-01"

    entries = _entries(app_engine, org, item["id"], ITEM_UPDATED_ACTION)
    assert len(entries) == 1
    entry = entries[0]
    assert entry.action == "Updated"
    assert entry.actor_label == "Rana Requester"
    assert entry.entity_label == item["reference"]
    assert entry.changes == [{"field": "Summary", "before": "New laptop", "after": "New monitor"}]


def test_edit_item_no_change_writes_no_audit(client, seed, app_engine):
    org = seed()
    item = _create(client, org)

    r = _edit(client, org, org.admin, item["id"], {"summary": "New laptop"})
    assert r.status_code == 200, r.text
    assert r.json()["values"]["summary"] == "New laptop"
    assert _entries(app_engine, org, item["id"], ITEM_UPDATED_ACTION) == []


def test_edit_item_rejects_step_field_and_key_date(client, seed, app_engine):
    org = seed()
    item = _create(client, org)
    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        step = s.scalar(select(Step).where(Step.version_id == uuid.UUID(item["version_id"]),
                                           Step.key == "checked"))
        s.add(FieldDefinition(
            organisation_id=org.org.id, workspace_id=org.ws.id, version_id=step.version_id,
            key="check_note", label="Check note", type="text", position=99, step_id=step.id,
        ))
        s.commit()

    for values, key in (
        ({"check_note": "Looks fine"}, "check_note"),
        ({"needed_by": "2027-03-01"}, "needed_by"),
        ({"branch_id": str(org.branch.id)}, "branch_id"),
    ):
        r = _edit(client, org, org.admin, item["id"], values)
        assert r.status_code == 422, r.text
        assert key in r.json()["errors"]

    # A bad value is a field-keyed 422 from the validator too.
    r = _edit(client, org, org.admin, item["id"], {"summary": ""})
    assert r.status_code == 422
    assert set(r.json()["errors"]) == {"summary"}

    after = call(client, "GET", f"/items/{item['id']}", sub=org.sub,
                 token=token_for(client, org.admin)).json()
    assert after["values"] == item["values"]
    assert _entries(app_engine, org, item["id"], ITEM_UPDATED_ACTION) == []


def test_edit_item_level_1_forbidden(client, seed, app_engine):
    org = seed()
    item = _create(client, org)
    for person in (org.clerk, org.auditor):
        r = _edit(client, org, person, item["id"], {"summary": "Changed"})
        assert r.status_code == 403, r.text
    assert _entries(app_engine, org, item["id"], ITEM_UPDATED_ACTION) == []


def test_edit_closed_item_409(client, seed, app_engine):
    org = seed()
    item = _create(client, org)
    r = call(client, "POST", f"/items/{item['id']}/cancel", sub=org.sub,
             token=token_for(client, org.admin), json={"reason": "Duplicate"})
    assert r.status_code == 200, r.text

    r = _edit(client, org, org.admin, item["id"], {"summary": "Changed"})
    assert r.status_code == 409
    assert r.json() == {"detail": "This item is no longer open."}


# --- activity ---------------------------------------------------------------------------------


def test_activity_lists_item_and_step_entries_newest_first(client, seed, app_engine):
    org = seed()
    item = _create(client, org)
    other = _create(client, org, summary="Other")
    assert _edit(client, org, org.admin, item["id"], {"summary": "Changed"}).status_code == 200
    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        inst = s.scalar(select(StepInstance).where(
            StepInstance.item_id == uuid.UUID(item["id"])
        ).limit(1))
        record(
            s, actor=Actor(person_id=None, label="System"), area="Items", entity="Step",
            entity_id=inst.id, entity_label=f"{item['reference']}: step", action="Noted",
        )
        s.commit()

    r = call(client, "GET", f"/items/{item['id']}/activity", sub=org.sub,
             token=token_for(client, org.admin))
    assert r.status_code == 200, r.text
    rows = r.json()
    assert [row["action"] for row in rows] == ["Noted", "Updated", "Created"]
    assert all(row["entity_id"] != other["id"] for row in rows)
    assert rows[1]["changes"] == [{"field": "Summary", "before": "New laptop", "after": "Changed"}]

    limited = call(client, "GET", f"/items/{item['id']}/activity?limit=1", sub=org.sub,
                   token=token_for(client, org.admin))
    assert [row["action"] for row in limited.json()] == ["Noted"]


def test_activity_open_to_level_1(client, seed):
    org = seed()
    item = _create(client, org)
    for person in (org.clerk, org.auditor):
        r = call(client, "GET", f"/items/{item['id']}/activity", sub=org.sub,
                 token=token_for(client, person))
        assert r.status_code == 200, r.text
        assert [row["action"] for row in r.json()] == ["Created"]
    missing = call(client, "GET", f"/items/{uuid.uuid4()}/activity", sub=org.sub,
                   token=token_for(client, org.clerk))
    assert missing.status_code == 404


# --- audit filters ----------------------------------------------------------------------------


def test_audit_filter_action_and_q(client, seed):
    org = seed()
    first = _create(client, org)
    second = _create(client, org, summary="Second")
    assert _edit(client, org, org.admin, first["id"], {"summary": "Changed"}).status_code == 200
    admin = token_for(client, org.admin)

    def audit(**params):
        r = call(client, "GET", "/audit", sub=org.sub, token=admin, params=params)
        assert r.status_code == 200, r.text
        return r.json()

    updated = audit(action="Updated")
    assert updated["total"] == 1
    assert updated["items"][0]["entity_id"] == first["id"]
    # Exact match only.
    assert audit(action="updated")["total"] == 0

    # Entity label, ignoring case.
    by_label = audit(q=second["reference"].lower())
    assert {row["entity_id"] for row in by_label["items"]} == {second["id"]}
    # Actor label.
    by_actor = audit(q="ADA ADM", action="Created")
    assert {row["entity_id"] for row in by_actor["items"]} == {first["id"], second["id"]}
    # Entity id text.
    by_id = audit(q=first["id"][:13])
    assert by_id["total"] >= 2
    assert {row["entity_id"] for row in by_id["items"]} == {first["id"]}
    # Wildcards are matched literally.
    assert audit(q="%")["total"] == 0
    assert audit(q="_")["total"] == 0


def test_audit_actions_are_distinct_sorted_and_scoped(client, seed, app_engine):
    org = seed()
    other = seed()
    first = _create(client, org)
    _create(client, org, summary="Second")
    assert _edit(client, org, org.admin, first["id"], {"summary": "Changed"}).status_code == 200
    # An action recorded only in another organisation never shows.
    with Session(app_engine) as s:
        set_tenant(s, other.org.id)
        record(s, actor=Actor(person_id=None, label="System"), area="Items", entity="Item",
               entity_id=None, entity_label="Elsewhere", action="Only elsewhere")
        s.commit()

    r = call(client, "GET", "/audit/actions", sub=org.sub, token=token_for(client, org.admin))
    assert r.status_code == 200, r.text
    actions = r.json()
    assert "Created" in actions and ITEM_UPDATED_ACTION in actions
    assert "Only elsewhere" not in actions
    assert actions == sorted(set(actions))
    assert actions.count("Created") == 1

    # Same permission as the list: a level 2 person is refused.
    rana = _requester(app_engine, org)
    r = call(client, "GET", "/audit/actions", sub=org.sub, token=token_for(client, rana))
    assert r.status_code == 403
    r = call(client, "GET", "/audit", sub=org.sub, token=token_for(client, rana))
    assert r.status_code == 403


# --- password reset ---------------------------------------------------------------------------


@pytest.fixture()
def provider(client):
    fake = FakeIdentityProvider()
    app.dependency_overrides[staff_api.identity_provider] = lambda: fake
    return fake


def test_password_reset_calls_provider_and_audits(client, seed, app_engine, provider):
    org = seed(workspace=False)
    r = call(client, "POST", "/me/password-reset", sub=org.sub,
             token=token_for(client, org.clerk))
    assert r.status_code == 202, r.text
    assert provider.password_resets == [org.clerk.email]

    entries = _entries(app_engine, org, org.clerk.id)
    assert [(e.entity, e.action, e.actor_person_id) for e in entries] == [
        ("Password", "Requested", org.clerk.id)
    ]
    assert entries[0].changes == []


def test_password_reset_provider_down_502(client, seed, app_engine, provider):
    org = seed(workspace=False)
    provider.fail = True
    r = call(client, "POST", "/me/password-reset", sub=org.sub,
             token=token_for(client, org.clerk))
    assert r.status_code == 502
    assert r.json() == {"detail": "Identity provider unavailable"}
    assert provider.password_resets == []
    assert _entries(app_engine, org, org.clerk.id) == []


def test_auth0_password_reset_request_shape():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/dbconnections/change_password":
            return httpx.Response(200, text="We've just sent you an email to reset your password.")
        return httpx.Response(404)

    provider = Auth0IdentityProvider(
        domain="tenant.example.auth0.com", client_id="mgmt-id", client_secret="mgmt-secret",
        app_client_id="app-id", transport=httpx.MockTransport(handler),
    )
    provider.send_password_reset("pat@northwind.test")

    (req,) = seen  # no management token is needed for this call
    assert req.method == "POST"
    assert str(req.url) == "https://tenant.example.auth0.com/dbconnections/change_password"
    assert "authorization" not in req.headers
    assert json.loads(req.content) == {
        "client_id": "app-id", "email": "pat@northwind.test",
        "connection": "Username-Password-Authentication",
    }

    down = Auth0IdentityProvider(
        domain="tenant.example.auth0.com", client_id="mgmt-id", client_secret="mgmt-secret",
        app_client_id="app-id", transport=httpx.MockTransport(lambda r: httpx.Response(429)),
    )
    with pytest.raises(IdentityProviderUnavailable) as caught:
        down.send_password_reset("pat@northwind.test")
    # The error (which is logged) never carries the email address.
    assert "pat@northwind.test" not in str(caught.value)


# --- limits on create and edit (changed values only) ------------------------------------------


def test_create_refuses_long_text_with_a_keyed_422(client, seed):
    org = seed()
    body = _item_body(org)
    body["values"]["summary"] = "x" * 81
    r = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub,
             token=token_for(client, org.admin), json=body)
    assert r.status_code == 422
    assert r.json() == {"errors": {"summary": "Keep this to 80 characters or fewer"}}


def test_edit_refuses_a_changed_value_past_the_limit(client, seed, app_engine):
    org = seed()
    item = _create(client, org)
    r = _edit(client, org, org.admin, item["id"], {"summary": "x" * 81})
    assert r.status_code == 422
    assert r.json() == {"errors": {"summary": "Keep this to 80 characters or fewer"}}


def _store(app_engine, org, item_id, **values) -> None:
    """Write item values directly, as data stored before a limit or an archive."""
    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        item = s.get(Item, uuid.UUID(item_id))
        item.values = {**item.values, **values}
        s.commit()


def test_edit_passes_while_another_stored_value_is_out_of_limit(client, seed, app_engine):
    org = seed()
    item = _create(client, org)
    long_summary = "x" * 120
    _store(app_engine, org, item["id"], summary=long_summary)

    admin = token_for(client, org.admin)
    lists = call(client, "GET", "/option-lists", sub=org.sub, token=admin).json()
    priorities = next(ol for ol in lists if ol["name"] == "Priorities")
    low, normal = priorities["values"][0], priorities["values"][1]
    r = _edit(client, org, org.admin, item["id"], {"priority": low["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["values"]["summary"] == long_summary

    # An archived stored option does not block editing another field either.
    r = call(client, "POST", f"/option-values/{low['id']}/archive", sub=org.sub, token=admin)
    assert r.status_code == 200, r.text
    r = _edit(client, org, org.admin, item["id"], {"summary": "Short again"})
    assert r.status_code == 200, r.text
    assert r.json()["values"]["priority"] == low["id"]
    entries = _entries(app_engine, org, item["id"], ITEM_UPDATED_ACTION)
    assert [e.changes for e in entries if e.changes[0]["field"] == "Summary"] == [
        [{"field": "Summary", "before": long_summary, "after": "Short again"}]
    ]
    r = _edit(client, org, org.admin, item["id"], {"priority": normal["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["values"]["priority"] == normal["id"]


def test_edit_resending_every_stored_value_writes_no_audit(client, seed, app_engine):
    """Values equal to the stored ones are kept as stored: no phantom change."""
    org = seed()
    item = _create(client, org)
    values = {k: v for k, v in item["values"].items() if k != "needed_by"}
    r = _edit(client, org, org.admin, item["id"], values)
    assert r.status_code == 200, r.text
    assert _entries(app_engine, org, item["id"], ITEM_UPDATED_ACTION) == []
