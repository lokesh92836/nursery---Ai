from fastapi import APIRouter
from pydantic import BaseModel

from app.core.config import get_settings

router = APIRouter(prefix="/health", tags=["health"])


class Readiness(BaseModel):
    status: str
    integrations: dict[str, str]


@router.get("/live")
def liveness() -> dict[str, str]:
    return {"status": "alive"}


@router.get("/ready", response_model=Readiness)
def readiness() -> Readiness:
    settings = get_settings()
    return Readiness(
        status="ready",
        integrations={
            "firebase": "configured" if settings.firebase_configured else "not_configured",
            "supabase_storage": (
                "configured" if settings.supabase_configured else "not_configured"
            ),
        },
    )
