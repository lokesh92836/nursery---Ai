from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Request, Response
from google.api_core.exceptions import GoogleAPICallError
from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, get_current_user, require_roles
from app.modules.enterprise.pdf_reports import (
    build_carbon_estimate_pdf,
    build_nursery_summary_pdf,
    build_scheme_readiness_pdf,
    build_traceability_report_pdf,
    compute_carbon_estimate,
)
from app.modules.nursery.repository import NurseryRepository
from app.modules.nursery.router import get_nursery_repository
from app.modules.passports.repository import PassportRepository, nursery_public_id_for

router = APIRouter(tags=["enterprise horticulture"])
nursery_only = require_roles("nursery")
worker_or_nursery = require_roles("nursery", "nursery_worker", "super_admin")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_enterprise_db():
    return get_firestore_client()


# ---------- 14.3a Multi-Branch Organizations & Worker Tasks ----------

class OrgCreateInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=2, max_length=120)
    primary_branch_name: str = Field(default="Main Nursery Branch", min_length=2, max_length=120)
    district: str = Field(default="", max_length=80)
    state: str = Field(default="", max_length=80)


class OrgMemberInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    member_uid: str = Field(min_length=2, max_length=120, pattern=r"^[A-Za-z0-9_-]+$")
    email: str = Field(default="", max_length=180)
    org_role: Literal["org_admin", "branch_manager", "worker"]
    branch_id: str = Field(min_length=1, max_length=80)


class StockTransferInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    from_batch_id: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    to_shed_id: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    to_section: str = Field(min_length=1, max_length=80)
    quantity: int = Field(gt=0, le=1000000)


class WorkerTaskInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=2, max_length=180)
    section: str = Field(default="Polyhouse A", min_length=1, max_length=80)
    due_time: str = Field(default="09:00 AM", max_length=40)
    assigned_worker_uid: str | None = Field(default=None, max_length=120)
    org_id: str | None = Field(default=None, max_length=80)
    notes: str = Field(default="", max_length=600)


class WorkerTaskPatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    status: Literal["Pending", "Completed"]


@router.post("/organizations", status_code=201)
@limiter.limit(api_rate_limit())
def create_organization(
    request: Request,
    payload: OrgCreateInput,
    principal: Annotated[Principal, Depends(nursery_only)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        org_id = uuid4().hex[:16]
        branch_id = "branch-main"
        now = _now_iso()
        record = {
            "id": org_id,
            "name": payload.name,
            "owner_uid": principal.uid,
            "branches": [
                {
                    "branch_id": branch_id,
                    "name": payload.primary_branch_name,
                    "district": payload.district,
                    "state": payload.state,
                    "nursery_uid": principal.uid,
                }
            ],
            "members": [
                {
                    "uid": principal.uid,
                    "email": principal.email or "",
                    "org_role": "org_admin",
                    "branch_id": branch_id,
                }
            ],
            "verified_franchise": False,
            "created_at": now,
            "updated_at": now,
        }
        db.collection("organizations").document(org_id).set(record)
        return record
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Organization could not be created.") from exc


@router.get("/organizations/mine")
@limiter.limit(api_rate_limit())
def list_my_organizations(
    request: Request,
    principal: Annotated[Principal, Depends(worker_or_nursery)],
    db=Depends(get_enterprise_db),
):
    try:
        out = []
        for snap in db.collection("organizations").stream():
            org = snap.to_dict()
            if not org:
                continue
            members = org.get("members") or []
            is_member = org.get("owner_uid") == principal.uid or any(m.get("uid") == principal.uid for m in members)
            if not is_member and principal.role != "super_admin":
                continue

            # Compute consolidated live plant & shed capacity summary across branches
            total_plants = 0
            total_capacity = 0
            total_occupied = 0
            for br in org.get("branches") or []:
                n_uid = br.get("nursery_uid")
                if not n_uid:
                    continue
                for s_snap in db.collection("users").document(n_uid).collection("nursery_sheds").stream():
                    s = s_snap.to_dict() or {}
                    if not s.get("is_sample"):
                        total_capacity += int(s.get("capacity") or 0)
                        total_occupied += int(s.get("occupied") or 0)
                for b_snap in db.collection("users").document(n_uid).collection("nursery_batches").stream():
                    b = b_snap.to_dict() or {}
                    if not b.get("is_sample") and b.get("status") == "active":
                        total_plants += int(b.get("plant_count") or 0)
            out.append(
                {
                    **org,
                    "id": snap.id,
                    "consolidated_kpis": {
                        "branch_count": len(org.get("branches") or []),
                        "active_plants": total_plants,
                        "shed_capacity": total_capacity,
                        "shed_occupied": total_occupied,
                    },
                }
            )
        return out
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Organizations could not be loaded.") from exc


@router.post("/organizations/{org_id}/members")
@limiter.limit(api_rate_limit())
def add_organization_member(
    request: Request,
    org_id: str,
    payload: OrgMemberInput,
    principal: Annotated[Principal, Depends(nursery_only)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        ref = db.collection("organizations").document(org_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "organization_not_found", "Organization not found.")
        org = snap.to_dict() or {}
        if org.get("owner_uid") != principal.uid:
            raise AppError(403, "permission_denied", "Only the organization admin can manage members.")
        members = [m for m in (org.get("members") or []) if m.get("uid") != payload.member_uid]
        members.append(
            {
                "uid": payload.member_uid,
                "email": payload.email,
                "org_role": payload.org_role,
                "branch_id": payload.branch_id,
            }
        )
        now = _now_iso()
        ref.update({"members": members, "updated_at": now})
        return {**org, "members": members, "updated_at": now, "id": org_id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not update organization members.") from exc


@router.post("/organizations/{org_id}/transfer-stock")
@limiter.limit(api_rate_limit())
def transfer_organization_stock(
    request: Request,
    org_id: str,
    payload: StockTransferInput,
    principal: Annotated[Principal, Depends(nursery_only)],
    repo: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    org_snap = db.collection("organizations").document(org_id).get()
    if not org_snap.exists:
        raise AppError(404, "organization_not_found", "Organization not found.")
    org = org_snap.to_dict() or {}
    if org.get("owner_uid") != principal.uid:
        raise AppError(403, "permission_denied", "Only the organization admin can transfer branch stock.")

    src = repo.get_batch(principal.uid, payload.from_batch_id)
    if not src or src.get("is_sample") or src.get("status") != "active":
        raise AppError(404, "batch_not_found", "Active non-sample source batch was not found.")
    if int(src.get("plant_count") or 0) < payload.quantity:
        raise AppError(409, "insufficient_stock", "Transfer quantity exceeds available source batch plants.")

    # Deduct source & create transferred child batch cleanly via repository revision invariants
    updated_src = {
        "crop": src["crop"],
        "variety": src["variety"],
        "sowing_date": src["sowing_date"],
        "planting_date": src.get("planting_date"),
        "expected_ready_date": src.get("expected_ready_date"),
        "seasonal_suitability": src.get("seasonal_suitability") or "",
        "seed_lot_id": src.get("seed_lot_id"),
        "seed_quantity": src["seed_quantity"],
        "germinated_count": src["germinated_count"],
        "plant_count": int(src["plant_count"]) - payload.quantity,
        "tray_count": src.get("tray_count"),
        "plants_per_tray": src.get("plants_per_tray"),
        "growth_stage": src["growth_stage"],
        "shed_id": src["shed_id"],
        "section": src["section"],
        "status": src["status"],
        "is_sample": False,
        "notes": src.get("notes") or "",
        "photo_file_ids": src.get("photo_file_ids") or [],
        "revision": int(src.get("revision") or 1),
    }
    repo.save_batch(principal.uid, payload.from_batch_id, updated_src, creating=False)

    new_batch_data = {
        "crop": src["crop"],
        "variety": src["variety"],
        "sowing_date": src["sowing_date"],
        "planting_date": src.get("planting_date"),
        "expected_ready_date": src.get("expected_ready_date"),
        "seasonal_suitability": src.get("seasonal_suitability") or "",
        "seed_lot_id": src.get("seed_lot_id"),
        "seed_quantity": payload.quantity,
        "germinated_count": payload.quantity,
        "plant_count": payload.quantity,
        "tray_count": None,
        "plants_per_tray": None,
        "growth_stage": src["growth_stage"],
        "shed_id": payload.to_shed_id,
        "section": payload.to_section,
        "status": "active",
        "is_sample": False,
        "notes": f"Inter-branch transfer ({payload.quantity} plants) from batch {payload.from_batch_id}.",
        "photo_file_ids": [],
    }
    dest = repo.save_batch(principal.uid, None, new_batch_data, creating=True)
    return {"transferred": payload.quantity, "source_batch_id": payload.from_batch_id, "destination_batch": dest}


@router.get("/organizations/worker-tasks")
@limiter.limit(api_rate_limit())
def list_worker_tasks(
    request: Request,
    principal: Annotated[Principal, Depends(worker_or_nursery)],
    db=Depends(get_enterprise_db),
):
    try:
        items = []
        for snap in db.collection("nursery_worker_tasks").stream():
            t = snap.to_dict()
            if not t:
                continue
            if principal.role == "super_admin" or t.get("owner_uid") == principal.uid or t.get("assigned_worker_uid") in (principal.uid, None, ""):
                items.append({**t, "id": snap.id})
        items.sort(key=lambda i: (i.get("status") == "Completed", str(i.get("created_at") or "")))
        return items
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Worker tasks could not be loaded.") from exc


@router.post("/organizations/worker-tasks", status_code=201)
@limiter.limit(api_rate_limit())
def create_worker_task(
    request: Request,
    payload: WorkerTaskInput,
    principal: Annotated[Principal, Depends(nursery_only)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        task_id = f"task-{uuid4().hex[:10]}"
        now = _now_iso()
        record = {
            **payload.model_dump(mode="json"),
            "id": task_id,
            "owner_uid": principal.uid,
            "status": "Pending",
            "created_at": now,
            "updated_at": now,
        }
        db.collection("nursery_worker_tasks").document(task_id).set(record)
        return record
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Worker task could not be created.") from exc


@router.patch("/organizations/worker-tasks/{task_id}")
@limiter.limit(api_rate_limit())
def update_worker_task(
    request: Request,
    task_id: str,
    payload: WorkerTaskPatchInput,
    principal: Annotated[Principal, Depends(worker_or_nursery)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        ref = db.collection("nursery_worker_tasks").document(task_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "task_not_found", "Worker task was not found.")
        cur = snap.to_dict() or {}
        if principal.role not in {"super_admin"} and cur.get("owner_uid") != principal.uid and cur.get("assigned_worker_uid") not in (principal.uid, None, ""):
            raise AppError(403, "permission_denied", "Not authorized for this task.")
        now = _now_iso()
        ref.update({"status": payload.status, "completed_by": principal.uid, "updated_at": now})
        return {**cur, "id": task_id, "status": payload.status, "updated_at": now}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Worker task could not be updated.") from exc


# ---------- 14.3b B2B Wholesale RFQ Bidding ----------

class RfqCreateInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    buyer_type: Literal["dealer", "fpo", "orchard", "agri_institution", "govt_dept"] = "fpo"
    crop: str = Field(min_length=1, max_length=80)
    variety: str = Field(default="", max_length=100)
    quantity: int = Field(ge=500, le=5000000)
    delivery_district: str = Field(min_length=2, max_length=100)
    needed_by_date: date | None = None
    staggered_dispatches: int = Field(default=1, ge=1, le=12)
    notes: str = Field(default="", max_length=1000)


class RfqBidInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)
    unit_price: float = Field(gt=0.0, le=100000.0)
    tier_discount_pct: float = Field(default=5.0, ge=0.0, le=50.0)
    gst_rate_pct: float = Field(default=0.0, ge=0.0, le=28.0)
    dispatch_schedule: str = Field(default="Single lot handover", max_length=200)
    notes: str = Field(default="", max_length=600)


class RfqAwardInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    bid_id: str = Field(min_length=1, max_length=80)


@router.get("/b2b/rfqs")
@limiter.limit(api_rate_limit())
def list_b2b_rfqs(
    request: Request,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_enterprise_db),
):
    try:
        items = [
            {**snap.to_dict(), "id": snap.id}
            for snap in db.collection("b2b_rfqs").stream()
            if snap.to_dict()
        ]
        items.sort(key=lambda r: str(r.get("created_at") or ""), reverse=True)
        return items
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "B2B RFQs could not be loaded.") from exc


@router.post("/b2b/rfqs", status_code=201)
@limiter.limit(api_rate_limit())
def create_b2b_rfq(
    request: Request,
    payload: RfqCreateInput,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        rfq_id = f"RFQ-{uuid4().hex[:8].upper()}"
        now = _now_iso()
        record = {
            **payload.model_dump(mode="json"),
            "id": rfq_id,
            "buyer_uid": principal.uid,
            "buyer_email": principal.email or "",
            "status": "open",
            "bids": [],
            "awarded_bid_id": None,
            "created_at": now,
            "updated_at": now,
        }
        db.collection("b2b_rfqs").document(rfq_id).set(record)
        return record
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not post B2B RFQ.") from exc


@router.post("/b2b/rfqs/{rfq_id}/bids", status_code=201)
@limiter.limit(api_rate_limit())
def submit_rfq_bid(
    request: Request,
    rfq_id: str,
    payload: RfqBidInput,
    principal: Annotated[Principal, Depends(nursery_only)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        ref = db.collection("b2b_rfqs").document(rfq_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "rfq_not_found", "B2B RFQ was not found.")
        rfq = snap.to_dict() or {}
        if rfq.get("status") != "open":
            raise AppError(409, "rfq_closed", "Bidding is closed on this RFQ.")

        user_snap = db.collection("users").document(principal.uid).get()
        user_doc = user_snap.to_dict() if user_snap.exists else {}
        nursery_name = ((user_doc or {}).get("nursery_details") or {}).get("nursery_name") or (user_doc or {}).get("display_name") or "Registered Nursery"

        qty = Decimal(str(rfq["quantity"]))
        eff_unit = Decimal(str(payload.unit_price)) * (Decimal("1") - Decimal(str(payload.tier_discount_pct)) / Decimal("100"))
        subtotal = (qty * eff_unit).quantize(Decimal("0.01"))
        gst_amt = (subtotal * Decimal(str(payload.gst_rate_pct)) / Decimal("100")).quantize(Decimal("0.01"))
        total_with_gst = float(subtotal + gst_amt)

        bid = {
            "bid_id": f"BID-{uuid4().hex[:8].upper()}",
            "nursery_uid": principal.uid,
            "nursery_public_id": nursery_public_id_for(principal.uid),
            "nursery_name": nursery_name,
            "unit_price": round(float(eff_unit), 2),
            "tier_discount_pct": payload.tier_discount_pct,
            "gst_rate_pct": payload.gst_rate_pct,
            "subtotal": float(subtotal),
            "gst_amount": float(gst_amt),
            "total_with_gst": total_with_gst,
            "dispatch_schedule": payload.dispatch_schedule,
            "notes": payload.notes,
            "created_at": _now_iso(),
        }
        bids = list(rfq.get("bids") or []) + [bid]
        ref.update({"bids": bids, "updated_at": _now_iso()})
        return {**rfq, "bids": bids, "id": rfq_id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not record nursery bid.") from exc


@router.post("/b2b/rfqs/{rfq_id}/award")
@limiter.limit(api_rate_limit())
def award_b2b_rfq(
    request: Request,
    rfq_id: str,
    payload: RfqAwardInput,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        ref = db.collection("b2b_rfqs").document(rfq_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "rfq_not_found", "RFQ not found.")
        rfq = snap.to_dict() or {}
        if rfq.get("buyer_uid") != principal.uid and principal.role != "super_admin":
            raise AppError(403, "permission_denied", "Only the RFQ creator can award a bid.")
        if rfq.get("status") != "open":
            raise AppError(409, "rfq_closed", "RFQ is already finalized.")
        matched = next((b for b in (rfq.get("bids") or []) if b.get("bid_id") == payload.bid_id), None)
        if not matched:
            raise AppError(404, "bid_not_found", "Selected nursery bid not found.")
        now = _now_iso()
        ref.update({"status": "awarded", "awarded_bid_id": payload.bid_id, "updated_at": now})
        return {**rfq, "status": "awarded", "awarded_bid_id": payload.bid_id, "updated_at": now, "id": rfq_id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not award RFQ bid.") from exc


# ---------- 14.3c Traceability & Carbon Sequestration Reports ----------

@router.get("/enterprise/reports/batches/{batch_id}/traceability-pdf")
@limiter.limit(api_rate_limit())
def download_batch_traceability_pdf(
    request: Request,
    batch_id: str,
    principal: Annotated[Principal, Depends(nursery_only)],
    repo: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    db=Depends(get_enterprise_db),
):
    batch = repo.get_batch(principal.uid, batch_id)
    if not batch:
        raise AppError(404, "batch_not_found", "Batch not found in your nursery.")
    seed_lot = None
    if batch.get("seed_lot_id"):
        lots = repo.list_records(principal.uid, "nursery_seed_lots")
        seed_lot = next((l for l in lots if l.get("id") == batch["seed_lot_id"]), None)
    history = repo.history(principal.uid, batch_id)
    passport = PassportRepository(db=db).get_active_for_batch(principal.uid, batch_id)
    user_snap = db.collection("users").document(principal.uid).get()
    user_doc = user_snap.to_dict() if user_snap.exists else {}
    nursery_name = ((user_doc or {}).get("nursery_details") or {}).get("nursery_name") or "Registered Nursery"
    pdf_bytes = build_traceability_report_pdf(
        nursery_name=nursery_name,
        batch=batch,
        seed_lot=seed_lot,
        passport=passport,
        history=history,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="traceability-{batch_id[:12]}.pdf"'},
    )


def _gather_nursery_dispatched_for_carbon(db, repo: NurseryRepository, uid: str) -> tuple[str, list[dict]]:
    user_snap = db.collection("users").document(uid).get()
    user_doc = user_snap.to_dict() if user_snap.exists else {}
    nursery_name = ((user_doc or {}).get("nursery_details") or {}).get("nursery_name") or "Registered Nursery"

    batches = {b["id"]: b for b in repo.list_records(uid, "nursery_batches") if not b.get("is_sample") and b.get("id")}
    rows = []
    for snap in db.collection("marketplace_orders").stream():
        o = snap.to_dict()
        if not o or o.get("owner_uid") != uid or o.get("status") != "delivered":
            continue
        b = batches.get(o.get("batch_id"))
        if o.get("batch_id") and b is None:
            # Skip unknown/sample or check batch non-sample
            b_snap = db.collection("users").document(uid).collection("nursery_batches").document(o["batch_id"]).get()
            if b_snap.exists and (b_snap.to_dict() or {}).get("is_sample"):
                continue
        rows.append({"crop": o.get("crop") or (b or {}).get("crop") or "Horticulture", "plants": int(o.get("plants") or 0), "is_sample": False})

    for mo in repo.list_records(uid, "nursery_orders"):
        if mo.get("status") != "fulfilled":
            continue
        b = batches.get(mo.get("batch_id"))
        if b:
            rows.append({"crop": b.get("crop") or "Horticulture", "plants": int(mo.get("quantity") or 0), "is_sample": False})
    return nursery_name, rows


@router.get("/enterprise/reports/carbon-estimate")
@limiter.limit(api_rate_limit())
def get_carbon_estimate(
    request: Request,
    principal: Annotated[Principal, Depends(nursery_only)],
    repo: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    db=Depends(get_enterprise_db),
):
    nursery_name, rows = _gather_nursery_dispatched_for_carbon(db, repo, principal.uid)
    return compute_carbon_estimate(nursery_name=nursery_name, delivered_batches=rows)


@router.get("/enterprise/reports/carbon-estimate.pdf")
@limiter.limit(api_rate_limit())
def download_carbon_estimate_pdf(
    request: Request,
    principal: Annotated[Principal, Depends(nursery_only)],
    repo: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    db=Depends(get_enterprise_db),
):
    nursery_name, rows = _gather_nursery_dispatched_for_carbon(db, repo, principal.uid)
    report = compute_carbon_estimate(nursery_name=nursery_name, delivered_batches=rows)
    return Response(
        content=build_carbon_estimate_pdf(report),
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="carbon-sequestration-estimate.pdf"'},
    )


@router.get("/enterprise/reports/nursery-summary.pdf")
@limiter.limit(api_rate_limit())
def download_nursery_summary_pdf(
    request: Request,
    principal: Annotated[Principal, Depends(nursery_only)],
    repo: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    db=Depends(get_enterprise_db),
):
    user_snap = db.collection("users").document(principal.uid).get()
    user_doc = (user_snap.to_dict() if user_snap.exists else {}) or {}
    details = user_doc.get("nursery_details") or {}
    nursery_name = details.get("nursery_name") or "Registered Nursery"
    location = ", ".join(p.strip() for p in [details.get("village_town"), details.get("district"), details.get("state")] if isinstance(p, str) and p.strip())
    sheds = repo.list_records(principal.uid, "nursery_sheds")
    batches = repo.list_records(principal.uid, "nursery_batches")
    seed_lots = repo.list_records(principal.uid, "nursery_seed_lots")
    n_orders = repo.list_records(principal.uid, "nursery_orders")
    mp_orders = [
        snap.to_dict()
        for snap in db.collection("marketplace_orders").stream()
        if snap.to_dict() and snap.to_dict().get("owner_uid") == principal.uid
    ]
    delivered = sum(int(o.get("quantity") or 0) for o in n_orders if o.get("status") == "fulfilled") + sum(
        int(o.get("plants") or 0) for o in mp_orders if o.get("status") == "delivered"
    )
    pdf_bytes = build_nursery_summary_pdf(
        nursery_name=nursery_name,
        location=location,
        verified=bool(user_doc.get("verified")),
        sheds=sheds,
        batches=batches,
        seed_lots=seed_lots,
        orders_count=len(n_orders) + len(mp_orders),
        delivered_plants=delivered,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="nursery-portfolio-summary.pdf"'},
    )


# ---------- 14.3d Horticulture Schemes Eligibility & Tracker ----------

class SchemeAppInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    scheme_id: str = Field(min_length=1, max_length=60)
    scheme_name: str = Field(min_length=2, max_length=180)
    reference_number: str = Field(min_length=1, max_length=80)
    status: Literal["drafting", "submitted", "inspection", "approved", "rejected"] = "submitted"
    deadline_date: date | None = None
    notes: str = Field(default="", max_length=600)


class SchemeAppPatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    status: Literal["drafting", "submitted", "inspection", "approved", "rejected"]


def _compute_scheme_evaluation(db, uid: str) -> dict:
    user_snap = db.collection("users").document(uid).get()
    user_doc = user_snap.to_dict() if user_snap.exists else {}
    details = (user_doc or {}).get("nursery_details") or {}
    verified = bool((user_doc or {}).get("verified"))
    state = (details.get("state") or "Telangana").strip()

    sheds = [s.to_dict() for s in db.collection("users").document(uid).collection("nursery_sheds").stream() if s.to_dict() and not s.to_dict().get("is_sample")]
    fields = [f.to_dict() for f in db.collection("users").document(uid).collection("farmer_fields").stream() if f.to_dict()]
    has_protected = any(s.get("structure_type") in {"polyhouse", "shade_net"} for s in sheds)
    total_capacity = sum(int(s.get("capacity") or 0) for s in sheds)
    total_area_acres = round(sum(float(f.get("area_m2") or 0.0) for f in fields) / 4046.86, 2)

    eligible = [
        {
            "scheme_id": "midh",
            "name": "Mission for Integrated Development of Horticulture (MIDH)",
            "eligible": bool(sheds or fields),
            "reason": "Protected polyhouse/shade-net & horticultural crop nurseries qualify for Hi-Tech Nursery & Greenhouse support." if has_protected else "Horticulture fields or nursery infrastructure recorded.",
            "documents_needed": ["Nursery Registration / Land Record", "Geo-tagged Polyhouse Photos", "Capacity Statement"],
            "portal_url": "https://midh.gov.in/",
        },
        {
            "scheme_id": "nhb-accreditation",
            "name": "National Horticulture Board (NHB) Nursery Rating & Capital Subsidy",
            "eligible": bool(verified or total_capacity >= 5000),
            "reason": f"Recorded seedling capacity ({total_capacity:,} plants){' and Verified Nursery status' if verified else ''} aligns with NHB Accreditation.",
            "documents_needed": ["Seed Lot Provenance Ledger", "Traceability QR Records", "Registration Certificate"],
            "portal_url": "https://nhb.gov.in/",
        },
        {
            "scheme_id": "pmksy",
            "name": "PMKSY — Per Drop More Crop (Micro-Irrigation)",
            "eligible": True,
            "reason": "Drip/mist lines in nursery spaces and borewell/canal parcels qualify for water-efficiency subsidies.",
            "documents_needed": ["Irrigation Plan Layout", "Land / Nursery Lease Proof"],
            "portal_url": "https://pmksy.gov.in/",
        },
    ]

    readiness_statement = (
        f"KRISHINEST HORTICULTURE READINESS STATEMENT | State: {state} | "
        f"Active Growing Spaces: {len(sheds)} (Capacity: {total_capacity:,} seedlings) | "
        f"Mapped Farm Area: {total_area_acres} acres | Verification: {'Verified' if verified else 'Pending'}"
    )
    return {
        "state": state,
        "nursery_verified": verified,
        "total_nursery_capacity": total_capacity,
        "total_farm_acres": total_area_acres,
        "eligible_schemes": eligible,
        "readiness_statement": readiness_statement,
    }


@router.post("/schemes/evaluate")
@limiter.limit(api_rate_limit())
def evaluate_scheme_eligibility(
    request: Request,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_enterprise_db),
):
    return _compute_scheme_evaluation(db, principal.uid)


@router.get("/schemes/readiness.pdf")
@limiter.limit(api_rate_limit())
def download_scheme_readiness_pdf(
    request: Request,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_enterprise_db),
):
    eval_data = _compute_scheme_evaluation(db, principal.uid)
    apps = [
        {**snap.to_dict(), "id": snap.id}
        for snap in db.collection("users").document(principal.uid).collection("scheme_applications").stream()
        if snap.to_dict()
    ]
    return Response(
        content=build_scheme_readiness_pdf(eval_data, apps),
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="horticulture-scheme-readiness.pdf"'},
    )


@router.get("/schemes/applications")
@limiter.limit(api_rate_limit())
def list_scheme_applications(
    request: Request,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_enterprise_db),
):
    try:
        items = [
            {**snap.to_dict(), "id": snap.id}
            for snap in db.collection("users").document(principal.uid).collection("scheme_applications").stream()
            if snap.to_dict()
        ]
        items.sort(key=lambda a: str(a.get("created_at") or ""), reverse=True)
        return items
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Scheme applications could not be loaded.") from exc


@router.post("/schemes/applications", status_code=201)
@limiter.limit(api_rate_limit())
def create_scheme_application(
    request: Request,
    payload: SchemeAppInput,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        app_id = uuid4().hex
        now = _now_iso()
        record = {**payload.model_dump(mode="json"), "id": app_id, "owner_uid": principal.uid, "created_at": now, "updated_at": now}
        db.collection("users").document(principal.uid).collection("scheme_applications").document(app_id).set(record)
        if payload.deadline_date:
            db.collection("users").document(principal.uid).collection("alerts").document(uuid4().hex).set(
                {
                    "type": "scheme_deadline",
                    "title": f"Scheme Tracking: {payload.scheme_name}",
                    "message": f"Application #{payload.reference_number} tracked (deadline {payload.deadline_date.isoformat()}).",
                    "read": False,
                    "created_at": now,
                }
            )
        return record
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not save scheme application.") from exc


@router.patch("/schemes/applications/{app_id}")
@limiter.limit(api_rate_limit())
def update_scheme_application(
    request: Request,
    app_id: str,
    payload: SchemeAppPatchInput,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_enterprise_db),
):
    ensure_database_writes_enabled()
    try:
        ref = db.collection("users").document(principal.uid).collection("scheme_applications").document(app_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "application_not_found", "Scheme application not found.")
        now = _now_iso()
        ref.update({"status": payload.status, "updated_at": now})
        return {**snap.to_dict(), "id": app_id, "status": payload.status, "updated_at": now}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not update scheme application.") from exc
