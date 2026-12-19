"""Demo data: one organisation with branches, people, a workspace and items at every level.

    python -m app.platform.seed --subdomain demo [--reset] [--force]

Everything goes through the real services (staff organisation creation with the fake
identity provider, the organisation, workspace, workflow and item services), so the demo
exercises the same rules as production. The items are created and completed with a
``now`` in the past, which makes their targets fall in the past: the escalation run then
finds steps due today and overdue at each ladder level.

The command reads ``PLATFORM_OWNER_DATABASE_URL`` and refuses to run unless ``DEBUG`` is
on (or ``--force``): demo data must not land in production by accident.
"""

import argparse
import sys
import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select, text
from sqlalchemy.orm import Session

import app.platform.models  # noqa: F401  (registers every platform table)
from app.platform.audit.service import STAFF_LABEL, Actor
from app.platform.calendar import WorkCalendar, add_days, calendar_for, local_date
from app.platform.db import PlatformBase
from app.platform.errors import Conflict
from app.platform.items.complete import complete_step
from app.platform.items.create import create_item
from app.platform.items.models import Item, StepInstance
from app.platform.org import people as people_service
from app.platform.org import service as org_service
from app.platform.org.models import Department, OptionList, OptionValue, Person, Role
from app.platform.staff import service as staff_service
from app.platform.staff.identity_provider import FakeIdentityProvider, IdentityProvider
from app.platform.templates import registry
from app.platform.tenancy.models import Organisation
from app.platform.tenancy.rls import set_tenant
from app.platform.workflow import drafts
from app.platform.workflow.models import Step
from app.platform.workspaces import service as workspace_service
from app.platform.workspaces.models import Workspace

TEMPLATE = "starter"
ORGANISATION_NAME = "Demo Organisation"
ADMIN_EMAIL = "admin@example.test"
ADMIN_NAME = "Demo Administrator"
ADMIN_SUB = "auth0|demo-admin"  # not a real identity: the demo admin never signs in
ACTOR = Actor(person_id=None, label=STAFF_LABEL)

# The kind is a column of the branch, so the branch name is just a name.
BRANCHES = (
    ("Main warehouse", "warehouse"),
    ("City showroom", "showroom"),
    ("Mall showroom", "showroom"),
)

# The starter template has no level 1 role, so the demo adds one to its first department. A
# person at level 1 who holds no step's role sees the limited, complete-your-own-steps view.
LEVEL_ONE_ROLE = "Requests assistant"

NAMES = (
    "Avery Quinn", "Blake Reyes", "Casey Lane", "Dana Brooks", "Emery Hale", "Finley Ross",
    "Gray Morgan", "Harper Vale", "Indigo Frost", "Jules Marlow", "Kendall Pike", "Logan Reed",
)

# The workflow steps of the starter template the demo items are placed on. The last step is
# given a longer target so a step can be "late" without already being "with the head":
# the ladder moves up at 50% of the target or 2 working days, whichever comes first.
FIRST, SECOND, THIRD = "submitted", "checked", "approved"
THIRD_TARGET_DAYS = 4

# (position among the steps, overdue working days on the open step, days between completions)
# overdue < 0: not yet due. Done items list the working days after creation each step is done.
_OPEN_ITEMS = (
    (FIRST, -1),   # not yet due
    (SECOND, -1),  # not yet due
    (FIRST, 0),    # due today: level 1
    (THIRD, 0),    # due today: level 1
    (THIRD, 1),    # level 2, Late
    (FIRST, 2),    # level 3, With department head
    (SECOND, 3),   # level 3, With department head
    (THIRD, 6),    # level 4, With management
)
_DONE_ITEMS = (
    (12, (0, 1, 3)),  # on time
    (12, (0, 2, 8)),  # the last step done late
)


def delete_organisation(s: Session, subdomain: str) -> bool:
    """Remove an organisation and everything it owns. Returns whether one existed.

    For demo data only: this deletes audit entries too, which no product feature may do.
    Rows are deleted per table in foreign key order by ``organisation_id``, on the owner
    session (which bypasses row-level security).
    """
    org_id = s.scalar(select(Organisation.id).where(Organisation.subdomain == subdomain))
    if org_id is None:
        return False
    params = {"o": org_id}
    # Break the reference cycles first.
    s.execute(text("UPDATE department SET head_person_id = NULL WHERE organisation_id = :o"),
              params)
    s.execute(text("UPDATE person SET stand_in_person_id = NULL, successor_person_id = NULL "
                   "WHERE organisation_id = :o"), params)
    for table in reversed(PlatformBase.metadata.sorted_tables):
        if table.name != "organisation" and "organisation_id" in table.c:
            s.execute(text(f'DELETE FROM "{table.name}" WHERE organisation_id = :o'), params)
    s.execute(text("DELETE FROM organisation WHERE id = :o"), params)
    s.flush()
    return True


def _at(cal: WorkCalendar, day: date, today: date, now: datetime) -> datetime:
    """A moment on ``day``: noon local time, or ``now`` for today (never in the future)."""
    if day >= today:
        return now
    return datetime.combine(day, time(12), tzinfo=ZoneInfo(cal.time_zone)).astimezone(timezone.utc)


def _open_instance(s: Session, item: Item) -> tuple[StepInstance, Step] | None:
    row = s.execute(
        select(StepInstance, Step)
        .join(Step, Step.id == StepInstance.step_id)
        .where(StepInstance.item_id == item.id, StepInstance.status == "open",
               Step.automatic.is_(False))
    ).first()
    return (row[0], row[1]) if row else None


def _complete_next(s: Session, item: Item, *, now: datetime) -> None:
    found = _open_instance(s, item)
    assert found is not None, f"{item.reference} has no open step"
    inst, _ = found
    owner = s.get(Person, inst.owner_person_id)
    complete_step(s, actor_person=owner, instance_id=inst.id, lock_version=inst.lock_version,
                  values={}, now=now)


def _level_one_role(s: Session, template) -> Role:
    """The demo's level 1 role, in the template's first department (see LEVEL_ONE_ROLE)."""
    dept = s.scalar(select(Department).where(Department.name == template.departments[0].name))
    return org_service.create_role(s, actor=ACTOR, department_id=dept.id, name=LEVEL_ONE_ROLE,
                                   level="1")


def _people(s: Session, template, branches) -> dict[str, Person]:
    """One person for every role of the template and for the demo's level 1 role: per branch
    for levels 1 and 2, one for all branches above. Returns the people by role name (the first
    of them), for department heads."""
    names = iter(NAMES)
    first_by_role: dict[str, Person] = {}
    roles = [
        (s.scalar(select(Role).where(Role.name == role_def.name)), role_def.level)
        for dept_def in template.departments for role_def in dept_def.roles
    ]
    if not any(level == "1" for _, level in roles):
        roles.append((_level_one_role(s, template), "1"))
    for role, level in roles:
        scope = branches if level in ("1", "2") else [None]
        for branch in scope:
            name = next(names)
            person = people_service.invite_person(
                s, actor=ACTOR, email=f"{name.lower().replace(' ', '.')}@example.test",
                full_name=name, role_id=role.id, branch_id=branch.id if branch else None,
            )
            # First sign-in is what activates an invited person; the demo skips the login.
            people_service.person_for_sign_in(
                s, auth0_sub=f"auth0|demo-{uuid.uuid4().hex[:12]}", email=person.email,
                email_verified=True,
            )
            first_by_role.setdefault(role.name, person)
    return first_by_role


def seed_demo(
    s: Session,
    *,
    subdomain: str,
    reset: bool = False,
    provider: IdentityProvider | None = None,
    now: datetime | None = None,
) -> Organisation:
    """Create the demo organisation on the owner session. Nothing is committed.

    Raises ``Conflict`` when ``subdomain`` is taken, unless ``reset`` removes that
    organisation first.
    """
    now = now or datetime.now(timezone.utc)
    provider = provider or FakeIdentityProvider()
    exists = s.scalar(select(Organisation.id).where(Organisation.subdomain == subdomain))
    if exists is not None:
        if not reset:
            raise Conflict(f"The address '{subdomain}' already exists; use --reset to replace it")
        delete_organisation(s, subdomain)

    org = staff_service.create_organisation(
        s, provider=provider, name=ORGANISATION_NAME, subdomain=subdomain, time_zone="UTC",
        working_week=[1, 2, 3, 4, 5], admin_email=ADMIN_EMAIL, admin_name=ADMIN_NAME,
    )
    set_tenant(s, org.id)
    people_service.person_for_sign_in(
        s, auth0_sub=ADMIN_SUB, email=ADMIN_EMAIL, email_verified=True
    )

    branches = [
        org_service.create_branch(s, actor=ACTOR, name=name, kind=kind) for name, kind in BRANCHES
    ]
    template = registry.get(TEMPLATE)
    workspace = workspace_service.create_workspace(
        s, actor=ACTOR, name=template.name, template_code=TEMPLATE,
        branch_ids=[b.id for b in branches],
    )
    heads = _people(s, template, branches)
    for dept_def in template.departments:
        top = max(dept_def.roles, key=lambda r: r.level)
        dept = s.scalar(select(Department).where(Department.name == dept_def.name))
        org_service.set_department_head(s, dept.id, heads[top.name].id, actor=ACTOR)

    # A published workflow whose last step has a longer target (see THIRD_TARGET_DAYS).
    draft = drafts.get_or_create_draft(s, actor=ACTOR, workspace_id=workspace.id)
    third = s.scalar(select(Step).where(Step.version_id == draft.id, Step.key == THIRD))
    drafts.update_step(s, actor=ACTOR, step_id=third.id, target_days=THIRD_TARGET_DAYS)
    version = drafts.publish(s, actor=ACTOR, version_id=draft.id)
    targets = {st.key: st.target_days for st in s.scalars(
        select(Step).where(Step.version_id == version.id))}

    cal = calendar_for(s, org.id)
    today = local_date(cal, now)
    # The last working day on or before today: a step targeted then is due today (or, over a
    # weekend, the most recent working day, which is still "due").
    anchor = today if today.isoweekday() in cal.working_week else add_days(cal, today, -1, "working")
    priority_ids = list(s.scalars(
        select(OptionValue.id).join(OptionList, OptionList.id == OptionValue.list_id)
        .where(OptionList.name == "Priorities").order_by(OptionValue.position)
    ))

    counter = 0

    def new_item(created_on: date) -> Item:
        nonlocal counter
        counter += 1
        return create_item(
            s, actor=ACTOR, workspace_id=workspace.id,
            branch_id=branches[counter % len(branches)].id,
            values={
                "summary": f"Demo request {counter}",
                "priority": str(priority_ids[counter % len(priority_ids)]),
                "needed_by": (created_on + timedelta(days=14)).isoformat(),
            },
            now=_at(cal, created_on, today, now),
        )

    for step_key, overdue in _OPEN_ITEMS:
        # Opened on d0, the step's target falls `overdue` working days before the anchor.
        d0 = add_days(cal, anchor, -(targets[step_key] + overdue), "working")
        item = new_item(d0)
        while (found := _open_instance(s, item)) and found[1].key != step_key:
            _complete_next(s, item, now=_at(cal, d0, today, now))

    for age, lags in _DONE_ITEMS:
        d0 = add_days(cal, anchor, -age, "working")
        item = new_item(d0)
        for lag in lags:
            _complete_next(s, item, now=_at(cal, add_days(cal, d0, lag, "working"), today, now))
        assert item.status == "done"

    s.flush()
    return org


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Create the demo organisation.")
    parser.add_argument("--subdomain", default="demo")
    parser.add_argument("--reset", action="store_true",
                        help="delete the organisation at that address first (demo data only)")
    parser.add_argument("--force", action="store_true",
                        help="run even though DEBUG is off")
    args = parser.parse_args(argv)

    from app.config import settings  # lazy: needs the app's environment variables

    if not settings.DEBUG and not args.force:
        print("Refusing to seed: DEBUG is off. Demo data must not reach production; "
              "pass --force if this really is a demo database.", file=sys.stderr)
        return 1
    if not settings.PLATFORM_OWNER_DATABASE_URL:
        print("PLATFORM_OWNER_DATABASE_URL is not set.", file=sys.stderr)
        return 1

    from sqlalchemy import create_engine

    engine = create_engine(settings.PLATFORM_OWNER_DATABASE_URL)
    try:
        with Session(engine) as s:
            try:
                org = seed_demo(s, subdomain=args.subdomain, reset=args.reset)
            except Conflict as exc:
                print(str(exc), file=sys.stderr)
                return 1
            s.commit()
            print(f"Seeded '{org.display_name}' at {org.subdomain}.{settings.PLATFORM_DOMAIN} "
                  f"(organisation id {org.id}).")
            print(f"Admin: {ADMIN_EMAIL} (a demo address; no identity-provider login exists).")
    finally:
        engine.dispose()
    return 0


if __name__ == "__main__":
    sys.exit(main())
