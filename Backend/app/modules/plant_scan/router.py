import base64
import binascii
import json
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.rate_limit import limiter
from app.core.security import Principal, get_current_user

router = APIRouter(prefix="/plant-scan", tags=["plant scan"])


class ScanInput(BaseModel):
    scan_type: Literal["plant", "disease", "pest"]
    image: str = Field(min_length=20, max_length=7_000_000)


@router.post("")
@limiter.limit("10/minute")
async def scan_plant(request: Request, payload: ScanInput, principal: Annotated[Principal, Depends(get_current_user)]):
    settings = get_settings()
    if not settings.openrouter_api_key:
        raise AppError(503, "scan_not_configured", "Plant scanning is not configured. Contact the administrator.")
    validate_image(payload.image)
    instruction = (
        "Analyze this plant image for " + payload.scan_type + ". Only describe what is visible. "
        "If the image is unclear, not a plant, or evidence is insufficient, say so and do not invent a diagnosis. "
        "Give a cautious possible identification, not a definitive diagnosis. Do not give pesticide doses or claim lab confirmation. "
        "Return only a JSON object with keys title (short string), assessment (string), observations (array of short strings), "
        "next_steps (array of short strings), uncertainty (string). Include practical verification steps."
    )
    return await run_vision(payload.image, instruction)


def validate_image(image: str):
    try:
        prefix, encoded = image.split(",", 1)
        signatures = {"data:image/jpeg;base64": (b"\xff\xd8\xff",), "data:image/png;base64": (b"\x89PNG\r\n\x1a\n",), "data:image/webp;base64": (b"RIFF",)}
        raw = base64.b64decode(encoded, validate=True)
        if prefix not in signatures or not raw.startswith(signatures[prefix]) or len(raw) > 5 * 1024 * 1024 or (prefix == "data:image/webp;base64" and raw[8:12] != b"WEBP"):
            raise ValueError("invalid image")
    except (ValueError, binascii.Error):
        raise AppError(422, "invalid_image", "Choose a JPEG, PNG or WebP image up to 5 MB.")


async def run_vision(image: str, instruction: str):
    settings = get_settings()
    if not settings.openrouter_api_key:
        raise AppError(503, "scan_not_configured", "Plant scanning is not configured. Contact the administrator.")
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.post("https://openrouter.ai/api/v1/chat/completions", headers={"Authorization": f"Bearer {settings.openrouter_api_key}", "Content-Type": "application/json"}, json={"model": settings.openrouter_vision_model, "messages": [{"role": "user", "content": [{"type": "text", "text": instruction}, {"type": "image_url", "image_url": {"url": image}}]}], "max_tokens": 900, "temperature": 0.2, "response_format": {"type": "json_object"}})
        if response.status_code == 429:
            raise AppError(503, "scan_busy", "The vision service is busy. Please try again later.")
        if response.status_code == 404:
            raise AppError(502, "scan_model_unavailable", "The configured vision model has no available endpoint. Check the model name and OpenRouter privacy settings, or choose another image-capable model.")
        if response.status_code in (401, 403):
            raise AppError(502, "scan_provider_auth", "OpenRouter rejected the API key or access to this model. Check your API key and account permissions.")
        if response.status_code == 402:
            raise AppError(502, "scan_provider_credits", "OpenRouter reports insufficient credits for this scan. Check your account balance and model pricing.")
        if response.status_code >= 400:
            raise AppError(502, "scan_provider_error", "The vision service could not complete this scan. Please try again or check the configured model.")
        content = response.json()["choices"][0]["message"]["content"]
        result = json.loads(content)
        if not isinstance(result, dict) or not all(isinstance(result.get(key), str) and result[key].strip() for key in ("title", "assessment", "uncertainty")) or not all(isinstance(result.get(key), list) and all(isinstance(item, str) for item in result[key]) for key in ("observations", "next_steps")):
            raise ValueError("invalid result")
        return {key: result[key] for key in ("title", "assessment", "observations", "next_steps", "uncertainty")}
    except httpx.TimeoutException:
        raise AppError(504, "scan_timeout", "The scan took too long. Please try again.")
    except httpx.HTTPError:
        raise AppError(502, "scan_unavailable", "Could not reach the vision service. Please try again.")
    except (ValueError, KeyError, IndexError, TypeError):
        raise AppError(502, "scan_invalid_response", "The vision service returned an incomplete result. Please try again.")
