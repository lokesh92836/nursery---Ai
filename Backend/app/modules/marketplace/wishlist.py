from datetime import datetime, timezone
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, Request
from google.api_core.exceptions import GoogleAPICallError
from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, require_roles
from app.modules.notifications.service import dispatch_push_notification

router = APIRouter(prefix="/marketplace", tags=["marketplace wishlist"])
farmer = require_roles("farmer")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class WishlistInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    crop: str = Field(min_length=1, max_length=100)
    variety: str = Field(default="", max_length=100)
    listing_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


def notify_matching_wishlists(db, *, listing_id: str, crop: str, variety: str, plant_count: int, event_type: str = "published") -> int:
    if not crop and not listing_id:
        return 0
    try:
        alerts = list(db.collection("wishlist_alerts").where("active", "==", True).stream())
    except Exception:
        return 0
    notified = 0
    crop_key = (crop or "").strip().casefold()
    variety_key = (variety or "").strip().casefold()
    timestamp = _now_iso()
    for snap in alerts:
        item = snap.to_dict()
        if not item:
            continue
        matched = False
        if item.get("listing_id") and item.get("listing_id") == listing_id:
            matched = True
        elif item.get("crop", "").strip().casefold() == crop_key:
            w_var = (item.get("variety") or "").strip().casefold()
            if not w_var or w_var == variety_key:
                matched = True
        if not matched:
            continue
        farmer_uid = item.get("farmer_uid")
        if not farmer_uid:
            continue
        label = f"{crop}{f' ({variety})' if variety else ''}".strip()
        title = f"{'Restocked' if event_type == 'restocked' else 'New listing'}: {label}"
        body = f"{plant_count:,} plants now available on KrishiNest Marketplace."
        try:
            db.collection("users").document(farmer_uid).collection("alerts").document(uuid4().hex).set(
                {
                    "type": f"wishlist_{event_type}",
                    "listing_id": listing_id,
                    "crop": crop,
                    "variety": variety,
                    "plant_count": plant_count,
                    "title": title,
                    "body": body,
                    "read": False,
                    "created_at": timestamp,
                }
            )
            dispatch_push_notification(
                farmer_uid,
                category="orders",
                title=title,
                body=body,
                data={"route": "/marketplace", "listing_id": listing_id},
            )
            notified += 1
        except Exception:
            continue
    return notified


@router.get("/wishlist")
@limiter.limit(api_rate_limit())
def list_wishlist(request: Request, principal: Annotated[Principal, Depends(farmer)]):
    try:
        snaps = get_firestore_client().collection("wishlist_alerts").where("farmer_uid", "==", principal.uid).stream()
        items = [{**s.to_dict(), "id": s.id} for s in snaps if s.to_dict() and s.to_dict().get("active", True)]
        items.sort(key=lambda item: item.get("created_at", ""), reverse=True)
        return items
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Wishlist alerts could not be loaded.") from exc


@router.post("/wishlist", status_code=201)
@limiter.limit(api_rate_limit())
def follow_wishlist(request: Request, payload: WishlistInput, principal: Annotated[Principal, Depends(farmer)]):
    ensure_database_writes_enabled()
    try:
        db = get_firestore_client()
        existing = [
            {**s.to_dict(), "id": s.id}
            for s in db.collection("wishlist_alerts").where("farmer_uid", "==", principal.uid).stream()
            if s.to_dict() and s.to_dict().get("active", True)
        ]
        for item in existing:
            if (
                item.get("crop", "").casefold() == payload.crop.casefold()
                and (item.get("variety") or "").casefold() == payload.variety.casefold()
                and item.get("listing_id") == payload.listing_id
            ):
                return item
        alert_id = uuid4().hex
        record = {
            "farmer_uid": principal.uid,
            "crop": payload.crop,
            "variety": payload.variety,
            "listing_id": payload.listing_id,
            "active": True,
            "created_at": _now_iso(),
        }
        db.collection("wishlist_alerts").document(alert_id).set(record)
        return {**record, "id": alert_id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Wishlist alert could not be saved.") from exc


@router.delete("/wishlist/{alert_id}")
@limiter.limit(api_rate_limit())
def unfollow_wishlist(request: Request, alert_id: str, principal: Annotated[Principal, Depends(farmer)]):
    ensure_database_writes_enabled()
    try:
        db = get_firestore_client()
        ref = db.collection("wishlist_alerts").document(alert_id)
        snap = ref.get()
        if not snap.exists or snap.to_dict().get("farmer_uid") != principal.uid:
            raise AppError(404, "wishlist_not_found", "Wishlist item not found.")
        ref.delete()
        return {"deleted": True, "id": alert_id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Wishlist alert could not be removed.") from exc


@router.get("/alerts")
@limiter.limit(api_rate_limit())
def list_restock_alerts(request: Request, principal: Annotated[Principal, Depends(farmer)]):
    try:
        col = get_firestore_client().collection("users").document(principal.uid).collection("alerts")
        if not hasattr(col, "stream"):
            return []
        items = [{**s.to_dict(), "id": s.id} for s in col.stream() if s.to_dict()]
        items.sort(key=lambda item: item.get("created_at", ""), reverse=True)
        return items
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Alerts could not be loaded.") from exc


@router.patch("/alerts/{alert_id}/read")
@limiter.limit(api_rate_limit())
def mark_alert_read(request: Request, alert_id: str, principal: Annotated[Principal, Depends(farmer)]):
    ensure_database_writes_enabled()
    try:
        ref = get_firestore_client().collection("users").document(principal.uid).collection("alerts").document(alert_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "alert_not_found", "Alert not found.")
        ref.update({"read": True})
        return {**snap.to_dict(), "id": alert_id, "read": True}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Alert could not be updated.") from exc
