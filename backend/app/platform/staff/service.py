"""Platform staff operations on organisations.

These run on the owner session (``BYPASSRLS``): staff work across
organisations and are not people in any of them. Rows that belong to one
organisation are written after ``set_tenant`` so the audit trail (which takes
its organisation from the tenant setting) lands in the right place. Nothing
here commits; the caller commits after every step, including the identity
provider calls, has succeeded.
"""

import logging
import re
import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform.audit.models import AuditEntry
from app.platform.audit.service import STAFF_LABEL, Actor, record
from app.platform.errors import Conflict, NotFound, ValidationFailed
from app.platform.org.models import Department, Person, Role
from app.platform.org.people import _EMAIL
from app.platform.staff.identity_provider import IdentityProvider, IdentityProviderUnavailable
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant
from app.platform.tenancy.service import (
    logo_url_problem,
    time_zone_problem,
    working_week_problem,
)
from app.platform.workspaces.models import Workspace

logger = logging.getLogger(__name__)

AREA = "Organisation"
STAFF = Actor(person_id=None, label=STAFF_LABEL)

SUBDOMAIN = re.compile(r"^[a-z][a-z0-9-]{1,30}[a-z0-9]$")
RESERVED_SUBDOMAINS = frozenset({"www", "api", "staff", "admin", "app", "mail"})

ADMIN_DEPARTMENT = "Administration"
ADMIN_ROLE = "Administrator"
ADMIN_INVITED = "Admin invited"


@dataclass(frozen=True)
class OrganisationSummary:
    id: uuid.UUID
    name: str
    subdomain: str
    status: str
    people_count: int
    workspaces_count: int
    created_at: datetime


def _provider_call(fn, *args):
    try:
        return fn(*args)
    except IdentityProviderUnavailable:
        raise
    except Exception as exc:  # any provider failure means: not created, nothing saved
        raise IdentityProviderUnavailable(str(exc)) from exc


def compensate(provider: IdentityProvider, provider_org_id: str | None) -> None:
    """Best effort: remove an organisation created at the provider whose save failed."""
    if not provider_org_id:
        return
    try:
        provider.delete_organisation(provider_org_id)
    except Exception as exc:  # the original failure matters more; leave a trace
        logger.warning(
            "could not remove identity provider organisation %s after a failed create: %s: %s",
            provider_org_id, type(exc).__name__, exc,
        )


def _validate(
    s: Session, *, name, subdomain, time_zone, working_week, admin_email, admin_name, logo_url,
    colours,
) -> dict:
    errors: dict[str, str] = {}
    name = (name or "").strip()
    if not name:
        errors["name"] = "Name is required"
    elif len(name) > 200:
        errors["name"] = "Keep the name under 200 characters"

    subdomain = (subdomain or "").strip().lower()
    if not SUBDOMAIN.match(subdomain):
        errors["subdomain"] = (
            "Use 3 to 32 lower-case letters, digits or hyphens, starting with a letter "
            "and not ending with a hyphen"
        )
    elif subdomain in RESERVED_SUBDOMAINS:
        errors["subdomain"] = "That address is reserved"
    elif s.scalar(select(Organisation.id).where(Organisation.subdomain == subdomain)) is not None:
        errors["subdomain"] = "That address is already taken"

    for key, problem in (("time_zone", time_zone_problem(time_zone)),
                         ("working_week", working_week_problem(working_week))):
        if problem:
            errors[key] = problem

    admin_email = (admin_email or "").strip()
    if not _EMAIL.match(admin_email) or len(admin_email) > 320:
        errors["admin_email"] = "Enter a valid email address"
    admin_name = (admin_name or "").strip()
    if not admin_name:
        errors["admin_name"] = "Name is required"
    elif len(admin_name) > 200:
        errors["admin_name"] = "Keep the name under 200 characters"

    if isinstance(logo_url, str):
        logo_url = logo_url.strip() or None
    problem = logo_url_problem(logo_url)
    if problem:
        errors["logo_url"] = problem
    if colours is None:
        colours = {}
    elif not isinstance(colours, dict):
        errors["colours"] = "Provide a set of colours"

    if errors:
        raise ValidationFailed(errors)
    return {
        "name": name, "subdomain": subdomain, "time_zone": str(time_zone),
        "working_week": sorted(working_week), "admin_email": admin_email,
        "admin_name": admin_name, "logo_url": logo_url, "colours": colours,
    }


def create_organisation(
    s: Session,
    *,
    provider: IdentityProvider,
    name: str,
    subdomain: str,
    time_zone: str,
    working_week: list[int],
    admin_email: str,
    admin_name: str,
    logo_url: str | None = None,
    colours: dict | None = None,
) -> Organisation:
    """Create an organisation with an Administration department, an Administrator role and
    its first admin (invited), then create it at the identity provider and send the invite.

    Raises ``ValidationFailed`` for bad input and ``IdentityProviderUnavailable`` when the
    provider fails; the caller must then roll back.
    """
    v = _validate(
        s, name=name, subdomain=subdomain, time_zone=time_zone, working_week=working_week,
        admin_email=admin_email, admin_name=admin_name, logo_url=logo_url, colours=colours,
    )
    org = Organisation(
        id=uuid.uuid4(), name=v["name"], display_name=v["name"], subdomain=v["subdomain"],
        logo_url=v["logo_url"], colours=v["colours"], time_zone=v["time_zone"],
        working_week=v["working_week"], status="active",
    )
    s.add(org)
    s.flush()
    set_tenant(s, org.id)

    department = Department(organisation_id=org.id, name=ADMIN_DEPARTMENT)
    s.add(department)
    s.flush()
    role = Role(organisation_id=org.id, department_id=department.id, name=ADMIN_ROLE,
                level="admin")
    s.add(role)
    s.flush()
    admin = Person(organisation_id=org.id, email=v["admin_email"], full_name=v["admin_name"],
                   role_id=role.id, branch_id=None, status="invited")
    s.add(admin)
    s.flush()

    record(
        s, actor=STAFF, area=AREA, entity="Organisation", entity_id=org.id,
        entity_label=org.display_name, action="Organisation created",
        changes=[("Name", None, org.name), ("Address", None, org.subdomain),
                 ("Time zone", None, org.time_zone), ("Working week", None, org.working_week),
                 ("Department", None, department.name), ("Role", None, role.name)],
    )

    provider_org_id = _provider_call(
        provider.create_organisation, org.subdomain, org.display_name, org.logo_url, org.colours
    )
    try:
        org.identity_org_id = provider_org_id
        _provider_call(provider.invite, provider_org_id, admin.email, STAFF_LABEL)
        s.flush()
        record(
            s, actor=STAFF, area="People", entity="Person", entity_id=admin.id,
            entity_label=admin.full_name, action=ADMIN_INVITED,
            changes=[("Email", None, admin.email), ("Role", None, role.name)],
        )
    except Exception:
        compensate(provider, provider_org_id)
        raise
    return org


def resend_invitation(
    s: Session, *, provider: IdentityProvider, organisation_id: uuid.UUID
) -> Person:
    """Invite the organisation's first admin again, while they have not yet signed in."""
    org = s.get(Organisation, organisation_id)
    if org is None:
        raise NotFound("organisation not found")
    if org.status != "active":
        raise Conflict("This organisation is not active")
    set_tenant(s, org.id)
    first_admin_id = s.scalar(
        select(AuditEntry.entity_id)
        .where(AuditEntry.organisation_id == org.id, AuditEntry.action == ADMIN_INVITED,
               AuditEntry.entity == "Person")
        .order_by(AuditEntry.at, AuditEntry.id)
        .limit(1)
    )
    admin = s.get(Person, first_admin_id) if first_admin_id is not None else None
    if admin is None or admin.organisation_id != org.id:
        raise Conflict("This organisation has no first admin to invite")
    if admin.status != "invited":
        raise Conflict("The first admin has already signed in")
    if not org.identity_org_id:
        raise Conflict("This organisation is not set up with the identity provider")
    _provider_call(provider.invite, org.identity_org_id, admin.email, STAFF_LABEL)
    record(
        s, actor=STAFF, area="People", entity="Person", entity_id=admin.id,
        entity_label=admin.full_name, action="Admin invitation resent",
    )
    return admin


def list_organisations(s: Session) -> list[OrganisationSummary]:
    """Every organisation with its people (not deactivated) and workspaces (not archived)."""
    people = (
        select(func.count()).select_from(Person)
        .where(Person.organisation_id == Organisation.id, Person.status != "deactivated")
        .correlate(Organisation).scalar_subquery()
    )
    workspaces = (
        select(func.count()).select_from(Workspace)
        .where(Workspace.organisation_id == Organisation.id, Workspace.archived_at.is_(None))
        .correlate(Organisation).scalar_subquery()
    )
    rows = s.execute(
        select(Organisation.id, Organisation.name, Organisation.subdomain, Organisation.status,
               people.label("people_count"), workspaces.label("workspaces_count"),
               Organisation.created_at)
        .order_by(Organisation.name, Organisation.subdomain)
    ).all()
    return [OrganisationSummary(**row._mapping) for row in rows]
