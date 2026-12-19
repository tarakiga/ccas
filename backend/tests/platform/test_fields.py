"""Validating item and completion field values."""

import uuid

import pytest
from sqlalchemy import select

from app.platform.errors import ValidationFailed
from app.platform.fields.validate import LONG_TEXT_MAX, TEXT_MAX, validate_values
from app.platform.org import service as org_service
from app.platform.org.models import OptionValue
from app.platform.workflow.models import FieldDefinition
from tests.platform.helpers import ACTOR, make_branch, make_org, make_person, make_workspace


@pytest.fixture()
def org(db):
    return make_org(db)


@pytest.fixture()
def fields(db, org):
    ws = make_workspace(db, [make_branch(db, org)])
    return list(db.scalars(
        select(FieldDefinition)
        .where(FieldDefinition.workspace_id == ws.id, FieldDefinition.step_id.is_(None))
        .order_by(FieldDefinition.position)
    ))


def _field(key, type_, *, required=False, on_create=True, option_list_id=None):
    return FieldDefinition(
        key=key, label=key.title(), type=type_, required=required, on_create=on_create,
        option_list_id=option_list_id, key_date=False, position=0, group="",
    )


def _errors(db, fields, values, on_create=True):
    with pytest.raises(ValidationFailed) as exc:
        validate_values(db, fields, values, on_create=on_create)
    return exc.value.errors


def test_required_field_missing_is_reported_by_key(db, fields):
    errors = _errors(db, fields, {"summary": "  "})
    assert set(errors) == {"summary", "needed_by"}


def test_archived_option_value_is_refused(db, fields):
    priority = next(f for f in fields if f.key == "priority")
    values = list(db.scalars(
        select(OptionValue).where(OptionValue.list_id == priority.option_list_id)
    ))
    ok = {"summary": "x", "needed_by": "2027-02-01", "priority": str(values[0].id)}
    assert validate_values(db, fields, ok, on_create=True)["priority"] == str(values[0].id)
    org_service.archive_option_value(db, values[0].id, actor=ACTOR)
    assert set(_errors(db, fields, ok)) == {"priority"}
    assert set(_errors(db, fields, {**ok, "priority": str(uuid.uuid4())})) == {"priority"}


def test_money_is_normalised_to_three_places(db, org):
    f = [_field("amount", "money")]
    assert validate_values(db, f, {"amount": "12.5"}, on_create=True) == {"amount": "12.500"}
    assert validate_values(db, f, {"amount": 7}, on_create=True) == {"amount": "7.000"}
    assert set(_errors(db, f, {"amount": "lots"})) == {"amount"}


def test_unknown_keys_and_bad_types_are_reported(db, fields):
    errors = _errors(db, fields, {"summary": 5, "needed_by": "not a date", "colour": "red"})
    assert set(errors) == {"summary", "needed_by", "colour"}


def test_on_create_only_checks_on_create_fields(db, org):
    f = [_field("later", "text", required=True, on_create=False), _field("now", "text")]
    assert validate_values(db, f, {"now": "x"}, on_create=True) == {"now": "x"}
    assert set(_errors(db, f, {"now": "x"}, on_create=False)) == {"later"}


def test_person_number_date_document_and_lines(db, org, fields):
    person = make_person(db, org, "Requester", "Pat")
    gone = make_person(db, org, "Requester", "Gone", status="deactivated")
    f = [
        _field("who", "person"), _field("count", "number"), _field("on", "date"),
        _field("doc", "document"), _field("lines", "lines"),
    ]
    cleaned = validate_values(db, f, {
        "who": str(person.id), "count": "4.5", "on": "2027-01-05", "doc": "files/a.pdf",
        "lines": [{"product_id": "p1", "quantity": 2, "unit_price": "1.5"}],
    }, on_create=True)
    assert cleaned == {
        "who": str(person.id), "count": "4.5", "on": "2027-01-05", "doc": "files/a.pdf",
        "lines": [{"product_id": "p1", "quantity": "2", "unit_price": "1.500"}],
    }
    errors = _errors(db, f, {
        "who": str(gone.id), "count": True, "on": "2027-13-01", "doc": "",
        "lines": [{"product_id": "p1", "quantity": 0, "unit_price": "-1"}],
    })
    assert set(errors) == {"who", "count", "on", "lines"}


# --- limits: text length and 0 or more (the item form's rules) --------------------------------


def test_text_and_long_text_have_a_maximum_length(db, org):
    f = [_field("short", "text"), _field("long", "long_text")]
    ok = {"short": "x" * TEXT_MAX, "long": "y" * LONG_TEXT_MAX}
    assert validate_values(db, f, ok, on_create=True) == ok
    errors = _errors(db, f, {"short": "x" * (TEXT_MAX + 1), "long": "y" * (LONG_TEXT_MAX + 1)})
    assert errors == {
        "short": f"Keep this to {TEXT_MAX} characters or fewer",
        "long": f"Keep this to {LONG_TEXT_MAX} characters or fewer",
    }


def test_number_and_money_must_be_0_or_more(db, org):
    f = [_field("count", "number"), _field("amount", "money")]
    assert validate_values(db, f, {"count": "0", "amount": 0}, on_create=True) == {
        "count": "0", "amount": "0.000",
    }
    errors = _errors(db, f, {"count": "-1", "amount": "-0.5"})
    assert errors == {"count": "Enter 0 or more", "amount": "Enter 0 or more"}


def test_unchanged_stored_values_are_kept_without_checks(db, fields):
    """With ``stored``, a value equal to its stored one is kept as stored: an
    out-of-limit text or an archived option no longer blocks editing another field."""
    priority = next(f for f in fields if f.key == "priority")
    value = db.scalars(
        select(OptionValue).where(OptionValue.list_id == priority.option_list_id)
    ).first()
    stored = {"summary": "x" * (TEXT_MAX + 5), "needed_by": "2027-02-01",
              "priority": str(value.id)}
    org_service.archive_option_value(db, value.id, actor=ACTOR)
    cleaned = validate_values(db, fields, {**stored, "needed_by": "2027-03-01"},
                              on_create=False, stored=stored)
    assert cleaned == {**stored, "needed_by": "2027-03-01"}
    # A changed value is checked as usual.
    errors = _errors_stored(db, fields, {**stored, "summary": "y" * (TEXT_MAX + 1)}, stored)
    assert errors == {"summary": f"Keep this to {TEXT_MAX} characters or fewer"}
    # The required check still runs on the merged values.
    assert set(_errors_stored(db, fields, {**stored, "summary": " "}, stored)) == {"summary"}


def _errors_stored(db, fields, values, stored):
    with pytest.raises(ValidationFailed) as exc:
        validate_values(db, fields, values, on_create=False, stored=stored)
    return exc.value.errors
