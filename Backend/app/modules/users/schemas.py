from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class NurseryDetails(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    nursery_name: str = Field(min_length=2, max_length=120)
    owner_name: str = Field(min_length=2, max_length=120)
    registration_number: str = Field(min_length=2, max_length=100)
    years_in_operation: int = Field(ge=0, le=200)
    address_line: str = Field(min_length=2, max_length=200)
    village_town: str = Field(min_length=2, max_length=120)
    mandal_taluk: str = Field(min_length=2, max_length=120)
    district: str = Field(min_length=2, max_length=120)
    state: str = Field(min_length=2, max_length=120)
    pin_code: str = Field(pattern=r"^\d{6}$")
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    phone_number: str = Field(min_length=5, max_length=30)
    whatsapp_number: str | None = Field(default=None, min_length=5, max_length=30)
    nursery_type: Literal["retail", "wholesale", "both"]
    categories: list[Literal["fruit", "vegetable", "ornamental", "medicinal", "forest", "plantation"]] = Field(min_length=1, max_length=6)
    specialties: str = Field(min_length=2, max_length=500)
    production_capacity: int = Field(ge=0, le=100000000)
    capacity_period: Literal["month", "season"]
    delivery_available: bool = False
    delivery_radius_km: float | None = Field(default=None, gt=0, le=10000)
    photo_file_ids: list[str] = Field(default_factory=list, max_length=5)
    document_file_ids: list[str] = Field(default_factory=list, max_length=5)
    operating_hours: str = Field(default="", max_length=200)
    facilities: str = Field(default="", max_length=500)
    team_contacts: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def validate_details(self) -> "NurseryDetails":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Provide both latitude and longitude, or leave both blank.")
        if not self.delivery_available and self.delivery_radius_km is not None:
            raise ValueError("Delivery radius requires delivery to be available.")
        return self


class NotificationPreferences(BaseModel):
    model_config = ConfigDict(extra="forbid")
    orders: bool = True
    planting: bool = True
    seeds: bool = True
    spaces: bool = True
    issues: bool = True


class UserProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    display_name: str | None = Field(default=None, min_length=1, max_length=100)
    phone_number: str | None = Field(default=None, min_length=5, max_length=30)
    photo_url: str | None = Field(default=None, max_length=2048)
    photo_file_id: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9-]+$")
    notification_preferences: NotificationPreferences | None = None
    preferred_language: Literal["en", "te", "hi", "ta", "kn", "ml", "mr", "bn", "gu", "pa", "sa", "ur", "es", "ja", "ko", "zh-CN", "or", "as", "ne", "fr", "de", "it", "ru"] = "en"
    nursery_details: NurseryDetails | None = None


class UserProfilePatch(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    display_name: str | None = Field(default=None, min_length=1, max_length=100)
    phone_number: str | None = Field(default=None, min_length=5, max_length=30)
    photo_url: str | None = Field(default=None, max_length=2048)
    photo_file_id: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9-]+$")
    notification_preferences: NotificationPreferences | None = None
    preferred_language: Literal["en", "te", "hi", "ta", "kn", "ml", "mr", "bn", "gu", "pa", "sa", "ur", "es", "ja", "ko", "zh-CN", "or", "as", "ne", "fr", "de", "it", "ru"] | None = None
    nursery_details: NurseryDetails | None = None

    @model_validator(mode="after")
    def require_a_change(self) -> "UserProfilePatch":
        if not self.model_fields_set:
            raise ValueError("At least one profile field must be provided.")
        return self


class UserProfileResponse(BaseModel):
    uid: str
    email: str | None
    email_verified: bool
    role: str
    status: str
    display_name: str | None
    phone_number: str | None
    photo_url: str | None
    preferred_language: str
    photo_file_id: str | None = None
    notification_preferences: NotificationPreferences | None = None
    created_at: str
    updated_at: str
    verified: bool = False
    verification_status: Literal["unverified", "pending", "approved", "rejected"] = "unverified"
    verification_reason: str | None = None
    verified_at: str | None = None
    nursery_details: NurseryDetails | None = None
