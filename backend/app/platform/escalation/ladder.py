"""The escalation ladder: when an overdue step moves up to the next level.

Pure functions only (no database access).
"""

import logging
from dataclasses import dataclass, fields, replace
from datetime import date

from app.platform.calendar import WorkCalendar
from app.platform.tenancy.models import Organisation
from app.platform.views.common import overdue_days
from app.platform.workspaces.models import Workspace

logger = logging.getLogger(__name__)

LEVEL_NAMES = {1: "Due", 2: "Late", 3: "With department head", 4: "With management"}


@dataclass(frozen=True)
class Ladder:
    late_after_days: int = 1
    head_after_days: int = 2
    head_after_percent: int = 50
    management_after_days: int = 5
    # Days a step may wait on an external party before it counts as overdue again.
    waiting_cap_days: int = 5


_KEYS = {f.name for f in fields(Ladder)}
MAX_PERCENT = 1000


def _value_problem(key: str, value) -> str | None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        return f"{key} must be a whole number of at least 1"
    if key == "head_after_percent" and value > MAX_PERCENT:
        return f"{key} must be between 1 and {MAX_PERCENT}"
    return None


def validate_ladder(value) -> list[str]:
    """Problems with a ladder override (empty when it can be stored)."""
    if not isinstance(value, dict):
        return ["The ladder must be a set of values"]
    problems: list[str] = []
    for key, v in value.items():
        if key not in _KEYS:
            problems.append(f"Unknown ladder setting {key}")
            continue
        problem = _value_problem(key, v)
        if problem:
            problems.append(problem)
    return problems


def _apply(ladder: Ladder, overrides) -> Ladder:
    """``ladder`` with the valid overrides applied; invalid stored values are ignored
    (with a warning) so a bad setting can never stop escalation."""
    if not overrides:
        return ladder
    if not isinstance(overrides, dict):
        logger.warning("ignoring a ladder override that is not a mapping: %r", overrides)
        return ladder
    good: dict[str, int] = {}
    for key, value in overrides.items():
        if key not in _KEYS:
            continue
        problem = _value_problem(key, value)
        if problem:
            logger.warning("ignoring ladder value %r: %s", value, problem)
            continue
        good[key] = value
    return replace(ladder, **good)


def ladder_for(org: Organisation, workspace: Workspace) -> Ladder:
    """Defaults, overridden key by key by the organisation, then by the workspace."""
    ladder = _apply(Ladder(), (org.settings or {}).get("ladder"))
    return _apply(ladder, workspace.ladder)


def level_for(ladder: Ladder, *, target_days: int, overdue_days: int, due_today: bool) -> int:
    """The highest level reached.

    ``overdue_days`` counts days after the target (negative before it).
    ``due_today`` is true once the target day has arrived, so a step whose target
    has passed with no counted day since (e.g. over a weekend) is still ``Due``.
    """
    if overdue_days < 0 or (overdue_days == 0 and not due_today):
        return 0
    level = 1
    if overdue_days >= ladder.late_after_days:
        level = 2
    if overdue_days >= ladder.head_after_days or (
        overdue_days >= 1 and overdue_days * 100 >= ladder.head_after_percent * target_days
    ):
        level = 3
    if overdue_days >= ladder.management_after_days:
        level = 4
    return level


def level_now(
    ladder: Ladder, cal: WorkCalendar, workspace: Workspace, *, target_days: int,
    target: date | None, today: date,
) -> int:
    """The level a step with ``target`` has reached on ``today`` (0 without a target)."""
    if target is None:
        return 0
    return level_for(
        ladder, target_days=target_days,
        overdue_days=overdue_days(cal, workspace, target, today), due_today=today >= target,
    )
