from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ShedInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    capacity: int = Field(gt=0, le=10000000)
    structure_type: Literal["shed", "polyhouse", "shade_net"] = "shed"
    is_sample: bool = False
    sections: list[str] = Field(min_length=1, max_length=100)
    photo_file_ids: list[str] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def validate_sections(self):
        self.sections = [section.strip() for section in self.sections]
        if any(not section or len(section) > 80 for section in self.sections):
            raise ValueError("Each section needs a name of at most 80 characters.")
        if len({section.casefold() for section in self.sections}) != len(self.sections):
            raise ValueError("Section names must be unique.")
        return self


class BatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    batch_name: str = Field(default="", max_length=120)
    crop: str = Field(min_length=1, max_length=100)
    variety: str = Field(min_length=1, max_length=100)
    sowing_date: date
    planting_date: date | None = None
    expected_ready_date: date | None = None
    seasonal_suitability: str = Field(default="", max_length=200)
    seed_quantity: int = Field(gt=0, le=10000000)
    germinated_count: int = Field(ge=0, le=10000000)
    plant_count: int = Field(ge=0, le=10000000)
    tray_count: int | None = Field(default=None, gt=0, le=10000000)
    plants_per_tray: int | None = Field(default=None, gt=0, le=10000000)
    growth_stage: Literal["sown", "germination", "seedling", "ready"]
    shed_id: str = Field(min_length=1, max_length=80, pattern=r"^[a-zA-Z0-9_-]+$")
    section: str = Field(min_length=1, max_length=80)
    status: Literal["active", "closed"] = "active"
    is_sample: bool = False
    seed_lot_id: str | None = Field(default=None, max_length=80, pattern=r"^[a-zA-Z0-9_-]+$")
    photo_file_ids: list[str] = Field(default_factory=list, max_length=5)
    notes: str = Field(default="", max_length=2000)
    revision: int | None = Field(default=None, ge=1)

    @field_validator("seed_lot_id", mode="before")
    @classmethod
    def normalize_seed_lot_id(cls, value):
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def validate_counts(self):
        if self.germinated_count > self.seed_quantity:
            raise ValueError("Germinated count cannot exceed seeds sown.")
        if self.plant_count > self.germinated_count:
            raise ValueError("Current plants cannot exceed germinated count.")
        if (self.tray_count is None) != (self.plants_per_tray is None):
            raise ValueError("Enter both tray count and plants per tray.")
        if self.tray_count is not None and self.plant_count > self.tray_count * self.plants_per_tray:
            raise ValueError("Current plants cannot exceed total tray capacity.")
        return self


class OrderInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    batch_id: str = Field(min_length=1, max_length=80, pattern=r"^[a-zA-Z0-9]+$")
    customer_name: str = Field(min_length=1, max_length=120)
    quantity: int = Field(gt=0, le=10000000)
    notes: str = Field(default="", max_length=1000)


class IssueInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=2, max_length=150)
    owner: str = Field(min_length=1, max_length=120)
    status: Literal["open", "resolved"] = "open"
    order_id: str | None = Field(default=None, max_length=80, pattern=r"^[a-zA-Z0-9]+$")
    notes: str = Field(default="", max_length=1000)


class SeedLotInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)
    crop: str = Field(min_length=1, max_length=100)
    variety: str = Field(min_length=1, max_length=100)
    category: Literal["vegetable", "fruit", "flower", "spice", "cereal", "pulse", "oilseed", "medicinal", "forest", "plantation", "other"]
    supplier: str = Field(default="", max_length=150)
    lot_number: str = Field(default="", max_length=100)
    quantity: float = Field(ge=0, le=100000000)
    unit: Literal["seeds", "kg"]
    low_stock_threshold: float | None = Field(default=None, ge=0, le=100000000)
    germination_rate: float | None = Field(default=None, ge=0, le=100)
    purity_percent: float | None = Field(default=None, ge=0, le=100)
    grade: Literal["ungraded", "A", "B", "C"] = "ungraded"
    grade_checked_on: date | None = None
    grade_notes: str = Field(default="", max_length=1000)
    expiry_date: date | None = None
    notes: str = Field(default="", max_length=1000)

    @model_validator(mode="after")
    def validate_counts(self):
        if self.unit == "seeds" and (not self.quantity.is_integer() or (self.low_stock_threshold is not None and not self.low_stock_threshold.is_integer())):
            raise ValueError("Seed counts must be whole numbers.")
        if self.grade != "ungraded" and (self.grade_checked_on is None or not self.grade_notes):
            raise ValueError("A manually assigned grade requires an inspection date and notes.")
        return self


class SeedLotUpdate(SeedLotInput):
    revision: int = Field(ge=1)


class MapPoint(BaseModel):
    lat: float = Field(ge=-85, le=85, allow_inf_nan=False)
    lng: float = Field(ge=-180, le=180, allow_inf_nan=False)


class MapStructure(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    kind: Literal["polyhouse", "shed", "shade_net", "path", "water_tank", "storage", "packing", "gate"]
    shed_id: str | None = Field(default=None, max_length=80)
    lat: float = Field(ge=-85, le=85, allow_inf_nan=False)
    lng: float = Field(ge=-180, le=180, allow_inf_nan=False)
    width: float = Field(gt=0, le=10000, allow_inf_nan=False)
    height: float = Field(gt=0, le=10000, allow_inf_nan=False)
    rotation: float = Field(ge=-360, le=360, allow_inf_nan=False)
    corners: list[MapPoint] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_corners(self):
        if self.corners and len(self.corners) < 3:
            raise ValueError("A marked structure needs at least three corners.")
        return self


class NurseryLayoutInput(BaseModel):
    center: MapPoint
    zoom: int = Field(ge=2, le=20)
    boundary: list[MapPoint] = Field(default_factory=list, max_length=100)
    structures: list[MapStructure] = Field(default_factory=list, max_length=200)


class IrrigationPoint(BaseModel):
    x: float = Field(ge=0, le=1, allow_inf_nan=False)
    y: float = Field(ge=0, le=1, allow_inf_nan=False)


class IrrigationLine(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=100)
    start: IrrigationPoint
    end: IrrigationPoint
    batch_id: str | None = Field(default=None, max_length=80, pattern=r"^[a-zA-Z0-9]+$")
    emitter_count: int = Field(ge=1, le=100000)
    emitter_flow_lph: float = Field(gt=0, le=10000)
    minutes_per_cycle: float = Field(gt=0, le=1440)
    cycles_per_day: int = Field(ge=1, le=24)
    start_time: str = Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    interval_minutes: int | None = Field(default=None, ge=1, le=1439)

    @model_validator(mode="after")
    def validate_schedule(self):
        if self.cycles_per_day > 1:
            if self.interval_minutes is None:
                raise ValueError("Enter the interval between cycles.")
            hours, minutes = map(int, self.start_time.split(":"))
            if hours * 60 + minutes + (self.cycles_per_day - 1) * self.interval_minutes >= 1440:
                raise ValueError("All scheduled cycles must start within the same day.")
            if self.minutes_per_cycle > self.interval_minutes:
                raise ValueError("Cycle duration cannot exceed the interval between cycles.")
        return self


class IrrigationPlanInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lines: list[IrrigationLine] = Field(default_factory=list, max_length=100)


class GerminationEstimateInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    crop: str = Field(min_length=1, max_length=100)
    variety: str = Field(default="", max_length=100)
    seed_lot_id: str | None = Field(default=None, max_length=80, pattern=r"^[a-zA-Z0-9_-]+$")
    sowing_date: date | None = None
    seasonal_suitability: str = Field(default="", max_length=200)
    seed_quantity: int = Field(default=100, gt=0, le=10000000)

    @field_validator("seed_lot_id", mode="before")
    @classmethod
    def normalize_estimate_seed_lot_id(cls, value):
        if isinstance(value, str) and not value.strip():
            return None
        return value

