import pytest
from fastapi.testclient import TestClient

from app.core.errors import AppError
from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.nursery.router import get_nursery_repository
from app.modules.nursery.schemas import BatchInput, SeedLotInput, ShedInput
from app.modules.nursery.repository import NurseryRepository


class Snapshot:
    def __init__(self, data, id=None): self.data = data; self.exists = data is not None; self.id = id
    def to_dict(self): return dict(self.data) if self.data else None


class FakeDocument:
    def __init__(self, db, path): self.db = db; self.path = path
    def collection(self, name): return FakeCollection(self.db, self.path + "/" + name)
    def get(self, transaction=None): return Snapshot(self.db.records.get(self.path), self.path.rsplit("/", 1)[-1])
    def create(self, data): self.db.records[self.path] = dict(data)


class FakeCollection:
    def __init__(self, db, path): self.db = db; self.path = path
    def document(self, name): return FakeDocument(self.db, self.path + "/" + name)
    def stream(self, transaction=None):
        prefix = self.path + "/"
        return [Snapshot(value, path[len(prefix):]) for path, value in self.db.records.items() if path.startswith(prefix) and "/" not in path[len(prefix):]]


class FakeTransaction:
    def __init__(self, db): self.db = db
    def set(self, ref, data): self.db.records[ref.path] = dict(data)
    def update(self, ref, data): self.db.records[ref.path].update(data)
    def delete(self, ref): self.db.records.pop(ref.path, None)


class FakeDB:
    def __init__(self): self.records = {}
    def collection(self, name): return FakeCollection(self, name)
    def transaction(self): return FakeTransaction(self)


def test_deletion_is_scoped_and_preserves_order_integrity(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    shed = repo.create_shed("owner-a", {"name": "House", "capacity": 20, "sections": ["A"], "photo_file_ids": []})
    data = {"crop": "Tomato", "variety": "Local", "sowing_date": "2026-01-01", "seed_quantity": 10, "germinated_count": 10, "plant_count": 8, "growth_stage": "seedling", "shed_id": shed["id"], "section": "A", "status": "active", "photo_file_ids": [], "notes": ""}
    batch = repo.save_batch("owner-a", None, data, creating=True)
    with pytest.raises(AppError) as used:
        repo.delete_shed("owner-a", shed["id"])
    assert used.value.code == "shed_in_use"
    with pytest.raises(AppError):
        repo.delete_batch("owner-b", batch["id"])
    order = repo.create_order("owner-a", {"batch_id": batch["id"], "customer_name": "Farmer", "quantity": 1, "notes": ""})
    with pytest.raises(AppError) as ordered:
        repo.delete_batch("owner-a", batch["id"])
    assert ordered.value.code == "batch_has_orders"
    del db.records[f"users/owner-a/nursery_orders/{order['id']}"]
    assert repo.delete_batch("owner-a", batch["id"])["deleted"]
    assert db.records[f"users/owner-a/nursery_sheds/{shed['id']}"]["occupied"] == 0
    assert not any("/history/" in path for path in db.records)
    assert repo.delete_shed("owner-a", shed["id"])["deleted"]


def test_delete_space_with_confirmed_batches_is_atomic_and_scoped(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    shed = repo.create_shed("owner-a", {"name": "House", "capacity": 50, "sections": ["A"], "photo_file_ids": []})
    data = {"crop": "Tomato", "variety": "Local", "sowing_date": "2026-01-01", "seed_quantity": 10, "germinated_count": 10, "plant_count": 8, "growth_stage": "seedling", "shed_id": shed["id"], "section": "A", "status": "active", "photo_file_ids": [], "notes": ""}
    batch = repo.save_batch("owner-a", None, data, creating=True)
    with pytest.raises(AppError) as stale:
        repo.delete_shed("owner-a", shed["id"], delete_batches=True, expected_batch_ids=[])
    assert stale.value.code == "shed_batches_changed"
    with pytest.raises(AppError):
        repo.delete_shed("owner-b", shed["id"], delete_batches=True, expected_batch_ids=[batch["id"]])
    order = repo.create_order("owner-a", {"batch_id": batch["id"], "customer_name": "Farmer", "quantity": 1, "notes": ""})
    with pytest.raises(AppError) as ordered:
        repo.delete_shed("owner-a", shed["id"], delete_batches=True, expected_batch_ids=[batch["id"]])
    assert ordered.value.code == "shed_has_orders"
    assert repo.list_records("owner-a", "nursery_batches")
    del db.records[f"users/owner-a/nursery_orders/{order['id']}"]
    result = repo.delete_shed("owner-a", shed["id"], delete_batches=True, expected_batch_ids=[batch["id"]])
    assert result["deleted_batches"] == 1
    assert repo.list_records("owner-a", "nursery_sheds") == []
    assert repo.list_records("owner-a", "nursery_batches") == []
    assert not any("/history/" in path for path in db.records)


def test_batch_capacity_moves_and_history_are_scoped(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    a = repo.create_shed("owner-a", {"name": "A", "capacity": 10, "sections": ["Tray 1"], "photo_file_ids": []})
    b = repo.create_shed("owner-a", {"name": "B", "capacity": 20, "sections": ["Tray 2"], "photo_file_ids": []})
    data = {"crop": "Tomato", "variety": "Local", "sowing_date": "2026-01-01", "seed_quantity": 20, "germinated_count": 10, "plant_count": 8, "growth_stage": "seedling", "shed_id": a["id"], "section": "Tray 1", "status": "active", "photo_file_ids": [], "notes": ""}
    batch = repo.save_batch("owner-a", None, data, creating=True)
    assert db.records[f"users/owner-a/nursery_sheds/{a['id']}"]["occupied"] == 8
    with pytest.raises(AppError) as error:
        repo.save_batch("owner-b", batch["id"], data)
    assert error.value.code == "batch_not_found"
    moved = {**data, "shed_id": b["id"], "section": "Tray 2", "plant_count": 9}
    repo.save_batch("owner-a", batch["id"], moved)
    assert db.records[f"users/owner-a/nursery_sheds/{a['id']}"]["occupied"] == 0
    assert db.records[f"users/owner-a/nursery_sheds/{b['id']}"]["occupied"] == 9
    repo.save_batch("owner-a", batch["id"], {**moved, "status": "closed"})
    assert db.records[f"users/owner-a/nursery_sheds/{b['id']}"]["occupied"] == 0
    assert len([path for path in db.records if "/history/" in path]) == 3
    with pytest.raises(AppError) as error:
        repo.save_batch("owner-a", None, {**data, "plant_count": 11}, creating=True)
    assert error.value.code == "shed_capacity_exceeded"


def test_multiple_named_batches_in_one_polyhouse_remain_separate(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    shed = repo.create_shed("owner", {"name": "Polyhouse", "capacity": 100, "sections": ["A"], "photo_file_ids": []})
    data = {"crop": "Tomato", "variety": "Local", "sowing_date": "2026-01-01", "planting_date": "2026-01-02", "seed_quantity": 10, "germinated_count": 10, "plant_count": 8, "growth_stage": "seedling", "shed_id": shed["id"], "section": "A", "status": "active", "photo_file_ids": [], "notes": ""}
    created = [repo.save_batch("owner", None, {**data, "batch_name": f"Batch {n}"}, creating=True) for n in range(1, 6)]
    assert len({batch["id"] for batch in created}) == 5
    assert [batch["batch_name"] for batch in repo.list_records("owner", "nursery_batches")] == [f"Batch {n}" for n in range(1, 6)]
    assert db.records[f"users/owner/nursery_sheds/{shed['id']}"]["occupied"] == 40
    updated = repo.save_batch("owner", created[0]["id"], {**data, "batch_name": "Renamed", "revision": 1}, creating=False)
    assert updated["batch_name"] == "Renamed"
    assert updated["planting_date"] == "2026-01-02"
    assert len(repo.list_records("owner", "nursery_batches")) == 5


def test_invalid_counts_and_duplicate_sections_rejected():
    with pytest.raises(ValueError): ShedInput(name="Shed", capacity=10, sections=["A", "a"])
    with pytest.raises(ValueError): BatchInput(crop="Tomato", variety="A", sowing_date="2026-01-01", seed_quantity=5, germinated_count=3, plant_count=4, growth_stage="sown", shed_id="shed1", section="A")
    assert ShedInput(name="Existing shed", capacity=10, sections=["A"]).structure_type == "shed"
    assert ShedInput(name="Existing shed", capacity=10, sections=["A"]).is_sample is False


def test_routes_use_authenticated_owner_and_reject_farmer():
    class Repository:
        def list_records(self, uid, name): return [{"owner_seen": uid}]
    app = create_app()
    app.dependency_overrides[get_nursery_repository] = Repository
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-1", role="nursery")
    client = TestClient(app)
    response = client.get("/api/v1/nursery/sheds")
    assert response.status_code == 200
    assert response.json() == [{"owner_seen": "owner-1"}]
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer-1", role="farmer")
    assert client.get("/api/v1/nursery/sheds").status_code == 403


def test_delete_routes_require_nursery_and_use_owner_uid():
    class Repository:
        def delete_shed(self, uid, shed_id, delete_batches=False, expected_batch_ids=None): return {"uid": uid, "id": shed_id}
        def delete_batch(self, uid, batch_id): return {"uid": uid, "id": batch_id}
    app = create_app()
    app.dependency_overrides[get_nursery_repository] = Repository
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-1", role="nursery")
    client = TestClient(app)
    assert client.delete("/api/v1/nursery/sheds/house1").json() == {"uid": "owner-1", "id": "house1"}
    assert client.delete("/api/v1/nursery/batches/batch1").json() == {"uid": "owner-1", "id": "batch1"}
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer-1", role="farmer")
    assert client.delete("/api/v1/nursery/sheds/house1").status_code == 403
    assert client.delete("/api/v1/nursery/batches/batch1").status_code == 403


def test_fulfillment_updates_stock_once_and_records_issue(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    shed = repo.create_shed("owner-a", {"name": "A", "capacity": 20, "sections": ["Tray 1"], "photo_file_ids": []})
    data = {"crop": "Tomato", "variety": "Local", "sowing_date": "2026-01-01", "seed_quantity": 20, "germinated_count": 15, "plant_count": 10, "growth_stage": "seedling", "shed_id": shed["id"], "section": "Tray 1", "status": "active", "photo_file_ids": [], "notes": ""}
    batch = repo.save_batch("owner-a", None, data, creating=True)
    order = repo.create_order("owner-a", {"batch_id": batch["id"], "customer_name": "Farmer", "quantity": 4, "notes": ""})
    assert repo.fulfill_order("owner-a", order["id"])["status"] == "fulfilled"
    assert repo.fulfill_order("owner-a", order["id"])["status"] == "fulfilled"
    assert db.records[f"users/owner-a/nursery_batches/{batch['id']}"]["plant_count"] == 6
    assert db.records[f"users/owner-a/nursery_sheds/{shed['id']}"]["occupied"] == 6
    issue = repo.save_issue("owner-a", {"title": "Delayed pickup", "owner": "Manager", "status": "open", "order_id": order["id"], "notes": ""})
    assert issue["status"] == "open"
    with pytest.raises(AppError): repo.fulfill_order("owner-b", order["id"])
    with pytest.raises(AppError): repo.create_order("owner-a", {"batch_id": batch["id"], "customer_name": "Another", "quantity": 7, "notes": ""})


def test_attached_photos_are_owned_available_images(monkeypatch):
    import app.modules.nursery.router as module
    class Files:
        def get_file(self, file_id):
            return {"owner_uid": "owner-a", "status": "available", "bucket": "seedling-images", "content_type": "image/png"} if file_id == "own" else {"owner_uid": "owner-b", "status": "available", "bucket": "seedling-images", "content_type": "image/png"}
    monkeypatch.setattr(module, "FileRepository", Files)
    module.verify_photos("owner-a", ["own"])
    with pytest.raises(AppError) as error:
        module.verify_photos("owner-a", ["other"])
    assert error.value.code == "invalid_photo"


def test_nursery_api_workflow_uses_one_owner_records(monkeypatch):
    import app.modules.nursery.repository as module
    import app.modules.nursery.router as route_module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    monkeypatch.setattr(route_module, "verify_photos", lambda uid, ids: None)
    repo = NurseryRepository()
    app = create_app()
    app.dependency_overrides[get_nursery_repository] = lambda: repo
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-a", role="nursery")
    client = TestClient(app)
    shed = client.post("/api/v1/nursery/sheds", json={"name": "Main shed", "capacity": 100, "sections": ["Tray 1"], "photo_file_ids": ["photo1"]})
    assert shed.status_code == 201
    batch_data = {"crop": "Tomato", "variety": "Local", "sowing_date": "2026-01-01", "seed_quantity": 60, "germinated_count": 40, "plant_count": 35, "growth_stage": "seedling", "shed_id": shed.json()["id"], "section": "Tray 1", "photo_file_ids": ["photo2"]}
    batch = client.post("/api/v1/nursery/batches", json=batch_data)
    assert batch.status_code == 201
    batch_data["plant_count"] = 30
    assert client.put(f"/api/v1/nursery/batches/{batch.json()['id']}", json=batch_data).status_code == 200
    assert client.get("/api/v1/nursery/sheds").json()[0]["occupied"] == 30
    order = client.post("/api/v1/nursery/orders", json={"batch_id": batch.json()["id"], "customer_name": "Farmer", "quantity": 5})
    assert order.status_code == 201
    assert client.post(f"/api/v1/nursery/orders/{order.json()['id']}/fulfill").status_code == 200
    assert client.get("/api/v1/nursery/batches").json()[0]["plant_count"] == 25
    assert client.post("/api/v1/nursery/issues", json={"title": "Delayed pickup", "owner": "Manager", "order_id": order.json()["id"]}).status_code == 201
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-b", role="nursery")
    assert client.get("/api/v1/nursery/sheds").json() == []
    assert client.get("/api/v1/nursery/batches").json() == []
    assert client.get("/api/v1/nursery/orders").json() == []


def test_shed_update_cannot_remove_in_use_section_or_reduce_capacity(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    shed = repo.create_shed("owner-a", {"name": "Shed", "capacity": 20, "sections": ["A"], "photo_file_ids": []})
    repo.save_batch("owner-a", None, {"crop": "Tomato", "variety": "Local", "sowing_date": "2026-01-01", "seed_quantity": 10, "germinated_count": 10, "plant_count": 8, "growth_stage": "seedling", "shed_id": shed["id"], "section": "A", "status": "active", "photo_file_ids": [], "notes": ""}, creating=True)
    with pytest.raises(AppError) as low:
        repo.update_shed("owner-a", shed["id"], {"name": "Shed", "capacity": 7, "sections": ["A"], "photo_file_ids": []})
    assert low.value.code == "shed_capacity_exceeded"
    with pytest.raises(AppError) as used:
        repo.update_shed("owner-a", shed["id"], {"name": "Shed", "capacity": 20, "sections": ["B"], "photo_file_ids": []})
    assert used.value.code == "section_in_use"


def test_seed_lot_lifecycle_is_scoped_and_rejects_stale_updates(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    data = SeedLotInput(crop="Tomato", variety="Local", category="vegetable", supplier="Supplier", quantity=100, unit="seeds").model_dump(mode="json")
    created = repo.save_seed_lot("owner-a", data)
    assert created["revision"] == 1
    assert repo.list_records("owner-b", "nursery_seed_lots") == []
    with pytest.raises(AppError) as missing:
        repo.save_seed_lot("owner-b", {**data, "revision": 1}, created["id"])
    assert missing.value.code == "seed_lot_not_found"
    updated = repo.save_seed_lot("owner-a", {**data, "quantity": 90, "revision": 1}, created["id"])
    assert updated["quantity"] == 90
    assert updated["revision"] == 2
    with pytest.raises(AppError) as stale:
        repo.save_seed_lot("owner-a", {**data, "quantity": 80, "revision": 1}, created["id"])
    assert stale.value.code == "seed_lot_changed"
    assert len([path for path in db.records if "/history/" in path]) == 2


def test_delete_seed_lot_is_scoped_checks_revision_and_preserves_history(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    data = SeedLotInput(crop="Tomato", variety="Local", category="vegetable", quantity=100, unit="seeds").model_dump(mode="json")
    created = repo.save_seed_lot("owner-a", data)
    with pytest.raises(AppError) as missing:
        repo.delete_seed_lot("owner-b", created["id"], 1)
    assert missing.value.code == "seed_lot_not_found"
    repo.save_seed_lot("owner-a", {**data, "quantity": 90, "revision": 1}, created["id"])
    with pytest.raises(AppError) as stale:
        repo.delete_seed_lot("owner-a", created["id"], 1)
    assert stale.value.code == "seed_lot_changed"
    assert repo.delete_seed_lot("owner-a", created["id"], 2)["deleted"]
    assert repo.list_records("owner-a", "nursery_seed_lots") == []
    assert len([path for path in db.records if "/history/" in path]) == 3
    with pytest.raises(AppError):
        repo.save_seed_lot("owner-a", {**data, "revision": 3}, created["id"])


def test_seed_lot_requires_valid_units_and_whole_seed_counts():
    with pytest.raises(ValueError): SeedLotInput(crop="Tomato", variety="Local", category="vegetable", quantity=2.5, unit="seeds")
    with pytest.raises(ValueError): SeedLotInput(crop="Tomato", variety="Local", category="vegetable", quantity=-1, unit="kg")
    with pytest.raises(ValueError): SeedLotInput(crop="Tomato", variety="Local", category="vegetable", quantity=10, unit="seeds", germination_rate=101)
    assert SeedLotInput(crop="Tomato", variety="Local", category="vegetable", quantity=2.5, unit="kg").quantity == 2.5


def test_seed_grades_require_manual_inspection_details():
    base = {"crop": "Tomato", "variety": "Local", "category": "vegetable", "quantity": 10, "unit": "seeds"}
    assert SeedLotInput(**base).grade == "ungraded"
    with pytest.raises(ValueError): SeedLotInput(**base, grade="A")
    with pytest.raises(ValueError): SeedLotInput(**base, purity_percent=101)
    graded = SeedLotInput(**base, grade="B", grade_checked_on="2026-01-02", grade_notes="Manual inspection", purity_percent=92)
    assert graded.grade == "B"
    assert graded.grade_notes == "Manual inspection"
    assert SeedLotInput(**{**base, "category": "cereal"}).category == "cereal"


def test_seed_lot_api_is_scoped_to_authenticated_nursery():
    class Repository:
        def list_records(self, uid, name):
            return [{"owner_seen": uid, "collection": name}]
        def save_seed_lot(self, uid, data, lot_id=None):
            return {**data, "id": lot_id or "lot1", "owner_seen": uid, "revision": 1}
        def delete_seed_lot(self, uid, lot_id, revision):
            return {"owner_seen": uid, "id": lot_id, "revision": revision}
    app = create_app()
    app.dependency_overrides[get_nursery_repository] = Repository
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", role="nursery")
    client = TestClient(app)
    data = {"crop": "Tomato", "variety": "Local", "category": "vegetable", "quantity": 100, "unit": "seeds"}
    created = client.post("/api/v1/nursery/seeds", json=data)
    assert created.status_code == 201
    assert created.json()["owner_seen"] == "nursery-1"
    assert client.get("/api/v1/nursery/seeds").json()[0]["collection"] == "nursery_seed_lots"
    assert client.delete("/api/v1/nursery/seeds/lot1?revision=1").json() == {"owner_seen": "nursery-1", "id": "lot1", "revision": 1}
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer-1", role="farmer")
    assert client.get("/api/v1/nursery/seeds").status_code == 403
    assert client.delete("/api/v1/nursery/seeds/lot1?revision=1").status_code == 403


def test_sample_batches_cannot_be_moved_into_live_sheds_or_ordered(monkeypatch):
    import app.modules.nursery.repository as module
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    repo = NurseryRepository()
    example = repo.create_shed("owner", {"name": "Example", "capacity": 100, "sections": ["Tray 1"], "photo_file_ids": [], "is_sample": True})
    live = repo.create_shed("owner", {"name": "Live", "capacity": 100, "sections": ["Tray 1"], "photo_file_ids": [], "is_sample": False})
    data = {"crop": "Tomato", "variety": "Example", "sowing_date": "2026-01-01", "seed_quantity": 10, "germinated_count": 2, "plant_count": 2, "growth_stage": "seedling", "shed_id": example["id"], "section": "Tray 1", "status": "active", "photo_file_ids": [], "notes": "Example", "is_sample": True}
    batch = repo.save_batch("owner", None, data, creating=True)
    with pytest.raises(AppError) as mismatch:
        repo.save_batch("owner", batch["id"], {**data, "shed_id": live["id"]})
    assert mismatch.value.code == "sample_mismatch"
    with pytest.raises(AppError) as denied:
        repo.create_order("owner", {"batch_id": batch["id"], "customer_name": "Farmer", "quantity": 1, "notes": ""})
    assert denied.value.code == "sample_batch"


def test_batch_and_order_transactions_read_before_write(monkeypatch):
    import app.modules.marketplace.orders as orders_module
    import app.modules.nursery.repository as nursery_module
    from app.modules.marketplace.orders import StatusChange, update_order

    class StrictDocument(FakeDocument):
        def get(self, transaction=None):
            if transaction is not None and transaction.wrote:
                raise AssertionError("Firestore transactions require all reads to be executed before all writes")
            return super().get(transaction=transaction)

    class StrictCollection(FakeCollection):
        def document(self, name):
            return StrictDocument(self.db, self.path + "/" + name)

        def stream(self, transaction=None):
            if transaction is not None and transaction.wrote:
                raise AssertionError("Firestore transactions require all reads to be executed before all writes")
            return super().stream(transaction=transaction)

    class StrictTransaction(FakeTransaction):
        def __init__(self, db):
            super().__init__(db)
            self.wrote = False

        def set(self, ref, data):
            self.wrote = True
            super().set(ref, data)

        def update(self, ref, data):
            self.wrote = True
            super().update(ref, data)

        def delete(self, ref):
            self.wrote = True
            super().delete(ref)

    class StrictDB(FakeDB):
        def collection(self, name):
            return StrictCollection(self, name)

        def transaction(self):
            return StrictTransaction(self)

    db = StrictDB()
    for mod in (nursery_module, orders_module):
        monkeypatch.setattr(mod, "get_firestore_client", lambda: db)
        monkeypatch.setattr(mod, "ensure_database_writes_enabled", lambda: None)
        monkeypatch.setattr(mod.firestore, "transactional", lambda function: function)
    monkeypatch.setattr(orders_module, "dispatch_push_notification", lambda *args, **kwargs: None)

    repo = NurseryRepository()
    shed = repo.create_shed("owner-strict", {"name": "Polyhouse 4", "capacity": 500, "sections": ["Section A"], "structure_type": "polyhouse", "photo_file_ids": []})
    batch_payload = {
        "crop": "Banana",
        "variety": "A grade",
        "sowing_date": "2026-12-01",
        "seed_quantity": 100,
        "germinated_count": 90,
        "plant_count": 85,
        "tray_count": 2,
        "plants_per_tray": 50,
        "growth_stage": "seedling",
        "shed_id": shed["id"],
        "section": "Section A",
        "status": "active",
        "photo_file_ids": [],
        "notes": "",
    }
    created = repo.save_batch("owner-strict", None, batch_payload, creating=True)
    assert created["revision"] == 1

    updated = repo.save_batch("owner-strict", created["id"], {**batch_payload, "plant_count": 80, "revision": 1}, creating=False)
    assert updated["revision"] == 2

    order = repo.create_order("owner-strict", {"batch_id": created["id"], "customer_name": "Farmer", "quantity": 10, "notes": ""})
    fulfilled = repo.fulfill_order("owner-strict", order["id"])
    assert fulfilled["status"] == "fulfilled"

    mkt_order_id = "a" * 32
    db.records[f"marketplace_orders/{mkt_order_id}"] = {
        "owner_uid": "owner-strict",
        "farmer_uid": "farmer-strict",
        "batch_id": created["id"],
        "plants": 10,
        "status": "ready",
        "crop": "Banana",
        "variety": "A grade",
        "created_at": "2026-12-10T00:00:00Z",
    }
    req = create_app()
    from starlette.requests import Request as StarletteRequest
    scope = {"type": "http", "method": "PATCH", "path": f"/api/v1/marketplace/orders/{mkt_order_id}", "headers": [], "app": req}
    delivered = update_order(StarletteRequest(scope), mkt_order_id, StatusChange(status="delivered"), Principal(uid="owner-strict", role="nursery"))
    assert delivered["status"] == "delivered"
    history_entries = [v for k, v in db.records.items() if "/history/" in k]
    assert len(history_entries) == 4


def test_unexpected_500_preserves_cors_headers():
    app = create_app()

    @app.get("/api/v1/_test_crash")
    def crash_route():
        raise RuntimeError("boom")

    client = TestClient(app, raise_server_exceptions=False)
    response = client.get("/api/v1/_test_crash", headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 500
    assert response.headers.get("access-control-allow-origin") == "http://localhost:3000"
