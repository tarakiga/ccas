"""Reading a workspace's workflow, and editing it as a draft (admin)."""

import uuid

from fastapi import Depends, Response, status
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import actor_for, current_person, tenant_session
from app.platform.auth.levels import require
from app.platform.org.models import Person
from app.platform.workflow import drafts, read
from app.platform.workflow.validate import validate

router = platform_api_router()
ADMIN = require("admin")
TAGS = ["platform: workflow"]


def _out(detail: read.VersionDetail) -> sc.WorkflowOut:
    v = detail.version
    return sc.WorkflowOut(
        id=v.id, workspace_id=v.workspace_id, number=v.number, status=v.status,
        published_at=v.published_at,
        stages=[sc.StageOut.model_validate(x) for x in detail.stages],
        steps=[sc.StepOut.model_validate(x) for x in detail.steps],
        fields=[sc.FieldOut.model_validate(x) for x in detail.fields],
    )


@router.get("/workspaces/{workspace_id}/workflow", response_model=sc.WorkflowOut, tags=TAGS)
def published_workflow(
    workspace_id: uuid.UUID, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    return _out(read.published_workflow(s, workspace_id))


@router.get("/workspaces/{workspace_id}/workflow/draft", response_model=sc.WorkflowOut,
            tags=TAGS)
def get_draft(
    workspace_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    return _out(read.draft_workflow(s, workspace_id))


@router.post("/workspaces/{workspace_id}/workflow/draft", response_model=sc.WorkflowOut,
             tags=TAGS)
def start_draft(
    workspace_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    draft = drafts.get_or_create_draft(s, actor=actor_for(person), workspace_id=workspace_id)
    return _out(read.version_detail(s, draft.id))


@router.delete("/workspaces/{workspace_id}/workflow/draft",
               status_code=status.HTTP_204_NO_CONTENT, tags=TAGS)
def discard_draft(
    workspace_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    drafts.discard_draft(s, actor=actor_for(person), workspace_id=workspace_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/workflow/versions/{version_id}/steps", response_model=sc.StepOut,
             status_code=status.HTTP_201_CREATED, tags=TAGS)
def add_step(
    version_id: uuid.UUID, body: sc.StepAdd, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return drafts.add_step(
        s, actor=actor_for(person), version_id=version_id, stage_key=body.stage_key,
        name=body.name, department_id=body.department_id, owner_role_id=body.owner_role_id,
        target_days=body.target_days, after_keys=body.after_keys,
    )


@router.patch("/workflow/steps/{step_id}", response_model=sc.StepOut, tags=TAGS)
def edit_step(
    step_id: uuid.UUID, body: sc.StepEdit, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return drafts.update_step(
        s, actor=actor_for(person), step_id=step_id, **body.model_dump(exclude_unset=True)
    )


@router.delete("/workflow/steps/{step_id}", status_code=status.HTTP_204_NO_CONTENT, tags=TAGS)
def remove_step(
    step_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    drafts.remove_step(s, actor=actor_for(person), step_id=step_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/workflow/steps/{step_id}/move", status_code=status.HTTP_204_NO_CONTENT,
             tags=TAGS)
def move_step(
    step_id: uuid.UUID, body: sc.StepMove, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    drafts.move_step(s, actor=actor_for(person), step_id=step_id, position=body.position)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/workflow/versions/{version_id}/problems", response_model=list[sc.ProblemOut],
            tags=TAGS)
def validate_version(
    version_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    return [sc.ProblemOut(step_key=p.step_key, message=p.message) for p in validate(s, version_id)]


@router.post("/workflow/versions/{version_id}/publish", response_model=sc.WorkflowOut, tags=TAGS)
def publish(
    version_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    version = drafts.publish(s, actor=actor_for(person), version_id=version_id)
    return _out(read.version_detail(s, version.id))
