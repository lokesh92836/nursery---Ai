from decimal import Decimal
from hashlib import sha256
from math import asin, cos, radians, sin, sqrt
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from google.api_core.exceptions import GoogleAPICallError
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.pagination import MAX_PAGE_LIMIT, paginate_records
from app.core.rate_limit import api_rate_limit, limiter
from app.core.roles import normalize_role
from app.core.security import Principal, require_roles
from app.modules.marketplace.reviews import review_summary_for_owner
from app.modules.marketplace.wishlist import notify_matching_wishlists

router = APIRouter(prefix="/marketplace", tags=["marketplace"])
owner = require_roles("nursery")


class ListingInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    batch_id: str = Field(pattern=r"^[a-zA-Z0-9]+$", max_length=80)
    price_per_plant: float = Field(gt=0, le=1000000)
    price_per_tray: float | None = Field(default=None, gt=0, le=100000000)
    minimum_plants: int = Field(default=1, gt=0, le=10000000)
    contact: str = Field(min_length=1, max_length=150)
    published: bool = True

    @field_validator("price_per_plant", "price_per_tray")
    @classmethod
    def check_max_two_decimals(cls, value):
        if value is None:
            return value
        dec = Decimal(str(value))
        if dec.as_tuple().exponent < -2:
            raise ValueError("Prices can have at most 2 decimal places.")
        return round(float(dec), 2)


def listing_id(uid, batch_id):
    return sha256(f"{uid}:{batch_id}".encode()).hexdigest()


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    dlat = radians(lat2 - lat1)
    dlng = radians(lng2 - lng1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlng / 2) ** 2
    return round(2 * r * asin(sqrt(min(1.0, max(0.0, a)))), 1)


def public_listing(db, snapshot, *, owner_cache=None, review_cache=None, shed_cache=None):
    listing = snapshot.to_dict()
    if not listing or not listing.get("published"):
        return None
    owner_uid = listing.get("owner_uid")
    batch_id = listing.get("batch_id")
    if not owner_uid or not batch_id:
        return None
    batch_snapshot = db.collection("users").document(owner_uid).collection("nursery_batches").document(batch_id).get()
    if not batch_snapshot.exists:
        return None
    batch = batch_snapshot.to_dict()
    if batch.get("status") != "active" or batch.get("is_sample") or (batch.get("plant_count") or 0) <= 0:
        return None
    if owner_cache is not None and owner_uid in owner_cache:
        owner_profile = owner_cache[owner_uid]
    else:
        owner_snapshot = db.collection("users").document(owner_uid).get()
        owner_profile = owner_snapshot.to_dict() if owner_snapshot.exists else {}
        if owner_cache is not None:
            owner_cache[owner_uid] = owner_profile
    if owner_profile.get("status", "active") != "active":
        return None
    shed_key = f"{owner_uid}:{batch.get('shed_id', '')}"
    if shed_cache is not None and shed_key in shed_cache:
        shed = shed_cache[shed_key]
    else:
        shed_snapshot = db.collection("users").document(owner_uid).collection("nursery_sheds").document(batch["shed_id"]).get()
        shed = shed_snapshot.to_dict() if shed_snapshot.exists else {}
        if shed_cache is not None:
            shed_cache[shed_key] = shed
    details = owner_profile.get("nursery_details") or {}
    nursery_name = details.get("nursery_name", "")
    location_parts = [details.get("village_town"), details.get("district"), details.get("state")]
    nursery_location = ", ".join(list(dict.fromkeys(part.strip() for part in location_parts if isinstance(part, str) and part.strip())))
    if review_cache is not None and owner_uid in review_cache:
        reviews = review_cache[owner_uid]
    else:
        reviews = review_summary_for_owner(db, owner_uid)
        if review_cache is not None:
            review_cache[owner_uid] = reviews
    # Share only the information the owner chose to publish and relevant batch fields.
    return {
        "id": snapshot.id,
        "batch_id": batch_id,
        "nursery_public_id": sha256(owner_uid.encode()).hexdigest(),
        "nursery_name": nursery_name,
        "verified": bool(owner_profile.get("verified")),
        "categories": details.get("categories") or [],
        "district": details.get("district") or "",
        "state": details.get("state") or "",
        "nursery_location": nursery_location,
        "delivery_available": bool(details.get("delivery_available")),
        "delivery_radius_km": details.get("delivery_radius_km"),
        "latitude": details.get("latitude"),
        "longitude": details.get("longitude"),
        "average_rating": reviews["average_rating"],
        "review_count": reviews["review_count"],
        "crop": batch.get("crop"),
        "variety": batch.get("variety"),
        "sowing_date": batch.get("sowing_date"),
        "expected_ready_date": batch.get("expected_ready_date"),
        "growth_stage": batch.get("growth_stage"),
        "plant_count": batch.get("plant_count"),
        "plants_per_tray": batch.get("plants_per_tray"),
        "section": batch.get("section"),
        "space": shed.get("name", ""),
        "price_per_plant": listing["price_per_plant"],
        "price_per_tray": listing.get("price_per_tray"),
        "minimum_plants": listing["minimum_plants"],
        "contact": listing["contact"],
        "created_at": listing.get("updated_at") or listing.get("created_at") or batch.get("updated_at") or batch.get("created_at") or "",
    }


@router.get("/listings")
@limiter.limit(api_rate_limit())
def catalog(
    request: Request,
    response: Response,
    limit: int | None = Query(default=None, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=512),
    search: str | None = Query(default=None, max_length=150),
    category: str | None = Query(default=None, max_length=50),
    district: str | None = Query(default=None, max_length=120),
    state: str | None = Query(default=None, max_length=120),
    min_price: float | None = Query(default=None, ge=0),
    max_price: float | None = Query(default=None, ge=0),
    in_stock: bool = Query(default=True),
    verified_only: bool = Query(default=False),
    delivery_available: bool = Query(default=False),
    stage: str | None = Query(default=None, max_length=40),
    sort: Literal["crop", "price_asc", "price_desc", "rating", "distance", "newest"] = Query(default="crop"),
    lat: float | None = Query(default=None, ge=-90, le=90),
    lng: float | None = Query(default=None, ge=-180, le=180),
):
    try:
        db = get_firestore_client()
        owner_cache, review_cache, shed_cache = {}, {}, {}
        result = []
        term = (search or "").strip().casefold()
        cat_term = (category or "").strip().casefold()
        dist_term = (district or "").strip().casefold()
        state_term = (state or "").strip().casefold()
        stage_term = (stage or "").strip().casefold()
        for snapshot in db.collection("marketplace_listings").where("published", "==", True).stream():
            item = public_listing(db, snapshot, owner_cache=owner_cache, review_cache=review_cache, shed_cache=shed_cache)
            if not item:
                continue
            if in_stock and (item.get("plant_count") or 0) <= 0:
                continue
            if verified_only and not item.get("verified"):
                continue
            if delivery_available and not item.get("delivery_available"):
                continue
            if cat_term and cat_term != "all":
                cats = [str(c).casefold() for c in (item.get("categories") or [])]
                if cat_term not in cats:
                    continue
            if dist_term and dist_term != "all" and (item.get("district") or "").strip().casefold() != dist_term:
                continue
            if state_term and state_term != "all" and (item.get("state") or "").strip().casefold() != state_term:
                continue
            if stage_term and stage_term != "all":
                if stage_term == "ready" and item.get("growth_stage") != "ready":
                    continue
                if stage_term == "growing" and item.get("growth_stage") == "ready":
                    continue
                if stage_term not in {"ready", "growing"} and item.get("growth_stage") != stage_term:
                    continue
            price = float(item.get("price_per_plant") or 0)
            if min_price is not None and price < min_price:
                continue
            if max_price is not None and price > max_price:
                continue
            if term:
                haystack = f"{item.get('crop', '')} {item.get('variety', '')} {item.get('nursery_name', '')} {item.get('district', '')} {item.get('state', '')} {item.get('space', '')} {item.get('section', '')}".casefold()
                if term not in haystack:
                    continue
            if lat is not None and lng is not None and item.get("latitude") is not None and item.get("longitude") is not None:
                item["distance_km"] = _haversine_km(lat, lng, float(item["latitude"]), float(item["longitude"]))
            else:
                item["distance_km"] = None
            result.append(item)

        reverse = False
        sort_key = None
        if sort == "price_asc":
            sort_key = lambda entry: f"{float(entry.get('price_per_plant') or 0):014.2f}"
            result.sort(key=lambda entry: (sort_key(entry), str(entry.get("id") or "")))
        elif sort == "price_desc":
            reverse = True
            sort_key = lambda entry: f"{float(entry.get('price_per_plant') or 0):014.2f}"
            result.sort(key=lambda entry: (sort_key(entry), str(entry.get("id") or "")), reverse=True)
        elif sort == "rating":
            reverse = True
            sort_key = lambda entry: f"{float(entry.get('average_rating') or 0):06.2f}"
            result.sort(key=lambda entry: (sort_key(entry), str(entry.get("id") or "")), reverse=True)
        elif sort == "distance":
            sort_key = lambda entry: f"{float(entry['distance_km'] if entry.get('distance_km') is not None else 999999.0):012.2f}"
            result.sort(key=lambda entry: (sort_key(entry), str(entry.get("id") or "")))
        elif sort == "newest":
            reverse = True
            sort_key = lambda entry: str(entry.get("created_at") or "")
            result.sort(key=lambda entry: (sort_key(entry), str(entry.get("id") or "")), reverse=True)

        return paginate_records(
            result,
            limit=limit,
            cursor=cursor,
            sort_field="crop",
            reverse=reverse,
            response=response,
            sort_key=sort_key,
        )
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Marketplace listings are unavailable.") from exc


@router.get("/nurseries")
@limiter.limit(api_rate_limit())
def nursery_directory(request: Request):
    try:
        db = get_firestore_client()
        nurseries = {}
        profiles = {}
        reviews_cache = {}
        for snapshot in db.collection("marketplace_listings").where("published", "==", True).stream():
            listing = snapshot.to_dict()
            item = public_listing(db, snapshot, owner_cache=profiles, review_cache=reviews_cache)
            if not item:
                continue
            owner_uid = listing.get("owner_uid")
            if not owner_uid:
                continue
            profile = profiles.get(owner_uid)
            if profile is None:
                profile_snapshot = db.collection("users").document(owner_uid).get()
                profile = profile_snapshot.to_dict() if profile_snapshot.exists else None
                profiles[owner_uid] = profile
            details = profile.get("nursery_details") if profile and normalize_role(profile.get("role", "")) == "nursery" and profile.get("status", "active") == "active" else None
            if not isinstance(details, dict) or not details.get("nursery_name"):
                continue
            key = sha256(owner_uid.encode()).hexdigest()
            if key not in nurseries:
                location_parts = [details.get("village_town"), details.get("district"), details.get("state")]
                location = list(dict.fromkeys(part.strip() for part in location_parts if isinstance(part, str) and part.strip()))
                reviews = reviews_cache.get(owner_uid) or review_summary_for_owner(db, owner_uid)
                nurseries[key] = {
                    "id": key,
                    "name": details["nursery_name"],
                    "location": ", ".join(location),
                    "district": details.get("district", ""),
                    "state": details.get("state", ""),
                    "latitude": details.get("latitude"),
                    "longitude": details.get("longitude"),
                    "categories": details.get("categories", []),
                    "specialties": details.get("specialties", ""),
                    "facilities": details.get("facilities", ""),
                    "nursery_type": details.get("nursery_type", ""),
                    "years_in_operation": details.get("years_in_operation"),
                    "production_capacity": details.get("production_capacity"),
                    "capacity_period": details.get("capacity_period"),
                    "delivery_available": bool(details.get("delivery_available")),
                    "delivery_radius_km": details.get("delivery_radius_km"),
                    "verified": bool(profile.get("verified")),
                    "average_rating": reviews["average_rating"],
                    "review_count": reviews["review_count"],
                    "listing_count": 0,
                    "listed_plant_count": 0,
                    "listed_crops": set(),
                }
            nursery = nurseries[key]
            nursery["listing_count"] += 1
            nursery["listed_plant_count"] += item.get("plant_count", 0)
            if item.get("crop"):
                nursery["listed_crops"].add(item["crop"])
        return [
            {**nursery, "listed_crops": sorted(nursery["listed_crops"])}
            for nursery in sorted(nurseries.values(), key=lambda entry: entry["name"].casefold())
        ]
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The nursery directory is unavailable.") from exc


@router.get("/nurseries/{public_id}")
@limiter.limit(api_rate_limit())
def public_nursery_profile(request: Request, public_id: str):
    if len(public_id) != 64 or any(c not in "0123456789abcdef" for c in public_id):
        raise AppError(404, "nursery_not_found", "Nursery profile not found.")
    try:
        db = get_firestore_client()
        owner_uid = None
        owner_profile = None
        for role_name in ("nursery", "nursery_owner"):
            for snapshot in db.collection("users").where("role", "==", role_name).stream():
                if sha256(snapshot.id.encode()).hexdigest() == public_id:
                    data = snapshot.to_dict()
                    if data.get("status", "active") == "active" and isinstance(data.get("nursery_details"), dict) and data["nursery_details"].get("nursery_name"):
                        owner_uid = snapshot.id
                        owner_profile = data
                    break
            if owner_uid:
                break
        if not owner_uid or not owner_profile:
            raise AppError(404, "nursery_not_found", "Nursery profile not found.")
        details = owner_profile.get("nursery_details") or {}
        location_parts = [details.get("village_town"), details.get("district"), details.get("state")]
        location = list(dict.fromkeys(part.strip() for part in location_parts if isinstance(part, str) and part.strip()))
        listings = []
        for snapshot in db.collection("marketplace_listings").where("owner_uid", "==", owner_uid).stream():
            item = public_listing(db, snapshot)
            if item:
                listings.append(item)
        listings.sort(key=lambda entry: (entry.get("crop") or "").casefold())
        reviews = review_summary_for_owner(db, owner_uid)
        return {
            "id": public_id,
            "name": details["nursery_name"],
            "location": ", ".join(location),
            "village_town": details.get("village_town", ""),
            "district": details.get("district", ""),
            "state": details.get("state", ""),
            "categories": details.get("categories", []),
            "specialties": details.get("specialties", ""),
            "facilities": details.get("facilities", ""),
            "nursery_type": details.get("nursery_type", ""),
            "years_in_operation": details.get("years_in_operation"),
            "production_capacity": details.get("production_capacity"),
            "capacity_period": details.get("capacity_period"),
            "delivery_available": bool(details.get("delivery_available")),
            "verified": bool(owner_profile.get("verified")),
            "average_rating": reviews["average_rating"],
            "review_count": reviews["review_count"],
            "listing_count": len(listings),
            "listed_plant_count": sum(item.get("plant_count", 0) for item in listings),
            "listed_crops": sorted({item["crop"] for item in listings if item.get("crop")}),
            "listings": listings,
        }
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The nursery profile is unavailable.") from exc


@router.get("/my-listings")
@limiter.limit(api_rate_limit())
def my_listings(
    request: Request,
    response: Response,
    principal: Annotated[Principal, Depends(owner)],
    limit: int | None = Query(default=None, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=512),
):
    try:
        db = get_firestore_client()
        owner_ref = db.collection("users").document(principal.uid)
        batches_col = owner_ref.collection("nursery_batches")
        sheds_col = owner_ref.collection("nursery_sheds")
        batches = {}
        if hasattr(batches_col, "stream"):
            for s in batches_col.stream():
                if s.to_dict():
                    batches[s.id] = s.to_dict()
        sheds = {}
        if hasattr(sheds_col, "stream"):
            for s in sheds_col.stream():
                if s.to_dict():
                    sheds[s.id] = s.to_dict()

        orders_by_batch = {}
        mp_orders_col = db.collection("marketplace_orders")
        order_snaps = mp_orders_col.where("owner_uid", "==", principal.uid).stream() if hasattr(mp_orders_col, "where") else []
        for snap in order_snaps:
            o = snap.to_dict() or {}
            bid = o.get("batch_id")
            if not bid:
                continue
            bucket = orders_by_batch.setdefault(bid, {"open": 0, "delivered": 0})
            if o.get("status") in {"requested", "confirmed", "ready"}:
                bucket["open"] += 1
            elif o.get("status") == "delivered":
                bucket["delivered"] += 1

        reviews_by_listing = {}
        reviews_col = db.collection("nursery_reviews")
        review_snaps = reviews_col.where("owner_uid", "==", principal.uid).stream() if hasattr(reviews_col, "where") else []
        for snap in review_snaps:
            rev = snap.to_dict() or {}
            lid = rev.get("listing_id")
            if lid and rev.get("rating") is not None:
                reviews_by_listing.setdefault(lid, []).append(int(rev["rating"]))

        records = []
        for s in db.collection("marketplace_listings").where("owner_uid", "==", principal.uid).stream():
            item = s.to_dict() or {}
            batch_id = item.get("batch_id") or ""
            batch = batches.get(batch_id)
            if batch is None and batch_id:
                bsnap = batches_col.document(batch_id).get()
                if bsnap.exists:
                    batch = bsnap.to_dict()
            shed = sheds.get((batch or {}).get("shed_id") or "")
            plant_count = int((batch or {}).get("plant_count") or 0)
            batch_status = (batch or {}).get("status") or "missing"
            if not batch or batch_status != "active":
                computed_status = "batch_closed"
            elif plant_count <= 0:
                computed_status = "out_of_stock"
            elif item.get("published"):
                computed_status = "published"
            else:
                computed_status = "hidden"
            ratings = reviews_by_listing.get(s.id, [])
            order_stats = orders_by_batch.get(batch_id, {"open": 0, "delivered": 0})
            records.append(
                {
                    **item,
                    "id": s.id,
                    "crop": (batch or {}).get("crop", ""),
                    "variety": (batch or {}).get("variety", ""),
                    "section": (batch or {}).get("section", ""),
                    "space": (shed or {}).get("name", ""),
                    "plant_count": plant_count,
                    "plants_per_tray": (batch or {}).get("plants_per_tray"),
                    "growth_stage": (batch or {}).get("growth_stage", ""),
                    "expected_ready_date": (batch or {}).get("expected_ready_date"),
                    "batch_status": batch_status,
                    "is_sample": bool((batch or {}).get("is_sample")),
                    "computed_status": computed_status,
                    "open_orders": order_stats["open"],
                    "delivered_orders": order_stats["delivered"],
                    "average_rating": round(sum(ratings) / len(ratings), 2) if ratings else None,
                    "review_count": len(ratings),
                }
            )
        return paginate_records(
            records,
            limit=limit,
            cursor=cursor,
            sort_field="batch_id",
            reverse=False,
            response=response,
        )
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Your listings are unavailable.") from exc


@router.put("/my-listings")
@limiter.limit(api_rate_limit())
def save_listing(request: Request, payload: ListingInput, principal: Annotated[Principal, Depends(owner)]):
    ensure_database_writes_enabled()
    try:
        db = get_firestore_client()
        batch = db.collection("users").document(principal.uid).collection("nursery_batches").document(payload.batch_id).get()
        batch_data = batch.to_dict() if batch.exists else None
        if not batch_data or batch_data.get("is_sample") or batch_data.get("status") != "active":
            raise AppError(422, "invalid_batch", "Choose an active, non-sample batch belonging to your nursery.")
        plant_count = int(batch_data.get("plant_count") or 0)
        if plant_count <= 0:
            raise AppError(422, "out_of_stock", "Cannot create or publish a listing for a batch with 0 available plants.")
        if payload.minimum_plants > plant_count:
            raise AppError(422, "invalid_minimum", "Minimum order quantity cannot exceed available batch plants.")
        if payload.price_per_tray is not None:
            plants_per_tray = batch_data.get("plants_per_tray")
            if not plants_per_tray:
                raise AppError(422, "missing_tray_size", "Record the plants per tray on this batch first.")
            if int(plants_per_tray) > 1 and payload.price_per_tray < payload.price_per_plant:
                raise AppError(422, "invalid_tray_price", "Tray price cannot be lower than the single-plant price.")
            max_reasonable_tray = round(payload.price_per_plant * int(plants_per_tray) * 1.25, 2)
            if payload.price_per_tray > max_reasonable_tray:
                raise AppError(422, "invalid_tray_price", f"Tray price must align with {plants_per_tray} plants per tray (at most INR {max_reasonable_tray:.2f}).")
        data = {**payload.model_dump(), "contact": payload.contact.strip(), "owner_uid": principal.uid}
        if not data["contact"]:
            raise AppError(422, "invalid_contact", "Enter contact details for farmers.")
        ref = db.collection("marketplace_listings").document(listing_id(principal.uid, payload.batch_id))
        previous_snap = ref.get()
        prev_data = previous_snap.to_dict() if previous_snap.exists else {}
        was_published = bool(prev_data.get("published"))
        timestamp = (batch_data.get("updated_at") or batch_data.get("created_at") or "")
        from datetime import datetime, timezone
        now_iso = datetime.now(timezone.utc).isoformat()
        data["created_at"] = prev_data.get("created_at") or timestamp or now_iso
        data["updated_at"] = now_iso
        ref.set(data)
        if payload.published and plant_count > 0:
            notify_matching_wishlists(
                db,
                listing_id=ref.id,
                crop=batch_data.get("crop", ""),
                variety=batch_data.get("variety", ""),
                plant_count=plant_count,
                event_type="restocked" if was_published else "published",
            )
        return {**data, "id": ref.id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The listing could not be saved.") from exc


class ListingVisibility(BaseModel):
    model_config = ConfigDict(extra="forbid")
    published: bool


@router.patch("/my-listings/{batch_id}")
@limiter.limit(api_rate_limit())
def update_visibility(request: Request, batch_id: str, payload: ListingVisibility, principal: Annotated[Principal, Depends(owner)]):
    if not batch_id.isalnum() or len(batch_id) > 80:
        raise AppError(404, "listing_not_found", "The listing was not found.")
    ensure_database_writes_enabled()
    try:
        db = get_firestore_client()
        ref = db.collection("marketplace_listings").document(listing_id(principal.uid, batch_id))
        snapshot = ref.get()
        if not snapshot.exists or snapshot.to_dict().get("owner_uid") != principal.uid:
            raise AppError(404, "listing_not_found", "The listing was not found.")
        batch_data = None
        if payload.published:
            batch = db.collection("users").document(principal.uid).collection("nursery_batches").document(batch_id).get()
            if not batch.exists or batch.to_dict().get("status") != "active" or batch.to_dict().get("is_sample"):
                raise AppError(422, "invalid_batch", "Only active, non-sample batches can be published.")
            batch_data = batch.to_dict() or {}
            if int(batch_data.get("plant_count") or 0) <= 0:
                raise AppError(422, "out_of_stock", "Cannot publish a listing while the batch has 0 plants.")
        ref.update({"published": payload.published})
        if payload.published and batch_data and batch_data.get("plant_count", 0) > 0:
            notify_matching_wishlists(
                db,
                listing_id=ref.id,
                crop=batch_data.get("crop", ""),
                variety=batch_data.get("variety", ""),
                plant_count=batch_data.get("plant_count", 0),
                event_type="published",
            )
        return {"published": payload.published}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The listing visibility could not be changed.") from exc


@router.delete("/my-listings/{batch_id}", status_code=204)
@limiter.limit(api_rate_limit())
def delete_listing(request: Request, batch_id: str, principal: Annotated[Principal, Depends(owner)]):
    if not batch_id.isalnum() or len(batch_id) > 80:
        raise AppError(404, "listing_not_found", "The listing was not found.")
    ensure_database_writes_enabled()
    try:
        db = get_firestore_client()
        ref = db.collection("marketplace_listings").document(listing_id(principal.uid, batch_id))
        snapshot = ref.get()
        if not snapshot.exists or snapshot.to_dict().get("owner_uid") != principal.uid:
            raise AppError(404, "listing_not_found", "The listing was not found.")
        ref.delete()
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "The listing could not be removed.") from exc
