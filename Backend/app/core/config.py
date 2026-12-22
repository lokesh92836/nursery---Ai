from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: Literal["development", "test", "staging", "production"] = "development"
    app_name: str = "KrishiNest AI API"
    api_prefix: str = "/api/v1"
    log_level: str = "INFO"
    cors_origins: str = ""
    rate_limit_per_minute: int = Field(default=120, ge=1, le=10000)
    redis_url: str | None = None
    trust_proxy_headers: bool = False
    trusted_proxy_ips: str = ""
    max_upload_size_bytes: int = Field(default=10 * 1024 * 1024, ge=1)

    firebase_project_id: str | None = None
    firebase_web_api_key: str | None = None
    google_application_credentials: str | None = None
    firestore_emulator_host: str | None = None
    firebase_auth_emulator_host: str | None = None
    allow_production_writes: bool = False
    local_firebase_fallback: bool | None = None
    local_data_dir: str = ".local-data"

    openrouter_api_key: str | None = None
    openrouter_chat_model: str = "google/gemini-3-flash-preview"
    openrouter_vision_model: str = "google/gemini-3-flash-preview"
    openrouter_speech_model: str = "fish-audio/s3-pro:free"

    supabase_url: str | None = None
    supabase_service_role_key: str | None = None
    supabase_secret_key: str | None = None

    razorpay_key_id: str | None = None
    razorpay_key_secret: str | None = None
    razorpay_webhook_secret: str | None = None

    payment_mode: Literal["demo", "razorpay"] | None = None
    demo_payments_enabled: bool | None = None
    demo_upi_mpin: str = "1234"
    demo_bank_password: str = "demo123"
    demo_otp: str = "1234"

    blockchain_anchor_mode: Literal["local_ledger", "evm_rpc"] = "local_ledger"
    blockchain_network: str = "polygon-amoy-testnet"
    blockchain_rpc_url: str | None = None
    blockchain_contract_address: str | None = None
    blockchain_explorer_base_url: str = "https://amoy.polygonscan.com"

    @property
    def effective_payment_mode(self) -> Literal["demo", "razorpay"]:
        if self.payment_mode is not None:
            return self.payment_mode
        return "demo"

    @property
    def effective_demo_payments_enabled(self) -> bool:
        if self.effective_payment_mode != "demo":
            return False
        if self.app_env == "production":
            return self.demo_payments_enabled is True
        return self.demo_payments_enabled is not False

    def validate_payment_config(self) -> None:
        if self.app_env == "production":
            if self.payment_mode is None:
                raise ValueError("PAYMENT_MODE must be explicitly set to 'demo' or 'razorpay' in production.")
            if self.payment_mode == "demo" and self.demo_payments_enabled is not True:
                raise ValueError("DEMO_PAYMENTS_ENABLED must be explicitly set to true when PAYMENT_MODE=demo in production.")

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def firebase_configured(self) -> bool:
        if self.google_application_credentials:
            return Path(self.google_application_credentials).expanduser().is_file()
        return bool(self.firebase_project_id)

    @property
    def supabase_configured(self) -> bool:
        return bool(self.supabase_url and self.supabase_admin_key)

    @property
    def supabase_admin_key(self) -> str | None:
        return self.supabase_secret_key or self.supabase_service_role_key


@lru_cache
def get_settings() -> Settings:
    return Settings()
