from datetime import datetime, timezone
from hashlib import sha256
import re
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Query, Request, Response
from google.api_core.exceptions import GoogleAPICallError
from google.cloud import firestore
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.pagination import MAX_PAGE_LIMIT, paginate_records
from app.core.rate_limit import api_rate_limit, limiter
from app.core.roles import normalize_role
from app.core.security import Principal, get_current_user, require_roles
from app.modules.files.repository import FileRepository
from app.modules.files.service import FileService
from app.modules.notifications.service import dispatch_push_notification, write_in_app_notification

router = APIRouter(prefix="/marketplace/plant-requests", tags=["plant requests"])
farmer = require_roles("farmer")
nursery = require_roles("nursery")


def now():
    return datetime.now(timezone.utc).isoformat()


def _nursery_profiles(db):
    collection = db.collection("users")
    profiles = {}
    for role in ("nursery", "nursery_owner"):
        for profile in collection.where("role", "==", role).stream():
            profiles[profile.id] = profile
    return profiles.values()


class PlantRequestInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    nursery_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    crop: str = Field(min_length=1, max_length=100)
    variety: str = Field(default="", max_length=100)
    quantity: int = Field(gt=0, le=10000000)
    needed_within_days: int = Field(gt=0, le=3650)
    farmer_name: str = Field(min_length=1, max_length=120)
    notes: str = Field(default="", max_length=1000)


class PlantRequestUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    status: Literal["confirmed", "growing", "ready", "delivered", "rejected", "cancelled"] | None = None
    message: str = Field(default="", max_length=1000)
    photo_file_ids: list[str] = Field(default_factory=list, max_length=5)

    @field_validator("photo_file_ids")
    @classmethod
    def validate_photo_ids(cls, value: list[str]) -> list[str]:
        for file_id in value:
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", file_id):
                raise ValueError("Invalid photo file ID.")
        return value


def _find_nursery(db, nursery_id):
    for profile in _nursery_profiles(db):
        owner_uid = profile.id
        details = profile.to_dict() or {}
        if sha256(owner_uid.encode()).hexdigest() != nursery_id:
            continue
        nursery_details = details.get("nursery_details") or {}
        if (
            normalize_role(details.get("role", "")) == "nursery"
            and details.get("status", "active") == "active"
            and isinstance(nursery_details, dict)
            and nursery_details.get("nursery_name")
        ):
            return owner_uid, nursery_details["nursery_name"]
    raise AppError(404, "nursery_not_found", "Choose an active nursery profile.")


def _verify_photos(uid, file_ids):
    if not file_ids:
        return
    files = FileRepository()
    for file_id in file_ids:
        metadata = files.get_file(file_id)
        if (
            not metadata
            or metadata.get("owner_uid") != uid
            or metadata.get("bucket") not in {"nursery-images", "seedling-images"}
            or metadata.get("status") != "available"
            or metadata.get("content_type") not in {"image/jpeg", "image/png", "image/webp"}
        ):
            raise AppError(422, "invalid_photo", "Attach only available nursery or seedling photos from your account.")


def _public_request(record, request_id):
    result = {key: value for key, value in record.items() if key not in {"farmer_uid", "nursery_uid"}}
    result["updates"] = [
        {key: value for key, value in item.items() if key != "actor_uid"}
        for item in record.get("updates", [])
    ]
    result["id"] = request_id
    return result


@router.post("", status_code=201)
@limiter.limit(api_rate_limit())
def create_plant_request(
    request: Request,
    payload: PlantRequestInput,
    principal: Annotated[Principal, Depends(farmer)],
):
    ensure_database_writes_enabled()
    db = get_firestore_client()
    try:
        nursery_uid, nursery_name = _find_nursery(db, payload.nursery_id)
        ref = db.collection("plant_requests").document(payload.request_id)
        timestamp = now()
        record = {
            **payload.model_dump(),
            "nursery_uid": nursery_uid,
            "nursery_name": nursery_name,
            "farmer_uid": principal.uid,
            "status": "requested",
            "updates": [],
            "farmer_unread": 0,
            "nursery_unread": 0,
            "created_at": timestamp,
            "updated_at": timestamp,
        }

        @firestore.transactional
        def create(transaction):
            existing = ref.get(transaction=transaction)
            if existing.exists:
                previous = existing.to_dict()
                if previous.get("farmer_uid") != principal.uid:
                    raise AppError(409, "request_conflict", "This request ID is already in use.")
                original = {key: value for key, value in record.items() if key not in {"status", "updates", "farmer_unread", "nursery_unread", "created_at", "updated_at"}}
                if any(previous.get(key) != value for key, value in original.items()):
                    raise AppError(409, "request_conflict", "This request was already submitted with different details.")
                return _public_request(previous, ref.id), False
            transaction.set(ref, record)
            return _public_request(record, ref.id), True

        created_item, created_now = create(db.transaction())
        if created_now:
            write_in_app_notification(db, nursery_uid, alert_type="plant_request_created", title=f"New plant request: {payload.crop}", body=f"{payload.farmer_name} requested {payload.quantity} plants within {payload.needed_within_days} days.", route="/plant-requests")
            dispatch_push_notification(
                nursery_uid,
                category="orders",
                title=f"New plant request: {payload.crop}",
                body=f"{payload.farmer_name} requested {payload.quantity} plants within {payload.needed_within_days} days.",
                data={"route": "/plant-requests", "request_id": payload.request_id},
            )
        return created_item
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The plant request could not be saved.") from exc


@router.get("")
@limiter.limit(api_rate_limit())
def list_plant_requests(
    request: Request,
    response: Response,
    principal: Annotated[Principal, Depends(get_current_user)],
    limit: int | None = Query(default=None, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=512),
):
    if principal.role not in {"farmer", "nursery"}:
        raise AppError(403, "permission_denied", "Your role cannot access plant requests.")
    field = "farmer_uid" if principal.role == "farmer" else "nursery_uid"
    try:
        records = [
            _public_request(snapshot.to_dict(), snapshot.id)
            for snapshot in get_firestore_client().collection("plant_requests").where(field, "==", principal.uid).stream()
        ]
        ordered = sorted(records, key=lambda item: item.get("created_at", ""), reverse=True)
        return paginate_records(ordered, limit=limit, cursor=cursor, response=response)
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Plant requests could not be loaded.") from exc


@router.get("/nurseries")
@limiter.limit(api_rate_limit())
def list_plant_request_nurseries(request: Request):
    try:
        profiles = _nursery_profiles(get_firestore_client())
        nurseries = []
        for profile in profiles:
            data = profile.to_dict() or {}
            details = data.get("nursery_details") or {}
            if not isinstance(details, dict):
                continue
            if normalize_role(data.get("role", "")) != "nursery":
                continue
            raw_name = details.get("nursery_name", "")
            name = raw_name.strip() if isinstance(raw_name, str) else ""
            if data.get("status", "active") != "active" or not name:
                continue
            location_parts = [details.get("village_town"), details.get("district"), details.get("state")]
            location = ", ".join(dict.fromkeys(
                part.strip() for part in location_parts if isinstance(part, str) and part.strip()
            ))
            nurseries.append({
                "id": sha256(profile.id.encode()).hexdigest(),
                "name": name,
                "location": location,
            })
        return sorted(nurseries, key=lambda item: item["name"].casefold())
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The nursery directory is unavailable.") from exc


@router.patch("/{request_id}")
@limiter.limit(api_rate_limit())
def update_plant_request(
    request: Request,
    request_id: str,
    payload: PlantRequestUpdate,
    principal: Annotated[Principal, Depends(get_current_user)],
):
    if len(request_id) != 32 or any(char not in "0123456789abcdef" for char in request_id):
        raise AppError(404, "request_not_found", "Plant request not found.")
    if principal.role not in {"farmer", "nursery"}:
        raise AppError(403, "permission_denied", "Your role cannot update plant requests.")
    _verify_photos(principal.uid, payload.photo_file_ids)
    if payload.status is None and not payload.message and not payload.photo_file_ids:
        raise AppError(422, "empty_update", "Add a progress note, photo, or status change.")
    ensure_database_writes_enabled()
    db = get_firestore_client()
    ref = db.collection("plant_requests").document(request_id)

    @firestore.transactional
    def update(transaction):
        snapshot = ref.get(transaction=transaction)
        if not snapshot.exists:
            raise AppError(404, "request_not_found", "Plant request not found.")
        record = snapshot.to_dict()
        is_farmer = principal.role == "farmer" and record.get("farmer_uid") == principal.uid
        is_nursery = principal.role == "nursery" and record.get("nursery_uid") == principal.uid
        if not is_farmer and not is_nursery:
            raise AppError(404, "request_not_found", "Plant request not found.")
        current = record["status"]
        next_status = payload.status or current
        if is_farmer and not (current == "requested" and next_status == "cancelled"):
            raise AppError(409, "invalid_request_status", "Farmers can cancel requests only before the nursery responds.")
        allowed = {
            "requested": {"confirmed", "rejected"},
            "confirmed": {"growing"},
            "growing": {"ready"},
            "ready": {"delivered"},
        }
        if is_nursery and next_status != current and next_status not in allowed.get(current, set()):
            raise AppError(409, "invalid_request_status", "This plant request cannot move to that status.")
        if current in {"delivered", "rejected", "cancelled"} and next_status != current:
            raise AppError(409, "invalid_request_status", "This plant request is already closed.")
        if len(record.get("updates", [])) >= 100:
            raise AppError(409, "update_limit_reached", "This request has reached its progress update limit.")
        timestamp = now()
        update_record = {
            "status": next_status,
            "message": payload.message,
            "photo_file_ids": payload.photo_file_ids,
            "actor_uid": principal.uid,
            "actor_role": principal.role,
            "created_at": timestamp,
        }
        updated = {
            **record,
            "status": next_status,
            "updates": [*record.get("updates", []), update_record],
            "updated_at": timestamp,
        }
        transaction.set(ref, updated)
        recipient = record.get("nursery_uid") if is_farmer else record.get("farmer_uid")
        return _public_request(updated, request_id), recipient, next_status

    try:
        updated_item, recipient, next_status = update(db.transaction())
        if recipient:
            write_in_app_notification(db, recipient, alert_type="plant_request_updated", title=f"Plant request update: {updated_item.get('crop', 'Seedlings')}", body=payload.message or f"Status updated to {next_status}.", route="/plant-requests")
            dispatch_push_notification(
                recipient,
                category="orders",
                title=f"Plant request update: {updated_item.get('crop', 'Seedlings')}",
                body=payload.message or f"Status updated to {next_status}.",
                data={"route": "/plant-requests", "request_id": request_id},
            )
        return updated_item
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The plant request could not be updated.") from exc


@router.get("/{request_id}/photos/{file_id}")
@limiter.limit(api_rate_limit())
def get_plant_request_photo(
    request: Request,
    request_id: str,
    file_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
):
    if len(request_id) != 32 or any(char not in "0123456789abcdef" for char in request_id) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", file_id):
        raise AppError(404, "file_not_found", "The photo was not found.")
    try:
        snapshot = get_firestore_client().collection("plant_requests").document(request_id).get()
        if not snapshot.exists:
            raise AppError(404, "file_not_found", "The photo was not found.")
        record = snapshot.to_dict()
        if principal.uid not in {record.get("farmer_uid"), record.get("nursery_uid")}:
            raise AppError(404, "file_not_found", "The photo was not found.")
        author_uid = next(
            (
                item["actor_uid"]
                for item in record.get("updates", [])
                if file_id in item.get("photo_file_ids", [])
            ),
            None,
        )
        if not author_uid:
            raise AppError(404, "file_not_found", "The photo was not found.")
        signed_url = FileService().create_shared_download_url(file_id, author_uid)
        return {"signed_url": signed_url, "expires_in_seconds": 300}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The plant request photo could not be loaded.") from exc
