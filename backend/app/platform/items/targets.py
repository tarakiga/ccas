"""Target dates for opened steps, in the organisation's calendar."""

from datetime import date

from app.platform.calendar import WorkCalendar, add_days, local_date
from app.platform.items.models import Item
from app.platform.workflow.models import Step
from app.platform.workspaces.models import Workspace


def target_for(
    cal: WorkCalendar,
    workspace: Workspace,
    step: Step,
    *,
    opened_on: date,
    item: Item,
    previous_done_on: date | None,
) -> date | None:
    """When ``step`` should be done, or None for automatic steps.

    The clock comes from ``workspace.on_time``:
    - ``previous_step``: ``target_days`` counted from the day the step opened;
    - ``item_created``: counted from the item's local creation date;
    - ``key_date``: counted from the item's key date, falling back to
      ``previous_step`` when the item has no key date.
    ``previous_done_on`` is accepted for callers that know it; the
    ``previous_step`` clock starts when the step opens, which is that day.
    """
    if step.automatic:
        return None
    mode = workspace.on_time.get("mode", "working")
    clock = workspace.on_time.get("clock", "previous_step")
    start = opened_on
    if clock == "item_created":
        start = local_date(cal, item.created_at)
    elif clock == "key_date" and item.key_date is not None:
        start = item.key_date
    return add_days(cal, start, step.target_days, mode)
