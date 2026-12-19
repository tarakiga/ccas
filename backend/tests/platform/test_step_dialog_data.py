"""What the step dialogs need from the API: whether each completion field is
required, and the reason given when an optional step is skipped.

The API tests go through the real app with committed data (see test_api.py).
"""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.audit.models import AuditEntry
from app.platform.tenancy.rls import set_tenant
from app.platform.workflow.models import FieldDefinition, Step, WorkflowVersion
from tests.platform.test_api import (  # noqa: F401
    _item_body,
    call,
    client,
    seed,
    token_for,
)


def _first_step(s: Session, org) -> Step:
    return s.scalar(
        select(Step)
        .join(WorkflowVersion, WorkflowVersion.id == Step.version_id)
        .where(
            WorkflowVersion.workspace_id == org.ws.id,
            WorkflowVersion.status == "published",
            Step.key == "submitted",
        )
    )


def _new_item(client, org, token) -> dict:
    r = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=token,
             json=_item_body(org))
    assert r.status_code == 201, r.text
    return r.json()


def _step(item: dict, key: str) -> dict:
    return next(st for st in item["steps"] if st["step_key"] == key)


def test_step_fields_say_whether_they_are_required(client, seed, app_engine):
    org = seed()
    with Session(app_engine, expire_on_commit=False) as s:
        set_tenant(s, org.org.id)
        step = _first_step(s, org)
        for position, (key, required) in enumerate((("weight", True), ("remarks", False))):
            s.add(FieldDefinition(
                organisation_id=org.org.id, workspace_id=org.ws.id, version_id=step.version_id,
                key=key, label=key.title(), type="text", required=required, position=position,
                step_id=step.id,
            ))
        s.commit()
    admin = token_for(client, org.admin)
    item = _new_item(client, org, admin)
    fields = _step(item, "submitted")["fields"]
    assert [(f["key"], f["required"]) for f in fields] == [("weight", True), ("remarks", False)]


def test_skip_needs_a_reason_and_records_it(client, seed, app_engine):
    org = seed()
    with Session(app_engine, expire_on_commit=False) as s:
        set_tenant(s, org.org.id)
        _first_step(s, org).optional = True
        s.commit()
    admin = token_for(client, org.admin)
    item = _new_item(client, org, admin)
    step = _step(item, "submitted")
    path = f"/steps/{step['instance_id']}/skip"
    body = {"lock_version": step["lock_version"], "on_behalf_reason": "Owner is away"}

    r = call(client, "POST", path, sub=org.sub, token=admin, json=body)
    assert r.status_code == 422
    assert r.json() == {"errors": {"reason": "Give a reason"}}
    r = call(client, "POST", path, sub=org.sub, token=admin, json={**body, "reason": "   "})
    assert r.status_code == 422 and "reason" in r.json()["errors"]
    r = call(client, "POST", path, sub=org.sub, token=admin, json={**body, "reason": "x" * 1001})
    assert r.status_code == 422 and "reason" in r.json()["errors"]

    r = call(client, "POST", path, sub=org.sub, token=admin,
             json={**body, "reason": "Not selected for a random check"})
    assert r.status_code == 200, r.text

    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        entry = s.scalars(select(AuditEntry).where(
            AuditEntry.entity_id == uuid.UUID(item["id"]), AuditEntry.action == "Step skipped",
        )).one()
        assert entry.reason == "Not selected for a random check"
