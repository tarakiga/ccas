"""Read shapes for the work screens: my work, unowned steps, item rows, alerts and the
profile preferences (with the notifier honouring ``email_alerts``).

The view tests reuse the fixtures of test_views.py (a Monday to Friday organisation in
UTC, three items, Omar owning the Ops steps and Ada the admin owning Invoice). The API
tests go through the real app with committed data (see test_api.py).
"""

import uuid
from datetime import date

import pytest
from sqlalchemy import event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.platform.api.items import item_out
from app.platform.audit.models import AuditEntry
from app.platform.errors import Forbidden, ValidationFailed
from app.platform.escalation.alerts import alert_rows
from app.platform.escalation.evaluate import evaluate
from app.platform.escalation.models import Alert
from app.platform.escalation.notify import FakeNotifier
from app.platform.items.manage import reopen_step
from app.platform.items.models import StepInstance
from app.platform.org.models import Department, OptionList, OptionValue, Person, Role
from app.platform.tenancy.rls import set_tenant
from app.platform.views.insights import insights
from app.platform.views.items_list import item_display_status, list_items
from app.platform.views.metrics import metrics
from app.platform.views.my_work import unowned_work, work_list
from app.platform.workflow import drafts
from app.platform.workflow.models import FieldDefinition, Stage, Step
from tests.platform.helpers import ACTOR, make_branch, make_person
from tests.platform.test_api import (  # noqa: F401
    _add_person,
    _item_body,
    call,
    client,
    seed,
    token_for,
)
from tests.platform.test_views import (  # noqa: F401
    MON,
    TODAY,
    TUE,
    at,
    branch,
    inst,
    items,
    omar,
    org,
    set_inst,
    ws,
)

NEXT_MON = date(2027, 1, 11)  # one working day after TODAY (a Friday)


def _ada(db) -> Person:
    return db.scalar(select(Person).where(Person.full_name == "Ada"))


def _dept(db, name) -> Department:
    return db.scalar(select(Department).where(Department.name == name))


def _supplier(db, org) -> OptionValue:
    lst = OptionList(organisation_id=org.id, name="Waiting on", key="waiting_on")
    db.add(lst)
    db.flush()
    value = OptionValue(organisation_id=org.id, list_id=lst.id, label="Supplier", position=0)
    db.add(value)
    db.flush()
    return value


# --- my work ----------------------------------------------------------------------------------


def test_my_work_rows_carry_owner_and_department(db, org, ws, omar, items):
    i1, i2, i3 = items
    supplier = _supplier(db, org)
    set_inst(db, i1, "ops_a", target_date=MON)
    set_inst(db, i2, "ops_a", status="waiting_external", waiting_party_value_id=supplier.id,
             waiting_expected_on=NEXT_MON)
    # Pack on I3 is done, then reopened by the admin: it comes back as rework.
    set_inst(db, i3, "ops_a", status="done", done_on=TUE)
    reopen_step(db, actor_person=_ada(db), instance_id=inst(db, i3, "ops_a").id,
                reason="Wrong weight", now=at(TODAY))

    rows = work_list(db, viewer=omar, workspace_id=ws.id, today=TODAY)

    by_key = {(r.item_reference, r.step_name): r for r in rows}
    first = rows[0]
    assert (first.item_reference, first.step_name, first.overdue_days) == (i1.reference, "Pack", 4)
    assert first.item_id == i1.id and first.item_values == i1.values
    assert first.branch_id == i1.branch_id
    assert first.step_id == inst(db, i1, "ops_a").step_id
    ops = _dept(db, "Ops")
    assert (first.department_id, first.department_name) == (ops.id, "Ops")
    assert (first.owner_person_id, first.owner_name) == (omar.id, "Omar")
    assert first.owner_source == "role_at_branch"
    assert first.status == "open" and first.waiting is False
    assert first.waiting_party_label is None and first.waiting_expected_on is None

    waiting = by_key[(i2.reference, "Pack")]
    assert waiting.status == "waiting" and waiting.waiting is True
    assert waiting.waiting_party_label == "Supplier"
    assert waiting.waiting_expected_on == NEXT_MON

    assert by_key[(i3.reference, "Pack")].status == "rework"
    assert by_key[(i1.reference, "Ship")].status == "open"
    # Only Omar's steps: never Ada's Invoice.
    assert {r.step_name for r in rows} == {"Pack", "Ship"}


def test_my_work_department_scope(db, org, branch, ws, omar, items):
    pia = make_person(db, org, "Operator", "Pia", branch=branch)
    assert work_list(db, viewer=pia, workspace_id=ws.id, today=TODAY) == []

    rows = work_list(db, viewer=pia, workspace_id=ws.id, today=TODAY, scope="department")
    assert {r.step_name for r in rows} == {"Pack", "Ship"}
    assert len(rows) == 6 and {r.owner_name for r in rows} == {"Omar"}

    # The admin's own department (Office) holds Invoice only.
    office = work_list(db, viewer=_ada(db), workspace_id=ws.id, today=TODAY, scope="department")
    assert {r.step_name for r in office} == {"Invoice"} and len(office) == 3

    # A branch filter narrows any scope.
    other = make_branch(db, org, "Other")
    assert work_list(db, viewer=pia, workspace_id=ws.id, today=TODAY, scope="department",
                     branch_id=other.id) == []
    with pytest.raises(ValidationFailed) as e:
        work_list(db, viewer=pia, workspace_id=ws.id, today=TODAY, scope="everyone")
    assert "scope" in e.value.errors


def test_my_work_all_scope_forbidden_for_level_2(db, org, ws, omar, items):
    i1, _, _ = items
    set_inst(db, i1, "off_a", target_date=MON)
    with pytest.raises(Forbidden):
        work_list(db, viewer=omar, workspace_id=ws.id, today=TODAY, scope="all")

    rows = work_list(db, viewer=_ada(db), workspace_id=ws.id, today=TODAY, scope="all")
    assert len(rows) == 9  # Pack, Ship and Invoice on three items
    # Most overdue first, then the earliest target date.
    assert (rows[0].item_reference, rows[0].step_name, rows[0].overdue_days) == (
        i1.reference, "Invoice", 4,
    )
    targets = [r.target_date for r in rows[1:]]
    assert targets == sorted(targets)
    ops = _dept(db, "Ops")
    only_ops = work_list(db, viewer=_ada(db), workspace_id=ws.id, today=TODAY, scope="all",
                         department_id=ops.id)
    assert {r.step_name for r in only_ops} == {"Pack", "Ship"}


def test_unowned_lists_steps_without_owner_admin_only(db, ws, omar, items, client, seed):
    i1, _, _ = items
    set_inst(db, i1, "ops_a", owner_person_id=None, owner_source="unowned")
    rows = unowned_work(db, workspace_id=ws.id, today=TODAY)
    assert [(r.item_reference, r.step_name, r.owner_name) for r in rows] == [
        (i1.reference, "Pack", None),
    ]

    org = seed()
    admin = token_for(client, org.admin)
    created = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin,
                   json=_item_body(org))
    assert created.status_code == 201, created.text
    r = call(client, "GET", f"/workspaces/{org.ws.id}/unowned", sub=org.sub, token=admin)
    assert r.status_code == 200, r.text
    assert r.json() and all(row["owner_person_id"] is None for row in r.json())
    assert {row["item_reference"] for row in r.json()} == {created.json()["reference"]}
    for person in (org.clerk, org.auditor):
        r = call(client, "GET", f"/workspaces/{org.ws.id}/unowned", sub=org.sub,
                 token=token_for(client, person))
        assert r.status_code == 403


def test_my_work_rows_carry_their_own_step_after_a_republish(db, org, ws, omar, items):
    """Publishing gives the steps new ids; open rows keep their instance's own step data."""
    i1, _, _ = items
    pack = set_inst(db, i1, "ops_a", target_date=MON)
    old = db.get(Step, pack.step_id)
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    renamed = db.scalar(select(Step).where(Step.version_id == draft.id, Step.key == old.key))
    drafts.update_step(db, actor=ACTOR, step_id=renamed.id, name="Pack and label", optional=True)
    drafts.publish(db, actor=ACTOR, version_id=draft.id)

    rows = work_list(db, viewer=omar, workspace_id=ws.id, today=TODAY)
    row = next(r for r in rows if r.instance_id == pack.id)
    assert row.step_id == old.id and row.step_name == "Pack"
    assert (row.step_key, row.owner_role_id, row.alternate_role_id) == (
        old.key, old.owner_role_id, old.alternate_role_id,
    )
    assert (row.optional, row.automatic, row.kit) == (old.optional, old.automatic, old.kit)
    assert row.lock_version == pack.lock_version


def test_unowned_rows_carry_owner_role(db, ws, omar, items):
    i1, _, _ = items
    pack = set_inst(db, i1, "ops_a", owner_person_id=None, owner_source="unowned")
    [row] = [r for r in unowned_work(db, workspace_id=ws.id, today=TODAY) if r.instance_id == pack.id]
    assert row.owner_role_id == db.get(Step, pack.step_id).owner_role_id


def test_my_work_api_scopes(client, seed, app_engine):
    org = seed()
    with Session(app_engine, expire_on_commit=False) as s:
        set_tenant(s, org.org.id)
        requester_role = s.scalar(select(Role).where(Role.name == "Requester"))
        requester = _add_person(s, org.org, requester_role, "Rana Requester", branch=org.branch)
        s.commit()
    rana = token_for(client, requester)
    path = f"/workspaces/{org.ws.id}/my-work"
    assert call(client, "GET", path, sub=org.sub, token=rana).status_code == 200
    admin = token_for(client, org.admin)
    call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin, json=_item_body(org))
    every = call(client, "GET", f"{path}?scope=all", sub=org.sub, token=admin).json()
    assert every
    for row in every:
        assert {"step_key", "owner_role_id", "alternate_role_id", "optional", "automatic", "kit",
                "lock_version"} <= set(row)
    assert call(client, "GET", f"{path}?scope=department", sub=org.sub,
                token=rana).status_code == 200
    assert call(client, "GET", f"{path}?scope=all", sub=org.sub, token=rana).status_code == 403
    for person in (org.admin, org.auditor):
        r = call(client, "GET", f"{path}?scope=all", sub=org.sub, token=token_for(client, person))
        assert r.status_code == 200, r.text
    r = call(client, "GET", f"{path}?scope=bogus", sub=org.sub, token=rana)
    assert r.status_code == 422 and "scope" in r.json()["errors"]


# --- items ------------------------------------------------------------------------------------


def test_items_filter_overdue_and_soon(db, ws, omar, items):
    i1, i2, i3 = items
    set_inst(db, i1, "ops_a", target_date=MON)  # 4 working days overdue
    set_inst(db, i2, "ops_a", target_date=NEXT_MON)  # due in 1 working day
    set_inst(db, i3, "ops_b", target_date=TODAY)  # due today: soon, not overdue

    overdue = list_items(db, workspace_id=ws.id, due="overdue", today=TODAY)
    assert [r.id for r in overdue.items] == [i1.id] and overdue.total == 1
    soon = list_items(db, workspace_id=ws.id, due="soon", today=TODAY)
    assert {r.id for r in soon.items} == {i2.id, i3.id} and soon.total == 2

    # Saturday: Friday's target is not overdue yet (no working day has passed).
    saturday = date(2027, 1, 9)
    assert list_items(db, workspace_id=ws.id, due="overdue", today=saturday).total == 1
    with pytest.raises(ValidationFailed) as e:
        list_items(db, workspace_id=ws.id, due="later", today=TODAY)
    assert "due" in e.value.errors


def test_items_display_status_follows_the_due_filter(db, ws, omar, items):
    i1, i2, i3 = items
    set_inst(db, i1, "ops_a", target_date=MON)  # overdue
    set_inst(db, i2, "ops_a", target_date=NEXT_MON)  # due in 1 working day: soon

    overdue = list_items(db, workspace_id=ws.id, due="overdue", today=TODAY)
    assert [(r.id, r.display_status) for r in overdue.items] == [(i1.id, "overdue")]
    soon = list_items(db, workspace_id=ws.id, due="soon", today=TODAY)
    # Escalation 0 (risk low): still at risk, by the same rule as the filter.
    assert [(r.id, r.display_status, r.risk) for r in soon.items] == [(i2.id, "at_risk", "low")]
    every = {r.id: r.display_status for r in list_items(db, workspace_id=ws.id, today=TODAY).items}
    assert every == {i1.id: "overdue", i2.id: "at_risk", i3.id: "open"}

    # The item page's shape uses the same rule.
    assert item_display_status(db, i1.id, today=TODAY) == "overdue"
    assert item_display_status(db, i2.id, today=TODAY) == "at_risk"
    assert item_display_status(db, i3.id, today=TODAY) == "open"

    # A closed item is closed, whatever its steps say.
    i1.status = "cancelled"
    db.flush()
    rows = {r.id: r.display_status for r in list_items(db, workspace_id=ws.id, today=TODAY).items}
    assert rows[i1.id] == "closed"
    assert item_display_status(db, i1.id, today=TODAY) == "closed"


def test_item_api_returns_display_status(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    made = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin,
                json=_item_body(org))
    assert made.status_code == 201, made.text
    assert made.json()["display_status"] in {"open", "at_risk", "overdue"}
    rows = call(client, "GET", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin).json()
    assert all(r["display_status"] in {"open", "at_risk", "overdue", "closed"} for r in rows["items"])


def test_item_steps_carry_their_own_step_after_a_republish(db, org, ws, omar, items):
    """The item page reads each step from its instance's own version: role, flags,
    stage, department, owner, completion fields, days overdue and rework notes."""
    i1, _, _ = items
    pack = set_inst(db, i1, "ops_a", target_date=MON, escalation_level=2)
    old = db.get(Step, pack.step_id)
    db.add(FieldDefinition(
        organisation_id=org.id, workspace_id=ws.id, version_id=old.version_id, key="weight",
        label="Weight", type="number", position=0, step_id=old.id,
    ))
    db.flush()
    set_inst(db, i1, "ops_b", status="done", done_on=TUE)
    reopen_step(db, actor_person=_ada(db), instance_id=inst(db, i1, "ops_b").id,
                reason="Wrong address", now=at(TODAY))
    draft = drafts.get_or_create_draft(db, actor=ACTOR, workspace_id=ws.id)
    renamed = db.scalar(select(Step).where(Step.version_id == draft.id, Step.key == old.key))
    drafts.update_step(db, actor=ACTOR, step_id=renamed.id, name="Pack and label", optional=True)
    drafts.publish(db, actor=ACTOR, version_id=draft.id)

    out = item_out(db, i1.id, today=TODAY)
    by_key = {st.step_key: st for st in out.steps}
    st = by_key["ops_a"]
    assert st.step_id == old.id and st.step_name == "Pack"
    assert (st.owner_role_id, st.alternate_role_id) == (old.owner_role_id, old.alternate_role_id)
    assert (st.optional, st.automatic, st.critical, st.kit) == (False, False, False, None)
    assert (st.department_id, st.position, st.after_keys) == (old.department_id, old.position, [])
    stage = db.get(Stage, old.stage_id)
    assert (st.stage_key, st.stage_name, st.stage_position) == (stage.key, stage.name, stage.position)
    assert st.owner_name == "Omar"
    assert st.overdue_days == 4
    assert [(f.key, f.label, f.type) for f in st.fields] == [("weight", "Weight", "number")]
    assert st.rework_by is None and st.rework_reason is None
    assert by_key["opt"].optional is True and by_key["auto"].automatic is True
    # The item's risk and days late, by the list's rule (worst open step).
    assert (out.risk, out.days_late) == ("high", 4)
    assert out.key_date_change_limit == 2
    ship = by_key["ops_b"]
    assert ship.status == "open"
    assert (ship.rework_by, ship.rework_reason) == ("Ada", "Wrong address")


def _count_queries(db, fn) -> int:
    """Statements sent while ``fn`` runs, starting from an empty identity map."""
    db.flush()
    db.expire_all()
    statements = []
    conn = db.connection()

    def listen(conn_, cursor, statement, *args):
        statements.append(statement)

    event.listen(conn, "before_cursor_execute", listen)
    try:
        fn()
    finally:
        event.remove(conn, "before_cursor_execute", listen)
    return len(statements)


def test_item_read_queries_do_not_grow_with_steps(db, org, branch, ws, omar, items):
    """Stages, owners and waiting labels load once per item, not once per step."""
    item_id = items[0].id
    supplier = _supplier(db, org)
    instances = list(db.scalars(select(StepInstance).where(StepInstance.item_id == item_id)))
    # One step waiting on one party, every owned step with Omar, one stage.
    instances[0].waiting_party_value_id = supplier.id
    before = _count_queries(db, lambda: item_out(db, item_id, today=TODAY))

    # Every step gets its own stage and owner, and waits on a party.
    for n, it in enumerate(instances):
        step = db.get(Step, it.step_id)
        stage = Stage(organisation_id=org.id, version_id=step.version_id, key=f"x{n}",
                      name=f"Stage {n}", position=10 + n)
        db.add(stage)
        db.flush()
        step.stage_id = stage.id
        it.owner_person_id = make_person(db, org, "Operator", f"Owner {n}", branch=branch).id
        it.waiting_party_value_id = supplier.id
    assert len(instances) == 5
    after = _count_queries(db, lambda: item_out(db, item_id, today=TODAY))
    assert after == before


def test_item_api_steps_shape(client, seed):
    org = seed()
    admin = token_for(client, org.admin)
    made = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin,
                json=_item_body(org))
    assert made.status_code == 201, made.text
    got = call(client, "GET", f"/items/{made.json()['id']}", sub=org.sub, token=admin).json()
    for step in got["steps"]:
        assert {"owner_role_id", "alternate_role_id", "optional", "automatic", "critical", "kit",
                "department_id", "stage_key", "stage_name", "stage_position", "position",
                "after_keys", "owner_name", "overdue_days", "fields", "rework_by",
                "rework_reason", "waiting_since"} <= set(step)
    assert got["risk"] in {"low", "medium", "high", "critical"} and got["days_late"] >= 0
    assert "key_date_change_limit" in got


def test_items_search_matches_owner_name_and_step(db, org, branch, ws, omar, items):
    i1, i2, i3 = items
    zed = make_person(db, org, "Operator", "Zed Zulu", branch=branch)
    set_inst(db, i2, "ops_a", owner_person_id=zed.id)
    set_inst(db, i1, "ops_a", status="done", done_on=TUE)

    assert [r.id for r in list_items(db, workspace_id=ws.id, q="zULu", today=TODAY).items] == [
        i2.id
    ]
    assert list_items(db, workspace_id=ws.id, q="invoice", today=TODAY).total == 3
    # A finished step no longer matches by its name.
    assert {r.id for r in list_items(db, workspace_id=ws.id, q="pack", today=TODAY).items} == {
        i2.id, i3.id,
    }
    assert list_items(db, workspace_id=ws.id, q="omar", today=TODAY).total == 3


def test_item_row_risk_from_level(db, ws, omar, items):
    i1, i2, i3 = items
    set_inst(db, i1, "ops_a", escalation_level=1, target_date=MON)
    set_inst(db, i2, "ops_a", escalation_level=3)
    set_inst(db, i2, "ops_b", escalation_level=4)

    rows = {r.id: r for r in list_items(db, workspace_id=ws.id, today=TODAY).items}
    assert (rows[i1.id].risk, rows[i2.id].risk, rows[i3.id].risk) == (
        "medium", "critical", "low",
    )
    set_inst(db, i3, "off_a", escalation_level=2)
    rows = {r.id: r for r in list_items(db, workspace_id=ws.id, today=TODAY).items}
    assert rows[i3.id].risk == "high"

    row = rows[i1.id]
    assert row.values == i1.values and row.days_late == 4 and rows[i3.id].days_late == 0
    steps = {st.step_name: st for st in row.open_steps}
    assert set(steps) == {"Pack", "Ship", "Invoice"}
    pack = steps["Pack"]
    assert pack.instance_id == inst(db, i1, "ops_a").id
    assert (pack.department_name, pack.owner_name, pack.overdue_days, pack.level, pack.waiting) == (
        "Ops", "Omar", 4, 1, False,
    )
    assert steps["Invoice"].owner_name == "Ada"


def test_items_api_shape(client, seed):
    org, other = seed(), seed()
    admin = token_for(client, org.admin)
    created = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin,
                   json=_item_body(org))
    assert created.status_code == 201, created.text
    path = f"/workspaces/{org.ws.id}/items"
    r = call(client, "GET", f"{path}?page_size=10&q=laptop", sub=org.sub, token=admin)
    assert r.status_code == 200, r.text
    row = r.json()["items"][0]
    assert r.json()["page_size"] == 10
    assert row["values"]["summary"] == "New laptop" and row["risk"] == "low"
    assert row["days_late"] == 0 and row["open_steps"]
    assert set(row["open_steps"][0]) == {
        "instance_id", "step_name", "department_name", "owner_name", "overdue_days", "level",
        "waiting",
    }
    for due in ("soon", "overdue"):
        assert call(client, "GET", f"{path}?due={due}&branch_id={org.branch.id}", sub=org.sub,
                    token=admin).status_code == 200
    r = call(client, "GET", f"{path}?due=later", sub=org.sub, token=admin)
    assert r.status_code == 422 and r.json() == {"errors": {"due": "Choose soon or overdue."}}
    r = call(client, "GET", f"/workspaces/{other.ws.id}/items", sub=org.sub, token=admin)
    assert r.status_code == 404


# --- alerts -----------------------------------------------------------------------------------


def _alert(db, org, instance, person, level, *, acknowledged=False) -> Alert:
    a = Alert(
        organisation_id=org.id, instance_id=instance.id, opened_at=at(MON),
        item_id=instance.item_id, level=level, recipient_person_id=person.id,
        created_at=at(TODAY), acknowledged_at=at(TODAY, 9) if acknowledged else None,
    )
    db.add(a)
    db.flush()
    return a


def test_alerts_carry_item_and_step(db, org, ws, omar, items):
    i1, i2, _ = items
    pack = set_inst(db, i1, "ops_a", target_date=MON)
    ship = inst(db, i2, "ops_b")
    _alert(db, org, pack, omar, 3)
    _alert(db, org, ship, omar, 1)

    rows = alert_rows(db, person_id=omar.id, today=TODAY)
    top = next(r for r in rows if r.level == 3)
    assert (top.item_reference, top.step_name, top.department_name, top.owner_name) == (
        i1.reference, "Pack", "Ops", "Omar",
    )
    assert top.overdue_days == 4 and top.branch_id == i1.branch_id
    assert top.acknowledged_by_me is False and top.item_id == i1.id

    assert [r.level for r in alert_rows(db, person_id=omar.id, today=TODAY, level=1)] == [1]
    assert alert_rows(db, person_id=omar.id, today=TODAY, workspace_id=uuid.uuid4()) == []
    assert alert_rows(db, person_id=omar.id, today=TODAY, branch_id=uuid.uuid4()) == []
    assert len(alert_rows(db, person_id=omar.id, today=TODAY, branch_id=i1.branch_id,
                          workspace_id=ws.id)) == 2


def test_alerts_carry_the_step_status(db, org, ws, omar, items):
    """A due (level 1) alert on an open step has no overdue days but is still open."""
    i1, i2, _ = items
    due = set_inst(db, i1, "ops_a", target_date=TODAY)
    _alert(db, org, due, omar, 1)
    done = set_inst(db, i2, "ops_a", status="done", done_on=TUE)
    _alert(db, org, done, omar, 2)

    rows = {r.instance_id: r for r in alert_rows(db, person_id=omar.id, today=TODAY)}
    assert (rows[due.id].level, rows[due.id].overdue_days, rows[due.id].step_status) == (1, 0, "open")
    assert (rows[done.id].overdue_days, rows[done.id].step_status) == (0, "done")


def test_alerts_unread_only_for_me(db, org, ws, omar, items):
    i1, i2, _ = items
    seen = _alert(db, org, inst(db, i1, "ops_a"), omar, 2, acknowledged=True)
    fresh = _alert(db, org, inst(db, i2, "ops_a"), omar, 2)
    _alert(db, org, inst(db, i2, "ops_a"), _ada(db), 2)  # someone else's

    assert [r.id for r in alert_rows(db, person_id=omar.id, today=TODAY)] == [fresh.id]
    both = alert_rows(db, person_id=omar.id, today=TODAY, unread_only=False)
    assert {r.id: r.acknowledged_by_me for r in both} == {seen.id: True, fresh.id: False}


def test_alerts_api_shape_and_filters(client, seed, app_engine):
    org = seed()
    admin = token_for(client, org.admin)
    item = call(client, "POST", f"/workspaces/{org.ws.id}/items", sub=org.sub, token=admin,
                json=_item_body(org)).json()
    step = next(st for st in item["steps"] if st["status"] == "open")
    with Session(app_engine) as s:
        set_tenant(s, org.org.id)
        s.add(Alert(
            organisation_id=org.org.id, instance_id=uuid.UUID(step["instance_id"]),
            opened_at=at(MON), item_id=uuid.UUID(item["id"]), level=2,
            recipient_person_id=org.admin.id,
        ))
        s.commit()
    query = f"workspace_id={org.ws.id}&level=2&branch_id={org.branch.id}"
    r = call(client, "GET", f"/alerts?{query}", sub=org.sub, token=admin)
    assert r.status_code == 200, r.text
    [alert] = r.json()
    assert (alert["item_reference"], alert["step_name"]) == (item["reference"], step["step_name"])
    assert alert["branch_id"] == str(org.branch.id) and alert["acknowledged_by_me"] is False
    assert {"department_name", "owner_name", "overdue_days"} <= set(alert)
    assert alert["step_status"] == "open"
    assert call(client, "GET", "/alerts?level=3", sub=org.sub, token=admin).json() == []

    r = call(client, "POST", f"/alerts/{alert['id']}/acknowledge", sub=org.sub, token=admin)
    assert r.status_code == 200, r.text
    assert r.json()["acknowledged_by_me"] is True and r.json()["step_name"] == step["step_name"]
    assert call(client, "GET", "/alerts?unread_only=true", sub=org.sub, token=admin).json() == []
    assert len(call(client, "GET", "/alerts?unread_only=false", sub=org.sub,
                    token=admin).json()) == 1
    # The older flag still works.
    assert len(call(client, "GET", "/alerts?include_acknowledged=true", sub=org.sub,
                    token=admin).json()) == 1


# --- preferences ------------------------------------------------------------------------------


def test_preferences_round_trip_and_audit(client, seed, owner_engine):
    org = seed(workspace=False)
    token = token_for(client, org.clerk)
    me = call(client, "GET", "/me", sub=org.sub, token=token)
    assert me.status_code == 200
    assert me.json()["preferences"] == {"theme": "system", "email_alerts": True}

    r = call(client, "PUT", "/me/preferences", sub=org.sub, token=token,
             json={"theme": "dark", "email_alerts": False})
    assert r.status_code == 200, r.text
    assert r.json()["preferences"] == {"theme": "dark", "email_alerts": False}
    me = call(client, "GET", "/me", sub=org.sub, token=token)
    assert me.json()["preferences"] == {"theme": "dark", "email_alerts": False}
    # Only the field sent changes.
    r = call(client, "PUT", "/me/preferences", sub=org.sub, token=token, json={"theme": "light"})
    assert r.json()["preferences"] == {"theme": "light", "email_alerts": False}

    with Session(owner_engine) as s:
        entries = list(s.scalars(
            select(AuditEntry)
            .where(AuditEntry.entity_id == org.clerk.id, AuditEntry.action == "Preferences changed")
            .order_by(AuditEntry.at)
        ))
    assert len(entries) == 2
    assert entries[0].actor_person_id == org.clerk.id
    assert {c["field"]: (c["before"], c["after"]) for c in entries[0].changes} == {
        "Theme": ("system", "dark"), "Email alerts": (True, False),
    }
    assert [c["field"] for c in entries[1].changes] == ["Theme"]


def test_preferences_reject_bad_theme(client, seed):
    org = seed(workspace=False)
    token = token_for(client, org.clerk)
    r = call(client, "PUT", "/me/preferences", sub=org.sub, token=token, json={"theme": "pink"})
    assert r.status_code == 422
    assert r.json() == {"errors": {"theme": "Choose light, dark or system."}}
    r = call(client, "PUT", "/me/preferences", sub=org.sub, token=token,
             json={"email_alerts": "sometimes"})
    assert r.status_code == 422 and set(r.json()["errors"]) == {"email_alerts"}
    r = call(client, "PUT", "/me/preferences", sub=org.sub, token=token, json={"colour": "red"})
    assert r.status_code == 422 and set(r.json()["errors"]) == {"colour"}
    me = call(client, "GET", "/me", sub=org.sub, token=token)
    assert me.json()["preferences"] == {"theme": "system", "email_alerts": True}


def test_preferences_database_constraint(db, org, omar):
    for bad in ({"theme": "pink"}, {"email_alerts": "yes"}, ["dark"]):
        with pytest.raises(IntegrityError):
            with db.begin_nested():
                omar.preferences = bad
                db.flush()
    omar.preferences = {"theme": "dark", "email_alerts": False}
    db.flush()


# --- notifications ----------------------------------------------------------------------------


def test_notify_skips_email_when_email_alerts_off(db, org, ws, omar, items):
    i1, _, _ = items
    set_inst(db, i1, "ops_a", target_date=MON)  # 4 days over: management (no Ops head)
    ada = _ada(db)
    ada.preferences = {"email_alerts": False}
    db.flush()
    fake = FakeNotifier()

    evaluate(db, organisation_id=org.id, now=at(TODAY), notifier=fake)

    assert {p.id for p, _, _ in fake.sent} == {omar.id}
    # In-app alerts are unchanged: Ada is still told.
    recipients = set(db.scalars(select(Alert.recipient_person_id)))
    assert {omar.id, ada.id} <= recipients



# --- one overdue rule for waiting steps -------------------------------------------------------


def test_waiting_step_is_overdue_only_past_the_waiting_cap_everywhere(db, org, ws, omar, items):
    """A waiting step counts as overdue by the days waited beyond the ladder's waiting
    cap (5 working days by default), never by its target: the items list, the due
    filter, My work, the item page, alerts and Bottlenecks agree."""
    i1, i2, _ = items
    # Past its target, but waiting 3 working days (inside the cap).
    inside = set_inst(db, i1, "ops_a", status="waiting_external", target_date=MON,
                      waiting_since=TUE)
    # Waiting since a Monday two weeks back: past the cap.
    past = set_inst(db, i2, "ops_a", status="waiting_external", target_date=MON,
                    waiting_since=date(2026, 12, 21))
    _alert(db, org, inside, omar, 1)
    _alert(db, org, past, omar, 2)

    board = insights(db, workspace_id=ws.id, today=TODAY)
    overdue_ids = {r["instance_id"]: r["overdue_days"] for r in board.overdue}
    assert inside.id not in overdue_ids
    days = overdue_ids[past.id]
    assert days >= 1

    rows = {r.id: r for r in list_items(db, workspace_id=ws.id, today=TODAY).items}
    assert (rows[i1.id].display_status, rows[i1.id].days_late) == ("open", 0)
    assert (rows[i2.id].display_status, rows[i2.id].days_late) == ("overdue", days)
    pack = {st.instance_id: st.overdue_days for r in rows.values() for st in r.open_steps}
    assert (pack[inside.id], pack[past.id]) == (0, days)
    overdue = list_items(db, workspace_id=ws.id, due="overdue", today=TODAY)
    assert [r.id for r in overdue.items] == [i2.id]
    # Waiting steps are never "due soon" either; their clock is paused.
    assert i1.id not in {r.id for r in list_items(db, workspace_id=ws.id, due="soon",
                                                   today=TODAY).items}
    assert item_display_status(db, i1.id, today=TODAY) == "open"
    assert item_display_status(db, i2.id, today=TODAY) == "overdue"

    work = {r.instance_id: r.overdue_days for r in work_list(db, viewer=omar,
                                                            workspace_id=ws.id, today=TODAY)}
    assert (work[inside.id], work[past.id]) == (0, days)

    for item, instance, expected in ((i1, inside, 0), (i2, past, days)):
        out = item_out(db, item.id, today=TODAY)
        step = next(st for st in out.steps if st.instance_id == instance.id)
        assert step.overdue_days == expected
        assert out.days_late == expected

    late = {r.instance_id: r.overdue_days for r in alert_rows(db, person_id=omar.id,
                                                             today=TODAY)}
    assert (late[inside.id], late[past.id]) == (0, days)


def test_metrics_status_counts_follow_the_items_list(db, org, ws, omar, items):
    """Metrics' delayed and at risk use the Items list rule: a waiting step inside the
    waiting cap is neither delayed (even past its target) nor due soon."""
    i1, i2, i3 = items
    set_inst(db, i1, "ops_a", status="waiting_external", target_date=MON, waiting_since=TUE)
    set_inst(db, i2, "ops_a", status="waiting_external", target_date=MON,
             waiting_since=date(2026, 12, 21))
    set_inst(db, i3, "ops_a", status="waiting_external", target_date=TODAY, waiting_since=TUE)

    rows = {r.id: r.display_status for r in list_items(db, workspace_id=ws.id, today=TODAY).items}
    assert rows == {i1.id: "open", i2.id: "overdue", i3.id: "open"}
    counts = metrics(db, workspace_id=ws.id, today=TODAY).status_counts
    assert (counts["delayed"], counts["at_risk"], counts["in_progress"]) == (
        list(rows.values()).count("overdue"), list(rows.values()).count("at_risk"),
        list(rows.values()).count("open"),
    )
    assert (counts["delayed"], counts["at_risk"], counts["in_progress"]) == (1, 0, 2)
