from hashlib import sha256

from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import plant_requests as module


class Snapshot:
    def __init__(self, value, record_id=None):
        self.value = value.copy() if value is not None else None
        self.exists = value is not None
        self.id = record_id

    def to_dict(self):
        return self.value.copy() if self.value is not None else None


class Reference:
    def __init__(self, db, path=()):
        self.db = db
        self.path = path
        self.id = path[-1] if path else None

    def collection(self, name):
        return Reference(self.db, (*self.path, name))

    def document(self, name):
        return Reference(self.db, (*self.path, name))

    def get(self, transaction=None):
        return Snapshot(self.db.records.get(self.path), self.id)

    def create(self, value):
        if self.path in self.db.records:
            raise ValueError("record already exists")
        self.db.records[self.path] = value.copy()

    def where(self, field, operator, value):
        assert operator == "=="
        records = [
            Snapshot(record, path[-1])
            for path, record in self.db.records.items()
            if len(path) == len(self.path) + 1 and path[:-1] == self.path and record.get(field) == value
        ]
        return type("Query", (), {"stream": lambda self: records})()


class Database(Reference):
    def __init__(self):
        self.records = {}
        super().__init__(self)

    def transaction(self):
        return self

    def set(self, ref, value):
        self.records[ref.path] = value.copy()


def setup(monkeypatch, stored_role="nursery"):
    db = Database()
    owner_uid = "nursery-1"
    nursery_id = sha256(owner_uid.encode()).hexdigest()
    db.records[("marketplace_listings", "listing-1")] = {"owner_uid": owner_uid, "batch_id": "batch-1", "published": True}
    db.records[("users", owner_uid)] = {
        "role": stored_role,
        "status": "active",
        "nursery_details": {
            "nursery_name": "Green Nursery",
            "village_town": "Green Village",
            "district": "North",
            "state": "State",
        },
    }
    db.records[("users", owner_uid, "nursery_batches", "batch-1")] = {
        "status": "active",
        "is_sample": False,
        "plant_count": 20,
    }
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda function: function)
    app = create_app()
    principal = Principal(uid="farmer-1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    return db, principal, nursery_id, TestClient(app)


def payload(nursery_id, request_id="a" * 32):
    return {
        "request_id": request_id,
        "nursery_id": nursery_id,
        "crop": "Mango",
        "variety": "Alphonso",
        "quantity": 25,
        "needed_within_days": 45,
        "farmer_name": "Farmer",
        "notes": "Grafted plants preferred",
    }


def test_custom_request_is_private_and_tracks_nursery_progress(monkeypatch):
    db, principal, nursery_id, client = setup(monkeypatch)
    directory = client.get("/api/v1/marketplace/plant-requests/nurseries").json()
    assert directory == [{
        "id": nursery_id,
        "name": "Green Nursery",
        "location": "Green Village, North, State",
    }]
    response = client.post("/api/v1/marketplace/plant-requests", json=payload(nursery_id))
    assert response.status_code == 201
    assert response.json()["nursery_name"] == "Green Nursery"
    assert response.json()["quantity"] == 25
    assert response.json()["needed_within_days"] == 45
    assert "farmer_uid" not in response.json()
    assert "nursery_uid" not in response.json()
    assert client.post("/api/v1/marketplace/plant-requests", json=payload(nursery_id)).status_code == 201
    assert client.post("/api/v1/marketplace/plant-requests", json={**payload(nursery_id), "quantity": 30}).status_code == 409

    principal.uid, principal.role = "other-farmer", "farmer"
    assert client.get("/api/v1/marketplace/plant-requests").json() == []
    principal.uid, principal.role = "nursery-1", "nursery"
    assert client.get("/api/v1/marketplace/plant-requests").json()[0]["farmer_name"] == "Farmer"
    assert client.patch(f"/api/v1/marketplace/plant-requests/{'a' * 32}", json={"status": "confirmed"}).status_code == 200
    assert client.patch(f"/api/v1/marketplace/plant-requests/{'a' * 32}", json={"status": "growing", "message": "Seeds have germinated"}).status_code == 200

    principal.uid, principal.role = "farmer-1", "farmer"
    record = client.get("/api/v1/marketplace/plant-requests").json()[0]
    assert record["status"] == "growing"
    assert [item["status"] for item in record["updates"]] == ["confirmed", "growing"]
    assert record["updates"][1]["message"] == "Seeds have germinated"
    principal.uid, principal.role = "other-nursery", "nursery"
    assert client.patch(f"/api/v1/marketplace/plant-requests/{'a' * 32}", json={"status": "ready"}).status_code == 404


def test_request_photos_are_shared_only_with_request_participants(monkeypatch):
    db, principal, nursery_id, client = setup(monkeypatch)
    assert client.post("/api/v1/marketplace/plant-requests", json=payload(nursery_id)).status_code == 201
    path = ("plant_requests", "a" * 32)
    db.records[path]["updates"] = [{
        "status": "growing",
        "message": "",
        "photo_file_ids": ["photo-1"],
        "actor_uid": "nursery-1",
        "actor_role": "nursery",
        "created_at": "2026-01-01T00:00:00+00:00",
    }]
    monkeypatch.setattr(module, "FileService", lambda: type("PhotoService", (), {
        "create_shared_download_url": lambda self, file_id, owner_uid: f"signed:{file_id}:{owner_uid}",
    })())
    photo_url = f"/api/v1/marketplace/plant-requests/{'a' * 32}/photos/photo-1"
    assert client.get(photo_url).json()["signed_url"] == "signed:photo-1:nursery-1"
    assert client.get(f"/api/v1/marketplace/plant-requests/{'a' * 32}/photos/other-photo").status_code == 404
    principal.uid, principal.role = "unrelated-farmer", "farmer"
    assert client.get(photo_url).status_code == 404


def test_request_validation_and_status_transitions(monkeypatch):
    _, principal, nursery_id, client = setup(monkeypatch)
    assert client.post("/api/v1/marketplace/plant-requests", json=payload(nursery_id, "b" * 32)).status_code == 201
    assert client.post("/api/v1/marketplace/plant-requests", json={**payload(nursery_id), "quantity": 0}).status_code == 422
    assert client.post("/api/v1/marketplace/plant-requests", json={**payload("f" * 64, "c" * 32)}).status_code == 404
    request_path = "/api/v1/marketplace/plant-requests/" + "b" * 32
    principal.uid, principal.role = "nursery-1", "nursery"
    assert client.patch(request_path, json={"status": "ready"}).status_code == 409
    assert client.patch(request_path, json={"status": "confirmed"}).status_code == 200
    principal.uid, principal.role = "farmer-1", "farmer"
    assert client.patch(request_path, json={"status": "cancelled"}).status_code == 409
    assert client.patch(request_path, json={"status": "growing"}).status_code == 409


def test_custom_request_can_target_active_nursery_without_published_inventory(monkeypatch):
    db, _, nursery_id, client = setup(monkeypatch)
    db.records.pop(("marketplace_listings", "listing-1"))
    db.records.pop(("users", "nursery-1", "nursery_batches", "batch-1"))
    assert client.get("/api/v1/marketplace/plant-requests/nurseries").json()[0]["id"] == nursery_id
    response = client.post("/api/v1/marketplace/plant-requests", json=payload(nursery_id))
    assert response.status_code == 201


def test_legacy_nursery_owner_profiles_are_selectable(monkeypatch):
    _, _, nursery_id, client = setup(monkeypatch, stored_role="nursery_owner")
    directory = client.get("/api/v1/marketplace/plant-requests/nurseries")
    assert directory.status_code == 200
    assert directory.json()[0]["id"] == nursery_id
    assert client.post("/api/v1/marketplace/plant-requests", json=payload(nursery_id)).status_code == 201
