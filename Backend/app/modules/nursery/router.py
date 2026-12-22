from hashlib import sha256
import re
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response

from app.core.errors import AppError
from app.core.pagination import MAX_PAGE_LIMIT, paginate_records
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, require_roles
from app.modules.files.repository import FileRepository
from app.modules.marketplace.wishlist import notify_matching_wishlists
from app.modules.notifications.service import dispatch_push_notification
from app.modules.nursery.prediction import estimate_germination_and_survival, predict_batch_ready_date
from app.modules.nursery.repository import NurseryRepository
from app.modules.nursery.schemas import BatchInput, GerminationEstimateInput, IrrigationPlanInput, IssueInput, NurseryLayoutInput, OrderInput, SeedLotInput, SeedLotUpdate, ShedInput

router = APIRouter(prefix="/nursery", tags=["nursery management"])
owner = require_roles("nursery")
_VALID_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")


def _is_valid_id(value: str) -> bool:
    return bool(_VALID_ID_RE.fullmatch(value))


def get_nursery_repository():
    return NurseryRepository()


def verify_photos(uid: str, file_ids: list[str]):
    if not file_ids:
        return
    repository = FileRepository()
    for file_id in file_ids:
        if not _is_valid_id(file_id):
            raise AppError(422, "invalid_photo", "Upload photos to your own account before attaching them.")
        file = repository.get_file(file_id)
        if not file or file.get("owner_uid") != uid or file.get("bucket") not in {"nursery-images", "seedling-images"} or file.get("status") != "available" or file.get("content_type") not in {"image/jpeg", "image/png", "image/webp"}:
            raise AppError(422, "invalid_photo", "Upload photos to your own account before attaching them.")


@router.get("/sheds/{shed_id}/irrigation")
@limiter.limit(api_rate_limit())
def get_irrigation(request: Request, shed_id: str, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not _is_valid_id(shed_id):
        raise AppError(404, "shed_not_found", "The growing space was not found.")
    return repository.get_irrigation_plan(principal.uid, shed_id)


@router.put("/sheds/{shed_id}/irrigation")
@limiter.limit(api_rate_limit())
def save_irrigation(request: Request, shed_id: str, payload: IrrigationPlanInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not _is_valid_id(shed_id):
        raise AppError(404, "shed_not_found", "The growing space was not found.")
    return repository.save_irrigation_plan(principal.uid, shed_id, payload.model_dump(mode="json"))


@router.get("/layout")
@limiter.limit(api_rate_limit())
def get_layout(request: Request, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    return repository.get_layout(principal.uid)


@router.put("/layout")
@limiter.limit(api_rate_limit())
def save_layout(request: Request, payload: NurseryLayoutInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    return repository.save_layout(principal.uid, payload.model_dump(mode="json"))


@router.get("/seeds")
@limiter.limit(api_rate_limit())
def list_seed_lots(
    request: Request,
    response: Response,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    limit: int | None = Query(default=None, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=512),
):
    records = repository.list_records(principal.uid, "nursery_seed_lots")
    return paginate_records(records, limit=limit, cursor=cursor, response=response)


def _notify_low_seed_stock(uid: str, lot: dict) -> None:
    threshold = lot.get("low_stock_threshold")
    quantity = lot.get("quantity", 0)
    if quantity == 0 or (threshold is not None and quantity <= threshold):
        dispatch_push_notification(
            uid,
            category="seeds",
            title=f"{'Out of stock' if quantity == 0 else 'Low seed stock'}: {lot.get('crop', 'Seed')} ({lot.get('variety', '')})".strip(),
            body=f"{quantity} {lot.get('unit', 'units')} remaining.",
            data={"route": "/seeds", "lot_id": str(lot.get("id", ""))},
        )


@router.post("/seeds", status_code=201)
@limiter.limit(api_rate_limit())
def create_seed_lot(request: Request, payload: SeedLotInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    lot = repository.save_seed_lot(principal.uid, payload.model_dump(mode="json"))
    _notify_low_seed_stock(principal.uid, lot)
    return lot


@router.put("/seeds/{lot_id}")
@limiter.limit(api_rate_limit())
def update_seed_lot(request: Request, lot_id: str, payload: SeedLotUpdate, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not _is_valid_id(lot_id):
        raise AppError(404, "seed_lot_not_found", "This seed lot was not found.")
    lot = repository.save_seed_lot(principal.uid, payload.model_dump(mode="json"), lot_id)
    _notify_low_seed_stock(principal.uid, lot)
    return lot


@router.delete("/seeds/{lot_id}")
@limiter.limit(api_rate_limit())
def delete_seed_lot(request: Request, lot_id: str, revision: int, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not _is_valid_id(lot_id):
        raise AppError(404, "seed_lot_not_found", "This seed lot was not found.")
    if revision < 1:
        raise AppError(422, "invalid_revision", "A valid seed lot revision is required.")
    return repository.delete_seed_lot(principal.uid, lot_id, revision)


@router.get("/sheds")
@limiter.limit(api_rate_limit())
def list_sheds(request: Request, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    return repository.list_records(principal.uid, "nursery_sheds")


@router.post("/sheds", status_code=201)
@limiter.limit(api_rate_limit())
def create_shed(request: Request, payload: ShedInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    verify_photos(principal.uid, payload.photo_file_ids)
    return repository.create_shed(principal.uid, payload.model_dump())


@router.put("/sheds/{shed_id}")
@limiter.limit(api_rate_limit())
def update_shed(request: Request, shed_id: str, payload: ShedInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not _is_valid_id(shed_id):
        raise AppError(404, "shed_not_found", "This shed was not found.")
    verify_photos(principal.uid, payload.photo_file_ids)
    return repository.update_shed(principal.uid, shed_id, payload.model_dump())


@router.get("/batches")
@limiter.limit(api_rate_limit())
def list_batches(
    request: Request,
    response: Response,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    limit: int | None = Query(default=None, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=512),
):
    records = repository.list_records(principal.uid, "nursery_batches")
    return paginate_records(records, limit=limit, cursor=cursor, response=response)


@router.delete("/sheds/{shed_id}")
@limiter.limit(api_rate_limit())
def delete_shed(request: Request, shed_id: str, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)], delete_batches: bool = False, expected_batch_ids: str = ""):
    if not shed_id.isalnum() or len(shed_id) > 80:
        raise AppError(404, "shed_not_found", "This growing space was not found.")
    batch_ids = expected_batch_ids.split(",") if expected_batch_ids else []
    if len(batch_ids) > 400 or any(not _is_valid_id(item) for item in batch_ids):
        raise AppError(422, "invalid_batch_ids", "Invalid batch list.")
    return repository.delete_shed(principal.uid, shed_id, delete_batches=delete_batches, expected_batch_ids=batch_ids)


@router.delete("/batches/{batch_id}")
@limiter.limit(api_rate_limit())
def delete_batch(request: Request, batch_id: str, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not _is_valid_id(batch_id):
        raise AppError(404, "batch_not_found", "This batch was not found.")
    return repository.delete_batch(principal.uid, batch_id)


@router.post("/batches", status_code=201)
@limiter.limit(api_rate_limit())
def create_batch(request: Request, payload: BatchInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    verify_photos(principal.uid, payload.photo_file_ids)
    return repository.save_batch(principal.uid, None, payload.model_dump(mode="json"), creating=True)


@router.put("/batches/{batch_id}")
@limiter.limit(api_rate_limit())
def update_batch(request: Request, batch_id: str, payload: BatchInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not _is_valid_id(batch_id):
        raise AppError(404, "batch_not_found", "This batch was not found.")
    verify_photos(principal.uid, payload.photo_file_ids)
    previous = repository.get_batch(principal.uid, batch_id)
    data = payload.model_dump(mode="json")
    if "batch_name" not in payload.model_fields_set and previous:
        data["batch_name"] = previous.get("batch_name", "")
    updated = repository.save_batch(principal.uid, batch_id, data)
    if previous and not updated.get("is_sample") and updated.get("status") == "active" and (
        updated.get("plant_count", 0) > (previous.get("plant_count") or 0)
        or (previous.get("status") != "active" and updated.get("plant_count", 0) > 0)
    ):
        try:
            lid = sha256(f"{principal.uid}:{batch_id}".encode()).hexdigest()
            listing_snap = repository.db.collection("marketplace_listings").document(lid).get()
            if listing_snap.exists and (listing_snap.to_dict() or {}).get("published"):
                notify_matching_wishlists(
                    repository.db,
                    listing_id=lid,
                    crop=updated.get("crop", ""),
                    variety=updated.get("variety", ""),
                    plant_count=updated.get("plant_count", 0),
                    event_type="restocked",
                )
        except Exception:
            pass
    return updated


@router.post("/batches/estimate-germination")
@limiter.limit(api_rate_limit())
def estimate_germination(
    request: Request,
    payload: GerminationEstimateInput,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[NurseryRepository, Depends(get_nursery_repository)],
):
    seed_lot = None
    if payload.seed_lot_id:
        lots = repository.list_records(principal.uid, "nursery_seed_lots")
        seed_lot = next((item for item in lots if item.get("id") == payload.seed_lot_id), None)
        if not seed_lot:
            raise AppError(422, "invalid_seed_lot", "Choose an active, non-deleted seed lot belonging to your nursery.")
    peer_batches = repository.list_records(principal.uid, "nursery_batches")
    return estimate_germination_and_survival(
        crop=payload.crop,
        variety=payload.variety,
        seed_lot=seed_lot,
        sowing_date=payload.sowing_date,
        seasonal_suitability=payload.seasonal_suitability,
        seed_quantity=payload.seed_quantity,
        peer_batches=peer_batches,
    )


@router.get("/batches/{batch_id}/prediction")
@limiter.limit(api_rate_limit())
def batch_prediction(
    request: Request,
    batch_id: str,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[NurseryRepository, Depends(get_nursery_repository)],
):
    if not _is_valid_id(batch_id):
        raise AppError(404, "batch_not_found", "This batch was not found.")
    batch = repository.get_batch(principal.uid, batch_id)
    if not batch:
        raise AppError(404, "batch_not_found", "This batch was not found.")
    batch_history = repository.history(principal.uid, batch_id)
    peer_batches = repository.list_records(principal.uid, "nursery_batches")
    shed = None
    seed_lot = None
    if batch.get("shed_id"):
        sheds = repository.list_records(principal.uid, "nursery_sheds")
        shed = next((s for s in sheds if s.get("id") == batch.get("shed_id")), None)
    if batch.get("seed_lot_id"):
        lots = repository.list_records(principal.uid, "nursery_seed_lots")
        seed_lot = next((l for l in lots if l.get("id") == batch.get("seed_lot_id")), None)
    return predict_batch_ready_date(batch, batch_history, peer_batches, shed=shed, seed_lot=seed_lot)


@router.get("/batches/{batch_id}/history")
@limiter.limit(api_rate_limit())
def batch_history(request: Request, batch_id: str, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not _is_valid_id(batch_id):
        raise AppError(404, "batch_not_found", "This batch was not found.")
    return repository.history(principal.uid, batch_id)


@router.get("/orders")
@limiter.limit(api_rate_limit())
def list_orders(
    request: Request,
    response: Response,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    limit: int | None = Query(default=None, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=512),
):
    records = repository.list_records(principal.uid, "nursery_orders")
    return paginate_records(records, limit=limit, cursor=cursor, response=response)


@router.post("/orders", status_code=201)
@limiter.limit(api_rate_limit())
def create_order(request: Request, payload: OrderInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    return repository.create_order(principal.uid, payload.model_dump())


@router.post("/orders/{order_id}/fulfill")
@limiter.limit(api_rate_limit())
def fulfill_order(request: Request, order_id: str, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not order_id.isalnum() or len(order_id) > 80:
        raise AppError(404, "order_not_found", "This order was not found.")
    return repository.fulfill_order(principal.uid, order_id)


@router.get("/issues")
@limiter.limit(api_rate_limit())
def list_issues(request: Request, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    return repository.list_records(principal.uid, "nursery_issues")


@router.post("/issues", status_code=201)
@limiter.limit(api_rate_limit())
def create_issue(request: Request, payload: IssueInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    return repository.save_issue(principal.uid, payload.model_dump())


@router.put("/issues/{issue_id}")
@limiter.limit(api_rate_limit())
def update_issue(request: Request, issue_id: str, payload: IssueInput, principal: Annotated[Principal, Depends(owner)], repository: Annotated[NurseryRepository, Depends(get_nursery_repository)]):
    if not issue_id.isalnum() or len(issue_id) > 80:
        raise AppError(404, "issue_not_found", "This issue was not found.")
    return repository.save_issue(principal.uid, payload.model_dump(), issue_id)
