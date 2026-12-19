"""The signed-in person, and managing people."""

import uuid

from fastapi import Depends, Response, status
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.api.staff import identity_provider
from app.platform.auth.identity import actor_for, current_person, tenant_session
from app.platform.auth.levels import level_of, require
from app.platform.org import people
from app.platform.org.models import Person, preferences_of
from app.platform.staff.identity_provider import IdentityProvider

router = platform_api_router()
ADMIN = require("admin")
TAGS = ["platform: people"]


@router.get("/me", response_model=sc.MeOut, tags=TAGS)
def me(person: Person = Depends(current_person), s: Session = Depends(tenant_session)):
    return _me_out(s, person)


@router.put("/me/preferences", response_model=sc.MeOut, tags=TAGS)
def put_preferences(
    body: sc.PreferencesIn, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    """Change the signed-in person's own preferences; omitted fields keep their value."""
    people.set_preferences(s, actor=actor_for(person), person=person, **body.model_dump(
        exclude_unset=True
    ))
    return _me_out(s, person)


@router.post("/me/password-reset", status_code=status.HTTP_202_ACCEPTED, tags=TAGS)
def request_password_reset(
    person: Person = Depends(current_person), s: Session = Depends(tenant_session),
    provider: IdentityProvider = Depends(identity_provider),
):
    """Ask the identity provider to email the signed-in person a reset link (202, no body).
    Passwords are never handled here. A provider failure is 502."""
    people.request_password_reset(s, actor=actor_for(person), person=person, provider=provider)
    return Response(status_code=status.HTTP_202_ACCEPTED)


def _me_out(s: Session, person: Person) -> sc.MeOut:
    out = sc.PersonOut.model_validate(person).model_dump()
    return sc.MeOut(
        **out, level=level_of(s, person), organisation_id=person.organisation_id,
        preferences=preferences_of(person),
    )


@router.get("/people", response_model=list[sc.PersonOut], tags=TAGS)
def list_people(
    include_deactivated: bool = False, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    return people.list_people(s, include_deactivated=include_deactivated)


@router.post("/people", response_model=sc.PersonOut, status_code=status.HTTP_201_CREATED,
             tags=TAGS)
def invite_person(
    body: sc.PersonInvite, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    return people.invite_person(
        s, actor=actor_for(person), email=body.email, full_name=body.full_name,
        role_id=body.role_id, branch_id=body.branch_id,
    )


@router.put("/people/{person_id}", response_model=sc.PersonOut, tags=TAGS)
def edit_person(
    person_id: uuid.UUID, body: sc.PersonEdit, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    actor = actor_for(person)
    people.edit_person(
        s, actor=actor, person_id=person_id, email=body.email, full_name=body.full_name
    )
    return people.change_role(
        s, actor=actor, person_id=person_id, role_id=body.role_id, branch_id=body.branch_id
    )


@router.post("/people/{person_id}/deactivate", response_model=sc.PersonOut, tags=TAGS)
def deactivate_person(
    person_id: uuid.UUID, body: sc.DeactivateIn, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return people.deactivate_person(
        s, actor=actor_for(person), person_id=person_id,
        successor_person_id=body.successor_person_id,
    )


@router.put("/people/{person_id}/away", response_model=sc.PersonOut, tags=TAGS)
def set_away(
    person_id: uuid.UUID, body: sc.AwayIn, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return people.set_away(
        s, actor=actor_for(person), person_id=person_id, from_=body.from_, until=body.until,
        stand_in_person_id=body.stand_in_person_id,
    )
