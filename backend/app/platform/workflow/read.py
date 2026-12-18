"""Reading a workflow version (stages and steps) for display and editing."""

import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.errors import NotFound
from app.platform.workflow.models import FieldDefinition, Stage, Step, WorkflowVersion
from app.platform.workspaces.models import Workspace


@dataclass
class VersionDetail:
    version: WorkflowVersion
    stages: list[Stage]
    steps: list[Step]
    # Every field of the version: item fields (step_id None) first, then step fields.
    fields: list[FieldDefinition]


def _workspace(s: Session, workspace_id: uuid.UUID) -> Workspace:
    ws = s.get(Workspace, workspace_id)
    if ws is None:
        raise NotFound("workspace not found")
    return ws


def version_detail(s: Session, version_id: uuid.UUID) -> VersionDetail:
    version = s.get(WorkflowVersion, version_id)
    if version is None:
        raise NotFound("workflow version not found")
    stages = list(s.scalars(
        select(Stage).where(Stage.version_id == version.id).order_by(Stage.position)
    ))
    steps = list(s.scalars(
        select(Step).where(Step.version_id == version.id).order_by(Step.position, Step.key)
    ))
    fields = list(s.scalars(
        select(FieldDefinition)
        .where(FieldDefinition.version_id == version.id)
        .order_by(
            FieldDefinition.step_id.is_not(None), FieldDefinition.step_id,
            FieldDefinition.position, FieldDefinition.key,
        )
    ))
    return VersionDetail(version=version, stages=stages, steps=steps, fields=fields)


def _latest(s: Session, workspace_id: uuid.UUID, status: str) -> VersionDetail:
    ws = _workspace(s, workspace_id)
    version = s.scalars(
        select(WorkflowVersion)
        .where(WorkflowVersion.workspace_id == ws.id, WorkflowVersion.status == status)
        .order_by(WorkflowVersion.number.desc())
        .limit(1)
    ).first()
    if version is None:
        raise NotFound(f"no {status} workflow")
    return version_detail(s, version.id)


def published_workflow(s: Session, workspace_id: uuid.UUID) -> VersionDetail:
    return _latest(s, workspace_id, "published")


def draft_workflow(s: Session, workspace_id: uuid.UUID) -> VersionDetail:
    return _latest(s, workspace_id, "draft")
