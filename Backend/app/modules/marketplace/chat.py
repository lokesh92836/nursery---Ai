from datetime import datetime, timezone
import re
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Request
from google.api_core.exceptions import GoogleAPICallError
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, get_current_user
from app.modules.files.repository import FileRepository
from app.modules.files.service import FileService
from app.modules.notifications.service import dispatch_push_notification, write_in_app_notification

router = APIRouter(prefix="/marketplace", tags=["marketplace enquiry chat"])


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class EnquiryMessageInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    body: str = Field(default="", max_length=1500)
    photo_file_ids: list[str] = Field(default_factory=list, max_length=4)

    @field_validator("photo_file_ids")
    @classmethod
    def validate_photo_ids(cls, value: list[str]) -> list[str]:
        for file_id in value:
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", file_id):
                raise ValueError("Invalid photo file ID.")
        return value

    @model_validator(mode="after")
    def require_content(self):
        if not self.body and not self.photo_file_ids:
            raise ValueError("Enter a message or attach a photo.")
        return self


def _owner_field_for(collection: str) -> str:
    return "owner_uid" if collection == "marketplace_orders" else "nursery_uid"


def _authorize_participant(db, collection: str, doc_id: str, principal: Principal):
    if principal.role not in {"farmer", "nursery"}:
        raise AppError(403, "permission_denied", "Your role cannot access order messages.")
    if len(doc_id) != 32 or any(c not in "0123456789abcdef" for c in doc_id):
        raise AppError(404, "thread_not_found", "Record not found.")
    ref = db.collection(collection).document(doc_id)
    snap = ref.get()
    if not snap.exists:
        raise AppError(404, "thread_not_found", "Record not found.")
    data = snap.to_dict()
    owner_uid = data.get(_owner_field_for(collection))
    farmer_uid = data.get("farmer_uid")
    if principal.role == "farmer" and farmer_uid != principal.uid:
        raise AppError(404, "thread_not_found", "Record not found.")
    if principal.role == "nursery" and owner_uid != principal.uid:
        raise AppError(404, "thread_not_found", "Record not found.")
    return ref, data


def _verify_photos(uid: str, file_ids: list[str]) -> None:
    if not file_ids:
        return
    repo = FileRepository()
    for file_id in file_ids:
        meta = repo.get_file(file_id)
        if (
            not meta
            or meta.get("owner_uid") != uid
            or meta.get("bucket") not in {"nursery-images", "seedling-images"}
            or meta.get("status") != "available"
            or meta.get("content_type") not in {"image/jpeg", "image/png", "image/webp"}
        ):
            raise AppError(422, "invalid_photo", "Attach only available nursery or seedling photos from your account.")


def _public_message(doc: dict, msg_id: str) -> dict:
    return {
        "id": msg_id,
        "sender_role": doc.get("sender_role"),
        "sender_label": "Nursery" if doc.get("sender_role") == "nursery" else "Farmer",
        "body": doc.get("body") or "",
        "photo_file_ids": doc.get("photo_file_ids") or [],
        "created_at": doc.get("created_at") or "",
    }


def _list_thread(db, collection: str, doc_id: str, principal: Principal):
    ref, data = _authorize_participant(db, collection, doc_id, principal)
    col = ref.collection("messages")
    messages = [_public_message(s.to_dict(), s.id) for s in col.stream() if s.to_dict()]
    messages.sort(key=lambda m: m.get("created_at", ""))
    unread_key = "nursery_unread" if principal.role == "nursery" else "farmer_unread"
    if data.get(unread_key, 0) != 0:
        try:
            ref.update({unread_key: 0})
        except Exception:
            pass
    return messages


def _post_thread(db, collection: str, doc_id: str, payload: EnquiryMessageInput, principal: Principal, route_hint: str):
    ensure_database_writes_enabled()
    _verify_photos(principal.uid, payload.photo_file_ids)
    ref, data = _authorize_participant(db, collection, doc_id, principal)
    timestamp = _now_iso()
    msg_id = uuid4().hex
    record = {
        "sender_uid": principal.uid,
        "sender_role": principal.role,
        "body": payload.body,
        "photo_file_ids": payload.photo_file_ids,
        "created_at": timestamp,
    }
    ref.collection("messages").document(msg_id).set(record)
    other_unread_key = "farmer_unread" if principal.role == "nursery" else "nursery_unread"
    new_unread = int(data.get(other_unread_key) or 0) + 1
    ref.update({other_unread_key: new_unread, "updated_at": timestamp})
    recipient = data.get("farmer_uid") if principal.role == "nursery" else data.get(_owner_field_for(collection))
    if recipient:
        write_in_app_notification(db, recipient, alert_type="enquiry_message", title=f"New message on {data.get('crop', 'seedlings')} enquiry", body=payload.body[:120] if payload.body else "Sent a photo attachment.", route=route_hint)
        dispatch_push_notification(
            recipient,
            category="orders",
            title=f"New message on {data.get('crop', 'seedlings')} enquiry",
            body=payload.body[:120] if payload.body else "Sent a photo attachment.",
            data={"route": route_hint, "thread_id": doc_id},
        )
    return _public_message(record, msg_id)


@router.get("/orders/{order_id}/messages")
@limiter.limit(api_rate_limit())
def list_order_messages(request: Request, order_id: str, principal: Annotated[Principal, Depends(get_current_user)]):
    try:
        return _list_thread(get_firestore_client(), "marketplace_orders", order_id, principal)
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Order messages could not be loaded.") from exc


@router.post("/orders/{order_id}/messages", status_code=201)
@limiter.limit(api_rate_limit())
def send_order_message(request: Request, order_id: str, payload: EnquiryMessageInput, principal: Annotated[Principal, Depends(get_current_user)]):
    try:
        return _post_thread(get_firestore_client(), "marketplace_orders", order_id, payload, principal, "/orders")
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Order message could not be sent.") from exc


@router.get("/plant-requests/{request_id}/messages")
@limiter.limit(api_rate_limit())
def list_plant_request_messages(request: Request, request_id: str, principal: Annotated[Principal, Depends(get_current_user)]):
    try:
        return _list_thread(get_firestore_client(), "plant_requests", request_id, principal)
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Request messages could not be loaded.") from exc


@router.post("/plant-requests/{request_id}/messages", status_code=201)
@limiter.limit(api_rate_limit())
def send_plant_request_message(request: Request, request_id: str, payload: EnquiryMessageInput, principal: Annotated[Principal, Depends(get_current_user)]):
    try:
        return _post_thread(get_firestore_client(), "plant_requests", request_id, payload, principal, "/plant-requests")
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Request message could not be sent.") from exc


@router.get("/{thread_type}/{thread_id}/messages/photos/{file_id}")
@limiter.limit(api_rate_limit())
def get_thread_photo_url(
    request: Request,
    thread_type: Literal["orders", "plant-requests"],
    thread_id: str,
    file_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
):
    collection = "marketplace_orders" if thread_type == "orders" else "plant_requests"
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", file_id):
        raise AppError(404, "file_not_found", "Photo not found.")
    try:
        ref, _ = _authorize_participant(get_firestore_client(), collection, thread_id, principal)
        sender_uid = None
        for snap in ref.collection("messages").stream():
            msg = snap.to_dict() if hasattr(snap, "to_dict") else None
            if msg and file_id in (msg.get("photo_file_ids") or []):
                sender_uid = msg.get("sender_uid")
                break
        if not sender_uid:
            raise AppError(404, "file_not_found", "Photo not found.")
        signed_url = FileService().create_shared_download_url(file_id, sender_uid)
        return {"signed_url": signed_url, "expires_in_seconds": 300}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Photo link is unavailable.") from exc
