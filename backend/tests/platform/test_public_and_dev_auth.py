"""The public organisation lookup (branding before sign-in) and the debug-only dev sign-in.

Like test_api.py these go through the real app with committed data. The dev
sign-in tests use the real ``token_claims`` (the fake one from test_api's
``client`` fixture is removed) so the HS256 path is exercised end to end.
"""

import time

import pytest
from jose import jwt
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import settings
from app.platform.api import deps
from app.platform.org.models import Person, Role
from app.platform.tenancy.rls import set_tenant
from tests.platform.test_api import _add_person, client, seed  # noqa: F401

SECRET = "test-dev-secret"
DEMO = "demo"


@pytest.fixture()
def demo(client, seed, owner_engine, monkeypatch):
    """An organisation at ``demo.localhost`` with branding and an identity org id."""
    monkeypatch.setattr(settings, "PLATFORM_DOMAIN", "localhost")
    org = seed(workspace=False)
    with owner_engine.begin() as conn:
        conn.execute(
            text("UPDATE organisation SET subdomain = :s, display_name = 'Demo Trading', "
                 "tagline = 'Moving things along', identity_org_id = 'org_demo123' "
                 "WHERE id = :o"),
            {"s": DEMO, "o": org.org.id},
        )
    org.sub = DEMO
    return org


@pytest.fixture()
def real_auth(client, monkeypatch):
    """The client with the real ``token_claims`` and a dev secret configured."""
    app_overrides = client.app.dependency_overrides
    app_overrides.pop(deps.token_claims, None)
    monkeypatch.setattr(settings, "DEV_AUTH_SECRET", SECRET)
    return client


def _public(client, host, **headers):
    return client.get("/api/v2/public/organisation", headers={"Host": host, **headers})


def _dev_token(email: str, *, secret: str = SECRET, **overrides) -> str:
    claims = {
        "iss": "platform-dev", "sub": f"dev|{email}", "email": email, "email_verified": True,
        "exp": int(time.time()) + 3600,
    }
    claims.update(overrides)
    return jwt.encode(claims, secret, algorithm="HS256")


def _me(client, token, host=f"{DEMO}.localhost", **headers):
    return client.get("/api/v2/me", headers={
        "Host": host, "Authorization": f"Bearer {token}", **headers,
    })


# --- public organisation ------------------------------------------------------------------------


def test_public_organisation_by_host(client, demo):
    r = _public(client, "demo.localhost")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["kind"] == "organisation"
    assert body["display_name"] == "Demo Trading"
    assert body["tagline"] == "Moving things along"
    assert body["identity_org_id"] == "org_demo123"
    assert body["name"] == demo.org.name
    assert isinstance(body["colours"], dict)
    assert set(body) == {"kind", "name", "display_name", "tagline", "logo_url", "colours",
                         "identity_org_id"}


def test_public_organisation_unknown_host_404(client, demo):
    r = _public(client, "nope.localhost")
    assert r.status_code == 404
    assert r.json() == {"detail": "Unknown organisation"}
    r = _public(client, "localhost")
    assert r.status_code == 404
    assert r.json() == {"detail": "Unknown organisation"}


def test_public_organisation_suspended_404(client, demo, owner_engine):
    with owner_engine.begin() as conn:
        conn.execute(text("UPDATE organisation SET status = 'suspended' WHERE id = :o"),
                     {"o": demo.org.id})
    r = _public(client, "demo.localhost")
    assert r.status_code == 404
    assert r.json() == {"detail": "Unknown organisation"}


def test_public_organisation_staff_host(client, monkeypatch):
    monkeypatch.setattr(settings, "PLATFORM_DOMAIN", "localhost")
    r = _public(client, "staff.localhost")
    assert r.status_code == 200, r.text
    assert r.json() == {
        "kind": "staff", "name": None, "display_name": None, "tagline": None,
        "logo_url": None, "colours": None, "identity_org_id": None,
    }


def test_platform_host_header_ignored_without_debug(client, demo):
    r = _public(client, "localhost", **{"X-Platform-Host": "demo.localhost"})
    assert r.status_code == 404


def test_platform_host_header_honoured_in_debug(client, demo, monkeypatch):
    monkeypatch.setattr(settings, "DEBUG", True)
    r = _public(client, "localhost", **{"X-Platform-Host": "demo.localhost"})
    assert r.status_code == 200, r.text
    assert r.json()["display_name"] == "Demo Trading"
    r = _public(client, "localhost", **{"X-Platform-Host": "staff.localhost"})
    assert r.json()["kind"] == "staff"


# --- dev sign-in --------------------------------------------------------------------------------


def test_dev_token_route_absent_without_debug(real_auth, monkeypatch):
    monkeypatch.setattr(settings, "DEBUG", False)
    r = real_auth.post("/api/v2/dev/token", json={"email": "a@example.test"})
    assert r.status_code == 404
    # Debug on but no secret: still absent.
    monkeypatch.setattr(settings, "DEBUG", True)
    monkeypatch.setattr(settings, "DEV_AUTH_SECRET", None)
    r = real_auth.post("/api/v2/dev/token", json={"email": "a@example.test"})
    assert r.status_code == 404


def test_dev_token_rejected_without_debug(real_auth, demo, monkeypatch):
    monkeypatch.setattr(settings, "DEBUG", False)
    r = _me(real_auth, _dev_token(demo.admin.email))
    assert r.status_code == 401
    assert r.json()["detail"] == "Invalid token"
    # Debug on but no secret configured: refused too.
    monkeypatch.setattr(settings, "DEBUG", True)
    monkeypatch.setattr(settings, "DEV_AUTH_SECRET", None)
    r = _me(real_auth, _dev_token(demo.admin.email))
    assert r.status_code == 401
    assert r.json()["detail"] == "Invalid token"


def test_hs256_token_never_reaches_auth0_validator(real_auth, demo, monkeypatch):
    from app.auth import auth0

    def boom(token):
        raise AssertionError("HS256 token reached the Auth0 validator")

    monkeypatch.setattr(auth0.token_validator, "validate_token", boom)
    monkeypatch.setattr(settings, "DEBUG", False)
    assert _me(real_auth, _dev_token(demo.admin.email)).status_code == 401
    monkeypatch.setattr(settings, "DEBUG", True)
    # Wrong secret, wrong issuer and expired tokens are refused on the dev path.
    assert _me(real_auth, _dev_token(demo.admin.email, secret="other")).status_code == 401
    assert _me(real_auth, _dev_token(demo.admin.email, iss="someone")).status_code == 401
    assert _me(real_auth, _dev_token(demo.admin.email,
                                     exp=int(time.time()) - 10)).status_code == 401


def test_dev_token_signs_in_seeded_person(real_auth, demo, monkeypatch):
    monkeypatch.setattr(settings, "DEBUG", True)
    r = real_auth.post("/api/v2/dev/token", json={"email": demo.admin.email})
    assert r.status_code == 200, r.text
    token = r.json()["access_token"]
    claims = jwt.get_unverified_claims(token)
    assert jwt.get_unverified_header(token)["alg"] == "HS256"
    assert claims["iss"] == "platform-dev"
    assert claims["sub"] == f"dev|{demo.admin.email}"
    assert claims["email"] == demo.admin.email
    assert claims["email_verified"] is True
    assert 11 * 3600 < claims["exp"] - time.time() <= 12 * 3600

    r = _me(real_auth, token)
    assert r.status_code == 200, r.text
    assert r.json()["email"] == demo.admin.email
    assert r.json()["id"] == str(demo.admin.id)

    # The organisation still comes only from the host: another host is another organisation.
    assert _me(real_auth, token, host="nope.localhost").status_code == 404
    # X-Platform-Host (debug only) selects the organisation for a dev frontend on localhost.
    r = _me(real_auth, token, host="localhost", **{"X-Platform-Host": "demo.localhost"})
    assert r.status_code == 200, r.text


def test_dev_token_links_invited_person(real_auth, demo, app_engine, monkeypatch):
    monkeypatch.setattr(settings, "DEBUG", True)
    with Session(app_engine) as s:
        set_tenant(s, demo.org.id)
        invited = _add_person(s, demo.org, s.get(Role, demo.roles["Clerk"].id), "Ines Invited",
                              status="invited", sub=False)
        invited_id, email = invited.id, invited.email
        s.commit()
    token = real_auth.post("/api/v2/dev/token", json={"email": email}).json()["access_token"]
    r = _me(real_auth, token)
    assert r.status_code == 200, r.text
    assert r.json()["id"] == str(invited_id)
    assert r.json()["status"] == "active"
    with Session(app_engine) as s:
        set_tenant(s, demo.org.id)
        assert s.get(Person, invited_id).auth0_sub == f"dev|{email}"


def test_dev_token_unknown_email_is_403(real_auth, demo, monkeypatch):
    monkeypatch.setattr(settings, "DEBUG", True)
    token = real_auth.post(
        "/api/v2/dev/token", json={"email": "nobody@example.test"}
    ).json()["access_token"]
    assert _me(real_auth, token).status_code == 403


def test_dev_token_invalid_email_is_422(real_auth, monkeypatch):
    monkeypatch.setattr(settings, "DEBUG", True)
    r = real_auth.post("/api/v2/dev/token", json={"email": "not-an-email"})
    assert r.status_code == 422
    assert set(r.json()["errors"]) == {"email"}


def test_staff_console_follows_platform_host_only_in_debug(client, monkeypatch):
    from tests.platform.test_staff import STAFF_EMAIL, STAFF_HOST

    monkeypatch.setattr(settings, "STAFF_EMAILS", [STAFF_EMAIL])
    client.tokens["staff"] = {
        "sub": "auth0|staff", "email": STAFF_EMAIL.lower(), "email_verified": True,
    }
    headers = {"Host": "localhost", "X-Platform-Host": STAFF_HOST,
               "Authorization": "Bearer staff"}
    assert client.get("/api/v2/staff/templates", headers=headers).status_code == 404
    monkeypatch.setattr(settings, "DEBUG", True)
    r = client.get("/api/v2/staff/templates", headers=headers)
    assert r.status_code == 200, r.text
