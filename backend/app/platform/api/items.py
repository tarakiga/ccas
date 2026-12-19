"""Items and the actions on their steps."""

import uuid
from datetime import date

from fastapi import Depends, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.audit.query import item_activity
from app.platform.auth.identity import actor_for, current_person, tenant_session
from app.platform.auth.levels import require
from app.platform.errors import NotFound
from app.platform.items import manage
from app.platform.items.complete import complete_step
from app.platform.items.create import create_item
from app.platform.items.models import ACTIVE_STEP_STATUSES, Item, StepInstance
from app.platform.org.models import Person
from app.platform.views.common import overdue_days, risk_for
from app.platform.views.item_detail import StepContext, item_detail, step_context
from app.platform.views.items_list import item_display_status, list_items
from app.platform.workflow.models import Step

router = platform_api_router()
TAGS = ["platform: items"]
# Completing and skipping need a working level (level 1 and above); auditors only
# read. Managing a step or an item (key date, reassign, reopen, send back, waiting)
# needs level 2 and above, even for a level 1 department head or owner. Who may act
# on which step (owner, role holder, department head, admin) is decided by the services.
WORKER = require("1")
MANAGER = require("2")


def instance_out(
    s: Session, inst: StepInstance, step: Step | None = None, ctx: StepContext | None = None
) -> sc.StepInstanceOut:
    """One step instance. Pass ``ctx`` (from ``step_context``) when reading several
    steps of one item, so shared rows load once."""
    step = step or s.get(Step, inst.step_id)
    if ctx is None:
        ctx = step_context(s, s.get(Item, inst.item_id), [(inst, step)])
    stage = ctx.stages[step.stage_id]
    active = inst.status in ACTIVE_STEP_STATUSES
    rework = ctx.rework.get(step.name) if active else None
    return sc.StepInstanceOut(
        instance_id=inst.id, step_id=step.id, step_key=step.key, step_name=step.name,
        status=inst.status, owner_person_id=inst.owner_person_id, owner_source=inst.owner_source,
        opened_at=inst.opened_at, target_date=inst.target_date, completed_at=inst.completed_at,
        done_on=inst.done_on, completed_by=inst.completed_by,
        on_behalf_reason=inst.on_behalf_reason, backdated=inst.backdated, values=inst.values,
        escalation_level=inst.escalation_level, lock_version=inst.lock_version,
        waiting_party_label=ctx.waiting_labels.get(inst.waiting_party_value_id),
        waiting_expected_on=inst.waiting_expected_on, waiting_since=inst.waiting_since,
        owner_role_id=step.owner_role_id, alternate_role_id=step.alternate_role_id,
        optional=step.optional, automatic=step.automatic, critical=step.critical, kit=step.kit,
        department_id=step.department_id, position=step.position,
        after_keys=list(step.after_keys or []),
        stage_key=stage.key, stage_name=stage.name, stage_position=stage.position,
        fields=[
            sc.StepFieldOut(key=f.key, label=f.label, type=f.type,
                            option_list_id=f.option_list_id, position=f.position,
                            required=f.required)
            for f in ctx.fields.get(step.id, [])
        ],
        owner_name=ctx.owner_names.get(inst.owner_person_id),
        overdue_days=(
            overdue_days(ctx.cal, ctx.workspace, inst.target_date, ctx.today) if active else 0
        ),
        rework_by=rework[0] if rework else None,
        rework_reason=rework[1] if rework else None,
    )


def instances_out(s: Session, instances: list[StepInstance]) -> list[sc.StepInstanceOut]:
    """Several step instances of one item (the steps a completion opened), with one
    shared ``step_context``."""
    if not instances:
        return []
    steps = {
        st.id: st for st in s.scalars(
            select(Step).where(Step.id.in_({inst.step_id for inst in instances}))
        )
    }
    pairs = [(inst, steps[inst.step_id]) for inst in instances]
    ctx = step_context(s, s.get(Item, instances[0].item_id), pairs)
    return [instance_out(s, inst, step, ctx) for inst, step in pairs]


def _change_limit(on_time: dict | None) -> int | None:
    limit = (on_time or {}).get("max_key_date_changes")
    return int(limit) if limit is not None else None


def item_out(s: Session, item_id: uuid.UUID, today: date | None = None) -> sc.ItemOut:
    detail = item_detail(s, item_id)
    item = detail.item
    ctx = step_context(s, item, detail.steps, today=today)
    steps = [instance_out(s, inst, step, ctx) for inst, step in detail.steps]
    active = [st for st in steps if st.status in ACTIVE_STEP_STATUSES]
    return sc.ItemOut(
        id=item.id, workspace_id=item.workspace_id, version_id=item.version_id,
        reference=item.reference, branch_id=item.branch_id, values=item.values,
        key_date=item.key_date, key_date_changes=item.key_date_changes, deadline=item.deadline,
        status=item.status, created_at=item.created_at, created_by=item.created_by,
        steps=steps,
        display_status=item_display_status(s, item.id, today=today),
        risk=risk_for(max((st.escalation_level for st in active), default=0)),
        days_late=max((st.overdue_days for st in active), default=0),
        key_date_change_limit=_change_limit(ctx.workspace.on_time),
    )


@router.get("/workspaces/{workspace_id}/items", response_model=sc.ItemPage, tags=TAGS)
def get_items(
    workspace_id: uuid.UUID,
    branch_id: uuid.UUID | None = None,
    status_: str | None = Query(None, alias="status"),
    department_id: uuid.UUID | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 25,
    sort: str = "risk",
    due: str | None = None,
    person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    """``due``: ``soon`` or ``overdue``. ``q`` matches the reference, text values and
    the names and owners of open steps, ignoring case."""
    # list_items gives 404 for a workspace of another organisation and works out
    # today in the organisation's time zone.
    result = list_items(
        s, workspace_id=workspace_id, branch_id=branch_id, status=status_,
        department_id=department_id, q=q, page=page, page_size=page_size, sort=sort, due=due,
    )
    return sc.ItemPage(
        items=[sc.ItemRowOut.model_validate(row) for row in result.items],
        total=result.total, page=result.page, page_size=result.page_size,
    )


@router.post("/workspaces/{workspace_id}/items", response_model=sc.ItemOut,
             status_code=status.HTTP_201_CREATED, tags=TAGS)
def post_item(
    workspace_id: uuid.UUID, body: sc.ItemCreate, person: Person = Depends(require("2")),
    s: Session = Depends(tenant_session),
):
    item = create_item(
        s, actor=actor_for(person), workspace_id=workspace_id, branch_id=body.branch_id,
        values=body.values,
    )
    return item_out(s, item.id)


@router.get("/items/{item_id}", response_model=sc.ItemOut, tags=TAGS)
def get_item(
    item_id: uuid.UUID, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    return item_out(s, item_id)


@router.put("/items/{item_id}", response_model=sc.ItemOut, tags=TAGS)
def edit_item(
    item_id: uuid.UUID, body: sc.ItemEdit, person: Person = Depends(require("2")),
    s: Session = Depends(tenant_session),
):
    """Change the item's own values (not step fields, the key date or the branch)."""
    manage.edit_item(s, actor=actor_for(person), item_id=item_id, values=body.values)
    return item_out(s, item_id)


@router.get("/items/{item_id}/activity", response_model=list[sc.AuditEntryOut], tags=TAGS)
def get_item_activity(
    item_id: uuid.UUID, limit: int = 50, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    """Audit entries for the item and its steps, newest first. Open to every level."""
    item = s.get(Item, item_id)  # row-level security: another organisation's item is 404
    if item is None:
        raise NotFound("item not found")
    return [sc.AuditEntryOut.model_validate(e) for e in item_activity(s, item.id, limit=limit)]


@router.put("/items/{item_id}/key-date", response_model=sc.ItemOut, tags=TAGS)
def change_key_date(
    item_id: uuid.UUID, body: sc.KeyDateIn, person: Person = Depends(MANAGER),
    s: Session = Depends(tenant_session),
):
    manage.change_key_date(
        s, actor_person=person, item_id=item_id, new_date=body.new_date, reason=body.reason
    )
    return item_out(s, item_id)


@router.post("/items/{item_id}/cancel", response_model=sc.ItemOut, tags=TAGS)
def cancel_item(
    item_id: uuid.UUID, body: sc.ReasonIn, person: Person = Depends(require("admin")),
    s: Session = Depends(tenant_session),
):
    manage.cancel_item(
        s, actor=actor_for(person), actor_person=person, item_id=item_id, reason=body.reason
    )
    return item_out(s, item_id)


# --- step actions -----------------------------------------------------------------------------


@router.post("/steps/{instance_id}/complete", response_model=sc.OpenedOut, tags=TAGS)
def complete(
    instance_id: uuid.UUID, body: sc.CompleteIn, person: Person = Depends(WORKER),
    s: Session = Depends(tenant_session),
):
    opened = complete_step(
        s, actor_person=person, instance_id=instance_id, lock_version=body.lock_version,
        values=body.values, done_on=body.done_on, on_behalf_reason=body.on_behalf_reason,
        delay_reason_value_id=body.delay_reason_value_id, note=body.note,
    )
    return sc.OpenedOut(opened=instances_out(s, opened))


@router.post("/steps/{instance_id}/skip", response_model=sc.OpenedOut, tags=TAGS)
def skip(
    instance_id: uuid.UUID, body: sc.SkipIn, person: Person = Depends(WORKER),
    s: Session = Depends(tenant_session),
):
    reason = manage.check_reason(body.reason)
    opened = complete_step(
        s, actor_person=person, instance_id=instance_id, lock_version=body.lock_version,
        values={}, on_behalf_reason=body.on_behalf_reason, skip=True, note=reason,
    )
    return sc.OpenedOut(opened=instances_out(s, opened))


@router.post("/steps/{instance_id}/reassign", response_model=sc.StepInstanceOut, tags=TAGS)
def reassign(
    instance_id: uuid.UUID, body: sc.ReassignIn, person: Person = Depends(MANAGER),
    s: Session = Depends(tenant_session),
):
    inst = manage.reassign_step(
        s, actor_person=person, instance_id=instance_id, to_person_id=body.to_person_id,
        reason=body.reason,
    )
    return instance_out(s, inst)


@router.post("/steps/{instance_id}/reopen", response_model=sc.StepInstanceOut, tags=TAGS)
def reopen(
    instance_id: uuid.UUID, body: sc.ReasonIn, person: Person = Depends(MANAGER),
    s: Session = Depends(tenant_session),
):
    inst = manage.reopen_step(s, actor_person=person, instance_id=instance_id, reason=body.reason)
    return instance_out(s, inst)


@router.post("/steps/{instance_id}/send-back", response_model=sc.StepInstanceOut, tags=TAGS)
def send_back(
    instance_id: uuid.UUID, body: sc.SendBackIn, person: Person = Depends(MANAGER),
    s: Session = Depends(tenant_session),
):
    inst = manage.send_back(
        s, actor_person=person, instance_id=instance_id, to_step_key=body.to_step_key,
        reason=body.reason,
    )
    return instance_out(s, inst)


@router.post("/steps/{instance_id}/waiting", response_model=sc.StepInstanceOut, tags=TAGS)
def waiting(
    instance_id: uuid.UUID, body: sc.WaitingIn, person: Person = Depends(MANAGER),
    s: Session = Depends(tenant_session),
):
    inst = manage.set_waiting(
        s, actor_person=person, instance_id=instance_id, waiting=body.waiting, note=body.note,
        party_value_id=body.party_value_id, expected_on=body.expected_on,
    )
    return instance_out(s, inst)
