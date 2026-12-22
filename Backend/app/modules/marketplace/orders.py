from hashlib import sha256
import re
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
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
from app.core.security import Principal, get_current_user, require_roles
from app.modules.marketplace.invoice import generate_invoice_number
from app.modules.notifications.service import dispatch_push_notification
from app.modules.passports.hashing import append_batch_history, read_batch_history_tip

router = APIRouter(prefix="/marketplace/orders", tags=["marketplace orders"])
farmer = require_roles("farmer")
owner = require_roles("nursery")


def now():
    return datetime.now(timezone.utc).isoformat()


def _generate_req_id(order_id: str, timestamp: str) -> str:
    date_part = (timestamp or "")[:10].replace("-", "")
    if len(date_part) != 8 or not date_part.isdigit():
        date_part = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = sha256(order_id.encode("utf-8")).hexdigest()[:6].upper()
    return f"KN-REQ-{date_part}-{suffix}"


def _write_alert(db, uid: str, *, alert_type: str, title: str, body: str, timestamp: str) -> None:
    try:
        db.collection("users").document(uid).collection("alerts").document(uuid4().hex).set(
            {
                "type": alert_type,
                "title": title,
                "body": body,
                "read": False,
                "created_at": timestamp,
            }
        )
    except Exception:
        pass


class OrderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    listing_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    quantity: int = Field(gt=0, le=10000000)
    unit: Literal["plant", "tray"]
    expected_unit_price: float = Field(gt=0, le=100000000, allow_inf_nan=False)
    farmer_name: str = Field(min_length=1, max_length=120)
    phone: str = Field(min_length=5, max_length=40)
    fulfilment: Literal["pickup", "delivery"]
    address: str = Field(default="", max_length=500)
    notes: str = Field(default="", max_length=500)
    payment_option: Literal["pay_at_nursery", "online"] = "pay_at_nursery"

    @field_validator("phone")
    @classmethod
    def phone_has_digits(cls, value):
        digits = re.sub(r"\D", "", value or "")
        if len(digits) < 6 or len(digits) > 15:
            raise ValueError("Enter a valid phone number containing 6 to 15 digits.")
        return value.strip()

    @field_validator("address")
    @classmethod
    def address_is_text(cls, value):
        return value.strip()


class StatusChange(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    status: Literal["confirmed", "ready", "delivered", "cancelled", "rejected"]
    reason: str = Field(default="", max_length=300)
    cod_collected: bool = False
    cash_collected: bool = False


class TrackingUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    stage: Literal["confirmed", "packed", "dispatched", "ready", "delivered"]
    note: str = Field(default="", max_length=300)


@router.post("", status_code=201)
@limiter.limit(api_rate_limit())
def request_order(request: Request, payload: OrderRequest, principal: Annotated[Principal, Depends(farmer)]):
    if payload.fulfilment == "delivery" and not payload.address:
        raise AppError(422, "address_required", "Enter a delivery address.")
    ensure_database_writes_enabled()
    db = get_firestore_client()
    order_ref = db.collection("marketplace_orders").document(payload.request_id)
    listing_ref = db.collection("marketplace_listings").document(payload.listing_id)

    @firestore.transactional
    def create(transaction):
        existing = order_ref.get(transaction=transaction)
        if existing.exists:
            order = existing.to_dict()
            if order.get("farmer_uid") != principal.uid:
                raise AppError(409, "request_conflict", "This request ID is already in use.")
            original = {"listing_id": payload.listing_id, "quantity": payload.quantity, "unit": payload.unit,
                        "farmer_name": payload.farmer_name, "phone": payload.phone,
                        "fulfilment": payload.fulfilment, "address": payload.address, "notes": payload.notes}
            stored_price = Decimal(str(order.get("unit_price", 0))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            given_price = Decimal(str(payload.expected_unit_price)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            stored_option = order.get("initial_payment_option", order.get("payment_option", "pay_at_nursery"))
            if stored_option != payload.payment_option or stored_price != given_price or any(order.get(key, "") != value for key, value in original.items()):
                raise AppError(409, "request_conflict", "This request was already submitted with different details. Start a new request.")
            return {**order, "id": order_ref.id}, False
        snapshot = listing_ref.get(transaction=transaction)
        if not snapshot.exists or not snapshot.to_dict().get("published"):
            raise AppError(409, "listing_unavailable", "This listing is no longer available.")
        listing = snapshot.to_dict()
        if listing.get("owner_uid") == principal.uid:
            raise AppError(403, "permission_denied", "You cannot order from your own listing.")
        owner_snapshot = db.collection("users").document(listing["owner_uid"]).get(transaction=transaction)
        owner_profile = owner_snapshot.to_dict() if owner_snapshot.exists else {}
        if owner_profile.get("status", "active") != "active":
            raise AppError(409, "listing_unavailable", "This nursery is currently inactive.")
        nursery_name = (owner_profile.get("nursery_details") or {}).get("nursery_name", "")
        batch_ref = db.collection("users").document(listing["owner_uid"]).collection("nursery_batches").document(listing["batch_id"])
        batch_snapshot = batch_ref.get(transaction=transaction)
        if not batch_snapshot.exists:
            raise AppError(409, "batch_unavailable", "This batch is no longer available.")
        batch = batch_snapshot.to_dict()
        if batch.get("status") != "active" or batch.get("is_sample"):
            raise AppError(409, "batch_unavailable", "This batch is no longer available.")
        tray_size = batch.get("plants_per_tray")
        if payload.unit == "tray" and (not tray_size or not listing.get("price_per_tray")):
            raise AppError(409, "tray_unavailable", "Tray pricing is no longer available.")
        plants = payload.quantity * (tray_size if payload.unit == "tray" else 1)
        if plants < listing.get("minimum_plants", 1):
            raise AppError(422, "minimum_order", "The quantity is below the minimum order.")
        if plants > batch.get("plant_count", 0):
            raise AppError(409, "insufficient_stock", "The recorded batch count is below this request.")
        price = listing["price_per_tray"] if payload.unit == "tray" else listing["price_per_plant"]
        actual_dec = Decimal(str(price)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        expected_dec = Decimal(str(payload.expected_unit_price)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if actual_dec != expected_dec:
            raise AppError(409, "price_changed", "The listing price changed. Reload the marketplace and review the new price before requesting.")
        total = (actual_dec * payload.quantity).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        timestamp = now()
        req_id = _generate_req_id(order_ref.id, timestamp)
        initial_pay_method = "pay_at_nursery" if payload.payment_option == "pay_at_nursery" else None
        initial_pay_status = "pay_at_nursery" if payload.payment_option == "pay_at_nursery" else "unpaid"
        record = {
            "req_id": req_id,
            "owner_uid": listing["owner_uid"],
            "farmer_uid": principal.uid,
            "listing_id": payload.listing_id,
            "batch_id": listing["batch_id"],
            "nursery_name": nursery_name,
            "crop": batch.get("crop", ""),
            "variety": batch.get("variety", ""),
            "quantity": payload.quantity,
            "unit": payload.unit,
            "plants": plants,
            "unit_price": float(actual_dec),
            "subtotal": float(total),
            "farmer_name": payload.farmer_name,
            "phone": payload.phone,
            "fulfilment": payload.fulfilment,
            "address": payload.address,
            "notes": payload.notes,
            "nursery_contact": listing.get("contact", ""),
            "status": "requested",
            "payment_option": payload.payment_option,
            "initial_payment_option": payload.payment_option,
            "payment_method": initial_pay_method,
            "payment_status": initial_pay_status,
            "fulfilment_stage": "requested",
            "fulfilment_timestamps": {"requested": timestamp},
            "farmer_unread": 0,
            "nursery_unread": 0,
            "created_at": timestamp,
            "updated_at": timestamp,
        }
        transaction.set(order_ref, record)
        return {**record, "id": order_ref.id}, True
    try:
        result, created_now = create(db.transaction())
        if created_now:
            req_label = result.get("req_id") or result["id"][:8]
            _write_alert(
                db,
                result["owner_uid"],
                alert_type="order_requested",
                title=f"New plant request {req_label}: {result.get('crop', 'Seedlings')}",
                body=f"{result.get('farmer_name', 'Farmer')} requested {result.get('plants', 0)} plants ({'Pay at nursery' if result.get('payment_option') == 'pay_at_nursery' else 'Pay online'}).",
                timestamp=result.get("created_at") or now(),
            )
            dispatch_push_notification(
                result["owner_uid"],
                category="orders",
                title=f"New plant request {req_label}: {result.get('crop', 'Seedlings')}",
                body=f"{result.get('farmer_name', 'Farmer')} requested {result.get('plants', 0)} plants.",
                data={"route": "/orders", "order_id": result["id"], "req_id": req_label},
            )
        return result
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The order request could not be saved.") from exc


@router.get("")
@limiter.limit(api_rate_limit())
def list_orders(
    request: Request,
    response: Response,
    principal: Annotated[Principal, Depends(get_current_user)],
    limit: int | None = Query(default=None, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=512),
):
    if principal.role not in {"farmer", "nursery"}:
        raise AppError(403, "permission_denied", "Your role cannot access marketplace orders.")
    try:
        db = get_firestore_client()
        field = "owner_uid" if principal.role == "nursery" else "farmer_uid"
        records = [{**s.to_dict(), "id": s.id} for s in db.collection("marketplace_orders").where(field, "==", principal.uid).stream()]
        ordered = sorted(records, key=lambda x: x.get("created_at", ""), reverse=True)
        return paginate_records(ordered, limit=limit, cursor=cursor, response=response)
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Marketplace orders could not be loaded.") from exc


@router.patch("/{order_id}")
@limiter.limit(api_rate_limit())
def update_order(request: Request, order_id: str, payload: StatusChange, principal: Annotated[Principal, Depends(get_current_user)]):
    if len(order_id) != 32 or any(c not in "0123456789abcdef" for c in order_id):
        raise AppError(404, "order_not_found", "Order not found.")
    ensure_database_writes_enabled()
    db = get_firestore_client()
    ref = db.collection("marketplace_orders").document(order_id)

    @firestore.transactional
    def change(transaction):
        snapshot = ref.get(transaction=transaction)
        if not snapshot.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = snapshot.to_dict()
        is_owner = principal.role == "nursery" and order.get("owner_uid") == principal.uid
        is_farmer = principal.role == "farmer" and order.get("farmer_uid") == principal.uid
        if not is_owner and not is_farmer:
            raise AppError(404, "order_not_found", "Order not found.")
        old, new = order["status"], payload.status
        if old == new:
            if is_owner or (is_farmer and new == "cancelled"):
                return {**order, "id": order_id}, False
            raise AppError(409, "invalid_order_status", "This status change is not allowed.")
        allowed = {"requested": {"confirmed", "rejected"}, "confirmed": {"ready", "cancelled"}, "ready": {"delivered", "cancelled"}}
        if not ((is_owner and new in allowed.get(old, set())) or (is_farmer and old == "requested" and new == "cancelled")):
            raise AppError(409, "invalid_order_status", "This status change is not allowed.")
        timestamp = now()
        if new == "confirmed":
            batch_ref = db.collection("users").document(order["owner_uid"]).collection("nursery_batches").document(order["batch_id"])
            batch_snapshot = batch_ref.get(transaction=transaction)
            batch = batch_snapshot.to_dict() if batch_snapshot.exists else None
            if not batch or batch.get("status") != "active" or batch.get("is_sample") or batch.get("plant_count", 0) < order["plants"]:
                raise AppError(409, "insufficient_stock", "This batch no longer has enough active plants to confirm the request.")
        if new == "delivered":
            batch_ref = db.collection("users").document(order["owner_uid"]).collection("nursery_batches").document(order["batch_id"])
            batch_snapshot = batch_ref.get(transaction=transaction)
            if not batch_snapshot.exists:
                raise AppError(409, "batch_unavailable", "The order batch no longer exists.")
            batch = batch_snapshot.to_dict()
            shed_ref = db.collection("users").document(order["owner_uid"]).collection("nursery_sheds").document(batch["shed_id"])
            shed_snapshot = shed_ref.get(transaction=transaction)
            if not shed_snapshot.exists or batch.get("status") != "active" or batch.get("plant_count", 0) < order["plants"] or shed_snapshot.to_dict().get("occupied", 0) < order["plants"]:
                raise AppError(409, "insufficient_stock", "The active batch or growing space does not have enough recorded plants. Update the batch before completing this order.")
            history_state = read_batch_history_tip(batch_ref, transaction)
            updated_batch = {
                **batch,
                "plant_count": batch["plant_count"] - order["plants"],
                "revision": batch.get("revision", 1) + 1,
                "updated_at": timestamp,
            }
            transaction.set(batch_ref, updated_batch)
            transaction.update(shed_ref, {"occupied": shed_snapshot.to_dict()["occupied"] - order["plants"], "updated_at": timestamp})
            append_batch_history(
                transaction,
                batch_ref,
                previous=batch,
                current=updated_batch,
                changed_at=timestamp,
                actor_uid=principal.uid,
                extra={"marketplace_order_id": order_id},
                history_state=history_state,
            )
        timestamps = dict(order.get("fulfilment_timestamps") or {})
        stage_updates = {}
        stage_rank = {"requested": 0, "confirmed": 1, "packed": 2, "dispatched": 3, "ready": 4, "delivered": 5}
        current_stage = order.get("fulfilment_stage") or old
        if new == "confirmed":
            timestamps["confirmed"] = timestamps.get("confirmed") or timestamp
            stage_updates = {
                "fulfilment_stage": current_stage if stage_rank.get(current_stage, 0) > 1 else "confirmed",
                "fulfilment_timestamps": timestamps,
            }
        elif new == "ready":
            timestamps["ready"] = timestamps.get("ready") or timestamp
            stage_updates = {
                "fulfilment_stage": current_stage if stage_rank.get(current_stage, 0) > 4 else "ready",
                "fulfilment_timestamps": timestamps,
            }
        elif new == "delivered":
            timestamps["delivered"] = timestamp
            stage_updates = {"fulfilment_stage": "delivered", "fulfilment_timestamps": timestamps}
        extra_updates = {}
        if not order.get("req_id"):
            extra_updates["req_id"] = _generate_req_id(order_id, order.get("created_at") or timestamp)
        if new in {"confirmed", "ready", "delivered"} and not order.get("invoice_number"):
            extra_updates["invoice_number"] = generate_invoice_number(order_id, timestamp)
        collected = payload.cash_collected or payload.cod_collected
        if new == "delivered" and order.get("payment_status") in {"pay_at_nursery", "pending_cod", "unpaid", "failed"} and collected:
            method_label = order.get("payment_method") or ("pay_at_nursery" if order.get("payment_status") == "pay_at_nursery" else "cod")
            extra_updates.update(
                {
                    "payment_status": "paid",
                    "payment_method": method_label,
                    "payment_reference": order.get("payment_reference") or f"CASH-{timestamp[:10].replace('-', '')}-{order_id[:6].upper()}",
                    "paid_at": timestamp,
                    "amount_paid": order.get("subtotal"),
                }
            )
        if new == "rejected" and payload.reason:
            extra_updates["rejection_reason"] = payload.reason
        if new == "cancelled" and payload.reason:
            extra_updates["cancellation_reason"] = payload.reason
        if new in {"cancelled", "rejected"} and order.get("payment_status") == "paid":
            extra_updates.update(
                {
                    "payment_status": "refunded",
                    "refunded_at": timestamp,
                    "refund_reference": order.get("refund_reference") or f"RFND-{order_id[:8].upper()}-{timestamp[:10].replace('-', '')}",
                    "refund_reason": payload.reason or f"Order {new}",
                }
            )
        transaction.update(ref, {"status": new, **stage_updates, **extra_updates, "updated_at": timestamp})
        return {**order, "status": new, **stage_updates, **extra_updates, "updated_at": timestamp, "id": order_id}, old != new
    try:
        updated, changed = change(db.transaction())
        if changed:
            req_label = updated.get("req_id") or order_id[:8]
            recipient = updated["owner_uid"] if principal.role == "farmer" else updated["farmer_uid"]
            status_title = f"Request {updated['status']} ({req_label}): {updated.get('crop', 'Seedlings')}"
            status_body = f"Request {req_label} ({updated.get('plants', 0)} plants) is now {updated['status']}."
            _write_alert(
                db,
                recipient,
                alert_type="order_status",
                title=status_title,
                body=status_body,
                timestamp=updated.get("updated_at") or now(),
            )
            dispatch_push_notification(
                recipient,
                category="orders",
                title=status_title,
                body=status_body,
                data={"route": "/orders", "order_id": order_id, "req_id": req_label},
            )
            if updated.get("payment_method") in {"pay_at_nursery", "cod"} and updated.get("payment_status") == "paid" and updated.get("status") == "delivered":
                try:
                    db.collection("audit_logs").document(uuid4().hex).set(
                        {
                            "actor_uid": principal.uid,
                            "actor_email": None,
                            "action": "payment.cash.collected",
                            "target_uid": updated.get("farmer_uid"),
                            "target_public_id": None,
                            "target_label": f"req:{req_label}",
                            "reason": updated.get("payment_reference") or "Collected on handover",
                            "created_at": updated.get("paid_at") or now(),
                        }
                    )
                except Exception:
                    pass
            if updated.get("payment_status") == "refunded" and updated.get("farmer_uid"):
                try:
                    db.collection("audit_logs").document(uuid4().hex).set(
                        {
                            "actor_uid": principal.uid,
                            "actor_email": None,
                            "action": "payment.refunded",
                            "target_uid": updated["farmer_uid"],
                            "target_public_id": None,
                            "target_label": f"req:{req_label}",
                            "reason": updated.get("refund_reason") or "Order refunded",
                            "created_at": updated.get("refunded_at") or now(),
                        }
                    )
                except Exception:
                    pass
                _write_alert(
                    db,
                    updated["farmer_uid"],
                    alert_type="payment_refunded",
                    title=f"Refund initiated ({req_label}): {updated.get('crop', 'Seedlings')}",
                    body=f"Request {req_label} marked refunded ({updated.get('refund_reference', '')}).",
                    timestamp=updated.get("refunded_at") or now(),
                )
                dispatch_push_notification(
                    updated["farmer_uid"],
                    category="orders",
                    title=f"Refund initiated ({req_label}): {updated.get('crop', 'Seedlings')}",
                    body=f"Request {req_label} marked refunded ({updated.get('refund_reference', '')}).",
                    data={"route": "/orders", "order_id": order_id, "req_id": req_label},
                )
        return updated
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The order could not be updated.") from exc


@router.patch("/{order_id}/tracking")
@limiter.limit(api_rate_limit())
def update_order_tracking(
    request: Request,
    order_id: str,
    payload: TrackingUpdate,
    principal: Annotated[Principal, Depends(owner)],
):
    if len(order_id) != 32 or any(c not in "0123456789abcdef" for c in order_id):
        raise AppError(404, "order_not_found", "Order not found.")
    ensure_database_writes_enabled()
    db = get_firestore_client()
    ref = db.collection("marketplace_orders").document(order_id)
    stage_order = ("requested", "confirmed", "packed", "dispatched", "ready", "delivered")

    @firestore.transactional
    def advance(transaction):
        snap = ref.get(transaction=transaction)
        if not snap.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = snap.to_dict()
        if order.get("owner_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")
        if order.get("status") in {"requested", "cancelled", "rejected"}:
            raise AppError(409, "invalid_order_status", "Confirm the order before updating fulfilment tracking stages.")
        if payload.stage == "delivered" and order.get("status") != "delivered":
            raise AppError(409, "invalid_order_status", "Complete order handover via the status action so stock deducts atomically.")
        current_stage = order.get("fulfilment_stage") or ("confirmed" if order.get("status") == "confirmed" else "packed")
        if current_stage in stage_order and stage_order.index(payload.stage) < stage_order.index(current_stage):
            raise AppError(409, "invalid_tracking_stage", "Tracking stage cannot move backwards.")
        timestamp = now()
        timestamps = dict(order.get("fulfilment_timestamps") or {})
        timestamps[payload.stage] = timestamps.get(payload.stage) or timestamp
        updates = {
            "fulfilment_stage": payload.stage,
            "fulfilment_timestamps": timestamps,
            "updated_at": timestamp,
        }
        if payload.stage == "ready" and order.get("status") == "confirmed":
            updates["status"] = "ready"
        if payload.note:
            updates["tracking_note"] = payload.note
        transaction.update(ref, updates)
        return {**order, **updates, "id": order_id}

    try:
        updated = advance(db.transaction())
        req_label = updated.get("req_id") or order_id[:8]
        _write_alert(
            db,
            updated["farmer_uid"],
            alert_type="order_tracking",
            title=f"Request {payload.stage} ({req_label}): {updated.get('crop', 'Seedlings')}",
            body=f"Request {req_label} marked {payload.stage}.",
            timestamp=updated.get("updated_at") or now(),
        )
        dispatch_push_notification(
            updated["farmer_uid"],
            category="orders",
            title=f"Request {payload.stage} ({req_label}): {updated.get('crop', 'Seedlings')}",
            body=f"Request {req_label} marked {payload.stage}.",
            data={"route": "/orders", "order_id": order_id, "req_id": req_label},
        )
        return updated
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Tracking stage could not be updated.") from exc
