"""The escalation ladder: when an overdue step moves up to the next level.

Pure functions only (no database access).
"""

from dataclasses import dataclass, fields, replace

from app.platform.tenancy.models import Organisation
from app.platform.workspaces.models import Workspace

LEVEL_NAMES = {1: "Due", 2: "Late", 3: "With department head", 4: "With management"}


@dataclass(frozen=True)
class Ladder:
    late_after_days: int = 1
    head_after_days: int = 2
    head_after_percent: int = 50
    management_after_days: int = 5


_KEYS = {f.name for f in fields(Ladder)}


def _apply(ladder: Ladder, overrides: dict | None) -> Ladder:
    if not overrides:
        return ladder
    return replace(ladder, **{k: int(v) for k, v in overrides.items() if k in _KEYS})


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
