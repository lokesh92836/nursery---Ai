from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Query, Request
from google.api_core.exceptions import GoogleAPICallError
from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, get_current_user, require_roles
from app.modules.ml.models import (
    MODEL_REGISTRY,
    classify_seedling_image_features,
    forecast_horticulture_demand,
)
from app.modules.nursery.repository import NurseryRepository
from app.modules.nursery.router import get_nursery_repository
from app.modules.plant_scan.router import validate_image

router = APIRouter(prefix="/ml", tags=["horticulture ml & expert active learning"])
nursery_only = require_roles("nursery")
expert_or_admin = require_roles("agriculture_expert", "super_admin")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_ml_db():
    return get_firestore_client()


class ClassifyImageInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    image: str = Field(min_length=20, max_length=7_000_000)


class EscalateReviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    source_type: Literal["plant_scan", "quality_assessment"] = "plant_scan"
    subject: str = Field(min_length=2, max_length=160)
    batch_id: str | None = Field(default=None, max_length=80)
    photo_file_id: str | None = Field(default=None, max_length=120, pattern=r"^[A-Za-z0-9_-]+$")
    classifier_label: str = Field(min_length=2, max_length=160)
    classifier_confidence: float = Field(default=0.65, ge=0.0, le=1.0)
    model_version: str = Field(default=MODEL_REGISTRY["seedling_vision"], max_length=80)
    ai_draft: str = Field(min_length=2, max_length=2000)


class ExpertDecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    decision: Literal["approved", "corrected", "revision_requested"]
    verified_label: str = Field(min_length=2, max_length=160)
    expert_notes: str = Field(default="", max_length=1200)


@router.post("/classify-seedling")
@limiter.limit("30/minute")
def classify_seedling_endpoint(
    request: Request,
    payload: ClassifyImageInput,
    principal: Annotated[Principal, Depends(get_current_user)],
):
    validate_image(payload.image)
    return classify_seedling_image_features(payload.image)


@router.get("/models")
@limiter.limit(api_rate_limit())
def get_ml_model_registry(
    request: Request,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_ml_db),
):
    labeled_count = 0
    try:
        labeled_count = sum(
            1
            for snap in db.collection("expert_reviews").stream()
            if (snap.to_dict() or {}).get("status") in {"Approved", "Corrected Label"}
        )
    except Exception:
        labeled_count = 0
    return {
        "models": MODEL_REGISTRY,
        "expert_labeled_samples": labeled_count,
        "kb_status": "grounded",
    }


@router.get("/demand-forecast")
@limiter.limit(api_rate_limit())
def get_ml_demand_forecast(
    request: Request,
    principal: Annotated[Principal, Depends(nursery_only)],
    repository: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    db=Depends(get_ml_db),
    pool_cross_nursery: bool = Query(default=True),
):
    batches = repository.list_records(principal.uid, "nursery_batches")
    nursery_orders = repository.list_records(principal.uid, "nursery_orders")
    marketplace_orders = []
    cross_orders = []
    try:
        for snap in db.collection("marketplace_orders").stream():
            doc = snap.to_dict()
            if not doc:
                continue
            if doc.get("owner_uid") == principal.uid:
                marketplace_orders.append({**doc, "id": snap.id})
            elif pool_cross_nursery and doc.get("status") == "delivered":
                # Pooled cross-nursery series uses only crop & delivered plant count (zero UID/PII)
                cross_orders.append(
                    {
                        "crop": doc.get("crop"),
                        "plants": doc.get("plants"),
                        "status": doc.get("status"),
                    }
                )
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Demand order history is unavailable.") from exc

    return forecast_horticulture_demand(
        batches,
        nursery_orders,
        marketplace_orders,
        cross_nursery_orders=cross_orders,
        pool_cross_nursery=pool_cross_nursery,
    )


@router.post("/expert-reviews/escalate", status_code=201)
@limiter.limit("20/minute")
def escalate_for_expert_review(
    request: Request,
    payload: EscalateReviewInput,
    principal: Annotated[Principal, Depends(get_current_user)],
    db=Depends(get_ml_db),
):
    ensure_database_writes_enabled()
    try:
        if payload.photo_file_id:
            fsnap = db.collection("files").document(payload.photo_file_id).get()
            if not fsnap.exists or (fsnap.to_dict() or {}).get("owner_uid") != principal.uid:
                raise AppError(404, "file_not_found", "Referenced image file was not found.")
        review_id = f"REV-{uuid4().hex[:8].upper()}"
        now = _now_iso()
        record = {
            "id": review_id,
            "submitter_uid": principal.uid,
            "submitter_role": principal.role,
            "source_type": payload.source_type,
            "subject": payload.subject,
            "batch_id": payload.batch_id,
            "photo_file_id": payload.photo_file_id,
            "classifier_label": payload.classifier_label,
            "classifier_confidence": payload.classifier_confidence,
            "model_version": payload.model_version,
            "ai_draft": payload.ai_draft,
            "status": "Pending Review",
            "verified_label": None,
            "expert_notes": "",
            "reviewed_by": None,
            "reviewed_at": None,
            "created_at": now,
            "updated_at": now,
        }
        db.collection("expert_reviews").document(review_id).set(record)
        return record
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not submit review to expert queue.") from exc


@router.get("/expert-reviews")
@limiter.limit(api_rate_limit())
def list_expert_reviews(
    request: Request,
    principal: Annotated[Principal, Depends(expert_or_admin)],
    db=Depends(get_ml_db),
):
    try:
        items = [
            {**snap.to_dict(), "id": snap.id}
            for snap in db.collection("expert_reviews").stream()
            if snap.to_dict()
        ]
        items.sort(key=lambda r: (r.get("status") != "Pending Review", str(r.get("created_at") or "")), reverse=False)
        return items
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Expert review queue could not be loaded.") from exc


@router.post("/expert-reviews/{review_id}/decide")
@limiter.limit(api_rate_limit())
def decide_expert_review(
    request: Request,
    review_id: str,
    payload: ExpertDecisionInput,
    principal: Annotated[Principal, Depends(expert_or_admin)],
    db=Depends(get_ml_db),
):
    ensure_database_writes_enabled()
    try:
        ref = db.collection("expert_reviews").document(review_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "review_not_found", "Expert review record was not found.")
        current = snap.to_dict() or {}
        now = _now_iso()
        status_label = (
            "Approved"
            if payload.decision == "approved"
            else "Corrected Label"
            if payload.decision == "corrected"
            else "Revision Requested"
        )
        updates = {
            "status": status_label,
            "decision": payload.decision,
            "verified_label": payload.verified_label,
            "expert_notes": payload.expert_notes,
            "reviewed_by": principal.uid,
            "reviewed_at": now,
            "updated_at": now,
            "active_learning_ready": payload.decision in {"approved", "corrected"},
        }
        ref.update(updates)

        submitter_uid = current.get("submitter_uid")
        if submitter_uid:
            db.collection("users").document(submitter_uid).collection("alerts").document(uuid4().hex).set(
                {
                    "type": "expert_review_completed",
                    "title": f"Expert Review: {status_label}",
                    "message": f"{current.get('subject', 'Sample')}: verified as '{payload.verified_label}'.",
                    "review_id": review_id,
                    "read": False,
                    "created_at": now,
                }
            )
        db.collection("audit_logs").document(uuid4().hex).set(
            {
                "actor_uid": principal.uid,
                "actor_email": principal.email or "",
                "action": f"expert_review_{payload.decision}",
                "target_label": review_id,
                "reason": payload.verified_label,
                "created_at": now,
            }
        )
        return {**current, **updates, "id": review_id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Expert decision could not be recorded.") from exc
