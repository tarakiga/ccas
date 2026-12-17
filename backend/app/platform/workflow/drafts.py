"""Editing a workflow as a draft, and publishing it.

A workspace has at most one draft. Published versions are never edited; items
already created keep pointing at the version they were created on.
"""

import re
import uuid
from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, record
from app.platform.errors import Forbidden, NotFound, ValidationFailed
from app.platform.org.models import Department, Role
from app.platform.workflow.models import FieldDefinition, Stage, Step, WorkflowVersion
from app.platform.workflow.validate import validate
from app.platform.workspaces.models import Workspace

AREA = "Workflow"
ENTITY = "Workflow"

# Editable step attributes and their labels in the audit trail.
LABELS = {
    "name": "Name",
    "department_id": "Department",
    "owner_role_id": "Owner role",
    "alternate_role_id": "Alternate role",
    "target_days": "Target days",
    "after_keys": "Can start after",
    "critical": "Critical",
    "optional": "Optional",
    "stage_id": "Stage",
}


def _workspace(s: Session, workspace_id: uuid.UUID, *, lock: bool = False) -> Workspace:
    query = select(Workspace).where(Workspace.id == workspace_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    ws = s.scalars(query).one_or_none()
    if ws is None:
        raise NotFound("workspace not found")
    return ws


def _record(s: Session, actor: Actor, ws: Workspace, action: str, changes=()) -> None:
    record(
        s, actor=actor, area=AREA, entity=ENTITY, entity_id=ws.id, entity_label=ws.name,
        action=action, changes=list(changes), workspace_id=ws.id,
    )


def _find_draft(s: Session, workspace_id: uuid.UUID) -> WorkflowVersion | None:
    return s.scalars(
        select(WorkflowVersion).where(
            WorkflowVersion.workspace_id == workspace_id, WorkflowVersion.status == "draft"
        )
    ).first()


def _draft_version(s: Session, version_id: uuid.UUID) -> WorkflowVersion:
    version = s.get(WorkflowVersion, version_id)
    if version is None:
        raise NotFound("workflow version not found")
    if version.status != "draft":
        raise Forbidden("Only a draft can be edited")
    return version


def _draft_step(s: Session, step_id: uuid.UUID) -> tuple[Step, WorkflowVersion]:
    step = s.get(Step, step_id)
    if step is None:
        raise NotFound("step not found")
    return step, _draft_version(s, step.version_id)


def get_or_create_draft(s: Session, *, actor: Actor, workspace_id: uuid.UUID) -> WorkflowVersion:
    ws = _workspace(s, workspace_id, lock=True)
    existing = _find_draft(s, ws.id)
    if existing is not None:
        return existing
    published = s.scalars(
        select(WorkflowVersion)
        .where(WorkflowVersion.workspace_id == ws.id, WorkflowVersion.status == "published")
        .order_by(WorkflowVersion.number.desc())
        .limit(1)
    ).first()
    if published is None:
        raise ValidationFailed({"workspace_id": "Workspace has no published workflow"})

    draft = WorkflowVersion(
        organisation_id=ws.organisation_id, workspace_id=ws.id, number=published.number + 1,
        status="draft",
    )
    s.add(draft)
    s.flush()

    stage_map: dict[uuid.UUID, uuid.UUID] = {}
    for stage in s.scalars(select(Stage).where(Stage.version_id == published.id)):
        copy = Stage(
            organisation_id=ws.organisation_id, version_id=draft.id, key=stage.key,
            name=stage.name, position=stage.position,
        )
        s.add(copy)
        s.flush()
        stage_map[stage.id] = copy.id

    step_map: dict[uuid.UUID, uuid.UUID] = {}
    for step in s.scalars(select(Step).where(Step.version_id == published.id)):
        copy = Step(
            organisation_id=ws.organisation_id, version_id=draft.id, key=step.key,
            stage_id=stage_map[step.stage_id], name=step.name, department_id=step.department_id,
            owner_role_id=step.owner_role_id, alternate_role_id=step.alternate_role_id,
            target_days=step.target_days, after_keys=list(step.after_keys),
            critical=step.critical, automatic=step.automatic, optional=step.optional,
            kit=step.kit, position=step.position,
        )
        s.add(copy)
        s.flush()
        step_map[step.id] = copy.id

    for fd in s.scalars(select(FieldDefinition).where(FieldDefinition.version_id == published.id)):
        s.add(FieldDefinition(
            organisation_id=ws.organisation_id, workspace_id=ws.id, version_id=draft.id,
            key=fd.key, label=fd.label, type=fd.type, required=fd.required, group=fd.group,
            on_create=fd.on_create, option_list_id=fd.option_list_id, key_date=fd.key_date,
            position=fd.position,
            step_id=step_map[fd.step_id] if fd.step_id is not None else None,
        ))
    s.flush()
    _record(s, actor, ws, "Draft started", [("Version", None, draft.number)])
    return draft


def _name_of(s: Session, model, value):
    if value is None:
        return None
    row = s.get(model, value)
    return row.name if row is not None else str(value)


def _display(s: Session, attr: str, value):
    if attr == "department_id":
        return _name_of(s, Department, value)
    if attr in ("owner_role_id", "alternate_role_id"):
        return _name_of(s, Role, value)
    if attr == "stage_id":
        return _name_of(s, Stage, value)
    if attr == "after_keys":
        return ", ".join(value) if value else None
    return value


def update_step(s: Session, *, actor: Actor, step_id: uuid.UUID, **changes) -> Step:
    step, version = _draft_step(s, step_id)
    ws = _workspace(s, version.workspace_id)

    if "stage_key" in changes:
        stage = s.scalars(
            select(Stage).where(Stage.version_id == version.id, Stage.key == changes.pop("stage_key"))
        ).first()
        if stage is None:
            raise ValidationFailed({"stage_key": "Unknown stage"})
        changes["stage_id"] = stage.id
    unknown = sorted(set(changes) - set(LABELS))
    if unknown:
        raise ValidationFailed({k: "This cannot be changed" for k in unknown})

    errors: dict[str, str] = {}
    for attr, model in (
        ("department_id", Department), ("owner_role_id", Role), ("alternate_role_id", Role),
    ):
        value = changes.get(attr)
        if value is not None and s.get(model, value) is None:
            errors[attr] = "Not found"
    if "stage_id" in changes:
        stage = s.get(Stage, changes["stage_id"])
        if stage is None or stage.version_id != version.id:
            errors["stage_id"] = "Not a stage of this workflow"
    if "name" in changes and not str(changes["name"]).strip():
        errors["name"] = "Name is required"
    if "target_days" in changes and not isinstance(changes["target_days"], int):
        errors["target_days"] = "Must be a whole number"
    if errors:
        raise ValidationFailed(errors)

    audit: list[tuple[str, object, object]] = []
    for attr, new in changes.items():
        if attr == "after_keys":
            new = list(new or [])
        old = getattr(step, attr)
        if old == new:
            continue
        audit.append((LABELS[attr], _display(s, attr, old), _display(s, attr, new)))
        setattr(step, attr, new)
    s.flush()
    if audit:
        _record(s, actor, ws, "Step changed", audit)
    return step


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "step"


def _renumber(s: Session, version_id: uuid.UUID, ordered: list[Step]) -> None:
    for position, st in enumerate(ordered):
        st.position = position
    s.flush()


def _ordered(s: Session, version_id: uuid.UUID) -> list[Step]:
    return list(s.scalars(
        select(Step).where(Step.version_id == version_id).order_by(Step.position, Step.key)
    ))


def add_step(
    s: Session, *, actor: Actor, version_id: uuid.UUID, stage_key: str, name: str,
    department_id: uuid.UUID, owner_role_id: uuid.UUID, target_days: int,
    after_keys: list[str] | None = None,
) -> Step:
    version = _draft_version(s, version_id)
    ws = _workspace(s, version.workspace_id)
    stage = s.scalars(
        select(Stage).where(Stage.version_id == version.id, Stage.key == stage_key)
    ).first()
    if stage is None:
        raise ValidationFailed({"stage_key": "Unknown stage"})
    if not name.strip():
        raise ValidationFailed({"name": "Name is required"})
    if s.get(Department, department_id) is None:
        raise ValidationFailed({"department_id": "Not found"})
    if s.get(Role, owner_role_id) is None:
        raise ValidationFailed({"owner_role_id": "Not found"})

    steps = _ordered(s, version.id)
    taken = {st.key for st in steps}
    base = _slug(name)
    key, n = base, 2
    while key in taken:
        key, n = f"{base}_{n}", n + 1

    # Place the new step after the last step of its stage (or at the end).
    in_stage = [i for i, st in enumerate(steps) if st.stage_id == stage.id]
    index = in_stage[-1] + 1 if in_stage else len(steps)
    step = Step(
        organisation_id=ws.organisation_id, version_id=version.id, key=key, stage_id=stage.id,
        name=name.strip(), department_id=department_id, owner_role_id=owner_role_id,
        alternate_role_id=None, target_days=target_days, after_keys=list(after_keys or []),
        critical=False, automatic=False, optional=False, kit=None, position=index,
    )
    s.add(step)
    s.flush()
    steps.insert(index, step)
    _renumber(s, version.id, steps)
    _record(s, actor, ws, "Step added", [("Step", None, step.name)])
    return step


def remove_step(s: Session, *, actor: Actor, step_id: uuid.UUID) -> None:
    step, version = _draft_step(s, step_id)
    ws = _workspace(s, version.workspace_id)
    name, key = step.name, step.key
    s.execute(delete(FieldDefinition).where(FieldDefinition.step_id == step.id))
    s.delete(step)
    s.flush()
    remaining = _ordered(s, version.id)
    for other in remaining:
        if key in other.after_keys:
            other.after_keys = [k for k in other.after_keys if k != key]
    _renumber(s, version.id, remaining)
    _record(s, actor, ws, "Step removed", [("Step", name, None)])


def move_step(s: Session, *, actor: Actor, step_id: uuid.UUID, position: int) -> None:
    step, version = _draft_step(s, step_id)
    ws = _workspace(s, version.workspace_id)
    steps = _ordered(s, version.id)
    before = steps.index(next(st for st in steps if st.id == step.id))
    steps.remove(next(st for st in steps if st.id == step.id))
    after = max(0, min(int(position), len(steps)))
    steps.insert(after, step)
    _renumber(s, version.id, steps)
    if before != after:
        _record(s, actor, ws, "Step moved", [(step.name, before + 1, after + 1)])


def publish(s: Session, *, actor: Actor, version_id: uuid.UUID) -> WorkflowVersion:
    version = _draft_version(s, version_id)
    ws = _workspace(s, version.workspace_id, lock=True)
    problems = validate(s, version.id)
    if problems:
        raise ValidationFailed({"workflow": "; ".join(p.message for p in problems)})
    previous = s.scalars(
        select(WorkflowVersion).where(
            WorkflowVersion.workspace_id == ws.id, WorkflowVersion.status == "published"
        )
    ).all()
    for old in previous:
        old.status = "retired"
    version.status = "published"
    version.published_at = datetime.now(timezone.utc)
    version.published_by = actor.person_id
    s.flush()
    _record(
        s, actor, ws, "Published",
        [("Version", previous[0].number if previous else None, version.number)],
    )
    return version


def discard_draft(s: Session, *, actor: Actor, workspace_id: uuid.UUID) -> None:
    ws = _workspace(s, workspace_id, lock=True)
    draft = _find_draft(s, ws.id)
    if draft is None:
        raise NotFound("no draft to discard")
    number = draft.number
    s.execute(delete(FieldDefinition).where(FieldDefinition.version_id == draft.id))
    s.execute(delete(Step).where(Step.version_id == draft.id))
    s.execute(delete(Stage).where(Stage.version_id == draft.id))
    s.delete(draft)
    s.flush()
    _record(s, actor, ws, "Draft discarded", [("Version", number, None)])
