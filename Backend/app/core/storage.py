from functools import lru_cache

from supabase import Client, create_client

from app.core.config import get_settings
from app.core.errors import AppError


@lru_cache
def get_supabase_client() -> Client:
    settings = get_settings()
    if not settings.supabase_configured:
        raise AppError(503, "storage_not_configured", "Object storage is not configured.")
    return create_client(settings.supabase_url, settings.supabase_admin_key)
