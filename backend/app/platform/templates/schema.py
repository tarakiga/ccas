"""Pydantic models describing a workflow template (loaded from YAML)."""
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RoleDef(_Model):
    name: str
    level: str

    @field_validator("level", mode="before")
    @classmethod
    def _level_to_str(cls, v):
        return str(v)


class DeptDef(_Model):
    key: str
    name: str
    roles: list[RoleDef] = Field(default_factory=list)


class OptionListDef(_Model):
    name: str
    values: list[str] = Field(default_factory=list)


class FieldDef(_Model):
    key: str
    label: str
    type: Literal["text", "long_text", "number", "money", "date", "option", "person", "lines", "document"]
    required: bool = False
    group: str = ""
    on_create: bool = False
    option_list: str | None = None
    key_date: bool = False


class StageDef(_Model):
    key: str
    name: str


class StepDef(_Model):
    key: str
    stage: str
    name: str
    department: str
    owner_role: str
    alternate_role: str | None = None
    target_days: int
    after: list[str] | None = None  # None = after the previous step; [] = starts immediately
    critical: bool = False
    automatic: bool = False
    optional: bool = False
    completion_fields: list[FieldDef] = Field(default_factory=list)
    kit: str | None = None


class OnTimeDef(_Model):
    mode: Literal["working", "calendar"]
    clock: Literal["previous_step", "item_created", "key_date"]
    key_date_field: str | None = None
    goal_percent: int
    max_key_date_changes: int


class DeadlineDef(_Model):
    days_after_key_date: int
    cost_per_day: Decimal


class TemplateDef(_Model):
    code: str
    version: int
    name: str
    item_label: str
    item_one: str
    reference_prefix: str
    modules: list[str] = Field(default_factory=list)
    blurb: str = ""
    category: str
    departments: list[DeptDef] = Field(default_factory=list)
    option_lists: list[OptionListDef] = Field(default_factory=list)
    fields: list[FieldDef] = Field(default_factory=list)
    stages: list[StageDef] = Field(default_factory=list)
    steps: list[StepDef] = Field(default_factory=list)
    on_time: OnTimeDef
    deadline: DeadlineDef | None = None
