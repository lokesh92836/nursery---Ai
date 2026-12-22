from datetime import datetime, timezone
from hashlib import sha256
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from google.api_core.exceptions import GoogleAPICallError
from google.cloud import firestore
from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, require_roles

router = APIRouter(prefix="/marketplace", tags=["marketplace reviews"])
farmer = require_roles("farmer")
owner = require_roles("nursery")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class ReviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    rating: int = Field(ge=1, le=5)
    comment: str = Field(default="", max_length=1000)


class ReviewReplyInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    reply: str = Field(min_length=1, max_length=1000)


def _public_review(data: dict, review_id: str) -> dict:
    return {
        "id": review_id,
        "order_id": data.get("order_id") or review_id,
        "listing_id": data.get("listing_id") or "",
        "nursery_public_id": data.get("nursery_public_id") or "",
        "reviewer_name": data.get("farmer_name") or "Farmer",
        "crop": data.get("crop") or "",
        "rating": int(data.get("rating") or 5),
        "comment": data.get("comment") or "",
        "reply": data.get("reply"),
        "replied_at": data.get("replied_at"),
        "created_at": data.get("created_at") or "",
    }


def review_summary_for_owner(db, owner_uid: str) -> dict:
    try:
        snaps = list(db.collection("nursery_reviews").where("owner_uid", "==", owner_uid).stream())
    except Exception:
        return {"average_rating": None, "review_count": 0}
    ratings = [int(s.to_dict().get("rating")) for s in snaps if s.to_dict() and s.to_dict().get("rating") is not None]
    if not ratings:
        return {"average_rating": None, "review_count": 0}
    return {"average_rating": round(sum(ratings) / len(ratings), 2), "review_count": len(ratings)}


@router.post("/orders/{order_id}/review", status_code=201)
@limiter.limit(api_rate_limit())
def create_order_review(
    request: Request,
    order_id: str,
    payload: ReviewInput,
    principal: Annotated[Principal, Depends(farmer)],
):
    if len(order_id) != 32 or any(c not in "0123456789abcdef" for c in order_id):
        raise AppError(404, "order_not_found", "Order not found.")
    ensure_database_writes_enabled()
    db = get_firestore_client()
    order_ref = db.collection("marketplace_orders").document(order_id)
    review_ref = db.collection("nursery_reviews").document(order_id)

    @firestore.transactional
    def write_review(transaction):
        order_snap = order_ref.get(transaction=transaction)
        if not order_snap.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = order_snap.to_dict()
        if order.get("farmer_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")
        if order.get("status") != "delivered":
            raise AppError(409, "order_not_delivered", "Only delivered orders can be reviewed.")
        if review_ref.get(transaction=transaction).exists:
            raise AppError(409, "already_reviewed", "You have already submitted a review for this order.")
        timestamp = _now_iso()
        record = {
            "order_id": order_id,
            "listing_id": order.get("listing_id") or "",
            "owner_uid": order["owner_uid"],
            "nursery_public_id": sha256(order["owner_uid"].encode()).hexdigest(),
            "farmer_uid": principal.uid,
            "farmer_name": order.get("farmer_name") or "Farmer",
            "crop": order.get("crop") or "",
            "rating": payload.rating,
            "comment": payload.comment,
            "reply": None,
            "replied_at": None,
            "created_at": timestamp,
        }
        transaction.set(review_ref, record)
        transaction.update(order_ref, {"reviewed": True, "review_rating": payload.rating, "updated_at": timestamp})
        return _public_review(record, order_id)

    try:
        return write_review(db.transaction())
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The review could not be saved.") from exc


@router.post("/reviews/{review_id}/reply")
@limiter.limit(api_rate_limit())
def reply_to_review(
    request: Request,
    review_id: str,
    payload: ReviewReplyInput,
    principal: Annotated[Principal, Depends(owner)],
):
    if len(review_id) != 32 or any(c not in "0123456789abcdef" for c in review_id):
        raise AppError(404, "review_not_found", "Review not found.")
    ensure_database_writes_enabled()
    db = get_firestore_client()
    review_ref = db.collection("nursery_reviews").document(review_id)

    @firestore.transactional
    def write_reply(transaction):
        snap = review_ref.get(transaction=transaction)
        if not snap.exists:
            raise AppError(404, "review_not_found", "Review not found.")
        data = snap.to_dict()
        if data.get("owner_uid") != principal.uid:
            raise AppError(404, "review_not_found", "Review not found.")
        if data.get("reply") is not None:
            raise AppError(409, "already_replied", "You have already posted a public reply to this review.")
        timestamp = _now_iso()
        transaction.update(review_ref, {"reply": payload.reply, "replied_at": timestamp})
        return _public_review({**data, "reply": payload.reply, "replied_at": timestamp}, review_id)

    try:
        return write_reply(db.transaction())
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The reply could not be saved.") from exc


@router.get("/nurseries/{public_id}/reviews")
@limiter.limit(api_rate_limit())
def list_nursery_reviews(request: Request, public_id: str):
    if len(public_id) != 64 or any(c not in "0123456789abcdef" for c in public_id):
        raise AppError(404, "nursery_not_found", "Nursery not found.")
    try:
        db = get_firestore_client()
        items = [
            _public_review(s.to_dict(), s.id)
            for s in db.collection("nursery_reviews").where("nursery_public_id", "==", public_id).stream()
            if s.to_dict()
        ]
        items.sort(key=lambda r: r.get("created_at", ""), reverse=True)
        count = len(items)
        avg = round(sum(item["rating"] for item in items) / count, 2) if count else None
        return {"nursery_public_id": public_id, "average_rating": avg, "review_count": count, "reviews": items}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Reviews could not be loaded.") from exc
