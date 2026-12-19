"""Validating values against field definitions.

Values are stored in JSONB, so everything is normalised to JSON-safe types:
``number`` and ``money`` as decimal strings (money with exactly 3 places),
``date`` as an ISO date string, ``option`` and ``person`` as id strings,
``lines`` as a list of ``{product_id, quantity, unit_price}`` with decimal
strings. An empty value (None, blank string, empty list) counts as missing.

Limits: ``text`` at most ``TEXT_MAX`` characters, ``long_text`` at most
``LONG_TEXT_MAX``, ``number`` and ``money`` 0 or more. They mirror the item
form and the complete dialog (``frontend/lib/platform/forms/limits.ts``), so the
browser and the API refuse the same values. Values live in JSONB, so there is
no per-field database constraint to add; the typed columns keep their own.

On an edit, ``stored`` holds the values as saved: a value equal to its stored
one is kept as stored and not checked again, so a value saved before a limit
existed, or an option archived since, does not block editing another field.
"""

import uuid
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.errors import ValidationFailed
from app.platform.org.models import OptionValue, Person
from app.platform.workflow.models import FieldDefinition

MONEY_PLACES = Decimal("0.001")
TEXT_MAX = 80
LONG_TEXT_MAX = 2000


class _Bad(Exception):
    pass


def _is_empty(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip()) or value == []


def _decimal(value: Any) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal, str)):
        raise _Bad("Must be a number")
    try:
        d = Decimal(str(value).strip())
    except InvalidOperation:
        raise _Bad("Must be a number") from None
    if not d.is_finite():
        raise _Bad("Must be a number")
    return d


def _at_least_zero(d: Decimal) -> Decimal:
    if d < 0:
        raise _Bad("Enter 0 or more")
    return d


def _money(value: Any) -> str:
    d = _at_least_zero(_decimal(value))
    return str(d.quantize(MONEY_PLACES, rounding=ROUND_HALF_UP))


def _uuid(value: Any) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        raise _Bad("Unknown choice") from None


def _text(value: Any, limit: int | None = None) -> str:
    if not isinstance(value, str):
        raise _Bad("Must be text")
    if limit is not None and len(value) > limit:
        raise _Bad(f"Keep this to {limit} characters or fewer")
    return value


def _date(value: Any) -> str:
    if isinstance(value, date):
        return value.isoformat()
    if not isinstance(value, str):
        raise _Bad("Must be a date")
    try:
        return date.fromisoformat(value.strip()).isoformat()
    except ValueError:
        raise _Bad("Must be a date (YYYY-MM-DD)") from None


def _option(s: Session, field: FieldDefinition, value: Any) -> str:
    value_id = _uuid(value)
    found = s.scalar(select(OptionValue.id).where(
        OptionValue.id == value_id,
        OptionValue.list_id == field.option_list_id,
        OptionValue.archived_at.is_(None),
    ))
    if found is None:
        raise _Bad("Unknown or archived choice")
    return str(value_id)


def _person(s: Session, value: Any) -> str:
    person_id = _uuid(value)
    # Row-level security limits the lookup to the current organisation.
    found = s.scalar(select(Person.id).where(Person.id == person_id, Person.status == "active"))
    if found is None:
        raise _Bad("Unknown or inactive person")
    return str(person_id)


def _lines(value: Any) -> list[dict]:
    if not isinstance(value, list):
        raise _Bad("Must be a list of lines")
    cleaned = []
    for n, line in enumerate(value, start=1):
        if not isinstance(line, dict) or set(line) != {"product_id", "quantity", "unit_price"}:
            raise _Bad(f"Line {n} needs product_id, quantity and unit_price")
        product = line["product_id"]
        if _is_empty(product) or not isinstance(product, (str, uuid.UUID)):
            raise _Bad(f"Line {n}: product is required")
        try:
            quantity = _decimal(line["quantity"])
            price = _decimal(line["unit_price"])
        except _Bad:
            raise _Bad(f"Line {n}: quantity and unit price must be numbers") from None
        if quantity <= 0:
            raise _Bad(f"Line {n}: quantity must be more than 0")
        if price < 0:
            raise _Bad(f"Line {n}: unit price cannot be negative")
        cleaned.append({
            "product_id": str(product),
            "quantity": str(quantity),
            "unit_price": str(price.quantize(MONEY_PLACES, rounding=ROUND_HALF_UP)),
        })
    return cleaned


def _clean(s: Session, field: FieldDefinition, value: Any) -> Any:
    kind = field.type
    if kind == "text":
        return _text(value, TEXT_MAX)
    if kind == "long_text":
        return _text(value, LONG_TEXT_MAX)
    if kind == "document":
        return _text(value).strip()
    if kind == "number":
        return str(_at_least_zero(_decimal(value)))
    if kind == "money":
        return _money(value)
    if kind == "date":
        return _date(value)
    if kind == "option":
        return _option(s, field, value)
    if kind == "person":
        return _person(s, value)
    if kind == "lines":
        return _lines(value)
    raise _Bad(f"Unsupported field type '{kind}'")


def validate_values(
    s: Session, fields: list[FieldDefinition], values: dict, *, on_create: bool,
    stored: dict | None = None,
) -> dict:
    """Cleaned ``values``, or ``ValidationFailed`` with one message per field key.

    With ``on_create`` only fields marked ``on_create`` are accepted and checked;
    otherwise every field in ``fields`` is. Keys not matching an accepted field
    are reported as unknown. Missing optional fields are left out.

    With ``stored`` (an edit), a value equal to its stored value is kept as
    stored without cleaning or checks; the required check still runs.
    """
    stored = stored or {}
    accepted = {f.key: f for f in fields if f.on_create or not on_create}
    errors: dict[str, str] = {}
    cleaned: dict = {}
    for key in values:
        if key not in accepted:
            errors[key] = "Unknown field"
    for key, field in accepted.items():
        value = values.get(key)
        if _is_empty(value):
            if field.required:
                errors[key] = f"{field.label} is required"
            continue
        if key in stored and stored[key] == value:
            cleaned[key] = stored[key]
            continue
        try:
            cleaned[key] = _clean(s, field, value)
        except _Bad as e:
            errors[key] = str(e)
    if errors:
        raise ValidationFailed(errors)
    return cleaned
