"""Public lookups that need no sign-in: /api/v2/public/...

``GET /public/organisation`` brands the sign-in page. The organisation comes
only from the host (``request_host``), read on a short owner session the same
way ``organisation_id`` does. Unknown, suspended or archived organisations and
the bare platform domain are 404; the staff host answers ``kind: "staff"``.
"""

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import (
    is_staff_host,
    organisation_from_host,
    owner_sessions,
    request_host,
)
from app.platform.tenancy.models import Organisation

router = platform_api_router(prefix="/public", tags=["platform: public"])

UNKNOWN_ORGANISATION = "Unknown organisation"


@router.get("/organisation", response_model=sc.PublicOrganisationOut)
def public_organisation(
    request: Request, owner: sessionmaker = Depends(owner_sessions)
) -> sc.PublicOrganisationOut:
    from app.config import settings

    host = request_host(request)
    if is_staff_host(host, settings.PLATFORM_DOMAIN):
        return sc.PublicOrganisationOut(kind="staff")
    subdomain = organisation_from_host(host, settings.PLATFORM_DOMAIN)
    if subdomain is None:
        raise HTTPException(status_code=404, detail=UNKNOWN_ORGANISATION)
    with owner() as s:
        row = s.execute(
            select(
                Organisation.name, Organisation.display_name, Organisation.tagline,
                Organisation.logo_url, Organisation.colours, Organisation.status,
                Organisation.identity_org_id,
            ).where(Organisation.subdomain == subdomain)
        ).first()
        s.rollback()
    if row is None or row.status != "active":
        raise HTTPException(status_code=404, detail=UNKNOWN_ORGANISATION)
    return sc.PublicOrganisationOut(
        kind="organisation", name=row.name, display_name=row.display_name,
        tagline=row.tagline, logo_url=row.logo_url, colours=row.colours,
        identity_org_id=row.identity_org_id,
    )
