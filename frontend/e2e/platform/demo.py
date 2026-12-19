"""The end-to-end tests' view of the demo organisation. Run from ``backend/`` with the
backend's Python; needs ``PLATFORM_OWNER_DATABASE_URL``.

    python <path>/demo.py people demo   # after the seed: its people as JSON, for the fixtures
    python <path>/demo.py remove demo   # after the tests: delete the organisation again
                                        # (only on platform_test, or with DEBUG on)

The people come from the database the seed wrote, so the tests use exactly the addresses the
seed module defines and never hardcode their own. ``remove`` leaves the shared test database
as the backend suite expects it: the seed checks emails across organisations on the owner
session, so a demo organisation left behind would make the backend's own seed tests fail.
"""

import json
import os
import sys

from sqlalchemy import create_engine, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

sys.path.insert(0, os.getcwd())

import app.platform.models  # noqa: E402,F401  (registers every platform table)
from app.platform import seed  # noqa: E402
from app.platform.org.models import Branch, Department, Person, Role  # noqa: E402
from app.platform.tenancy.models import Organisation  # noqa: E402
from app.platform.tenancy.rls import set_tenant  # noqa: E402


TEST_DATABASE = "platform_test"


def _may_remove(url: str) -> bool:
    """Deleting an organisation is for the test database, or a database run with DEBUG on."""
    if make_url(url).database == TEST_DATABASE:
        return True
    from app.config import settings  # lazy: needs the app's environment variables

    return bool(settings.DEBUG)


def remove(subdomain: str) -> int:
    url = os.environ["PLATFORM_OWNER_DATABASE_URL"]
    if not _may_remove(url):
        print(f"Refusing to remove '{subdomain}': the database is not '{TEST_DATABASE}' and DEBUG "
              "is off. This deletes an organisation and its audit trail; it is for test and demo "
              "databases only.", file=sys.stderr)
        return 1
    engine = create_engine(url)
    try:
        with Session(engine) as s:
            seed.delete_organisation(s, subdomain)
            s.commit()
    finally:
        engine.dispose()
    return 0


def people(subdomain: str) -> int:
    engine = create_engine(os.environ["PLATFORM_OWNER_DATABASE_URL"])
    try:
        with Session(engine) as s:
            org_id = s.scalar(select(Organisation.id).where(Organisation.subdomain == subdomain))
            if org_id is None:
                print(f"No organisation at '{subdomain}'.", file=sys.stderr)
                return 1
            set_tenant(s, org_id)
            heads = {d.head_person_id: d.name for d in s.scalars(select(Department))}
            found = []
            rows = s.execute(
                select(Person, Role, Department, Branch)
                .join(Role, Role.id == Person.role_id)
                .join(Department, Department.id == Role.department_id, isouter=True)
                .join(Branch, Branch.id == Person.branch_id, isouter=True)
                .where(Person.organisation_id == org_id)
                .order_by(Person.email)
            ).all()
            for person, role, dept, branch in rows:
                found.append({
                    "email": person.email,
                    "name": person.full_name,
                    "role": role.name,
                    "level": role.level,
                    "department": dept.name if dept else None,
                    "branch": branch.name if branch else None,
                    "heads": heads.get(person.id),
                    "status": person.status,
                })
            print(json.dumps({"admin": seed.ADMIN_EMAIL, "people": found}))
    finally:
        engine.dispose()
    return 0


if __name__ == "__main__":
    commands = {"people": people, "remove": remove}
    if len(sys.argv) != 3 or sys.argv[1] not in commands:
        print("usage: demo.py people|remove <subdomain>", file=sys.stderr)
        sys.exit(2)
    sys.exit(commands[sys.argv[1]](sys.argv[2]))
