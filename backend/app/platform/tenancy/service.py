"""Organisation settings, as the organisation's own admins see and change them."""

from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, _current_organisation, record
from app.platform.errors import NotFound, ValidationFailed
from app.platform.escalation.ladder import validate_ladder
from app.platform.tenancy.models import Organisation

AREA = "Organisation"

LABELS = {
    "display_name": "Display name",
    "tagline": "Tagline",
    "logo_url": "Logo",
    "colours": "Colours",
    "time_zone": "Time zone",
    "working_week": "Working week",
    "settings": "Settings",
}


def current_organisation(s: Session) -> Organisation:
    org = s.get(Organisation, _current_organisation(s))
    if org is None:
        raise NotFound("organisation not found")
    return org


def logo_url_problem(value) -> str | None:
    """Why ``value`` cannot be a logo address (``None`` when it can, or is empty)."""
    if value is None:
        return None
    if not isinstance(value, str):
        return "Enter an https:// address"
    try:
        parts = urlsplit(value.strip())
    except ValueError:
        return "Enter an https:// address"
    if parts.scheme != "https" or not parts.hostname or any(c.isspace() for c in value.strip()):
        return "Enter an https:// address"
    if len(value) > 2000:
        return "Keep the address under 2000 characters"
    return None


def time_zone_problem(value) -> str | None:
    try:
        ZoneInfo(str(value))
    except (ZoneInfoNotFoundError, ValueError):
        return "Unknown time zone"
    return None


def working_week_problem(days) -> str | None:
    days = days or []
    if (not days or any(not isinstance(d, int) or d not in range(1, 8) for d in days)
            or len(set(days)) != len(days)):
        return "Choose working days from 1 (Monday) to 7 (Sunday)"
    return None


def _check(changes: dict) -> dict:
    errors: dict[str, str] = {}
    cleaned = dict(changes)
    if "display_name" in cleaned:
        name = (cleaned["display_name"] or "").strip()
        if not name:
            errors["display_name"] = "Name is required"
        elif len(name) > 200:
            errors["display_name"] = "Keep the name under 200 characters"
        cleaned["display_name"] = name
    if "tagline" in cleaned:
        cleaned["tagline"] = (cleaned["tagline"] or "").strip() or None
        if cleaned["tagline"] and len(cleaned["tagline"]) > 300:
            errors["tagline"] = "Keep the tagline under 300 characters"
    if "logo_url" in cleaned:
        if isinstance(cleaned["logo_url"], str):
            cleaned["logo_url"] = cleaned["logo_url"].strip() or None
        problem = logo_url_problem(cleaned["logo_url"])
        if problem:
            errors["logo_url"] = problem
    for attr in ("colours", "settings"):
        if attr in cleaned and not isinstance(cleaned[attr], dict):
            errors[attr] = "Provide a set of values; send {} to clear them"
    if isinstance(cleaned.get("settings"), dict) and "ladder" in cleaned["settings"]:
        problems = validate_ladder(cleaned["settings"]["ladder"])
        if problems:
            errors["settings.ladder"] = "; ".join(problems)
    if "time_zone" in cleaned:
        problem = time_zone_problem(cleaned["time_zone"])
        if problem:
            errors["time_zone"] = problem
    if "working_week" in cleaned:
        problem = working_week_problem(cleaned["working_week"])
        if problem:
            errors["working_week"] = problem
        else:
            cleaned["working_week"] = sorted(cleaned["working_week"])
    if errors:
        raise ValidationFailed(errors)
    return cleaned


def update_organisation(s: Session, *, actor: Actor, changes: dict) -> Organisation:
    unknown = sorted(set(changes) - set(LABELS))
    if unknown:
        raise ValidationFailed({k: "This cannot be changed" for k in unknown})
    org = current_organisation(s)
    audit = []
    for attr, new in _check(changes).items():
        old = getattr(org, attr)
        if old != new:
            audit.append((LABELS[attr], old, new))
            setattr(org, attr, new)
    s.flush()
    if audit:
        record(
            s, actor=actor, area=AREA, entity="Organisation", entity_id=org.id,
            entity_label=org.display_name, action="Settings changed", changes=audit,
        )
    return org
