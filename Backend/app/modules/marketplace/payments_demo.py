import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Request
from google.api_core.exceptions import GoogleAPICallError
from google.cloud import firestore
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, get_current_user, require_roles
from app.modules.notifications.service import dispatch_push_notification

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/marketplace", tags=["marketplace demo payments"])
farmer = require_roles("farmer")

DEMO_BANKS = ["SBI", "HDFC", "ICICI", "Axis", "Canara", "Union Bank", "Other"]
UPI_REGEX = re.compile(r"^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$")
EXPIRY_REGEX = re.compile(r"^(0[1-9]|1[0-2])/(\d{2})$")
MAX_AUTH_FAILURES = 3
LOCK_SECONDS = 60


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat()


def _check_order_id(order_id: str) -> None:
    if len(order_id) != 32 or any(c not in "0123456789abcdef" for c in order_id):
        raise AppError(404, "order_not_found", "Order not found.")


def _luhn_valid(card_digits: str) -> bool:
    if not card_digits.isdigit() or not (13 <= len(card_digits) <= 19):
        return False
    total = 0
    reverse_digits = card_digits[::-1]
    for idx, ch in enumerate(reverse_digits):
        n = int(ch)
        if idx % 2 == 1:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def _future_expiry(expiry: str) -> bool:
    match = EXPIRY_REGEX.match(expiry.strip())
    if not match:
        return False
    month = int(match.group(1))
    year = 2000 + int(match.group(2))
    now = _now()
    return (year, month) >= (now.year, now.month)


def _mask_upi(upi_id: str) -> str:
    local, bank = upi_id.split("@", 1)
    prefix = local[:2] if len(local) >= 2 else local[:1]
    return f"{prefix}***@{bank}"


def _generate_txn_id(now_dt: datetime, prefix: str = "DEMO") -> str:
    date_part = now_dt.strftime("%Y%m%d")
    suffix = uuid4().hex[:6].upper()
    return f"{prefix}-{date_part}-{suffix}"


def _payment_mode_info(settings) -> tuple[str, bool]:
    if hasattr(settings, "effective_payment_mode"):
        return settings.effective_payment_mode, settings.effective_demo_payments_enabled
    mode = getattr(settings, "payment_mode", None) or ("razorpay" if getattr(settings, "razorpay_key_secret", None) else "demo")
    demo_enabled = mode == "demo" and getattr(settings, "demo_payments_enabled", True) is not False
    return mode, demo_enabled


def _require_demo_enabled():
    settings = get_settings()
    mode, demo_enabled = _payment_mode_info(settings)
    if mode != "demo" or not demo_enabled:
        raise AppError(409, "demo_payments_disabled", "Demo payment gateway is disabled in current PAYMENT_MODE.")
    return settings


def _audit_payment(db, *, actor_uid: str, action: str, order_id: str, reason: str, target_uid: str | None = None) -> None:
    try:
        db.collection("audit_logs").document(uuid4().hex).set(
            {
                "actor_uid": actor_uid,
                "actor_email": None,
                "action": action,
                "target_uid": target_uid,
                "target_public_id": None,
                "target_label": f"order:{order_id[:8]}",
                "reason": reason,
                "created_at": _iso(_now()),
            }
        )
    except Exception:
        pass


def _sanitize_attempt(data: dict) -> dict:
    return {
        "attempt_id": data.get("attempt_id"),
        "method": data.get("method"),
        "status": data.get("status"),
        "auth_step": data.get("auth_step"),
        "amount": data.get("amount"),
        "currency": data.get("currency", "INR"),
        "masked_instrument": data.get("masked_instrument"),
        "last4": data.get("last4"),
        "bank_name": data.get("bank_name"),
        "masked_upi_id": data.get("masked_upi_id"),
        "upi_app": data.get("upi_app"),
        "transaction_id": data.get("transaction_id"),
        "failure_reason": data.get("failure_reason"),
        "failed_attempts": int(data.get("failed_attempts") or 0),
        "remaining_attempts": max(0, MAX_AUTH_FAILURES - int(data.get("failed_attempts") or 0)),
        "locked_until": data.get("locked_until"),
        "created_at": data.get("created_at"),
        "updated_at": data.get("updated_at"),
    }


class UpiInstrumentInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    upi_id: str = Field(default="", max_length=100)
    app: str = Field(default="", max_length=40)
    qr: bool = False

    @model_validator(mode="after")
    def validate_upi(self):
        if not self.qr and not UPI_REGEX.match(self.upi_id):
            raise ValueError("Enter a valid UPI ID in name@bank format.")
        return self


class NetBankingInstrumentInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    bank_name: Literal["SBI", "HDFC", "ICICI", "Axis", "Canara", "Union Bank", "Other"]


class CardInstrumentInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    card_number: str = Field(min_length=13, max_length=24)
    card_holder: str = Field(min_length=2, max_length=100)
    expiry: str = Field(pattern=r"^\d{2}/\d{2}$")
    cvv: str = Field(pattern=r"^\d{3,4}$")

    @model_validator(mode="after")
    def validate_card(self):
        digits = re.sub(r"[\s-]", "", self.card_number)
        if not _luhn_valid(digits):
            raise ValueError("Enter a valid card number.")
        if not _future_expiry(self.expiry):
            raise ValueError("Card expiry must be a valid future MM/YY.")
        return self


class StartPaymentInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    method: Literal["upi", "netbanking", "card"]
    instrument: dict[str, Any] = Field(default_factory=dict)


class AuthorizePaymentInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    step: Literal["mpin", "bank_login", "otp"]
    value: str = Field(default="", max_length=100)
    user_id: str = Field(default="", max_length=100)
    password: str = Field(default="", max_length=100)


@router.get("/payments/config")
@limiter.limit(api_rate_limit())
def get_payment_config(request: Request):
    settings = get_settings()
    mode, demo_enabled = _payment_mode_info(settings)
    return {
        "payment_mode": mode,
        "demo_payments_enabled": demo_enabled,
        "currency": "INR",
        "demo_banks": DEMO_BANKS,
    }


@router.get("/orders/{order_id}/payments")
@limiter.limit(api_rate_limit())
def list_order_payments(
    request: Request,
    order_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
):
    _check_order_id(order_id)
    if principal.role not in {"farmer", "nursery"}:
        raise AppError(403, "permission_denied", "Your role cannot view order payments.")
    try:
        db = get_firestore_client()
        order_ref = db.collection("marketplace_orders").document(order_id)
        order_snap = order_ref.get()
        if not order_snap.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = order_snap.to_dict()
        if principal.role == "farmer" and order.get("farmer_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")
        if principal.role == "nursery" and order.get("owner_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")
        attempts_col = order_ref.collection("payment_attempts")
        attempts = [_sanitize_attempt(s.to_dict()) for s in attempts_col.stream() if s.to_dict()] if hasattr(attempts_col, "stream") else []
        attempts.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        return {
            "order_id": order_id,
            "payment_status": order.get("payment_status") or "unpaid",
            "payment_method": order.get("payment_method"),
            "payment_reference": order.get("payment_reference"),
            "paid_at": order.get("paid_at"),
            "amount_paid": order.get("amount_paid"),
            "refund_reference": order.get("refund_reference"),
            "refunded_at": order.get("refunded_at"),
            "attempts": attempts,
        }
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Payment details are unavailable.") from exc


@router.post("/orders/{order_id}/payments/start")
@limiter.limit(api_rate_limit())
def start_demo_payment(
    request: Request,
    order_id: str,
    payload: StartPaymentInput,
    principal: Annotated[Principal, Depends(farmer)],
):
    _check_order_id(order_id)
    ensure_database_writes_enabled()
    _require_demo_enabled()

    # Validate & sanitize instrument immediately; secrets (card_number, cvv) are dropped before persistence.
    safe_meta: dict[str, Any] = {}
    auth_step = "mpin"
    card_will_decline = False
    try:
        if payload.method == "upi":
            inst = UpiInstrumentInput(**payload.instrument)
            masked_upi = "QR-Scan@upi" if inst.qr else _mask_upi(inst.upi_id)
            safe_meta = {
                "masked_upi_id": masked_upi,
                "upi_app": inst.app or ("QR" if inst.qr else "UPI"),
                "masked_instrument": f"UPI · {masked_upi}" + (f" ({inst.app})" if inst.app else ""),
            }
            auth_step = "mpin"
        elif payload.method == "netbanking":
            inst = NetBankingInstrumentInput(**payload.instrument)
            safe_meta = {
                "bank_name": inst.bank_name,
                "masked_instrument": f"NetBanking · {inst.bank_name}",
            }
            auth_step = "bank_login"
        else:
            inst = CardInstrumentInput(**payload.instrument)
            digits = re.sub(r"[\s-]", "", inst.card_number)
            last4 = digits[-4:]
            card_will_decline = digits == "4000000000000002"
            safe_meta = {
                "last4": last4,
                "masked_instrument": f"Card · **** {last4}",
            }
            auth_step = "otp"
    except ValidationError:
        # Pydantic validation errors include the submitted input, which may
        # contain a full card number or CVV. Never return or log that input.
        raise AppError(422, "invalid_payment_instrument", "Invalid payment instrument details.") from None

    db = get_firestore_client()
    order_ref = db.collection("marketplace_orders").document(order_id)
    attempt_id = payload.request_id or uuid4().hex
    attempt_ref = order_ref.collection("payment_attempts").document(attempt_id)

    @firestore.transactional
    def create_attempt(transaction):
        order_snap = order_ref.get(transaction=transaction)
        if not order_snap.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = order_snap.to_dict()
        if order.get("farmer_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")
        if order.get("status") not in {"requested", "confirmed", "ready"}:
            raise AppError(409, "invalid_order_status", "Payment is not open for cancelled, rejected, or delivered requests.")
        p_status = order.get("payment_status") or "unpaid"
        if p_status == "paid":
            raise AppError(409, "already_paid", "This order is already paid.")
        if p_status == "refunded":
            raise AppError(409, "already_refunded", "Refunded orders cannot be paid again.")

        existing_snap = attempt_ref.get(transaction=transaction)
        if payload.request_id and existing_snap.exists:
            existing = existing_snap.to_dict()
            if existing.get("method") != payload.method:
                raise AppError(409, "request_conflict", "This request_id was used with another payment method.")
            return _sanitize_attempt(existing), False

        amount = float(order.get("subtotal") or 0)
        if amount < 1:
            raise AppError(422, "invalid_amount", "Order subtotal must be at least INR 1.00.")

        timestamp = _iso(_now())
        record = {
            "attempt_id": attempt_id,
            "method": payload.method,
            "status": "awaiting_auth",
            "auth_step": auth_step,
            "amount": amount,
            "currency": "INR",
            **safe_meta,
            "_simulate_decline": card_will_decline,
            "failure_reason": None,
            "failed_attempts": 0,
            "locked_until": None,
            "transaction_id": None,
            "created_at": timestamp,
            "updated_at": timestamp,
        }
        transaction.set(attempt_ref, record)
        transaction.update(order_ref, {
            "initial_payment_option": order.get("initial_payment_option", order.get("payment_option", "pay_at_nursery")),
            "payment_option": "online", "payment_status": "processing",
            "payment_method": payload.method, "updated_at": timestamp,
        })
        return _sanitize_attempt(record), True

    try:
        sanitized, _ = create_attempt(db.transaction())
        return {**sanitized, "order_id": order_id, "next_step": sanitized["auth_step"]}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not start demo payment.") from exc


@router.post("/orders/{order_id}/payments/{attempt_id}/authorize")
@limiter.limit(api_rate_limit())
def authorize_demo_payment(
    request: Request,
    order_id: str,
    attempt_id: str,
    payload: AuthorizePaymentInput,
    principal: Annotated[Principal, Depends(farmer)],
):
    _check_order_id(order_id)
    if len(attempt_id) != 32 or any(c not in "0123456789abcdef" for c in attempt_id):
        raise AppError(404, "attempt_not_found", "Payment attempt not found.")
    ensure_database_writes_enabled()
    settings = _require_demo_enabled()

    db = get_firestore_client()
    order_ref = db.collection("marketplace_orders").document(order_id)
    attempt_ref = order_ref.collection("payment_attempts").document(attempt_id)

    @firestore.transactional
    def verify_step(transaction):
        order_snap = order_ref.get(transaction=transaction)
        if not order_snap.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = order_snap.to_dict()
        if order.get("farmer_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")
        if order.get("status") not in {"requested", "confirmed", "ready"}:
            raise AppError(409, "invalid_order_status", "Request is not open for payment authorization.")
        if order.get("payment_status") == "paid":
            raise AppError(409, "already_paid", "This order is already paid.")
        if order.get("payment_status") == "refunded":
            raise AppError(409, "already_refunded", "Refunded orders cannot be paid.")

        attempt_snap = attempt_ref.get(transaction=transaction)
        if not attempt_snap.exists:
            raise AppError(404, "attempt_not_found", "Payment attempt not found.")
        attempt = attempt_snap.to_dict()
        if attempt.get("status") == "success":
            raise AppError(409, "already_paid", "Payment attempt already succeeded.")
        if attempt.get("status") == "failed":
            raise AppError(409, "payment_failed", attempt.get("failure_reason") or "Payment attempt has failed. Start a new attempt.")

        now_dt = _now()
        timestamp = _iso(now_dt)
        failed_attempts = int(attempt.get("failed_attempts") or 0)
        if attempt.get("locked_until"):
            try:
                lock_dt = datetime.fromisoformat(attempt["locked_until"])
                if lock_dt > now_dt:
                    wait_sec = max(1, int((lock_dt - now_dt).total_seconds()))
                    return {
                        "ok": False,
                        "status_code": 423,
                        "error_code": "payment_locked",
                        "error_message": f"Too many wrong attempts. Locked for {wait_sec}s.",
                        "attempt": _sanitize_attempt({**attempt, "status": "locked"}),
                        "order": order,
                        "audit_action": None,
                    }
                failed_attempts = 0
            except ValueError:
                pass

        expected_step = attempt.get("auth_step")
        if payload.step != expected_step:
            raise AppError(409, "invalid_auth_step", f"Expected step '{expected_step}'.")

        def fail_with(reason_prefix: str, *, hard_fail: bool = False):
            nonlocal failed_attempts
            failed_attempts += 1
            remaining = max(0, MAX_AUTH_FAILURES - failed_attempts)
            if hard_fail:
                attempt_updates = {
                    "status": "failed",
                    "failed_attempts": failed_attempts,
                    "locked_until": None,
                    "failure_reason": reason_prefix,
                    "updated_at": timestamp,
                }
                transaction.update(attempt_ref, attempt_updates)
                transaction.update(order_ref, {"payment_status": "failed", "updated_at": timestamp})
                return {
                    "ok": False,
                    "status_code": 422,
                    "error_code": "payment_declined",
                    "error_message": reason_prefix,
                    "attempt": _sanitize_attempt({**attempt, **attempt_updates}),
                    "order": order,
                    "audit_action": "payment.demo.failed",
                }
            if failed_attempts >= MAX_AUTH_FAILURES:
                lock_until = _iso(now_dt + timedelta(seconds=LOCK_SECONDS))
                msg = f"{reason_prefix}. Too many wrong attempts; locked for {LOCK_SECONDS} seconds."
                attempt_updates = {
                    "status": "locked",
                    "failed_attempts": failed_attempts,
                    "locked_until": lock_until,
                    "failure_reason": msg,
                    "updated_at": timestamp,
                }
                transaction.update(attempt_ref, attempt_updates)
                transaction.update(order_ref, {"payment_status": "failed", "updated_at": timestamp})
                return {
                    "ok": False,
                    "status_code": 423,
                    "error_code": "payment_locked",
                    "error_message": msg,
                    "attempt": _sanitize_attempt({**attempt, **attempt_updates}),
                    "order": order,
                    "audit_action": "payment.demo.locked",
                }
            msg = f"{reason_prefix}, {remaining} attempt{'s' if remaining != 1 else ''} left"
            attempt_updates = {
                "status": "awaiting_auth",
                "failed_attempts": failed_attempts,
                "locked_until": None,
                "failure_reason": msg,
                "updated_at": timestamp,
            }
            transaction.update(attempt_ref, attempt_updates)
            return {
                "ok": False,
                "status_code": 422,
                "error_code": "invalid_credentials",
                "error_message": msg,
                "attempt": _sanitize_attempt({**attempt, **attempt_updates}),
                "order": order,
                "audit_action": "payment.demo.failed",
            }

        if payload.step == "mpin":
            if payload.value != settings.demo_upi_mpin:
                return fail_with("Incorrect MPIN")
        elif payload.step == "bank_login":
            if not payload.user_id.strip() or payload.password != settings.demo_bank_password:
                return fail_with("Invalid net banking credentials")
            attempt_updates = {
                "auth_step": "otp",
                "locked_until": None,
                "failure_reason": None,
                "updated_at": timestamp,
            }
            transaction.update(attempt_ref, attempt_updates)
            return {
                "ok": True,
                "completed": False,
                "next_step": "otp",
                "attempt": _sanitize_attempt({**attempt, **attempt_updates}),
                "order": order,
                "audit_action": None,
            }
        elif payload.step == "otp":
            if payload.value != settings.demo_otp:
                return fail_with("Incorrect OTP")
            if attempt.get("_simulate_decline"):
                return fail_with("Card declined", hard_fail=True)

        txn_id = _generate_txn_id(now_dt, "DEMO")
        amount = float(order.get("subtotal") or 0)
        attempt_updates = {
            "status": "success",
            "transaction_id": txn_id,
            "locked_until": None,
            "failure_reason": None,
            "updated_at": timestamp,
        }
        order_updates = {
            "payment_status": "paid",
            "payment_method": attempt.get("method"),
            "payment_reference": txn_id,
            "paid_at": timestamp,
            "amount_paid": amount,
            "updated_at": timestamp,
        }
        transaction.update(attempt_ref, attempt_updates)
        transaction.update(order_ref, order_updates)
        return {
            "ok": True,
            "completed": True,
            "next_step": None,
            "attempt": _sanitize_attempt({**attempt, **attempt_updates}),
            "order": {**order, **order_updates},
            "audit_action": "payment.demo.success",
        }

    try:
        outcome = verify_step(db.transaction())
        order = outcome["order"]
        if outcome.get("audit_action"):
            _audit_payment(
                db,
                actor_uid=principal.uid,
                action=outcome["audit_action"],
                order_id=order_id,
                reason=outcome.get("error_message") or outcome["attempt"].get("transaction_id") or "success",
                target_uid=order.get("owner_uid"),
            )
        if not outcome["ok"]:
            raise AppError(
                outcome["status_code"],
                outcome["error_code"],
                outcome["error_message"],
                details=outcome["attempt"],
            )
        if outcome["completed"]:
            owner_uid = order.get("owner_uid")
            req_label = order.get("req_id") or order_id[:8]
            if owner_uid:
                try:
                    db.collection("users").document(owner_uid).collection("alerts").document(uuid4().hex).set(
                        {
                            "type": "payment_received",
                            "title": f"Payment received ({req_label}): {order.get('crop', 'Seedlings')}",
                            "body": f"Request {req_label} paid INR {order.get('amount_paid', 0):.2f} ({outcome['attempt']['transaction_id']}).",
                            "read": False,
                            "created_at": order.get("paid_at"),
                        }
                    )
                except Exception:
                    pass
                dispatch_push_notification(
                    owner_uid,
                    category="orders",
                    title=f"Payment received ({req_label}): {order.get('crop', 'Seedlings')}",
                    body=f"Request {req_label} marked paid ({outcome['attempt']['transaction_id']}).",
                    data={"route": "/orders", "order_id": order_id, "req_id": req_label},
                )
        return {
            "order_id": order_id,
            "payment_status": order.get("payment_status"),
            "payment_method": order.get("payment_method"),
            "payment_reference": order.get("payment_reference"),
            "paid_at": order.get("paid_at"),
            "amount_paid": order.get("amount_paid"),
            "completed": outcome["completed"],
            "next_step": outcome["next_step"],
            "attempt": outcome["attempt"],
        }
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not authorize payment.") from exc


def _select_deferred_payment(
    order_id: str,
    principal: Principal,
    *,
    payment_status: str,
    payment_method: str,
    instrument_label: str,
    audit_action: str,
    allowed_statuses: set[str],
):
    _check_order_id(order_id)
    ensure_database_writes_enabled()
    db = get_firestore_client()
    order_ref = db.collection("marketplace_orders").document(order_id)
    attempt_id = uuid4().hex
    attempt_ref = order_ref.collection("payment_attempts").document(attempt_id)

    @firestore.transactional
    def mark_deferred(transaction):
        snap = order_ref.get(transaction=transaction)
        if not snap.exists:
            raise AppError(404, "order_not_found", "Order not found.")
        order = snap.to_dict()
        if order.get("farmer_uid") != principal.uid:
            raise AppError(404, "order_not_found", "Order not found.")
        if order.get("status") not in allowed_statuses:
            raise AppError(409, "invalid_order_status", "Pay at nursery can only be selected on open requests.")
        if order.get("payment_status") == "paid":
            raise AppError(409, "already_paid", "This request is already paid.")
        if order.get("payment_status") == "refunded":
            raise AppError(409, "already_refunded", "Refunded requests cannot change payment method.")
        timestamp = _iso(_now())
        attempt = {
            "attempt_id": attempt_id,
            "method": payment_method,
            "status": "initiated",
            "auth_step": payment_method,
            "amount": float(order.get("subtotal") or 0),
            "currency": "INR",
            "masked_instrument": instrument_label,
            "failure_reason": None,
            "failed_attempts": 0,
            "locked_until": None,
            "transaction_id": None,
            "created_at": timestamp,
            "updated_at": timestamp,
        }
        order_updates = {
            "initial_payment_option": order.get("initial_payment_option", order.get("payment_option", "pay_at_nursery")),
            "payment_option": "pay_at_nursery",
            "payment_status": payment_status,
            "payment_method": payment_method,
            "updated_at": timestamp,
        }
        transaction.set(attempt_ref, attempt)
        transaction.update(order_ref, order_updates)
        return {**order, **order_updates, "id": order_id}

    try:
        updated = mark_deferred(db.transaction())
        _audit_payment(
            db,
            actor_uid=principal.uid,
            action=audit_action,
            order_id=order_id,
            reason=instrument_label,
            target_uid=updated.get("owner_uid"),
        )
        return {
            "order_id": order_id,
            "req_id": updated.get("req_id"),
            "payment_status": updated["payment_status"],
            "payment_method": updated["payment_method"],
            "payment_option": updated["payment_option"],
        }
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not update payment preference.") from exc


@router.post("/orders/{order_id}/payments/switch-to-nursery")
@limiter.limit(api_rate_limit())
def switch_to_pay_at_nursery(
    request: Request,
    order_id: str,
    principal: Annotated[Principal, Depends(farmer)],
):
    return _select_deferred_payment(
        order_id,
        principal,
        payment_status="pay_at_nursery",
        payment_method="pay_at_nursery",
        instrument_label="Pay at nursery",
        audit_action="payment.pay_at_nursery.selected",
        allowed_statuses={"requested", "confirmed"},
    )


@router.post("/orders/{order_id}/payments/cod")
@limiter.limit(api_rate_limit())
def select_cod_payment(
    request: Request,
    order_id: str,
    principal: Annotated[Principal, Depends(farmer)],
):
    return _select_deferred_payment(
        order_id,
        principal,
        payment_status="pending_cod",
        payment_method="cod",
        instrument_label="Pay on pickup / delivery",
        audit_action="payment.cod.selected",
        allowed_statuses={"requested", "confirmed", "ready"},
    )
