"""Template registry: discovers YAML definitions and validates them on load."""
from pathlib import Path

import yaml
from pydantic import ValidationError

from app.platform.templates.schema import TemplateDef

DEFS_DIR = Path(__file__).resolve().parent / "defs"


class TemplateInvalid(Exception):
    def __init__(self, code: str, problems: list[str]):
        self.code = code
        self.problems = list(problems)
        super().__init__(f"template '{code}' is invalid: " + "; ".join(self.problems))


def _find_cycles(steps) -> list[str]:
    deps: dict[str, list[str]] = {}
    prev = None
    for s in steps:
        if s.after is None:
            deps[s.key] = [prev] if prev is not None else []
        else:
            deps[s.key] = list(s.after)
        prev = s.key
    problems, state = [], {}

    def visit(k, path):
        state[k] = 1
        for d in deps.get(k, []):
            if d not in deps:
                continue
            if state.get(d) == 1:
                cyc = path[path.index(d):] + [d] if d in path else [k, d]
                problems.append("cycle in step order: " + " -> ".join(cyc))
            elif d not in state:
                visit(d, path + [d])
        state[k] = 2

    for k in deps:
        if k not in state:
            visit(k, [k])
    return problems


def _validate(t: TemplateDef) -> list[str]:
    p: list[str] = []
    seen, dup = set(), set()
    for s in t.steps:
        (dup if s.key in seen else seen).add(s.key)
    for k in sorted(dup):
        p.append(f"duplicate step key '{k}'")
    for s in t.steps:
        for a in s.after or []:
            if a not in seen:
                p.append(f"step '{s.key}' comes after unknown step '{a}'")
    depts = {d.key: d for d in t.departments}
    stages = {st.key for st in t.stages}
    for s in t.steps:
        if s.stage not in stages:
            p.append(f"step '{s.key}' names unknown stage '{s.stage}'")
        d = depts.get(s.department)
        if d is None:
            p.append(f"step '{s.key}' names unknown department '{s.department}'")
            continue
        roles = {r.name for r in d.roles}
        if s.owner_role not in roles:
            p.append(f"step '{s.key}': owner role '{s.owner_role}' is not in department '{s.department}'")
        if s.alternate_role and s.alternate_role not in roles:
            p.append(f"step '{s.key}': alternate role '{s.alternate_role}' is not in department '{s.department}'")
    lists = {o.name for o in t.option_lists}
    keys = [o.key for o in t.option_lists if o.key]
    for k in sorted({k for k in keys if keys.count(k) > 1}):
        p.append(f"duplicate option list key '{k}'")
    all_fields = list(t.fields) + [f for s in t.steps for f in s.completion_fields]
    for f in all_fields:
        if f.type == "option" and f.option_list not in lists:
            p.append(f"field '{f.key}' names unknown option list '{f.option_list}'")
    if t.on_time.clock == "key_date" and not t.on_time.key_date_field:
        p.append("on_time.key_date_field is required when clock is key_date")
    if t.on_time.key_date_field:
        f = next((f for f in t.fields if f.key == t.on_time.key_date_field), None)
        if f is None or f.type != "date" or not f.key_date:
            p.append(f"on_time.key_date_field '{t.on_time.key_date_field}' must name a date field with key_date: true")
    if not p:
        p.extend(_find_cycles(t.steps))
    else:
        p.extend(c for c in _find_cycles(t.steps) if c not in p)
    return p


def load_text(text: str) -> TemplateDef:
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as e:
        raise TemplateInvalid("?", [f"not valid YAML: {e}"]) from e
    code = str(data.get("code", "?")) if isinstance(data, dict) else "?"
    if not isinstance(data, dict):
        raise TemplateInvalid(code, ["template must be a YAML mapping"])
    try:
        t = TemplateDef.model_validate(data)
    except ValidationError as e:
        raise TemplateInvalid(
            code, [f"{'.'.join(str(x) for x in err['loc'])}: {err['msg']}" for err in e.errors()]
        ) from e
    problems = _validate(t)
    if problems:
        raise TemplateInvalid(code, problems)
    return t


def _load_all(defs_dir: Path = DEFS_DIR) -> dict[tuple[str, int], TemplateDef]:
    found: dict[tuple[str, int], TemplateDef] = {}
    for path in sorted(defs_dir.glob("*/v*.yaml")):
        code, file_version = path.parent.name, path.stem[1:]
        t = load_text(path.read_text(encoding="utf-8"))
        problems = []
        if t.code != code:
            problems.append(f"code '{t.code}' does not match folder '{code}'")
        if not file_version.isdigit() or t.version != int(file_version):
            problems.append(f"version {t.version} does not match filename '{path.name}'")
        if problems:
            raise TemplateInvalid(code, problems)
        found[(t.code, t.version)] = t
    return found


_cache: dict[tuple[str, int], TemplateDef] | None = None


def _all() -> dict[tuple[str, int], TemplateDef]:
    global _cache
    if _cache is None:
        _cache = _load_all()
    return _cache


def get(code: str, version: int | None = None) -> TemplateDef:
    templates = _all()
    versions = [v for (c, v) in templates if c == code]
    if not versions:
        raise KeyError(f"unknown template '{code}'")
    if version is None:
        version = max(versions)
    try:
        return templates[(code, version)]
    except KeyError:
        raise KeyError(f"unknown template '{code}' version {version}") from None


def available() -> list[TemplateDef]:
    latest: dict[str, TemplateDef] = {}
    for (code, version), t in _all().items():
        if code not in latest or version > latest[code].version:
            latest[code] = t
    return sorted((t for t in latest.values() if t.category != "internal"), key=lambda t: t.code)


def versions(code: str) -> list[int]:
    """Every version of ``code``, oldest first (empty when unknown)."""
    return sorted(v for (c, v) in _all() if c == code)
