"""The /api/v2 surface: authentication, organisation resolution, levels and error shapes.

These tests go through the real app with committed data: each organisation is
seeded on the runtime role (so row-level security scopes every lookup) and
removed by organisation id through the owner connection afterwards.
"""

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.main import app
from app.platform.api import deps
from app.platform.org.models import Department, Person, Role
from app.platform.tenancy.rls import set_tenant
from app.platform.workspaces import service as ws_service
from tests.platform.helpers import ACTOR, make_branch, make_org

DOMAIN = "example.test"

_CLEANUP_TABLES = (
    "alert", "audit_entry", "step_instance", "item", "field_definition", "step", "stage",
    "workflow_version", "workspace", "person", "role", "department", "option_value",
    "option_list", "holiday", "branch",
)


def _cleanup(owner_engine, org_id: uuid.UUID) -> None:
    with owner_engine.begin() as conn:
        params = {"o": org_id}
        conn.execute(
            text("UPDATE department SET head_person_id = NULL WHERE organisation_id = :o"), params
        )
        conn.execute(
            text("UPDATE person SET stand_in_person_id = NULL, successor_person_id = NULL "
                 "WHERE organisation_id = :o"), params,
        )
        for table in _CLEANUP_TABLES:
            conn.execute(text(f"DELETE FROM {table} WHERE organisation_id = :o"), params)
        conn.execute(text("DELETE FROM organisation WHERE id = :o"), params)


@pytest.fixture()
def client(owner_engine, app_engine, monkeypatch):
    monkeypatch.setattr(settings, "PLATFORM_DOMAIN", DOMAIN)
    monkeypatch.setattr(settings, "DEBUG", False)
    tokens: dict[str, dict] = {}

    def fake_claims(request: Request) -> dict:
        auth = request.headers.get("authorization", "")
        token = auth[len("Bearer "):] if auth.startswith("Bearer ") else ""
        if token not in tokens:
            raise HTTPException(status_code=401, detail="Invalid token")
        return tokens[token]

    runtime = sessionmaker(bind=app_engine, expire_on_commit=False)
    owner = sessionmaker(bind=owner_engine, expire_on_commit=False)
    app.dependency_overrides[deps.token_claims] = fake_claims
    app.dependency_overrides[deps.runtime_sessions] = lambda: runtime
    app.dependency_overrides[deps.owner_sessions] = lambda: owner
    tc = TestClient(app)
    tc.tokens = tokens
    try:
        yield tc
    finally:
        app.dependency_overrides.clear()


def _add_person(s, org, role, name, *, branch=None, status="active", sub=True) -> Person:
    p = Person(
        organisation_id=org.id, email=f"{uuid.uuid4().hex[:10]}@example.test", full_name=name,
        role_id=role.id, branch_id=branch.id if branch else None, status=status,
        auth0_sub=f"auth0|{uuid.uuid4().hex}" if sub else None,
    )
    s.add(p)
    s.flush()
    return p


@pytest.fixture()
def seed(app_engine, owner_engine):
    """Factory for a committed organisation with an office department and a few people."""
    created: list[uuid.UUID] = []

    def make(*, workspace: bool = True) -> SimpleNamespace:
        with Session(app_engine, expire_on_commit=False) as s:
            org = make_org(s)
            created.append(org.id)
            branch = make_branch(s, org)
            office = Department(organisation_id=org.id, name="Office")
            s.add(office)
            s.flush()
            roles = {}
            for name, level in (("Administrator", "admin"), ("Auditor", "auditor"),
                                ("Clerk", "1")):
                roles[name] = Role(
                    organisation_id=org.id, department_id=office.id, name=name, level=level
                )
                s.add(roles[name])
            s.flush()
            admin = _add_person(s, org, roles["Administrator"], "Ada Admin")
            auditor = _add_person(s, org, roles["Auditor"], "Otto Auditor")
            clerk = _add_person(s, org, roles["Clerk"], "Cleo Clerk", branch=branch)
            ws = None
            if workspace:
                ws = ws_service.create_workspace(
                    s, actor=ACTOR, name="Requests", template_code="starter",
                    branch_ids=[branch.id],
                )
            set_tenant(s, org.id)
            s.commit()
            return SimpleNamespace(
                org=org, sub=org.subdomain, branch=branch, roles=roles, admin=admin,
                auditor=auditor, clerk=clerk, ws=ws,
            )

    try:
        yield make
    finally:
        for org_id in created:
            _cleanup(owner_engine, org_id)


def token_for(client, person: Person) -> str:
    token = f"tok-{person.id}"
    client.tokens[token] = {
        "sub": person.auth0_sub, "email": person.email, "email_verified": True,
    }
    return token


def call(client, method, path, *, sub, token=None, headers=None, **kw):
    h = {"Host": f"{sub}.{DOMAIN}"}
    if token is not None:
        h["Authorization"] = f"Bearer {token}"
    h.update(headers or {})
    return client.request(method, f"/api/v2{path}", headers=h, **kw)


def _item_body(org) -> dict:
    return {
        "branch_id": str(org.branch.id),
        "values": {"summary": "New laptop", "needed_by": "2027-02-01"},
    }


# --- brief tests --------------------------------------------------------------------------------


def test_unknown_subdomain_is_404(client, seed):
    org = seed(workspace=False)
    r = call(client, "GET", "/me", sub="no-such-org", token=token_for(client, org.admin))
    assert r.status_code == 404
    assert r.json() == {"detail": "Organisation not found"}


def test_person_from_other_org_gets_404_for_item(client, seed):
    a, b = seed(), seed()
    created = call(client, "POST", f"/workspaces/{a.ws.id}/items", sub=a.sub,
                   token=token_for(client, a.admin), json=_item_body(a))
    assert created.status_code == 201, created.text
    item_id = created.json()["id"]
    # Visible inside its own organisation...
    assert call(client, "GET", f"/items/{item_id}", sub=a.sub,
                token=token_for(client, a.admin)).status_code == 200
    # ...but an admin of B asking for A's id gets 404, not 403.
    r = call(client, "GET", f"/items/{item_id}", sub=b.sub, token=token_for(client, b.admin))
    assert r.status_code == 404


def test_level_1_cannot_create_item(client, seed):
    org = seed()
    r = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub,
             token=token_for(client, org.clerk), json=_item_body(org))
    assert r.status_code == 403


def test_invited_person_is_activated_on_first_sign_in(client, seed, app_engine):
    org = seed(workspace=False)
    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        invited = _add_person(s, org.org, s.get(Role, org.roles["Clerk"].id), "Ines Invited",
                              status="invited", sub=False)
        invited_id, email = invited.id, invited.email
        s.commit()
    client.tokens["new"] = {"sub": "auth0|ines", "email": email.upper(), "email_verified": True}

    r = call(client, "GET", "/me", sub=org.sub, token="new")
    assert r.status_code == 200, r.text
    assert r.json()["id"] == str(invited_id)
    assert r.json()["status"] == "active"

    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        person = s.get(Person, invited_id)
        assert (person.auth0_sub, person.status) == ("auth0|ines", "active")


def test_validation_errors_are_keyed_by_field(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    # A service-level validation failure.
    r = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin,
             json={"branch_id": str(org.branch.id), "values": {}})
    assert r.status_code == 422
    assert set(r.json()["errors"]) >= {"summary", "needed_by"}
    # FastAPI's own request validation uses the same shape on /api/v2.
    r = call(client, "POST", "/branches", sub=org.sub, token=admin, json={"kind": "office"})
    assert r.status_code == 422
    body = r.json()
    assert set(body) == {"errors"}
    assert "name" in body["errors"]
    assert isinstance(body["errors"]["name"], str)


def test_in_use_role_returns_409_with_uses(client, seed):
    org = seed(workspace=False)
    r = call(client, "DELETE", f"/roles/{org.roles['Clerk'].id}", sub=org.sub,
             token=token_for(client, org.admin))
    assert r.status_code == 409
    assert r.json()["uses"] == ["Cleo Clerk"]


def test_full_flow_create_and_complete(client, seed):
    org = seed(workspace=False)
    admin = token_for(client, org.admin)

    r = call(client, "POST", "/workspaces", sub=org.sub, token=admin, json={
        "name": "Requests", "template_code": "starter", "branch_ids": [str(org.branch.id)],
    })
    assert r.status_code == 201, r.text
    ws_id = r.json()["id"]

    roles = {x["name"]: x["id"] for x in call(client, "GET", "/roles", sub=org.sub,
                                              token=admin).json()}
    people = {}
    for name, role in (("Rana Requester", "Requester"), ("Ravi Reviewer", "Reviewer")):
        email = f"{uuid.uuid4().hex[:8]}@example.test"
        r = call(client, "POST", "/people", sub=org.sub, token=admin, json={
            "email": email, "full_name": name, "role_id": roles[role],
            "branch_id": str(org.branch.id),
        })
        assert r.status_code == 201, r.text
        assert r.json()["status"] == "invited"
        token = f"tok-{role}"
        client.tokens[token] = {"sub": f"auth0|{role}", "email": email, "email_verified": True}
        assert call(client, "GET", "/me", sub=org.sub, token=token).json()["status"] == "active"
        people[role] = (r.json()["id"], token)

    req_id, req_token = people["Requester"]
    rev_id, rev_token = people["Reviewer"]
    r = call(client, "POST", f"/workspaces/{ws_id}/items", sub=org.sub, token=req_token,
             json=_item_body(org))
    assert r.status_code == 201, r.text
    item_id = r.json()["id"]

    item = call(client, "GET", f"/items/{item_id}", sub=org.sub, token=req_token).json()
    submitted = next(st for st in item["steps"] if st["step_key"] == "submitted")
    assert submitted["status"] == "open"
    assert submitted["owner_person_id"] == req_id

    r = call(client, "POST", f"/steps/{submitted['instance_id']}/complete", sub=org.sub,
             token=req_token, json={"lock_version": submitted["lock_version"], "values": {}})
    assert r.status_code == 200, r.text

    work = call(client, "GET", f"/workspaces/{ws_id}/my-work", sub=org.sub, token=rev_token)
    assert work.status_code == 200, work.text
    assert [row["step_name"] for row in work.json()] == ["Checked"]
    assert work.json()[0]["item_reference"] == item["reference"]


# --- additional tests ---------------------------------------------------------------------------


def test_missing_token_is_401(client, seed):
    org = seed(workspace=False)
    app.dependency_overrides.pop(deps.token_claims)
    r = call(client, "GET", "/me", sub=org.sub)
    assert r.status_code == 401
    # A malformed token goes through the real validator and is refused too.
    r = call(client, "GET", "/me", sub=org.sub, token="not-a-jwt")
    assert r.status_code == 401


def test_legacy_validation_errors_keep_their_shape():
    import asyncio

    from fastapi.exceptions import RequestValidationError
    from starlette.requests import Request as StarletteRequest

    handler = app.exception_handlers[RequestValidationError]
    exc = RequestValidationError([{"loc": ("body", "eta"), "msg": "field required",
                                   "type": "missing"}])

    def run(path):
        scope = {"type": "http", "method": "POST", "path": path, "headers": [],
                 "query_string": b""}
        return asyncio.run(handler(StarletteRequest(scope), exc))

    legacy = run("/api/v1/shipments")
    assert legacy.status_code == 400
    platform = run("/api/v2/items")
    assert platform.status_code == 422
    assert platform.body == b'{"errors":{"eta":"field required"}}'


def test_deactivated_person_is_403(client, seed, app_engine):
    org = seed(workspace=False)
    with Session(app_engine, expire_on_commit=False) as s:
        set_tenant(s, org.org.id)
        gone = _add_person(s, org.org, s.get(Role, org.roles["Clerk"].id), "Gone",
                           status="deactivated")
        s.commit()
    r = call(client, "GET", "/me", sub=org.sub, token=token_for(client, gone))
    assert r.status_code == 403


def test_unknown_person_is_403(client, seed):
    org = seed(workspace=False)
    client.tokens["stranger"] = {"sub": "auth0|stranger", "email": "x@example.test",
                                 "email_verified": True}
    assert call(client, "GET", "/me", sub=org.sub, token="stranger").status_code == 403


def test_auditor_reads_audit_but_cannot_create_items(client, seed):
    org = seed()
    auditor = token_for(client, org.auditor)
    r = call(client, "GET", "/audit", sub=org.sub, token=auditor)
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"items", "total", "page", "page_size"}
    assert body["total"] >= 1  # the workspace creation
    assert call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=auditor,
                json=_item_body(org)).status_code == 403
    # Admins read the audit trail too; a level 1 person does not.
    assert call(client, "GET", "/audit", sub=org.sub,
                token=token_for(client, org.admin)).status_code == 200
    assert call(client, "GET", "/audit", sub=org.sub,
                token=token_for(client, org.clerk)).status_code == 403


def test_x_organisation_header_only_honoured_in_debug(client, seed, monkeypatch):
    org = seed(workspace=False)
    token = token_for(client, org.admin)
    headers = {"Host": "testserver", "X-Organisation": org.sub,
               "Authorization": f"Bearer {token}"}
    assert client.get("/api/v2/me", headers=headers).status_code == 404
    monkeypatch.setattr(settings, "DEBUG", True)
    assert client.get("/api/v2/me", headers=headers).status_code == 200


def test_suspended_organisation_is_404(client, seed, owner_engine):
    org = seed(workspace=False)
    with owner_engine.begin() as conn:
        conn.execute(text("UPDATE organisation SET status = 'suspended' WHERE id = :o"),
                     {"o": org.org.id})
    r = call(client, "GET", "/me", sub=org.sub, token=token_for(client, org.admin))
    assert r.status_code == 404


def test_host_with_port_and_upper_case_resolves(client, seed):
    org = seed(workspace=False)
    r = client.get("/api/v2/me", headers={
        "Host": f"{org.sub.upper()}.{DOMAIN.upper()}:8443",
        "Authorization": f"Bearer {token_for(client, org.admin)}",
    })
    assert r.status_code == 200, r.text


def test_admin_creates_branches_everyone_reads_them(client, seed):
    org = seed(workspace=False)
    admin = token_for(client, org.admin)
    r = call(client, "POST", "/branches", sub=org.sub, token=admin,
             json={"name": "North", "kind": "office"})
    assert r.status_code == 201, r.text
    names = [b["name"] for b in call(client, "GET", "/branches", sub=org.sub, token=admin).json()]
    assert sorted(names) == ["Main", "North"]
    # Level 1 people read branches but cannot create them.
    clerk = token_for(client, org.clerk)
    assert call(client, "GET", "/branches", sub=org.sub, token=clerk).status_code == 200
    assert call(client, "POST", "/branches", sub=org.sub, token=clerk,
                json={"name": "South", "kind": "office"}).status_code == 403


def test_everyone_reads_the_organisation_only_an_admin_changes_it(client, seed):
    org = seed(workspace=False)
    clerk = token_for(client, org.clerk)
    r = call(client, "GET", "/organisation", sub=org.sub, token=clerk)
    assert r.status_code == 200, r.text
    assert r.json()["subdomain"] == org.sub
    assert call(client, "PUT", "/organisation", sub=org.sub, token=clerk,
                json={"tagline": "Changed"}).status_code == 403


def test_organisation_from_host():
    from app.platform.auth.identity import organisation_from_host

    assert organisation_from_host("acme.example.test", "example.test") == "acme"
    assert organisation_from_host("ACME.Example.Test:8000", "example.test") == "acme"
    assert organisation_from_host("example.test", "example.test") is None
    assert organisation_from_host("staff.example.test", "example.test") is None
    assert organisation_from_host("acme.other.test", "example.test") is None
    assert organisation_from_host("a.b.example.test", "example.test") is None
    assert organisation_from_host("", "example.test") is None


# --- Task 15 carry-overs ------------------------------------------------------------------------


def _branch_names(app_engine, org_id) -> list[str]:
    from app.platform.org.models import Branch

    with Session(app_engine) as s:
        set_tenant(s, org_id)
        return sorted(s.scalars(text("SELECT name FROM branch")).all())


def test_successful_request_persists_and_failed_one_does_not(client, seed, app_engine,
                                                             monkeypatch):
    from sqlalchemy.exc import IntegrityError

    from app.platform.errors import ValidationFailed
    from app.platform.org import service as org_service

    org = seed(workspace=False)
    admin = token_for(client, org.admin)
    r = call(client, "POST", "/branches", sub=org.sub, token=admin,
             json={"name": "Kept", "kind": "office"})
    assert r.status_code == 201, r.text
    assert _branch_names(app_engine, org.org.id) == ["Kept", "Main"]

    original = org_service.create_branch

    def writes_then_fails(error):
        def create_branch(s, **kw):
            original(s, **kw)  # flushed into the request's transaction...
            raise error  # ...and then the request fails

        return create_branch

    for error, expected in ((ValidationFailed({"name": "nope"}), 422),
                            (IntegrityError("INSERT", {}, Exception("dup")), 409)):
        monkeypatch.setattr(org_service, "create_branch", writes_then_fails(error))
        r = call(client, "POST", "/branches", sub=org.sub, token=admin,
                 json={"name": "Dropped", "kind": "office"})
        assert r.status_code == expected, r.text
        assert _branch_names(app_engine, org.org.id) == ["Kept", "Main"]


def test_integrity_error_is_409_on_api_v2(client, seed, monkeypatch):
    from sqlalchemy.exc import IntegrityError

    from app.platform.org import service as org_service

    org = seed(workspace=False)

    def boom(s, **kw):
        raise IntegrityError("INSERT", {}, Exception("duplicate key"))

    monkeypatch.setattr(org_service, "create_branch", boom)
    r = call(client, "POST", "/branches", sub=org.sub, token=token_for(client, org.admin),
             json={"name": "North", "kind": "office"})
    assert r.status_code == 409
    assert r.json() == {"detail": "That conflicts with existing data"}


def test_null_colours_and_settings_are_refused(client, seed):
    org = seed(workspace=False)
    admin = token_for(client, org.admin)
    for field in ("colours", "settings"):
        r = call(client, "PUT", "/organisation", sub=org.sub, token=admin, json={field: None})
        assert r.status_code == 422, r.text
        assert field in r.json()["errors"]


def test_logo_url_must_be_https(client, seed):
    org = seed(workspace=False)
    admin = token_for(client, org.admin)
    for bad in ("http://cdn.test/logo.png", "javascript:alert(1)", "https://", "logo.png"):
        r = call(client, "PUT", "/organisation", sub=org.sub, token=admin, json={"logo_url": bad})
        assert r.status_code == 422, bad
        assert "logo_url" in r.json()["errors"]
    r = call(client, "PUT", "/organisation", sub=org.sub, token=admin,
             json={"logo_url": "https://cdn.test/logo.png"})
    assert r.status_code == 200, r.text
    r = call(client, "PUT", "/organisation", sub=org.sub, token=admin, json={"logo_url": None})
    assert r.status_code == 200, r.text
    assert r.json()["logo_url"] is None


def test_email_claim_names_are_configurable(client, seed, app_engine, monkeypatch):
    org = seed(workspace=False)
    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        invited = _add_person(s, org.org, s.get(Role, org.roles["Clerk"].id), "Nia New",
                              status="invited", sub=False)
        email = invited.email
        s.commit()
    monkeypatch.setattr(settings, "AUTH_EMAIL_CLAIM", "https://claims.test/email")
    monkeypatch.setattr(settings, "AUTH_EMAIL_VERIFIED_CLAIM", "https://claims.test/verified")
    # The default claim names are ignored once others are configured...
    client.tokens["default"] = {"sub": "auth0|nia", "email": email, "email_verified": True}
    assert call(client, "GET", "/me", sub=org.sub, token="default").status_code == 403
    # ...and the configured ones are used.
    client.tokens["custom"] = {"sub": "auth0|nia", "https://claims.test/email": email,
                               "https://claims.test/verified": True}
    r = call(client, "GET", "/me", sub=org.sub, token="custom")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "active"


def test_admin_cancels_an_item_others_cannot(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    created = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin,
                   json=_item_body(org))
    assert created.status_code == 201, created.text
    item_id = created.json()["id"]
    path = f"/items/{item_id}/cancel"
    r = call(client, "POST", path, sub=org.sub, token=token_for(client, org.clerk),
             json={"reason": "No longer needed"})
    assert r.status_code == 403
    r = call(client, "POST", path, sub=org.sub, token=admin, json={"reason": " "})
    assert r.status_code == 422 and "reason" in r.json()["errors"]
    r = call(client, "POST", path, sub=org.sub, token=admin, json={"reason": "No longer needed"})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "cancelled"
    r = call(client, "POST", path, sub=org.sub, token=admin, json={"reason": "Again"})
    assert r.status_code == 409
