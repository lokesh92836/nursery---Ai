from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
import re
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Query, Request, Response
from google.api_core.exceptions import GoogleAPICallError

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.pagination import MAX_PAGE_LIMIT, paginate_records
from app.core.rate_limit import api_rate_limit, limiter
from app.core.roles import normalize_role
from app.core.security import Principal, require_roles
from app.modules.admin.schemas import VerificationDecisionInput
from app.modules.files.service import FileService
from app.modules.notifications.service import dispatch_push_notification

router = APIRouter(prefix="/admin", tags=["admin governance"])
admin = require_roles("super_admin")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _public_id(uid: str) -> str:
    return sha256(uid.encode("utf-8")).hexdigest()


def _nursery_queue_item(uid: str, data: dict) -> dict:
    details = data.get("nursery_details") or {}
    loc_parts = [details.get("village_town"), details.get("district"), details.get("state")]
    verified = bool(data.get("verified"))
    v_status = data.get("verification_status") or ("approved" if verified else ("pending" if details.get("document_file_ids") else "unverified"))
    return {
        "public_id": _public_id(uid),
        "nursery_name": details.get("nursery_name") or data.get("display_name") or "Unnamed Nursery",
        "owner_name": details.get("owner_name") or data.get("display_name") or "",
        "email": data.get("email") or "",
        "registration_number": details.get("registration_number") or "",
        "location": ", ".join(p.strip() for p in loc_parts if isinstance(p, str) and p.strip()),
        "district": details.get("district") or "",
        "state": details.get("state") or "",
        "phone_number": details.get("phone_number") or data.get("phone_number") or "",
        "document_file_ids": details.get("document_file_ids") or [],
        "verification_status": v_status,
        "verified": verified,
        "verification_reason": data.get("verification_reason") or "",
        "verified_at": data.get("verified_at"),
        "created_at": data.get("created_at") or "",
        "updated_at": data.get("updated_at") or "",
    }


def _find_nursery_user(db, public_id: str) -> tuple[str, dict]:
    for snap in db.collection("users").stream():
        data = snap.to_dict() or {}
        if normalize_role(data.get("role", "")) != "nursery":
            continue
        if _public_id(snap.id) == public_id or snap.id == public_id:
            return snap.id, data
    raise AppError(404, "nursery_not_found", "Nursery account not found.")


@router.get("/nurseries")
@limiter.limit(api_rate_limit())
def list_verification_queue(
    request: Request,
    principal: Annotated[Principal, Depends(admin)],
    status: Literal["all", "pending", "approved", "rejected", "unverified"] = "all",
):
    try:
        db = get_firestore_client()
        items = []
        for snap in db.collection("users").stream():
            data = snap.to_dict() or {}
            if normalize_role(data.get("role", "")) != "nursery":
                continue
            entry = _nursery_queue_item(snap.id, data)
            if status != "all" and entry["verification_status"] != status:
                continue
            items.append(entry)
        priority = {"pending": 0, "unverified": 1, "rejected": 2, "approved": 3}
        items.sort(key=lambda item: (priority.get(item["verification_status"], 4), item.get("updated_at", "")))
        return items
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Nursery verification queue could not be loaded.") from exc


@router.get("/nurseries/{public_id}/documents/{file_id}")
@limiter.limit(api_rate_limit())
def get_verification_document_url(
    request: Request,
    public_id: str,
    file_id: str,
    principal: Annotated[Principal, Depends(admin)],
):
    try:
        db = get_firestore_client()
        owner_uid, data = _find_nursery_user(db, public_id)
        docs = (data.get("nursery_details") or {}).get("document_file_ids") or []
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", file_id) or file_id not in docs:
            raise AppError(404, "file_not_found", "Verification document not found.")
        url = FileService().create_download_url(file_id, owner_uid)
        return {"file_id": file_id, "signed_url": url}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Verification document link could not be generated.") from exc


@router.post("/nurseries/{public_id}/verify")
@limiter.limit(api_rate_limit())
def verify_nursery(
    request: Request,
    public_id: str,
    payload: VerificationDecisionInput,
    principal: Annotated[Principal, Depends(admin)],
):
    ensure_database_writes_enabled()
    try:
        db = get_firestore_client()
        owner_uid, data = _find_nursery_user(db, public_id)
        approved = payload.decision == "approve"
        v_status = "approved" if approved else "rejected"
        timestamp = _now_iso()
        updates = {
            "verified": approved,
            "verification_status": v_status,
            "verification_reason": payload.reason,
            "verified_at": timestamp if approved else None,
            "verified_by": principal.uid,
            "updated_at": timestamp,
        }
        db.collection("users").document(owner_uid).update(updates)

        nursery_name = (data.get("nursery_details") or {}).get("nursery_name") or data.get("display_name") or "Nursery"
        db.collection("audit_logs").document(uuid4().hex).set(
            {
                "actor_uid": principal.uid,
                "actor_email": principal.email,
                "action": f"nursery.verification.{v_status}",
                "target_uid": owner_uid,
                "target_public_id": _public_id(owner_uid),
                "target_label": nursery_name,
                "reason": payload.reason,
                "created_at": timestamp,
            }
        )

        title = "Nursery Verified" if approved else "Nursery Verification Update"
        body = (
            f"{nursery_name} has been verified and now shows a Verified badge."
            if approved
            else f"Verification rejected for {nursery_name}: {payload.reason}"
        )
        try:
            db.collection("users").document(owner_uid).collection("alerts").document(uuid4().hex).set(
                {
                    "type": f"verification_{v_status}",
                    "title": title,
                    "body": body,
                    "read": False,
                    "created_at": timestamp,
                }
            )
            dispatch_push_notification(
                owner_uid,
                category="orders",
                title=title,
                body=body,
                data={"route": "/nursery-profile", "verification_status": v_status},
            )
        except Exception:
            pass

        return _nursery_queue_item(owner_uid, {**data, **updates})
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Nursery verification could not be saved.") from exc


@router.get("/audit-logs")
@limiter.limit(api_rate_limit())
def list_audit_logs(
    request: Request,
    response: Response,
    principal: Annotated[Principal, Depends(admin)],
    actor: str | None = Query(default=None, max_length=120),
    action: str | None = Query(default=None, max_length=120),
    date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    limit: int | None = Query(default=None, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=512),
):
    try:
        db = get_firestore_client()
        actor_term = (actor or "").strip().casefold()
        action_term = (action or "").strip().casefold()
        items = []
        for snap in db.collection("audit_logs").stream():
            entry = snap.to_dict()
            if not entry:
                continue
            row = {**entry, "id": snap.id}
            if actor_term:
                haystack = f"{row.get('actor_uid', '')} {row.get('actor_email', '')} {row.get('target_uid', '')}".casefold()
                if actor_term not in haystack:
                    continue
            if action_term and action_term not in str(row.get("action") or "").casefold():
                continue
            created_day = str(row.get("created_at") or "")[:10]
            if date_from and created_day < date_from:
                continue
            if date_to and created_day > date_to:
                continue
            items.append(row)
        items.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        return paginate_records(items, limit=limit, cursor=cursor, response=response)
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Audit logs could not be loaded.") from exc


@router.get("/stats")
@limiter.limit(api_rate_limit())
def platform_stats(request: Request, principal: Annotated[Principal, Depends(admin)]):
    try:
        db = get_firestore_client()
        users = [s.to_dict() for s in db.collection("users").stream() if s.to_dict()]
        roles_count = Counter(normalize_role(u.get("role", "farmer")) for u in users)
        nurseries = [u for u in users if normalize_role(u.get("role", "")) == "nursery"]
        nurseries_verified = sum(1 for u in nurseries if u.get("verified"))
        nurseries_pending = sum(
            1 for u in nurseries
            if (u.get("verification_status") or ("pending" if (u.get("nursery_details") or {}).get("document_file_ids") else "unverified")) == "pending"
        )

        listings = [s.to_dict() for s in db.collection("marketplace_listings").stream() if s.to_dict()]
        orders = [s.to_dict() for s in db.collection("marketplace_orders").stream() if s.to_dict()]

        monthly_map: dict[str, dict] = {}
        for o in orders:
            ym = str(o.get("created_at") or "")[:7]
            if len(ym) != 7 or ym[4] != "-":
                continue
            bucket = monthly_map.setdefault(ym, {"month": ym, "count": 0, "plants": 0, "revenue": 0.0})
            bucket["count"] += 1
            bucket["plants"] += int(o.get("plants") or 0)
            bucket["revenue"] = round(bucket["revenue"] + float(o.get("subtotal") or 0), 2)

        return {
            "users_total": len(users),
            "users_by_role": dict(sorted(roles_count.items())),
            "nurseries_total": len(nurseries),
            "nurseries_verified": nurseries_verified,
            "nurseries_pending": nurseries_pending,
            "listings_total": len(listings),
            "listings_published": sum(1 for item in listings if item.get("published")),
            "orders_total": len(orders),
            "orders_by_month": sorted(monthly_map.values(), key=lambda x: x["month"]),
        }
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Platform statistics are unavailable.") from exc
