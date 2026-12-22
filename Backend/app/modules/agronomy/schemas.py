from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


SampleKind = Literal["field_soil", "nursery_media"]
MediaType = Literal[
    "soil",
    "cocopeat",
    "vermiculite",
    "perlite",
    "potting_mix",
    "red_soil",
    "black_cotton",
]
FertigationStage = Literal[
    "sown",
    "germination",
    "seedling",
    "hardening",
    "field_basal",
    "vegetative",
    "flowering",
]


class SoilTestExtractInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    file_id: str | None = Field(default=None, max_length=120, pattern=r"^[A-Za-z0-9_-]+$")
    image_data_uri: str | None = Field(default=None, min_length=20, max_length=7_000_000)
    sample_kind: SampleKind = "nursery_media"
    media_type: MediaType = "cocopeat"


class SoilTestInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)
    sample_kind: SampleKind = "field_soil"
    media_type: MediaType = "soil"
    label: str = Field(min_length=1, max_length=120)
    field_id: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    shed_id: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    batch_id: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    lab_name: str = Field(default="", max_length=120)
    test_date: date | None = None
    report_file_id: str | None = Field(default=None, max_length=120, pattern=r"^[A-Za-z0-9_-]+$")
    ph: float = Field(ge=0.0, le=14.0)
    ec_ds_m: float | None = Field(default=None, ge=0.0, le=30.0)
    organic_carbon_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    nitrogen_kg_ha: float = Field(ge=0.0, le=5000.0)
    phosphorus_kg_ha: float = Field(ge=0.0, le=2000.0)
    potassium_kg_ha: float = Field(ge=0.0, le=5000.0)
    calcium_ppm: float | None = Field(default=None, ge=0.0, le=50000.0)
    magnesium_ppm: float | None = Field(default=None, ge=0.0, le=20000.0)
    sulfur_ppm: float | None = Field(default=None, ge=0.0, le=10000.0)
    zinc_ppm: float | None = Field(default=None, ge=0.0, le=2000.0)
    iron_ppm: float | None = Field(default=None, ge=0.0, le=5000.0)
    manganese_ppm: float | None = Field(default=None, ge=0.0, le=2000.0)
    copper_ppm: float | None = Field(default=None, ge=0.0, le=1000.0)
    boron_ppm: float | None = Field(default=None, ge=0.0, le=1000.0)
    porosity_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    notes: str = Field(default="", max_length=1000)
    revision: int = Field(default=0, ge=0)


class FertigationCalcInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)
    mode: Literal["nursery_tray", "field_crop"] = "nursery_tray"
    crop: str = Field(min_length=1, max_length=80)
    rootstock: str = Field(default="", max_length=120)
    stage: FertigationStage = "seedling"
    tray_count: int = Field(default=50, ge=1, le=500000)
    plants_per_tray: int = Field(default=98, ge=1, le=512)
    area_acres: float = Field(default=1.0, gt=0.0, le=5000.0)
    soil_test_id: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    ph: float | None = Field(default=None, ge=0.0, le=14.0)
    ec_ds_m: float | None = Field(default=None, ge=0.0, le=30.0)
    water_ec_ds_m: float | None = Field(default=None, ge=0.0, le=10.0)
    nitrogen_kg_ha: float | None = Field(default=None, ge=0.0, le=5000.0)
    phosphorus_kg_ha: float | None = Field(default=None, ge=0.0, le=2000.0)
    potassium_kg_ha: float | None = Field(default=None, ge=0.0, le=5000.0)
    organic_priority: bool = False


class SaveFertigationPlanInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=140)
    request: FertigationCalcInput


class CropRecommendInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)
    soil_test_id: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    field_id: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    ph: float | None = Field(default=None, ge=0.0, le=14.0)
    ec_ds_m: float | None = Field(default=None, ge=0.0, le=30.0)
    nitrogen_kg_ha: float | None = Field(default=None, ge=0.0, le=5000.0)
    phosphorus_kg_ha: float | None = Field(default=None, ge=0.0, le=2000.0)
    potassium_kg_ha: float | None = Field(default=None, ge=0.0, le=5000.0)
    season: Literal["kharif", "rabi", "zaid"] = "rabi"
    water_source: Literal["borewell", "canal", "rainfed", "drip", "other"] = "borewell"
    temperature_c: float | None = Field(default=None, ge=-5.0, le=55.0)
    rainfall_mm: float | None = Field(default=None, ge=0.0, le=5000.0)
    protected_cultivation: bool = False
    district: str = Field(default="", max_length=80)
    state: str = Field(default="", max_length=80)
