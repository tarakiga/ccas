"""Checks a workflow version must pass before it can be published."""

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.calendar import calendar_for, local_date
from app.platform.errors import NotFound
from app.platform.items.owners import resolve_owner
from app.platform.org.models import Branch, Role
from app.platform.workflow.models import Step, WorkflowVersion
from app.platform.workspaces.models import Workspace


@dataclass
class Problem:
    step_key: str | None
    message: str


def _cycle_members(steps: list[Step]) -> set[str]:
    """Keys of steps that sit on a cycle of ``after_keys`` (unknown keys ignored)."""
    keys = {st.key for st in steps}
    deps = {st.key: [k for k in st.after_keys if k in keys] for st in steps}
    on_cycle: set[str] = set()
    for start in deps:
        # A step is on a cycle when it can reach itself.
        seen: set[str] = set()
        stack = list(deps[start])
        while stack:
            k = stack.pop()
            if k == start:
                on_cycle.add(start)
                break
            if k in seen:
                continue
            seen.add(k)
            stack.extend(deps[k])
    return on_cycle


def validate(s: Session, version_id: uuid.UUID) -> list[Problem]:
    version = s.get(WorkflowVersion, version_id)
    if version is None:
        raise NotFound("workflow version not found")
    workspace = s.get(Workspace, version.workspace_id)
    steps = list(s.scalars(
        select(Step).where(Step.version_id == version.id).order_by(Step.position)
    ))
    problems: list[Problem] = []
    if not steps:
        return [Problem(None, "The workflow has no steps")]

    keys = {st.key for st in steps}
    for st in steps:
        for k in st.after_keys:
            if k not in keys:
                problems.append(Problem(st.key, f"'{st.name}' waits for unknown step '{k}'"))
    for key in sorted(_cycle_members(steps)):
        name = next(st.name for st in steps if st.key == key)
        problems.append(Problem(key, f"'{name}' is part of a cycle of dependencies"))

    branches = [
        b for b in (s.get(Branch, uuid.UUID(bid)) for bid in workspace.branch_ids) if b is not None
    ]
    cal = calendar_for(s, workspace.organisation_id)
    today = local_date(cal, datetime.now(timezone.utc))
    for st in steps:
        if st.automatic:
            continue
        if st.target_days < 1:
            problems.append(Problem(st.key, f"'{st.name}' needs a target of at least 1 day"))
        owner_role = s.get(Role, st.owner_role_id)
        if owner_role is None or owner_role.department_id != st.department_id:
            problems.append(Problem(
                st.key, f"The owner role of '{st.name}' is not in the step's department"
            ))
        for branch in branches:
            if resolve_owner(s, step=st, branch_id=branch.id, on=today).source == "unowned":
                problems.append(Problem(st.key, f"No one can own '{st.name}' at {branch.name}"))
    return problems
