import hashlib
import hmac
import json
import re
from datetime import datetime, timezone
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, Header, Request, Response
from google.api_core.exceptions import GoogleAPICallError
from google.cloud import firestore
from pydantic import BaseModel, ConfigDict, Field

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, get_current_user, require_roles
from app.modules.marketplace.invoice import build_order_invoice_pdf, generate_invoice_number
from app.modules.marketplace.payments_demo import _payment_mode_info
from app.modules.notifications.service import dispatch_push_notification

router = APIRouter(prefix="/marketplace", tags=["marketplace payments"])
farmer = require_roles("farmer")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class PaymentVerifyInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    razorpay_order_id: str = Field(min_length=4, max_length=120)
    razorpay_payment_id: str = Field(min_length=4, max_length=120)
    razorpay_signature: str = Field(min_length=16, max_length=256)


def _check_order_id(order_id: str) -> None:
    if len(order_id) != 32 or any(c not in "0123456789abcdef" for c in order_id):
        raise AppError(404, "order_not_found", "Order not found.")


@router.post("/orders/{order_id}/payment-order")
@limiter.limit(api_rate_limit())
async def create_payment_order(
    request: Request,
    order_id: str,
    principal: Annotated[Principal, Depends(farmer)],
):
    _check_order_id(order_id)
    ensure_database_writes_enabled()
    settings = get_settings()
    mode, _ = _payment_mode_info(settings)
    if mode != "razorpay":
        raise AppError(409, "razorpay_disabled", "Razorpay checkout is disabled when PAYMENT_MODE=demo.")
    if not settings.razorpay_key_id or not settings.razorpay_key_secret:
        raise AppError(503, "payments_not_configured", "Online payments are not configured yet.")

    try:
        db = get_firestore_client()
        ref = db.collection("marketplace_orders").document(order_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = snap.to_dict()
        if order.get("farmer_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")
        is_online_requested = order.get("status") == "requested" and order.get("payment_option") == "online"
        if order.get("status") not in {"confirmed", "ready"} and not is_online_requested:
            raise AppError(409, "invalid_order_status", "Online payment is available once confirmed or when requested with online payment.")
        if order.get("payment_status") == "paid":
            raise AppError(409, "already_paid", "This order is already paid.")
        if order.get("payment_status") == "refunded":
            raise AppError(409, "already_refunded", "Refunded orders cannot be paid.")
        amount_paise = int(round(float(order.get("subtotal", 0)) * 100))
        if amount_paise < 100:
            raise AppError(422, "invalid_amount", "Order subtotal must be at least INR 1.00 for online checkout.")

        if order.get("razorpay_order_id"):
            return {
                "order_id": order_id,
                "razorpay_order_id": order["razorpay_order_id"],
                "amount": order.get("payment_amount_paise") or amount_paise,
                "currency": "INR",
                "key_id": settings.razorpay_key_id,
                "payment_status": order.get("payment_status") or "unpaid",
            }

        async with httpx.AsyncClient(timeout=15) as client:
            rp_resp = await client.post(
                "https://api.razorpay.com/v1/orders",
                auth=(settings.razorpay_key_id, settings.razorpay_key_secret),
                json={
                    "amount": amount_paise,
                    "currency": "INR",
                    "receipt": order_id,
                    "notes": {"order_id": order_id, "crop": order.get("crop", "")},
                },
            )
        if rp_resp.status_code >= 400:
            raise AppError(502, "payment_gateway_error", "Could not create Razorpay payment order.")
        rp_data = rp_resp.json()
        rp_order_id = rp_data["id"]
        ref.update(
            {
                "razorpay_order_id": rp_order_id,
                "payment_amount_paise": amount_paise,
                "payment_status": order.get("payment_status") or "unpaid",
                "updated_at": _now_iso(),
            }
        )
        return {
            "order_id": order_id,
            "razorpay_order_id": rp_order_id,
            "amount": amount_paise,
            "currency": "INR",
            "key_id": settings.razorpay_key_id,
            "payment_status": order.get("payment_status") or "unpaid",
        }
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Payment order could not be prepared.") from exc


@router.post("/orders/{order_id}/payment-verify")
@limiter.limit(api_rate_limit())
def verify_payment_checkout(
    request: Request,
    order_id: str,
    payload: PaymentVerifyInput,
    principal: Annotated[Principal, Depends(farmer)],
):
    _check_order_id(order_id)
    ensure_database_writes_enabled()
    settings = get_settings()
    mode, _ = _payment_mode_info(settings)
    if mode != "razorpay":
        raise AppError(409, "razorpay_disabled", "Razorpay checkout is disabled when PAYMENT_MODE=demo.")
    if not settings.razorpay_key_secret:
        raise AppError(503, "payments_not_configured", "Online payments are not configured yet.")

    try:
        db = get_firestore_client()
        ref = db.collection("marketplace_orders").document(order_id)

        @firestore.transactional
        def commit(transaction):
            snap = ref.get(transaction=transaction)
            if not snap.exists or snap.to_dict().get("farmer_uid") != principal.uid:
                raise AppError(404, "order_not_found", "Order not found.")
            order = snap.to_dict()
            is_online_requested = order.get("status") == "requested" and order.get("payment_option") == "online"
            if order.get("status") not in {"confirmed", "ready"} and not is_online_requested:
                raise AppError(409, "invalid_order_status", "Order is not eligible for online payment.")
            if order.get("payment_status") == "refunded":
                raise AppError(409, "already_refunded", "This order has been refunded.")
            if order.get("razorpay_order_id") and order["razorpay_order_id"] != payload.razorpay_order_id:
                raise AppError(409, "order_mismatch", "Razorpay order ID does not match this order.")

            expected = hmac.new(
                settings.razorpay_key_secret.encode("utf-8"),
                f"{payload.razorpay_order_id}|{payload.razorpay_payment_id}".encode("utf-8"),
                hashlib.sha256,
            ).hexdigest()
            if not hmac.compare_digest(expected, payload.razorpay_signature):
                raise AppError(400, "invalid_signature", "Payment signature verification failed.")

            if order.get("payment_status") == "paid":
                if order.get("razorpay_payment_id") == payload.razorpay_payment_id:
                    return order, False
                raise AppError(409, "already_paid", "This order is already paid.")

            timestamp = _now_iso()
            transaction.update(
                ref,
                {
                    "payment_status": "paid",
                    "payment_method": "razorpay",
                    "payment_reference": payload.razorpay_payment_id,
                    "razorpay_order_id": payload.razorpay_order_id,
                    "razorpay_payment_id": payload.razorpay_payment_id,
                    "amount_paid": order.get("subtotal"),
                    "paid_at": order.get("paid_at") or timestamp,
                    "updated_at": timestamp,
                },
            )
            return order, True

        order, changed = commit(db.transaction())
        if changed:
            dispatch_push_notification(
                order["owner_uid"],
                category="orders",
                title=f"Payment received: {order.get('crop', 'Seedlings')}",
                body=f"Order {order_id[:8]} marked paid online.",
                data={"route": "/orders", "order_id": order_id},
            )
        return {"order_id": order_id, "payment_status": "paid", "razorpay_payment_id": payload.razorpay_payment_id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Payment could not be verified.") from exc


@router.post("/payments/webhook")
@limiter.limit(api_rate_limit())
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: Annotated[str | None, Header()] = None,
):
    ensure_database_writes_enabled()
    settings = get_settings()
    secret = settings.razorpay_webhook_secret or settings.razorpay_key_secret
    if not secret:
        raise AppError(503, "payments_not_configured", "Webhook secret is not configured.")
    raw_body = await request.body()
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    if not x_razorpay_signature or not hmac.compare_digest(expected, x_razorpay_signature):
        raise AppError(401, "invalid_webhook_signature", "Invalid webhook signature.")

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise AppError(400, "invalid_payload", "Webhook payload must be valid JSON.") from exc

    event_name = event.get("event") or ""
    payment_entity = (((event.get("payload") or {}).get("payment") or {}).get("entity") or {})
    order_entity = (((event.get("payload") or {}).get("order") or {}).get("entity") or {})
    rp_order_id = payment_entity.get("order_id") or order_entity.get("id")
    notes_order_id = (payment_entity.get("notes") or {}).get("order_id") or (order_entity.get("notes") or {}).get("order_id") or order_entity.get("receipt")

    try:
        db = get_firestore_client()
        order_ref = None
        order_data = None
        if notes_order_id and re.fullmatch(r"[0-9a-f]{32}", str(notes_order_id)):
            candidate = db.collection("marketplace_orders").document(str(notes_order_id))
            snap = candidate.get()
            if snap.exists:
                order_ref = candidate
                order_data = snap.to_dict()
        if order_ref is None and rp_order_id:
            matches = list(db.collection("marketplace_orders").where("razorpay_order_id", "==", rp_order_id).stream())
            if matches:
                order_ref = db.collection("marketplace_orders").document(matches[0].id)
                order_data = matches[0].to_dict()

        if order_ref is None or order_data is None:
            return {"received": True, "matched": False}
        if rp_order_id and order_data.get("razorpay_order_id") and order_data["razorpay_order_id"] != rp_order_id:
            raise AppError(409, "order_mismatch", "Razorpay order ID does not match the order.")

        if event_name not in {"payment.captured", "order.paid", "refund.processed", "payment.refunded"}:
            return {"received": True, "matched": True, "ignored_event": event_name}

        @firestore.transactional
        def apply_webhook(transaction):
            current_snap = order_ref.get(transaction=transaction)
            if not current_snap.exists:
                return None, None, False
            current = current_snap.to_dict()
            timestamp = _now_iso()
            if event_name in {"payment.captured", "order.paid"}:
                if current.get("payment_status") in {"paid", "refunded"}:
                    return current, current["payment_status"], False
                transaction.update(
                    order_ref,
                    {
                        "payment_status": "paid",
                        "payment_method": current.get("payment_method") or "razorpay",
                        "payment_reference": payment_entity.get("id") or current.get("razorpay_payment_id"),
                        "razorpay_payment_id": payment_entity.get("id") or current.get("razorpay_payment_id"),
                        "amount_paid": current.get("subtotal"),
                        "paid_at": current.get("paid_at") or timestamp,
                        "updated_at": timestamp,
                    },
                )
                return current, "paid", True
            if current.get("payment_status") == "refunded":
                return current, "refunded", False
            transaction.update(
                order_ref,
                {
                    "payment_status": "refunded",
                    "refunded_at": current.get("refunded_at") or timestamp,
                    "refund_reference": payment_entity.get("id") or current.get("refund_reference") or f"RFND-{order_ref.id[:8].upper()}",
                    "updated_at": timestamp,
                },
            )
            return current, "refunded", True

        order_data, new_status, changed = apply_webhook(db.transaction())
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Webhook could not update order payment.") from exc
    if order_data is None:
        return {"received": True, "matched": False}
    if changed and new_status == "paid":
        dispatch_push_notification(
            order_data["owner_uid"],
            category="orders",
            title=f"Payment captured: {order_data.get('crop', 'Seedlings')}",
            body=f"Order {order_ref.id[:8]} payment confirmed via Razorpay.",
            data={"route": "/orders", "order_id": order_ref.id},
        )
    elif changed and new_status == "refunded":
        dispatch_push_notification(
            order_data["farmer_uid"],
            category="orders",
            title=f"Refund processed: {order_data.get('crop', 'Seedlings')}",
            body=f"Order {order_ref.id[:8]} has been refunded.",
            data={"route": "/orders", "order_id": order_ref.id},
        )

    return {"received": True, "matched": True, "order_id": order_ref.id, "payment_status": new_status, "idempotent": not changed}


def _build_pdf_document_response(order_id: str, principal: Principal, *, allow_requested: bool, file_prefix: str):
    _check_order_id(order_id)
    if principal.role not in {"farmer", "nursery"}:
        raise AppError(403, "permission_denied", "Your role cannot download order receipts.")
    try:
        db = get_firestore_client()
        ref = db.collection("marketplace_orders").document(order_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = snap.to_dict()
        if order.get("owner_uid") != principal.uid and order.get("farmer_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")

        status = order.get("status")
        confirmed_before = bool(
            (order.get("fulfilment_timestamps") or {}).get("confirmed")
            or order.get("invoice_number")
            or order.get("paid_at")
            or order.get("payment_status") in {"paid", "refunded"}
        )
        if not allow_requested and (status == "requested" or (status in {"cancelled", "rejected"} and not confirmed_before)):
            raise AppError(409, "invoice_unavailable", "Invoices are available after the nursery confirms the order.")

        invoice_number = order.get("invoice_number")
        if not invoice_number:
            invoice_number = generate_invoice_number(order_id, str(order.get("created_at") or ""))
            try:
                ref.update({"invoice_number": invoice_number})
            except Exception:
                pass

        owner_profile = {}
        if order.get("owner_uid"):
            owner_snap = db.collection("users").document(order["owner_uid"]).get()
            owner_profile = owner_snap.to_dict() if owner_snap.exists else {}

        mode, demo_enabled = _payment_mode_info(get_settings())
        pdf_bytes = build_order_invoice_pdf(
            order_id=order_id,
            order=order,
            nursery_profile=owner_profile,
            invoice_number=invoice_number,
            demo_mode=(mode == "demo" and demo_enabled),
        )
        doc_tag = order.get("req_id") if file_prefix == "receipt" and order.get("req_id") else invoice_number
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{file_prefix}-{doc_tag}.pdf"'},
        )
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Document could not be generated.") from exc


@router.get("/orders/{order_id}/invoice")
@limiter.limit(api_rate_limit())
def download_order_invoice(
    request: Request,
    order_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
):
    return _build_pdf_document_response(order_id, principal, allow_requested=False, file_prefix="invoice")


@router.get("/orders/{order_id}/receipt")
@limiter.limit(api_rate_limit())
def download_order_receipt(
    request: Request,
    order_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
):
    return _build_pdf_document_response(order_id, principal, allow_requested=True, file_prefix="receipt")
