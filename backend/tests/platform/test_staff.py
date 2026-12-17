"""The platform staff console: creating client organisations and inviting their first admin.

Like test_api.py these go through the real app with committed data; every
organisation created through the API is removed by id afterwards.
"""

import json
import uuid

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.main import app
from app.platform.api import staff as staff_api
from app.platform.audit.models import AuditEntry
from app.platform.audit.service import STAFF_LABEL
from app.platform.org.models import Department, Person, Role
from app.platform.staff import service as staff_service
from app.platform.staff.identity_provider import (
    Auth0IdentityProvider,
    FakeIdentityProvider,
    IdentityProviderUnavailable,
)
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant
from tests.platform.test_api import DOMAIN, _cleanup, call, client, seed, token_for  # noqa: F401

STAFF_EMAIL = "Ops@Platform.Test"
STAFF_HOST = f"staff.{DOMAIN}"


@pytest.fixture()
def staff(client, owner_engine, monkeypatch):
    """The client plus a fake identity provider, a staff token and cleanup of created orgs."""
    monkeypatch.setattr(settings, "STAFF_EMAILS", [STAFF_EMAIL])
    provider = FakeIdentityProvider()
    app.dependency_overrides[staff_api.identity_provider] = lambda: provider
    client.provider = provider
    client.tokens["staff"] = {
        "sub": "auth0|staff", "email": "ops@platform.test", "email_verified": True,
    }
    client.created = []
    try:
        yield client
    finally:
        for org_id in client.created:
            _cleanup(owner_engine, org_id)


def staff_call(client, method, path, *, token="staff", host=STAFF_HOST, **kw):
    headers = {"Host": host}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    return client.request(method, f"/api/v2/staff{path}", headers=headers, **kw)


def _body(**overrides) -> dict:
    body = {
        "name": "Northwind Trading",
        "subdomain": f"nw-{uuid.uuid4().hex[:8]}",
        "time_zone": "Asia/Muscat",
        "working_week": [7, 1, 2, 3, 4],
        "admin_email": "first.admin@northwind.test",
        "admin_name": "Fatima Admin",
    }
    body.update(overrides)
    return body


def _create(client, **overrides):
    r = staff_call(client, "POST", "/organisations", json=_body(**overrides))
    if r.status_code == 201:
        client.created.append(uuid.UUID(r.json()["id"]))
    return r


def _org_count(owner_engine, subdomain: str) -> int:
    with Session(owner_engine) as s:
        return s.scalar(
            select(func.count()).select_from(Organisation).where(Organisation.subdomain == subdomain)
        )


# --- brief tests --------------------------------------------------------------------------------


def test_staff_creates_organisation_and_invites_admin(staff, owner_engine):
    r = _create(staff)
    assert r.status_code == 201, r.text
    body = r.json()
    org_id = uuid.UUID(body["id"])

    assert staff.provider.invites == [
        {"provider_org_id": body["identity_org_id"], "email": "first.admin@northwind.test",
         "inviter_name": STAFF_LABEL},
    ]
    with Session(owner_engine) as s:
        org = s.get(Organisation, org_id)
        assert org.identity_org_id == body["identity_org_id"]
        assert org.working_week == [1, 2, 3, 4, 7]
        people = s.scalars(select(Person).where(Person.organisation_id == org_id)).all()
        assert [(p.email, p.full_name, p.status) for p in people] == [
            ("first.admin@northwind.test", "Fatima Admin", "invited")
        ]
        role = s.get(Role, people[0].role_id)
        assert (role.name, role.level) == ("Administrator", "admin")
        assert s.get(Department, role.department_id).name == "Administration"
        audit = s.scalars(
            select(AuditEntry).where(AuditEntry.organisation_id == org_id).order_by(AuditEntry.at)
        ).all()
        assert {a.action for a in audit} == {"Organisation created", "Admin invited"}
        assert {a.actor_label for a in audit} == {STAFF_LABEL}
        created = next(a for a in audit if a.action == "Organisation created")
        assert {"field": "Department", "before": None, "after": "Administration"} in created.changes
        assert {"field": "Role", "before": None, "after": "Administrator"} in created.changes


def test_reserved_subdomain_is_refused(staff, owner_engine):
    for reserved in ("www", "api", "staff", "admin", "app", "mail"):
        r = _create(staff, subdomain=reserved)
        assert r.status_code == 422, r.text
        assert "subdomain" in r.json()["errors"]
    assert staff.provider.invites == []


def test_duplicate_subdomain_is_refused(staff, owner_engine):
    first = _create(staff)
    assert first.status_code == 201, first.text
    sub = first.json()["subdomain"]
    r = _create(staff, subdomain=sub, admin_email="other@northwind.test")
    assert r.status_code == 422
    assert r.json() == {"errors": {"subdomain": "That address is already taken"}}
    assert _org_count(owner_engine, sub) == 1
    assert len(staff.provider.invites) == 1


def test_non_staff_email_is_forbidden(staff):
    staff.tokens["stranger"] = {"sub": "auth0|x", "email": "x@elsewhere.test",
                                "email_verified": True}
    assert staff_call(staff, "GET", "/organisations", token="stranger").status_code == 403
    # A staff email that is not verified is not enough either.
    staff.tokens["unverified"] = {"sub": "auth0|y", "email": "ops@platform.test",
                                  "email_verified": False}
    assert staff_call(staff, "GET", "/organisations", token="unverified").status_code == 403
    # Nor is a token without an email.
    staff.tokens["no-email"] = {"sub": "auth0|z"}
    assert staff_call(staff, "GET", "/organisations", token="no-email").status_code == 403
    r = staff_call(staff, "POST", "/organisations", token="stranger", json=_body())
    assert r.status_code == 403
    assert staff.provider.organisations == []


def test_staff_routes_unavailable_on_tenant_host(staff, seed):
    org = seed(workspace=False)
    for host in (f"{org.sub}.{DOMAIN}", DOMAIN, "staff.other.test"):
        r = staff_call(staff, "GET", "/organisations", host=host)
        assert r.status_code == 404, host
    # Even a tenant admin's token on the tenant host gets nothing.
    r = staff_call(staff, "GET", "/organisations", host=f"{org.sub}.{DOMAIN}",
                   token=token_for(staff, org.admin))
    assert r.status_code == 404


# --- additional tests ---------------------------------------------------------------------------


def test_staff_host_is_port_and_case_tolerant(staff):
    r = staff_call(staff, "GET", "/organisations", host=f"STAFF.{DOMAIN.upper()}:8443")
    assert r.status_code == 200, r.text


def test_tenant_routes_unavailable_on_staff_host(staff):
    r = staff.get("/api/v2/me", headers={"Host": STAFF_HOST, "Authorization": "Bearer staff"})
    assert r.status_code == 404


def test_unauthenticated_staff_request_is_401(staff):
    assert staff_call(staff, "GET", "/organisations", token=None).status_code == 401


def test_list_organisations_with_counts(staff, seed):
    created = _create(staff)
    assert created.status_code == 201, created.text
    existing = seed()  # three people and one workspace
    r = staff_call(staff, "GET", "/organisations")
    assert r.status_code == 200, r.text
    rows = {row["subdomain"]: row for row in r.json()}
    new = rows[created.json()["subdomain"]]
    assert new["name"] == "Northwind Trading"
    assert (new["people_count"], new["workspaces_count"]) == (1, 0)
    assert new["created_at"]
    old = rows[existing.sub]
    assert (old["people_count"], old["workspaces_count"]) == (3, 1)


def test_validation_of_time_zone_email_name_and_logo(staff):
    r = _create(staff, time_zone="Mars/Olympus", admin_email="not-an-email", name=" ",
                logo_url="http://insecure.test/logo.png", subdomain="-bad")
    assert r.status_code == 422
    assert set(r.json()["errors"]) >= {"time_zone", "admin_email", "name", "logo_url", "subdomain"}
    ok = _create(staff, logo_url="https://cdn.northwind.test/logo.png",
                 colours={"primary": "#123456"})
    assert ok.status_code == 201, ok.text
    assert ok.json()["logo_url"] == "https://cdn.northwind.test/logo.png"
    assert staff.provider.organisations[-1]["colours"] == {"primary": "#123456"}


def test_provider_failure_saves_nothing(staff, owner_engine):
    staff.provider.fail = True
    body = _body()
    r = staff_call(staff, "POST", "/organisations", json=body)
    assert r.status_code == 502
    assert r.json() == {"detail": "Identity provider unavailable"}
    assert _org_count(owner_engine, body["subdomain"]) == 0


def test_resend_invitation(staff, owner_engine):
    created = _create(staff)
    org_id = created.json()["id"]
    r = staff_call(staff, "POST", f"/organisations/{org_id}/resend-invitation")
    assert r.status_code == 204, r.text
    assert len(staff.provider.invites) == 2
    assert staff.provider.invites[1]["email"] == "first.admin@northwind.test"
    with Session(owner_engine) as s:
        actions = s.scalars(
            select(AuditEntry.action).where(AuditEntry.organisation_id == uuid.UUID(org_id))
        ).all()
        assert "Admin invitation resent" in actions
        # Once the admin has signed in there is nothing to resend.
        person = s.scalars(
            select(Person).where(Person.organisation_id == uuid.UUID(org_id))
        ).one()
        person.status, person.auth0_sub = "active", "auth0|first"
        s.commit()
    r = staff_call(staff, "POST", f"/organisations/{org_id}/resend-invitation")
    assert r.status_code == 409
    r = staff_call(staff, "POST", f"/organisations/{uuid.uuid4()}/resend-invitation")
    assert r.status_code == 404


def test_list_templates_with_versions(staff, monkeypatch):
    from app.platform.templates import registry

    starter = registry.get("starter")
    assert registry.versions("starter") == [1]
    assert registry.versions("no-such-template") == []
    # Two versions of a non-internal template alongside the internal starter.
    demo_v1 = starter.model_copy(update={"code": "demo", "version": 1, "category": "general",
                                         "name": "Demo"})
    demo_v2 = demo_v1.model_copy(update={"version": 2})
    monkeypatch.setattr(registry, "_cache", {("starter", 1): starter, ("demo", 1): demo_v1,
                                             ("demo", 2): demo_v2})
    r = staff_call(staff, "GET", "/templates")
    assert r.status_code == 200, r.text
    assert r.json() == [{"code": "demo", "name": "Demo", "category": "general",
                         "blurb": starter.blurb, "version": 2, "versions": [1, 2]}]


def test_service_sets_tenant_for_audit(owner_db):
    provider = FakeIdentityProvider()
    org = staff_service.create_organisation(
        owner_db, provider=provider, name="Contoso", subdomain=f"co-{uuid.uuid4().hex[:6]}",
        time_zone="UTC", working_week=[1, 2, 3, 4, 5], admin_email="a@contoso.test",
        admin_name="Ann",
    )
    set_tenant(owner_db, org.id)
    assert owner_db.scalar(
        select(func.count()).select_from(AuditEntry).where(AuditEntry.organisation_id == org.id)
    ) == 2
    assert provider.organisations[0]["subdomain"] == org.subdomain


def test_service_wraps_provider_errors(owner_db):
    provider = FakeIdentityProvider()
    provider.fail = True
    with pytest.raises(IdentityProviderUnavailable):
        staff_service.create_organisation(
            owner_db, provider=provider, name="Contoso", subdomain=f"co-{uuid.uuid4().hex[:6]}",
            time_zone="UTC", working_week=[1, 2, 3, 4, 5], admin_email="a@contoso.test",
            admin_name="Ann",
        )


# --- Auth0 provider (never calls the real service) ----------------------------------------------


def test_auth0_provider_request_shape():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "mgmt-token", "expires_in": 86400})
        if request.url.path == "/api/v2/organizations":
            return httpx.Response(201, json={"id": "org_abc123"})
        if request.url.path == "/api/v2/organizations/org_abc123/invitations":
            return httpx.Response(201, json={"id": "inv_1"})
        return httpx.Response(404)

    provider = Auth0IdentityProvider(
        domain="tenant.example.auth0.com", client_id="mgmt-id", client_secret="mgmt-secret",
        app_client_id="app-id", transport=httpx.MockTransport(handler),
    )
    org_id = provider.create_organisation(
        "northwind", "Northwind Trading", "https://cdn.test/logo.png", {"primary": "#123456"}
    )
    assert org_id == "org_abc123"
    provider.invite("org_abc123", "first.admin@northwind.test", STAFF_LABEL)

    token_req, org_req, invite_req = seen
    assert str(token_req.url) == "https://tenant.example.auth0.com/oauth/token"
    assert json.loads(token_req.content) == {
        "grant_type": "client_credentials", "client_id": "mgmt-id",
        "client_secret": "mgmt-secret", "audience": "https://tenant.example.auth0.com/api/v2/",
    }
    assert org_req.method == "POST"
    assert org_req.headers["authorization"] == "Bearer mgmt-token"
    assert json.loads(org_req.content) == {
        "name": "northwind", "display_name": "Northwind Trading",
        "branding": {"logo_url": "https://cdn.test/logo.png", "colors": {"primary": "#123456"}},
    }
    # No organisation or person data in the URLs sent to the provider.
    for req in seen:
        assert "northwind" not in str(req.url).lower()
    assert json.loads(invite_req.content) == {
        "inviter": {"name": STAFF_LABEL}, "invitee": {"email": "first.admin@northwind.test"},
        "client_id": "app-id", "send_invitation_email": True,
    }


def test_auth0_provider_failure_is_unavailable():
    provider = Auth0IdentityProvider(
        domain="tenant.example.auth0.com", client_id="mgmt-id", client_secret="mgmt-secret",
        app_client_id="app-id",
        transport=httpx.MockTransport(lambda request: httpx.Response(503)),
    )
    with pytest.raises(IdentityProviderUnavailable):
        provider.create_organisation("northwind", "Northwind", None, {})


def test_provider_chosen_from_settings(monkeypatch):
    monkeypatch.setattr(staff_api, "_auth0", {})  # no cached client leaks out of this test
    for key in ("AUTH0_MGMT_CLIENT_ID", "AUTH0_MGMT_CLIENT_SECRET", "AUTH0_APP_CLIENT_ID"):
        monkeypatch.setattr(settings, key, None)
    monkeypatch.setattr(settings, "DEBUG", True)
    assert isinstance(staff_api.identity_provider(), FakeIdentityProvider)
    monkeypatch.setattr(settings, "DEBUG", False)
    with pytest.raises(IdentityProviderUnavailable):
        staff_api.identity_provider()
    monkeypatch.setattr(settings, "AUTH0_MGMT_CLIENT_ID", "id")
    monkeypatch.setattr(settings, "AUTH0_MGMT_CLIENT_SECRET", "secret")
    with pytest.raises(IdentityProviderUnavailable):  # no application client id
        staff_api.identity_provider()
    monkeypatch.setattr(settings, "AUTH0_APP_CLIENT_ID", "app")
    provider = staff_api.identity_provider()
    assert isinstance(provider, Auth0IdentityProvider)
    assert staff_api.identity_provider() is provider


def test_unconfigured_provider_outside_debug_is_502(staff, owner_engine, monkeypatch):
    app.dependency_overrides.pop(staff_api.identity_provider)
    monkeypatch.setattr(staff_api, "_auth0", {})
    monkeypatch.setattr(settings, "DEBUG", False)
    for key in ("AUTH0_MGMT_CLIENT_ID", "AUTH0_MGMT_CLIENT_SECRET", "AUTH0_APP_CLIENT_ID"):
        monkeypatch.setattr(settings, key, None)
    body = _body()
    r = staff_call(staff, "POST", "/organisations", json=body)
    assert r.status_code == 502
    assert r.json() == {"detail": "Identity provider unavailable"}
    assert _org_count(owner_engine, body["subdomain"]) == 0
    # Management credentials without the application client id: still 502, not 500.
    monkeypatch.setattr(settings, "AUTH0_MGMT_CLIENT_ID", "id")
    monkeypatch.setattr(settings, "AUTH0_MGMT_CLIENT_SECRET", "secret")
    r = staff_call(staff, "POST", "/organisations", json=body)
    assert r.status_code == 502
    assert _org_count(owner_engine, body["subdomain"]) == 0


def test_invite_failure_removes_provider_organisation(staff, owner_engine):
    staff.provider.fail_invite = True
    body = _body()
    r = staff_call(staff, "POST", "/organisations", json=body)
    assert r.status_code == 502
    assert staff.provider.organisations == []
    assert len(staff.provider.deleted) == 1
    assert _org_count(owner_engine, body["subdomain"]) == 0


def test_commit_failure_removes_provider_organisation(staff, owner_engine, monkeypatch):
    from sqlalchemy import event
    from sqlalchemy.exc import IntegrityError

    original = staff_service.create_organisation

    def failing_commit(s, **kw):
        org = original(s, **kw)

        def boom(session):
            raise IntegrityError("COMMIT", {}, Exception("lost a race"))

        event.listen(s, "before_commit", boom, once=True)
        return org

    monkeypatch.setattr(staff_service, "create_organisation", failing_commit)
    body = _body()
    r = staff_call(staff, "POST", "/organisations", json=body)
    assert r.status_code == 409, r.text
    assert staff.provider.organisations == []
    assert len(staff.provider.deleted) == 1
    assert _org_count(owner_engine, body["subdomain"]) == 0


def test_resend_refused_for_inactive_organisation(staff, owner_engine):
    from sqlalchemy import text

    created = _create(staff)
    org_id = created.json()["id"]
    with owner_engine.begin() as conn:
        conn.execute(text("UPDATE organisation SET status = 'suspended' WHERE id = :o"),
                     {"o": org_id})
    r = staff_call(staff, "POST", f"/organisations/{org_id}/resend-invitation")
    assert r.status_code == 409
    assert len(staff.provider.invites) == 1


def test_auth0_provider_delete_organisation():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "t", "expires_in": 86400})
        return httpx.Response(204)

    provider = Auth0IdentityProvider(
        domain="tenant.example.auth0.com", client_id="mgmt-id", client_secret="mgmt-secret",
        app_client_id="app-id", transport=httpx.MockTransport(handler),
    )
    provider.delete_organisation("org_abc123")
    assert (seen[1].method, seen[1].url.path) == ("DELETE", "/api/v2/organizations/org_abc123")
