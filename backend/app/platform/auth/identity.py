"""Who is calling, and for which organisation.

A request is resolved in this order:

1. ``token_claims``: the bearer token is validated by the existing Auth0
   validator (missing or invalid token: 401). HS256 tokens are development
   tokens (``POST /api/v2/dev/token``): accepted only when ``DEBUG`` and
   ``DEV_AUTH_SECRET`` are both set, never passed to the Auth0 validator.
2. ``organisation_id``: the organisation comes from the request host
   (``request_host``: ``<subdomain>.<PLATFORM_DOMAIN>``; ``X-Platform-Host`` and
   ``X-Organisation`` are honoured only when ``DEBUG`` is on), looked up on a
   short read-only owner session. Unknown, suspended or archived: 404.
3. ``tenant_session``: one runtime-role session per request, scoped to that
   organisation with ``set_tenant``. Under ``PlatformRoute`` the route owns the
   session's lifecycle: it commits when the response is a success and always
   closes it (rolling back anything uncommitted). See ``request_session``.
4. ``current_person``: the active person with the token's ``sub``; an invited
   person is linked by verified email (claim names from ``AUTH_EMAIL_CLAIM``
   and ``AUTH_EMAIL_VERIFIED_CLAIM``) on first sign-in. A development token
   (debug only) also signs in an active person by that verified email. Anyone
   else: 403.

Tests replace ``token_claims``, ``runtime_sessions`` and ``owner_sessions``
through ``app.dependency_overrides``.
"""

import logging
import time
import uuid
from typing import Any, Iterator

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.platform.audit.service import Actor
from app.platform.db import owner_session_factory, runtime_session_factory
from app.platform.errors import Forbidden
from app.platform.org.models import Person
from app.platform.org.people import person_for_sign_in
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant

logger = logging.getLogger(__name__)

STAFF_SUBDOMAIN = "staff"
# Set by PlatformRoute to a list: sessions opened for the request are added to it
# and the route commits and closes them (see ``request_session``).
SESSION_STATE = "platform_sessions"
ORGANISATION_NOT_FOUND = "Organisation not found"
PLATFORM_HOST_HEADER = "x-platform-host"
DEV_TOKEN_ISSUER = "platform-dev"
DEV_TOKEN_LIFETIME_SECONDS = 12 * 60 * 60

_bearer = HTTPBearer(auto_error=False)


def organisation_from_host(host: str, platform_domain: str) -> str | None:
    """The organisation subdomain named by ``host``.

    ``None`` for the bare platform domain, the ``staff.`` host, nested
    subdomains and hosts outside the platform domain. Ports and case are ignored.
    """
    host = normalised_host(host)  # IPv6 literals become "": never an organisation
    domain = (platform_domain or "").strip().lower().rstrip(".")
    if not host or not domain or not host.endswith("." + domain):
        return None
    sub = host[: -(len(domain) + 1)]
    if not sub or "." in sub or sub == STAFF_SUBDOMAIN:
        return None
    return sub


# --- overridable infrastructure -------------------------------------------------------------


def normalised_host(host: str) -> str:
    """``host`` without port, trailing dot or case; ``""`` for IPv6 literals."""
    host = (host or "").strip().lower()
    if host.startswith("["):
        return ""
    return host.split(":", 1)[0].rstrip(".")


def request_host(request: Request) -> str:
    """The host a request is for: ``X-Platform-Host`` when ``DEBUG`` is on and the
    header is present (a dev frontend on plain ``localhost``), otherwise ``Host``.

    Every host-based lookup (organisation, staff console, public branding) uses this.
    """
    from app.config import settings

    if settings.DEBUG:
        override = (request.headers.get(PLATFORM_HOST_HEADER) or "").strip()
        if override:
            return override
    return request.headers.get("host", "")


def is_staff_host(host: str, platform_domain: str) -> bool:
    domain = (platform_domain or "").strip().lower().rstrip(".")
    return bool(domain) and normalised_host(host) == f"{STAFF_SUBDOMAIN}.{domain}"


def verified_email(claims: dict) -> str | None:
    """The token's email when the provider says it is verified, else ``None``."""
    from app.config import settings

    email = claims.get(settings.AUTH_EMAIL_CLAIM)
    if not isinstance(email, str) or not email.strip():
        return None
    if claims.get(settings.AUTH_EMAIL_VERIFIED_CLAIM) is not True:
        return None
    return email.strip()


def runtime_sessions() -> sessionmaker:
    """Session factory on the runtime role (row-level security applies)."""
    return runtime_session_factory()


def owner_sessions() -> sessionmaker:
    """Session factory on the owner role (used only for the organisation lookup)."""
    return owner_session_factory()


def _invalid_token() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token",
        headers={"WWW-Authenticate": "Bearer"},
    )


def dev_auth_enabled() -> bool:
    """Development sign-in is on only when ``DEBUG`` and ``DEV_AUTH_SECRET`` are both set."""
    from app.config import settings

    return bool(settings.DEBUG and settings.DEV_AUTH_SECRET)


def issue_dev_token(email: str) -> str:
    """An HS256 development token for ``email`` (12 hours). Callers check ``dev_auth_enabled``."""
    from app.config import settings

    now = int(time.time())
    claims = {
        "iss": DEV_TOKEN_ISSUER, "sub": f"dev|{email}", "email": email, "email_verified": True,
        "iat": now, "exp": now + DEV_TOKEN_LIFETIME_SECONDS,
    }
    # Also under the configured claim names, so ``verified_email`` reads it either way.
    claims.setdefault(settings.AUTH_EMAIL_CLAIM, email)
    claims.setdefault(settings.AUTH_EMAIL_VERIFIED_CLAIM, True)
    return jwt.encode(claims, settings.DEV_AUTH_SECRET, algorithm="HS256")


def _dev_claims(token: str) -> dict[str, Any]:
    from app.config import settings

    if not dev_auth_enabled():
        raise _invalid_token()
    try:
        claims = jwt.decode(
            token, settings.DEV_AUTH_SECRET, algorithms=["HS256"], issuer=DEV_TOKEN_ISSUER,
            options={"verify_aud": False, "require_exp": True, "require_iss": True},
        )
    except JWTError:
        raise _invalid_token() from None
    return claims


def is_dev_claims(claims: dict) -> bool:
    """Claims from a development token, and development sign-in is on right now."""
    return claims.get("iss") == DEV_TOKEN_ISSUER and dev_auth_enabled()


def token_claims(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> dict[str, Any]:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = credentials.credentials
    try:
        alg = str(jwt.get_unverified_header(token).get("alg") or "")
    except JWTError:
        raise _invalid_token() from None
    # Any HMAC token is a development token: it never reaches the Auth0 validator.
    if alg.upper().startswith("HS"):
        claims = _dev_claims(token)
        if not claims.get("sub"):
            raise _invalid_token()
        return claims

    from app.auth.auth0 import token_validator  # lazy: needs the app's Auth0 settings

    try:
        claims = token_validator.validate_token(token)
    except HTTPException as exc:
        # The legacy validator turns some malformed-token failures into a 500
        # (its catch-all wraps its own 401s); for callers it is a bad token.
        if exc.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR:
            logger.warning("token rejected by validator: %s", exc.detail)
            raise _invalid_token() from None
        raise
    if not claims.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Token missing required claim: sub",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return claims


# --- organisation and session ----------------------------------------------------------------


def organisation_id(
    request: Request, owner: sessionmaker = Depends(owner_sessions)
) -> uuid.UUID:
    from app.config import settings

    subdomain = None
    if settings.DEBUG:
        subdomain = (request.headers.get("x-organisation") or "").strip().lower() or None
    if subdomain is None:
        subdomain = organisation_from_host(request_host(request), settings.PLATFORM_DOMAIN)
    if subdomain is None:
        raise HTTPException(status_code=404, detail=ORGANISATION_NOT_FOUND)
    with owner() as s:
        row = s.execute(
            select(Organisation.id, Organisation.status).where(Organisation.subdomain == subdomain)
        ).first()
        s.rollback()
    if row is None or row.status != "active":
        raise HTTPException(status_code=404, detail=ORGANISATION_NOT_FOUND)
    return row.id


def request_session(request: Request, factory: sessionmaker, prepare=None) -> Iterator[Session]:
    """Open a session for this request (body of a yield dependency).

    Under ``PlatformRoute`` the route owns the session: it commits after the
    handler returned a success response and closes it in a ``finally``. This
    dependency then never closes it, so the outcome does not depend on when a
    FastAPI version runs yield-dependency teardown (after the response was sent
    in 0.104, before it in later versions). Outside ``PlatformRoute`` nothing
    commits and the session is closed (rolled back) at teardown.
    """
    owned = getattr(request.state, SESSION_STATE, None)
    s = factory()
    if owned is not None:
        owned.append(s)
        if prepare is not None:
            prepare(s)
        yield s
        return
    try:
        if prepare is not None:
            prepare(s)
        yield s
    finally:
        s.close()


def tenant_session(
    request: Request,
    org_id: uuid.UUID = Depends(organisation_id),
    runtime: sessionmaker = Depends(runtime_sessions),
) -> Iterator[Session]:
    yield from request_session(request, runtime, lambda s: set_tenant(s, org_id))


# --- the person ------------------------------------------------------------------------------


def current_person(
    claims: dict = Depends(token_claims), s: Session = Depends(tenant_session)
) -> Person:
    email = verified_email(claims)
    person = person_for_sign_in(
        s, auth0_sub=claims["sub"], email=email, email_verified=email is not None
    )
    if person is None and email is not None and is_dev_claims(claims):
        # Development sign-in: an existing (already signed-in) person by verified email.
        person = s.scalars(
            select(Person).where(func.lower(Person.email) == email.lower()).limit(1)
        ).first()
    if person is None:
        raise Forbidden("You do not have access to this organisation")
    if person.status != "active":
        raise Forbidden("Your access to this organisation has ended")
    return person


def actor_for(person: Person) -> Actor:
    return Actor(person_id=person.id, label=person.full_name)
