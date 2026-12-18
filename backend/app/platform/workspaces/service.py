"""Workspace services. Every mutation records an audit entry."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, _current_organisation, record
from app.platform.errors import ValidationFailed
from app.platform.org.models import Branch, Department, OptionList, OptionValue, Role
from app.platform.templates import registry
from app.platform.templates.schema import FieldDef, TemplateDef
from app.platform.workflow.models import FieldDefinition, Stage, Step, WorkflowVersion
from app.platform.workspaces.models import Workspace

AREA = "Workspaces"


def _check_branches(s: Session, branch_ids: list[uuid.UUID]) -> list[str]:
    if not branch_ids:
        raise ValidationFailed({"branch_ids": "Choose at least one branch"})
    unique = list(dict.fromkeys(branch_ids))
    found = set(s.scalars(
        select(Branch.id).where(Branch.id.in_(unique), Branch.archived_at.is_(None))
    ))
    if len(found) != len(unique):
        raise ValidationFailed({"branch_ids": "Unknown or archived branch"})
    return [str(b) for b in unique]


def _by_name(s: Session, model, name: str, *extra):
    return s.scalars(
        select(model).where(func.lower(model.name) == name.lower(), *extra).limit(1)
    ).first()


def _option_lists(s: Session, tpl: TemplateDef, org_id: uuid.UUID) -> dict[str, OptionList]:
    result: dict[str, OptionList] = {}
    for odef in tpl.option_lists:
        # A keyed list is shared by every template that names the key.
        existing = None
        if odef.key:
            existing = s.scalars(
                select(OptionList).where(OptionList.key == odef.key).limit(1)
            ).first()
        if existing is None:
            # A list of the same name made before keys existed is reused as it is.
            existing = _by_name(s, OptionList, odef.name)
        if existing is None:
            existing = OptionList(
                organisation_id=org_id, name=odef.name, system=True, template_code=tpl.code,
                key=odef.key,
            )
            s.add(existing)
            s.flush()
            for position, vdef in enumerate(odef.values):
                s.add(OptionValue(
                    organisation_id=org_id, list_id=existing.id, label=vdef.label,
                    colour=vdef.colour, position=position,
                ))
        result[odef.name.lower()] = existing
    return result


def _structure(s: Session, tpl: TemplateDef, org_id: uuid.UUID):
    depts: dict[str, Department] = {}
    roles: dict[tuple[str, str], Role] = {}
    for ddef in tpl.departments:
        dept = _by_name(s, Department, ddef.name)
        if dept is None:
            dept = Department(organisation_id=org_id, name=ddef.name)
            s.add(dept)
            s.flush()
        depts[ddef.key] = dept
        for rdef in ddef.roles:
            role = _by_name(s, Role, rdef.name, Role.department_id == dept.id)
            if role is None:
                role = Role(
                    organisation_id=org_id, department_id=dept.id, name=rdef.name, level=rdef.level
                )
                s.add(role)
                s.flush()
            roles[(ddef.key, rdef.name)] = role
    return depts, roles


def create_workspace(
    s: Session, *, actor: Actor, name: str, template_code: str, branch_ids: list[uuid.UUID]
) -> Workspace:
    try:
        tpl = registry.get(template_code)
    except KeyError:
        raise ValidationFailed({"template_code": "Unknown template"}) from None
    branch_strs = _check_branches(s, branch_ids)
    org_id = _current_organisation(s)

    ws = Workspace(
        organisation_id=org_id, name=name, template_code=tpl.code, template_version=tpl.version,
        item_label=tpl.item_label, item_one=tpl.item_one, reference_prefix=tpl.reference_prefix,
        next_number=1, branch_ids=branch_strs, modules=list(tpl.modules),
        on_time=tpl.on_time.model_dump(mode="json"),
        deadline=tpl.deadline.model_dump(mode="json") if tpl.deadline else None,
        ladder=None,
    )
    s.add(ws)
    s.flush()

    version = WorkflowVersion(
        organisation_id=org_id, workspace_id=ws.id, number=1, status="published",
        published_at=datetime.now(timezone.utc), published_by=actor.person_id,
    )
    s.add(version)
    s.flush()

    lists = _option_lists(s, tpl, org_id)
    depts, roles = _structure(s, tpl, org_id)

    def add_field(fdef: FieldDef, position: int, step_id: uuid.UUID | None) -> None:
        olist = lists.get(fdef.option_list.lower()) if fdef.option_list else None
        s.add(FieldDefinition(
            organisation_id=org_id, workspace_id=ws.id, version_id=version.id, key=fdef.key,
            label=fdef.label, type=fdef.type, required=fdef.required, group=fdef.group,
            on_create=fdef.on_create, option_list_id=olist.id if olist else None,
            key_date=fdef.key_date, position=position, step_id=step_id,
        ))

    for position, fdef in enumerate(tpl.fields):
        add_field(fdef, position, None)

    stages: dict[str, Stage] = {}
    for position, sdef in enumerate(tpl.stages):
        stage = Stage(
            organisation_id=org_id, version_id=version.id, key=sdef.key, name=sdef.name,
            position=position,
        )
        s.add(stage)
        stages[sdef.key] = stage
    s.flush()

    previous_key: str | None = None
    for position, step_def in enumerate(tpl.steps):
        if step_def.after is None:
            after = [previous_key] if previous_key else []
        else:
            after = list(step_def.after)
        alternate = (
            roles[(step_def.department, step_def.alternate_role)]
            if step_def.alternate_role else None
        )
        step = Step(
            organisation_id=org_id, version_id=version.id, key=step_def.key,
            stage_id=stages[step_def.stage].id, name=step_def.name,
            department_id=depts[step_def.department].id,
            owner_role_id=roles[(step_def.department, step_def.owner_role)].id,
            alternate_role_id=alternate.id if alternate else None,
            target_days=step_def.target_days, after_keys=after, critical=step_def.critical,
            automatic=step_def.automatic, optional=step_def.optional, kit=step_def.kit,
            position=position,
        )
        s.add(step)
        s.flush()
        for fpos, fdef in enumerate(step_def.completion_fields):
            add_field(fdef, fpos, step.id)
        previous_key = step_def.key
    s.flush()

    record(
        s, actor=actor, area=AREA, entity="Workspace", entity_id=ws.id, entity_label=ws.name,
        action="Workspace created", workspace_id=ws.id,
        changes=[("Template", None, f"{tpl.code} v{tpl.version}")],
    )
    return ws


def list_workspaces(s: Session, *, include_archived: bool = False) -> list[Workspace]:
    query = select(Workspace).order_by(Workspace.name)
    if not include_archived:
        query = query.where(Workspace.archived_at.is_(None))
    return list(s.scalars(query))
