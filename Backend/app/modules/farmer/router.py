from datetime import date, datetime, timezone
from math import cos, pi, radians, sin
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends
from google.api_core.exceptions import GoogleAPICallError
from google.cloud import firestore
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.security import Principal, require_roles

router = APIRouter(prefix="/farmer", tags=["farmer"])
farmer_only = require_roles("farmer")


class Point(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    lat: float = Field(ge=-85, le=85)
    lng: float = Field(ge=-180, le=180)


class CropRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    season: str = Field(min_length=1, max_length=80)
    plot: str = Field(default="Whole field", min_length=1, max_length=80)
    crop: str = Field(min_length=1, max_length=100)
    variety: str = Field(default="", max_length=100)
    planting_date: date | None = None
    expected_harvest_date: date | None = None
    result: str = Field(default="", max_length=200)
    notes: str = Field(default="", max_length=1000)
    expense: float | None = Field(default=None, ge=0, le=100000000, allow_inf_nan=False)
    yield_amount: str = Field(default="", max_length=100)


class FieldInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    location: str = Field(default="", max_length=200)
    boundary: list[Point] = Field(min_length=3, max_length=500)
    water_source: Literal["borewell", "canal", "rainfed", "other"]
    soil_notes: str = Field(default="", max_length=2000)
    notes: str = Field(default="", max_length=2000)
    crops: list[CropRecord] = Field(default_factory=list, max_length=100)
    revision: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def validate_boundary(self):
        points = self.boundary
        if len({(p.lat, p.lng) for p in points}) != len(points):
            raise ValueError("Each boundary point must be distinct; do not repeat the first point.")
        if max(p.lat for p in points) - min(p.lat for p in points) > 1 or max(p.lng for p in points) - min(p.lng for p in points) > 1:
            raise ValueError("Boundary is too large; check the field points.")
        def orient(a, b, c):
            return (b.lng-a.lng)*(c.lat-a.lat) - (b.lat-a.lat)*(c.lng-a.lng)
        def on_segment(a, b, c):
            return min(a.lng,b.lng) <= c.lng <= max(a.lng,b.lng) and min(a.lat,b.lat) <= c.lat <= max(a.lat,b.lat)
        def intersects(a, b, c, d):
            x, y, z, w = orient(a,b,c), orient(a,b,d), orient(c,d,a), orient(c,d,b)
            return (x*y < 0 and z*w < 0) or (x == 0 and on_segment(a,b,c)) or (y == 0 and on_segment(a,b,d)) or (z == 0 and on_segment(c,d,a)) or (w == 0 and on_segment(c,d,b))
        n = len(points)
        for i in range(n):
            for j in range(i+1, n):
                if j == i+1 or (i == 0 and j == n-1):
                    continue
                if intersects(points[i], points[(i+1)%n], points[j], points[(j+1)%n]):
                    raise ValueError("Boundary edges cross or overlap; adjust the corners.")
        if polygon_area(points) < 1:
            raise ValueError("Draw a field boundary with an area of at least one square metre.")
        return self


class PlotInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    land_id: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9]+$")
    name: str = Field(min_length=1, max_length=80)
    area: float = Field(gt=0, le=100000000, allow_inf_nan=False)
    unit: Literal["sqm", "acre", "hectare"] = "sqm"
    revision: int = Field(default=1, ge=1)


class CropRecordInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    land_id: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9]+$")
    plot_id: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9]+$")
    crop: str = Field(min_length=1, max_length=100)
    variety: str = Field(default="", max_length=100)
    status: Literal["Planned", "Planted", "Harvested", "Failed/Removed"] = "Planned"
    planting_date: date | None = None
    expected_date: date | None = None
    quantity: int = Field(gt=0, le=10000000)
    unit: Literal["plants", "seeds", "trays"] = "plants"
    source: Literal["nursery batch", "other nursery", "own seed"] = "own seed"
    stage: Literal["Planted", "Established", "Growing", "Flowering/Fruiting", "Harvesting", "Completed"] | None = None
    notes: str = Field(default="", max_length=2000)
    revision: int = Field(default=1, ge=1)

    @model_validator(mode="after")
    def validate_dates(self):
        if self.status != "Planned":
            if self.planting_date is None:
                raise ValueError("A planted crop requires a planting date.")
            if self.planting_date > date.today():
                raise ValueError("A planting date cannot be in the future.")
        if self.status == "Planned" and self.expected_date is None:
            raise ValueError("A planned crop requires an expected date.")
        if self.status in {"Harvested", "Failed/Removed"} and self.stage is None:
            raise ValueError("This status requires a current stage.")
        return self


class TimelineInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    kind: Literal["planting", "growth", "issue", "treatment", "harvest", "watering", "fertilizer", "survival"]
    date: date
    notes: str = Field(default="", max_length=2000)
    photo_file_ids: list[str] = Field(default_factory=list, max_length=5)
    alive_count: int | None = Field(default=None, ge=0, le=10000000)
    health_status: Literal["healthy", "stressed", "diseased"] | None = None
    revision: int = Field(default=1, ge=1)

    @model_validator(mode="after")
    def validate_survival(self):
        if self.kind == "survival" and (self.alive_count is None or self.health_status is None):
            raise ValueError("A survival log requires alive count and health status.")
        if self.kind != "survival" and (self.alive_count is not None or self.health_status is not None):
            raise ValueError("Alive count and health status are only valid for survival logs.")
        if self.date > date.today():
            raise ValueError("Timeline dates cannot be in the future.")
        return self


def polygon_area(points):
    radius = 6371008.8
    total = 0.0
    for i, point in enumerate(points):
        nxt = points[(i + 1) % len(points)]
        total += radians(nxt.lng - point.lng) * (2 + sin(radians(point.lat)) + sin(radians(nxt.lat)))
    return abs(total) * radius * radius / 2


class FarmerRepository:
    def __init__(self):
        self.db = get_firestore_client()

    def collection(self, uid):
        return self.db.collection("users").document(uid).collection("farmer_fields")

    def list_fields(self, uid):
        try:
            return [{**item.to_dict(), "id": item.id} for item in self.collection(uid).stream()]
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Fields could not be loaded.") from exc

    def save_field(self, uid, payload, field_id=None):
        ensure_database_writes_enabled()
        new = field_id is None
        field_id = field_id or uuid4().hex
        if len(field_id) != 32 or any(c not in "0123456789abcdef" for c in field_id):
            raise AppError(404, "field_not_found", "Field not found.")
        ref = self.collection(uid).document(field_id)
        @firestore.transactional
        def save(transaction):
            snapshot = ref.get(transaction=transaction)
            if not new and not snapshot.exists:
                raise AppError(404, "field_not_found", "Field not found.")
            previous = snapshot.to_dict() if snapshot.exists else None
            if previous and previous.get("revision", 0) != payload.revision:
                raise AppError(409, "field_changed", "This field changed elsewhere. Reload before saving.")
            timestamp = datetime.now(timezone.utc).isoformat()
            data = payload.model_dump(mode="json", exclude={"revision"})
            data.update(area_m2=round(polygon_area(payload.boundary), 2), revision=(previous.get("revision", 0) + 1 if previous else 1), created_at=previous["created_at"] if previous else timestamp, updated_at=timestamp)
            transaction.set(ref, data)
            return {**data, "id": field_id}
        try:
            return save(self.db.transaction())
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Field could not be saved.") from exc

    def collection_name(self, uid, name):
        return self.db.collection("users").document(uid).collection(name)

    def list_active(self, uid, name):
        try:
            return [{**item.to_dict(), "id": item.id} for item in self.collection_name(uid, name).stream()
                    if not item.to_dict().get("deleted_at")]
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Farmer records could not be loaded.") from exc

    def get_field(self, uid, land_id):
        try:
            snapshot = self.collection(uid).document(land_id).get()
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Fields could not be loaded.") from exc
        data = snapshot.to_dict() if snapshot.exists else None
        if not data or data.get("deleted_at"):
            return None
        return data

    def save_plot(self, uid, payload, plot_id=None, creating=False):
        ensure_database_writes_enabled()
        if not self.get_field(uid, payload.land_id):
            raise AppError(404, "land_not_found", "This land was not found.")
        plot_id = plot_id or uuid4().hex
        ref = self.collection_name(uid, "farmer_plots").document(plot_id)
        @firestore.transactional
        def save(transaction):
            snapshot = ref.get(transaction=transaction)
            previous = snapshot.to_dict() if snapshot.exists else None
            if not creating and not snapshot.exists:
                raise AppError(404, "plot_not_found", "This plot was not found.")
            if previous and previous.get("deleted_at"):
                raise AppError(404, "plot_not_found", "This plot was not found.")
            if previous and payload.revision != previous.get("revision", 1):
                raise AppError(409, "plot_changed", "This plot changed elsewhere. Reload before saving.")
            if previous and previous.get("land_id") != payload.land_id:
                raise AppError(422, "plot_land_changed", "A plot cannot be moved to another land.")
            timestamp = datetime.now(timezone.utc).isoformat()
            data = payload.model_dump(mode="json", exclude={"revision"})
            record = {**data, "revision": previous.get("revision", 1) + 1 if previous else 1,
                      "created_at": previous["created_at"] if previous else timestamp,
                      "updated_at": timestamp}
            transaction.set(ref, record)
            transaction.set(ref.collection("history").document(uuid4().hex),
                            {"previous": previous, "current": record, "changed_at": timestamp, "actor_uid": uid})
            return {**record, "id": plot_id}
        try:
            return save(self.db.transaction())
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The plot could not be saved.") from exc

    def delete_plot(self, uid, plot_id, revision):
        ensure_database_writes_enabled()
        ref = self.collection_name(uid, "farmer_plots").document(plot_id)
        @firestore.transactional
        def delete(transaction):
            snapshot = ref.get(transaction=transaction)
            if not snapshot.exists or snapshot.to_dict().get("deleted_at"):
                raise AppError(404, "plot_not_found", "This plot was not found.")
            previous = snapshot.to_dict()
            if previous.get("revision", 1) != revision:
                raise AppError(409, "plot_changed", "This plot changed elsewhere. Reload before deleting.")
            crops = list(self.collection_name(uid, "farmer_crop_records").stream(transaction=transaction))
            if any(item.to_dict().get("plot_id") == plot_id and not item.to_dict().get("deleted_at") for item in crops):
                raise AppError(409, "plot_in_use", "Move or remove crop records before deleting this plot.")
            timestamp = datetime.now(timezone.utc).isoformat()
            record = {**previous, "revision": revision + 1, "deleted_at": timestamp, "updated_at": timestamp}
            transaction.set(ref, record)
            transaction.set(ref.collection("history").document(uuid4().hex),
                            {"previous": previous, "current": record, "changed_at": timestamp, "actor_uid": uid})
            return {"deleted": True}
        try:
            return delete(self.db.transaction())
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The plot could not be deleted.") from exc

    def save_crop(self, uid, payload, crop_id=None):
        ensure_database_writes_enabled()
        creating = crop_id is None
        crop_id = crop_id or uuid4().hex
        ref = self.collection_name(uid, "farmer_crop_records").document(crop_id)
        @firestore.transactional
        def save(transaction):
            land = self.collection(uid).document(payload.land_id).get(transaction=transaction)
            plot = self.collection_name(uid, "farmer_plots").document(payload.plot_id).get(transaction=transaction)
            if not land.exists or land.to_dict().get("deleted_at"):
                raise AppError(404, "land_not_found", "This land was not found.")
            if not plot.exists or plot.to_dict().get("deleted_at") or plot.to_dict().get("land_id") != payload.land_id:
                raise AppError(404, "plot_not_found", "This plot was not found on the selected land.")
            snapshot = ref.get(transaction=transaction)
            previous = snapshot.to_dict() if snapshot.exists else None
            if not creating and not snapshot.exists:
                raise AppError(404, "crop_not_found", "This crop record was not found.")
            if previous and previous.get("deleted_at"):
                raise AppError(404, "crop_not_found", "This crop record was not found.")
            if previous and payload.revision != previous.get("revision", 1):
                raise AppError(409, "crop_changed", "This crop record changed elsewhere. Reload before saving.")
            if previous and previous["status"] == "Planned" and payload.status == "Planted":
                if payload.planting_date is None:
                    raise AppError(422, "actual_planting_date_required", "Enter an actual planting date.")
            if previous and previous["status"] == "Planned" and payload.status in {"Harvested", "Failed/Removed"}:
                raise AppError(422, "crop_not_planted", "Record planting before completing a crop.")
            if previous and previous["status"] != "Planned" and payload.status == "Planned":
                raise AppError(422, "invalid_crop_status", "A planted crop cannot be changed back to planned.")
            if previous and previous.get("last_survival_log") and previous.get("unit") != payload.unit:
                raise AppError(422, "crop_unit_changed", "The quantity unit cannot be changed after a survival log.")
            timestamp = datetime.now(timezone.utc).isoformat()
            data = payload.model_dump(mode="json", exclude={"revision"})
            record = {**data, "revision": previous.get("revision", 1) + 1 if previous else 1,
                      "created_at": previous["created_at"] if previous else timestamp,
                      "updated_at": timestamp,
                      "alive_count": previous.get("alive_count") if previous and previous.get("status") != "Planned" and payload.status != "Planned" else None,
                      "last_growth_update": timestamp if payload.stage and (not previous or previous.get("stage") != payload.stage) else (previous.get("last_growth_update") if previous else None),
                      "last_survival_log": previous.get("last_survival_log") if previous else None}
            if previous and payload.status != "Planned" and previous.get("alive_count") is not None and payload.quantity < previous["alive_count"]:
                raise AppError(422, "invalid_quantity", "Planted quantity cannot be lower than the latest alive count.")
            record["survival_percent"] = None
            if payload.status != "Planned" and record["alive_count"] is not None:
                alive = record.get("alive_count")
                record["survival_percent"] = round(alive * 100 / payload.quantity, 2) if alive is not None else 100.0
            transaction.set(ref, record)
            transaction.set(ref.collection("history").document(uuid4().hex),
                            {"previous": previous, "current": record, "changed_at": timestamp, "actor_uid": uid})
            return {**record, "id": crop_id}
        try:
            return save(self.db.transaction())
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The crop record could not be saved.") from exc

    def delete_crop(self, uid, crop_id, revision):
        ensure_database_writes_enabled()
        ref = self.collection_name(uid, "farmer_crop_records").document(crop_id)
        @firestore.transactional
        def delete(transaction):
            snapshot = ref.get(transaction=transaction)
            if not snapshot.exists or snapshot.to_dict().get("deleted_at"):
                raise AppError(404, "crop_not_found", "This crop record was not found.")
            previous = snapshot.to_dict()
            if previous.get("revision", 1) != revision:
                raise AppError(409, "crop_changed", "This crop record changed elsewhere. Reload before deleting.")
            timestamp = datetime.now(timezone.utc).isoformat()
            record = {**previous, "revision": revision + 1, "deleted_at": timestamp, "updated_at": timestamp}
            transaction.set(ref, record)
            transaction.set(ref.collection("history").document(uuid4().hex),
                            {"previous": previous, "current": record, "changed_at": timestamp, "actor_uid": uid})
            return {"deleted": True}
        try:
            return delete(self.db.transaction())
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The crop record could not be deleted.") from exc

    def list_timeline(self, uid, crop_id):
        ref = self.collection_name(uid, "farmer_crop_records").document(crop_id)
        crop = ref.get()
        if not crop.exists or crop.to_dict().get("deleted_at"):
            raise AppError(404, "crop_not_found", "This crop record was not found.")
        try:
            return [{**item.to_dict(), "id": item.id} for item in ref.collection("timeline").stream()]
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The crop timeline could not be loaded.") from exc

    def add_timeline(self, uid, crop_id, payload):
        ensure_database_writes_enabled()
        if payload.photo_file_ids:
            from app.modules.files.repository import FileRepository
            files = FileRepository()
            for file_id in payload.photo_file_ids:
                if not file_id or len(file_id) > 80 or not all(c.isalnum() or c == "-" for c in file_id):
                    raise AppError(422, "invalid_photo", "Choose a photo you uploaded to your account.")
                file = files.get_file(file_id)
                if not file or file.get("owner_uid") != uid or file.get("status") != "available" or not file.get("content_type", "").startswith("image/"):
                    raise AppError(422, "invalid_photo", "Choose a photo you uploaded to your account.")
        ref = self.collection_name(uid, "farmer_crop_records").document(crop_id)
        @firestore.transactional
        def add(transaction):
            snapshot = ref.get(transaction=transaction)
            if not snapshot.exists or snapshot.to_dict().get("deleted_at"):
                raise AppError(404, "crop_not_found", "This crop record was not found.")
            crop = snapshot.to_dict()
            if payload.revision != crop.get("revision", 1):
                raise AppError(409, "crop_changed", "This crop record changed elsewhere. Reload before adding an update.")
            if crop.get("status") == "Planned":
                raise AppError(422, "crop_not_planted", "Record planting before adding field observations.")
            if payload.kind == "survival" and payload.alive_count > crop.get("quantity", payload.alive_count):
                raise AppError(422, "alive_count_exceeded", "Alive count cannot exceed planted quantity.")
            timestamp = datetime.now(timezone.utc).isoformat()
            entry_id = uuid4().hex
            entry = {**payload.model_dump(mode="json", exclude={"revision"}), "revision": 1,
                     "created_at": timestamp, "actor_uid": uid}
            updates = {"revision": crop.get("revision", 1) + 1, "updated_at": timestamp,
                       "last_update": timestamp}
            if payload.kind == "survival" and payload.date.isoformat() >= (crop.get("last_survival_log") or ""):
                updates["alive_count"] = payload.alive_count
                updates["last_survival_log"] = payload.date.isoformat()
                updates["survival_percent"] = round(payload.alive_count * 100 / crop["quantity"], 2)
            if payload.kind in {"growth", "issue", "treatment", "harvest"}:
                updates["last_growth_update"] = timestamp
            transaction.set(ref.collection("timeline").document(entry_id), entry)
            transaction.update(ref, updates)
            transaction.set(ref.collection("history").document(uuid4().hex),
                            {"previous": crop, "current": {**crop, **updates}, "changed_at": timestamp, "actor_uid": uid,
                             "timeline_entry": entry_id})
            return {**entry, "id": entry_id}
        try:
            return add(self.db.transaction())
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The timeline entry could not be saved.") from exc

    def history(self, uid, crop_id):
        ref = self.collection_name(uid, "farmer_crop_records").document(crop_id)
        crop = ref.get()
        if not crop.exists or crop.to_dict().get("deleted_at"):
            raise AppError(404, "crop_not_found", "This crop record was not found.")
        return [{**item.to_dict(), "id": item.id} for item in ref.collection("history").stream()]


def get_farmer_repository():
    return FarmerRepository()


@router.get("/access")
def farmer_access(principal: Annotated[Principal, Depends(farmer_only)]) -> dict[str, str]:
    return {"role": principal.role}


@router.get("/fields")
def list_fields(principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    return repo.list_fields(principal.uid)


@router.post("/fields", status_code=201)
def create_field(payload: FieldInput, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    return repo.save_field(principal.uid, payload)


@router.put("/fields/{field_id}")
def update_field(field_id: str, payload: FieldInput, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    return repo.save_field(principal.uid, payload, field_id)


@router.get("/plots")
def list_plots(principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    return repo.list_active(principal.uid, "farmer_plots")


@router.post("/plots", status_code=201)
def create_plot(payload: PlotInput, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    return repo.save_plot(principal.uid, payload, creating=True)


@router.put("/plots/{plot_id}")
def update_plot(plot_id: str, payload: PlotInput, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    if not plot_id.isalnum() or len(plot_id) > 80:
        raise AppError(404, "plot_not_found", "This plot was not found.")
    return repo.save_plot(principal.uid, payload, plot_id)


@router.delete("/plots/{plot_id}")
def delete_plot(plot_id: str, revision: int, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    if not plot_id.isalnum() or len(plot_id) > 80:
        raise AppError(404, "plot_not_found", "This plot was not found.")
    if revision < 1:
        raise AppError(422, "invalid_revision", "A valid plot revision is required.")
    return repo.delete_plot(principal.uid, plot_id, revision)


@router.get("/crops")
def list_crops(principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    return repo.list_active(principal.uid, "farmer_crop_records")


@router.post("/crops", status_code=201)
def create_crop(payload: CropRecordInput, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    return repo.save_crop(principal.uid, payload)


@router.put("/crops/{crop_id}")
def update_crop(crop_id: str, payload: CropRecordInput, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    if not crop_id.isalnum() or len(crop_id) > 80:
        raise AppError(404, "crop_not_found", "This crop record was not found.")
    return repo.save_crop(principal.uid, payload, crop_id)


@router.delete("/crops/{crop_id}")
def delete_crop(crop_id: str, revision: int, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    if not crop_id.isalnum() or len(crop_id) > 80:
        raise AppError(404, "crop_not_found", "This crop record was not found.")
    if revision < 1:
        raise AppError(422, "invalid_revision", "A valid crop revision is required.")
    return repo.delete_crop(principal.uid, crop_id, revision)


@router.get("/crops/{crop_id}/timeline")
def get_crop_timeline(crop_id: str, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    if not crop_id.isalnum() or len(crop_id) > 80:
        raise AppError(404, "crop_not_found", "This crop record was not found.")
    return repo.list_timeline(principal.uid, crop_id)


@router.post("/crops/{crop_id}/timeline", status_code=201)
def add_crop_timeline(crop_id: str, payload: TimelineInput, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    if not crop_id.isalnum() or len(crop_id) > 80:
        raise AppError(404, "crop_not_found", "This crop record was not found.")
    return repo.add_timeline(principal.uid, crop_id, payload)


@router.get("/crops/{crop_id}/history")
def crop_history(crop_id: str, principal: Annotated[Principal, Depends(farmer_only)], repo: Annotated[FarmerRepository, Depends(get_farmer_repository)]):
    if not crop_id.isalnum() or len(crop_id) > 80:
        raise AppError(404, "crop_not_found", "This crop record was not found.")
    return repo.history(principal.uid, crop_id)
