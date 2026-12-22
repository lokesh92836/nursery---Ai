from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class DeviceRegisterInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    token: str = Field(min_length=10, max_length=4096)
    platform: Literal["web", "android", "ios"] = "web"
    device_name: str = Field(default="", max_length=120)
    user_agent: str = Field(default="", max_length=300)


class DeviceResponse(BaseModel):
    id: str
    platform: str
    device_name: str
    enabled: bool
    created_at: str
    updated_at: str
    last_seen_at: str
