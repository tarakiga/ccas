"""The platform staff console: /api/v2/staff/...

Served only on ``staff.<PLATFORM_DOMAIN>`` (any other host: 404, checked before
anything else) and only to a signed-in, verified email listed in
``STAFF_EMAILS`` (otherwise 403). Both checks run before a database session is
opened. Staff routes use the owner session (row-level security bypassed) and
never set a tenant for the request; services scope single-organisation writes
themselves.
"""

import logging
import uuid
from typing import Iterator

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session, sessionmaker

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import (
    is_staff_host,
    owner_sessions,
    request_session,
    token_claims,
    verified_email,
)
from app.platform.errors import Forbidden
from app.platform.staff import service
from app.platform.staff.identity_provider import (
    Auth0IdentityProvider,
    FakeIdentityProvider,
    IdentityProvider,
)
from app.platform.templates import registry

logger = logging.getLogger(__name__)

router = platform_api_router(prefix="/staff", tags=["platform: staff"])


# --- access ---------------------------------------------------------------------------------


def staff_host(request: Request) -> None:
    from app.config import settings

    if not is_staff_host(request.headers.get("host", ""), settings.PLATFORM_DOMAIN):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")


def staff_member(_host: None = Depends(staff_host), claims: dict = Depends(token_claims)) -> str:
    from app.config import settings

    email = verified_email(claims)
    allowed = {e.strip().lower() for e in settings.STAFF_EMAILS if e and e.strip()}
    if email is None or email.lower() not in allowed:
        raise Forbidden("This is for platform staff only")
    return email


def staff_session(
    request: Request,
    _staff: str = Depends(staff_member),
    owner: sessionmaker = Depends(owner_sessions),
) -> Iterator[Session]:
    yield from request_session(request, owner)


# --- identity provider ----------------------------------------------------------------------

_fake_provider = FakeIdentityProvider()
_auth0: dict[tuple, Auth0IdentityProvider] = {}


def identity_provider() -> IdentityProvider:
    """Auth0 when management credentials are configured; otherwise a recording fake."""
    from app.config import settings

    client_id, secret = settings.AUTH0_MGMT_CLIENT_ID, settings.AUTH0_MGMT_CLIENT_SECRET
    if not (client_id and secret):
        if not _fake_provider.organisations and not _fake_provider.invites:
            logger.warning("AUTH0_MGMT_CLIENT_ID/SECRET unset: identity provider calls are faked")
        return _fake_provider
    key = (settings.AUTH0_DOMAIN, client_id, secret, settings.AUTH0_APP_CLIENT_ID)
    if key not in _auth0:
        _auth0[key] = Auth0IdentityProvider(
            domain=settings.AUTH0_DOMAIN, client_id=client_id, client_secret=secret,
            app_client_id=settings.AUTH0_APP_CLIENT_ID or "",
        )
    return _auth0[key]


# --- routes ---------------------------------------------------------------------------------


@router.post("/organisations", response_model=sc.StaffOrganisationOut,
             status_code=status.HTTP_201_CREATED)
def create_organisation(
    body: sc.StaffOrganisationIn,
    s: Session = Depends(staff_session),
    provider: IdentityProvider = Depends(identity_provider),
):
    org = service.create_organisation(s, provider=provider, **body.model_dump())
    s.flush()
    s.refresh(org)
    return sc.StaffOrganisationOut.model_validate(org)


@router.get("/organisations", response_model=list[sc.StaffOrganisationSummary])
def list_organisations(s: Session = Depends(staff_session)):
    return service.list_organisations(s)


@router.post("/organisations/{organisation_id}/resend-invitation",
             status_code=status.HTTP_204_NO_CONTENT)
def resend_invitation(
    organisation_id: uuid.UUID,
    s: Session = Depends(staff_session),
    provider: IdentityProvider = Depends(identity_provider),
):
    service.resend_invitation(s, provider=provider, organisation_id=organisation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/templates", response_model=list[sc.StaffTemplateOut])
def list_templates(_staff: str = Depends(staff_member)):
    return [
        sc.StaffTemplateOut(code=t.code, name=t.name, category=t.category, blurb=t.blurb,
                            version=t.version, versions=registry.versions(t.code))
        for t in registry.available()
    ]
