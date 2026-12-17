"""Listing and creating workspaces."""

from fastapi import Depends, status
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import actor_for, current_person, tenant_session
from app.platform.auth.levels import require
from app.platform.org.models import Person
from app.platform.workspaces import service

router = platform_api_router()
TAGS = ["platform: workspaces"]


@router.get("/workspaces", response_model=list[sc.WorkspaceOut], tags=TAGS)
def list_workspaces(
    include_archived: bool = False, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    return service.list_workspaces(s, include_archived=include_archived)


@router.post("/workspaces", response_model=sc.WorkspaceOut, status_code=status.HTTP_201_CREATED,
             tags=TAGS)
def create_workspace(
    body: sc.WorkspaceIn, person: Person = Depends(require("admin")),
    s: Session = Depends(tenant_session),
):
    return service.create_workspace(
        s, actor=actor_for(person), name=body.name, template_code=body.template_code,
        branch_ids=body.branch_ids,
    )
