"""Organisation settings, as the organisation's own admins see and change them."""

from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.orm import Session

from app.platform.audit.service import Actor, _current_organisation, record
from app.platform.errors import NotFound, ValidationFailed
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
    if "time_zone" in cleaned:
        try:
            ZoneInfo(str(cleaned["time_zone"]))
        except (ZoneInfoNotFoundError, ValueError):
            errors["time_zone"] = "Unknown time zone"
    if "working_week" in cleaned:
        days = cleaned["working_week"] or []
        if not days or any(d not in range(1, 8) for d in days) or len(set(days)) != len(days):
            errors["working_week"] = "Choose working days from 1 (Monday) to 7 (Sunday)"
        else:
            cleaned["working_week"] = sorted(days)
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
