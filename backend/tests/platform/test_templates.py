import pytest

from app.platform.templates import registry
from app.platform.templates.registry import TemplateInvalid

BASE = """
code: t
version: 1
name: T
item_label: Items
item_one: Item
reference_prefix: T
modules: [workflow]
blurb: test
category: test
departments:
  - key: d1
    name: Dept
    roles:
      - {name: Doer, level: 2}
      - {name: Boss, level: 3}
option_lists:
  - {name: Kinds, values: [A, B]}
fields:
  - {key: due, label: Due, type: date, key_date: true}
stages:
  - {key: s, name: S}
steps:
%s
on_time:
  mode: working
  clock: previous_step
  goal_percent: 90
  max_key_date_changes: 1
"""


def step(key, after="", role="Doer", extra=""):
    a = f", after: {after}" if after else ""
    return (f"  - {{key: {key}, stage: s, name: {key}, department: d1, owner_role: {role}, "
            f"target_days: 1{a}{extra}}}")


def tpl(*steps):
    return BASE % "\n".join(steps)


def test_starter_template_loads():
    t = registry.get("starter")
    assert t.version == 1 and t.category == "internal"
    assert [d.name for d in t.departments] == ["Requests", "Review"]
    assert [(r.name, r.level) for r in t.departments[0].roles] == [("Requester", "2"), ("Requests lead", "3")]
    keys = [s.key for s in t.steps]
    assert keys == ["submitted", "checked", "approved", "closed"]
    approved = t.steps[2]
    assert approved.critical and approved.after == ["checked"]
    assert t.steps[3].automatic
    assert t.steps[0].after is None
    lists = {o.name: o for o in t.option_lists}
    assert lists["Priorities"].key is None
    assert [o.key for o in t.option_lists if o.key] == [
        "item_status", "risk_level", "escalation_level", "urgency", "waiting_on", "delay_reason",
    ]
    assert [v.label for v in lists["Waiting on"].values] == [
        "Supplier", "Bank", "Client", "Regulator", "Other",
    ]
    assert [v.label for v in lists["Delay reason"].values] == [
        "Waiting on information", "Workload", "Waiting on approval", "Other",
    ]
    assert all(v.colour for o in t.option_lists if o.key for v in o.values)
    assert [f.label for f in t.fields if f.key_date] == ["Needed by"]


def test_get_unknown_raises():
    with pytest.raises(KeyError):
        registry.get("nope")


def test_cycle_in_after_is_rejected():
    with pytest.raises(TemplateInvalid) as e:
        registry.load_text(tpl(step("a", "[b]"), step("b", "[a]")))
    msg = str(e.value)
    assert "a" in msg and "b" in msg and "cycle" in msg.lower()


def test_implicit_previous_step_counts_in_cycle():
    with pytest.raises(TemplateInvalid):
        registry.load_text(tpl(step("a", "[b]"), step("b")))


def test_empty_after_means_start_immediately():
    t = registry.load_text(tpl(step("a", "[]"), step("b", "[]")))
    assert t.steps[0].after == []


def test_unknown_owner_role_is_rejected():
    with pytest.raises(TemplateInvalid) as e:
        registry.load_text(tpl(step("a", role="Ghost")))
    assert "Ghost" in str(e.value)


def test_collects_all_problems():
    with pytest.raises(TemplateInvalid) as e:
        registry.load_text(tpl(step("a", role="Ghost"), step("a", "[zzz]", role="Phantom")))
    p = e.value.problems
    assert len(p) >= 4
    assert e.value.code == "t"


def test_unknown_option_list_and_key_date_field():
    text = tpl(step("a")).replace(
        "fields:\n", "fields:\n  - {key: k, label: K, type: option, option_list: Missing}\n"
    ).replace(
        "clock: previous_step", "clock: key_date\n  key_date_field: k")
    with pytest.raises(TemplateInvalid) as e:
        registry.load_text(text)
    joined = " ".join(e.value.problems)
    assert "Missing" in joined and "key_date_field" in joined


def test_internal_templates_are_not_available():
    assert "starter" not in [t.code for t in registry.available()]
    assert registry.get("starter").code == "starter"
