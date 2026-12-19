"""The identity provider side of creating an organisation (its own organisation and
invitations) and of a person's password reset.

The platform never handles passwords: ``send_password_reset`` asks the provider
to email its own reset link.

``Auth0IdentityProvider`` talks to the Auth0 Management API with a
client-credentials token. ``FakeIdentityProvider`` records the calls; tests and
development (no management credentials) use it.

Organisation and person data travel only in request bodies, never in URLs
(the only id in a URL is the provider's own organisation id).
"""

import threading
import time
import uuid
from typing import Protocol
from urllib.parse import quote

import httpx


class IdentityProviderUnavailable(Exception):
    """The provider could not be reached or refused the request."""


class IdentityProvider(Protocol):
    def create_organisation(
        self, subdomain: str, display_name: str, logo_url: str | None, colours: dict
    ) -> str:
        """Create the provider's organisation; returns its id."""
        ...

    def invite(self, provider_org_id: str, email: str, inviter_name: str) -> None:
        """Send an invitation to join the provider's organisation."""
        ...

    def delete_organisation(self, provider_org_id: str) -> None:
        """Remove the provider's organisation (undoing a create whose save failed)."""
        ...

    def send_password_reset(self, email: str) -> None:
        """Ask the provider to email its own password reset link to ``email``."""
        ...


class FakeIdentityProvider:
    """Records calls instead of making them. Set ``fail`` to make every call raise."""

    def __init__(self) -> None:
        self.organisations: list[dict] = []
        self.invites: list[dict] = []
        self.deleted: list[str] = []
        self.password_resets: list[str] = []
        self.fail = False
        self.fail_invite = False

    def _check(self) -> None:
        if self.fail:
            raise IdentityProviderUnavailable("fake identity provider set to fail")

    def create_organisation(
        self, subdomain: str, display_name: str, logo_url: str | None, colours: dict
    ) -> str:
        self._check()
        provider_org_id = f"org_fake_{uuid.uuid4().hex[:16]}"
        self.organisations.append({
            "id": provider_org_id, "subdomain": subdomain, "display_name": display_name,
            "logo_url": logo_url, "colours": dict(colours or {}),
        })
        return provider_org_id

    def invite(self, provider_org_id: str, email: str, inviter_name: str) -> None:
        self._check()
        if self.fail_invite:
            raise IdentityProviderUnavailable("fake identity provider set to fail invites")
        self.invites.append(
            {"provider_org_id": provider_org_id, "email": email, "inviter_name": inviter_name}
        )

    def delete_organisation(self, provider_org_id: str) -> None:
        self.organisations = [o for o in self.organisations if o["id"] != provider_org_id]
        self.deleted.append(provider_org_id)

    def send_password_reset(self, email: str) -> None:
        self._check()
        self.password_resets.append(email)


# Our colour names -> Auth0 organisation branding colour names.
_AUTH0_COLOURS = {"primary": "primary", "page_background": "page_background",
                  "background": "page_background"}


class Auth0IdentityProvider:
    """Auth0 Management API: Organizations and their invitations."""

    def __init__(
        self,
        *,
        domain: str,
        client_id: str,
        client_secret: str,
        app_client_id: str,
        db_connection: str = "Username-Password-Authentication",
        transport: httpx.BaseTransport | None = None,
        timeout: float = 10.0,
    ) -> None:
        if not (domain and client_id and client_secret and app_client_id):
            raise ValueError(
                "Auth0IdentityProvider needs the domain, management client id and secret, "
                "and the application client id invitations sign in to"
            )
        domain = domain.strip().removeprefix("https://").rstrip("/")
        self._base = f"https://{domain}"
        self._audience = f"{self._base}/api/v2/"
        self._client_id = client_id
        self._client_secret = client_secret
        self._app_client_id = app_client_id
        self._db_connection = db_connection
        self._http = httpx.Client(transport=transport, timeout=timeout)
        self._token: str | None = None
        self._token_expires = 0.0
        self._lock = threading.Lock()

    # --- plumbing --------------------------------------------------------------------------

    def _request(
        self, method: str, path: str, *, json: dict | None = None, auth: bool = True,
        parse: bool = True,
    ) -> dict:
        headers = {"Authorization": f"Bearer {self._access_token()}"} if auth else {}
        try:
            response = self._http.request(method, f"{self._base}{path}", json=json,
                                          headers=headers)
        except httpx.HTTPError as exc:
            raise IdentityProviderUnavailable(f"{method} {path}: {exc}") from exc
        if response.status_code >= 400:
            raise IdentityProviderUnavailable(f"{method} {path}: HTTP {response.status_code}")
        if not parse or not response.content:
            return {}
        try:
            body = response.json()
        except ValueError as exc:
            raise IdentityProviderUnavailable(f"{method} {path}: response is not JSON") from exc
        return body if isinstance(body, dict) else {}

    def _access_token(self) -> str:
        with self._lock:
            if self._token is None or time.monotonic() >= self._token_expires:
                body = self._request("POST", "/oauth/token", auth=False, json={
                    "grant_type": "client_credentials", "client_id": self._client_id,
                    "client_secret": self._client_secret, "audience": self._audience,
                })
                token = body.get("access_token")
                if not token:
                    raise IdentityProviderUnavailable("token response has no access_token")
                expires_in = body.get("expires_in")
                lifetime = expires_in if isinstance(expires_in, (int, float)) else 300
                self._token = token
                self._token_expires = time.monotonic() + max(lifetime - 60, 0)
            return self._token

    # --- IdentityProvider ------------------------------------------------------------------

    def create_organisation(
        self, subdomain: str, display_name: str, logo_url: str | None, colours: dict
    ) -> str:
        body: dict = {"name": subdomain, "display_name": display_name}
        branding: dict = {}
        if logo_url:
            branding["logo_url"] = logo_url
        colors = {
            auth0: colours[ours] for ours, auth0 in _AUTH0_COLOURS.items()
            if isinstance((colours or {}).get(ours), str)
        }
        if colors:
            branding["colors"] = colors
        if branding:
            body["branding"] = branding
        created = self._request("POST", "/api/v2/organizations", json=body)
        provider_org_id = created.get("id")
        if not provider_org_id:
            raise IdentityProviderUnavailable("organisation response has no id")
        return str(provider_org_id)

    def invite(self, provider_org_id: str, email: str, inviter_name: str) -> None:
        path = f"/api/v2/organizations/{quote(provider_org_id, safe='')}/invitations"
        self._request("POST", path, json={
            "inviter": {"name": inviter_name}, "invitee": {"email": email},
            "client_id": self._app_client_id, "send_invitation_email": True,
        })

    def delete_organisation(self, provider_org_id: str) -> None:
        self._request("DELETE", f"/api/v2/organizations/{quote(provider_org_id, safe='')}")

    def send_password_reset(self, email: str) -> None:
        # Authentication API: Auth0 emails its own reset link. The answer is plain text.
        self._request("POST", "/dbconnections/change_password", auth=False, parse=False, json={
            "client_id": self._app_client_id, "email": email,
            "connection": self._db_connection,
        })
